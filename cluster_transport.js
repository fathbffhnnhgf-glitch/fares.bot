// cluster/transport.js — قناة WebSocket موثّقة وموقّعة بين Master و Worker
// ─────────────────────────────────────────────────────────────────────────────
// خصائص القناة:
//  • توثيق عند المصافحة (Bearer) + توقيع HMAC لكل رسالة (protocol.js).
//  • طلب/رد بمعرّف فريد + مهلة + إعادة محاولة محدودة للعمليات الآمنة التكرار.
//  • نبضة (ping/pong) كل CLUSTER_HEARTBEAT_MS لكشف الموت الصامت للاتصال.
//  • إعادة اتصال تلقائي بتراجع أسّي (backoff) مع jitter.
//  • أحداث من العامل (حالة جلسة، كود اقتران، لقطة) تصل فوراً للمفوَّض (EventEmitter).
//  • قائمة انتظار إرسال أثناء إعادة الاتصال حتى لا تُفقد التعديلات.
// ─────────────────────────────────────────────────────────────────────────────
import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import {
  ERR, METHODS, PROTOCOL_VERSION, ClusterError, hmac,
  sealEnvelope, openEnvelope, reviveError, ReplayGuard, MAX_FRAME_BYTES,
} from './cluster_protocol.js';
import logger from './utils_logger.js';

const nowMs = () => Date.now();

/** يبني مظروف رد يحمل نفس معرّف الطلب (id) ثم يوقّعه. */
function sealReply(secret, { id, nodeId, method, payload, error }) {
  const env = { v: PROTOCOL_VERSION, id, ts: nowMs(), type: 'res', method };
  env.result = payload === undefined ? null : payload;
  if (error) env.error = error;
  env.sig = hmac(secret, JSON.stringify(env));
  return env;
}

/** قناة واحدة (Master → Worker). تُعيد إنشاء نفسها عند الانقطاع. */
export class NodeLink extends EventEmitter {
  constructor(node, options = {}) {
    super();
    this.id = String(node.id);
    this.url = String(node.url || '').replace(/\/+$/, '');
    this.secret = String(options.secret || '');
    this.masterId = String(options.masterId || 'master');
    this.timeoutMs = Number(options.timeoutMs || 8000);
    this.heartbeatMs = Number(options.heartbeatMs || 15000);
    this.skewMs = Number(options.skewMs || 5 * 60 * 1000);
    this.reconnectBaseMs = Number(options.reconnectBaseMs || 1000);
    this.reconnectMaxMs = Number(options.reconnectMaxMs || 30000);
    this.label = node.label || this.id;

    this.ws = null;
    this.state = 'idle';         // idle | connecting | open | closed
    this.pending = new Map();    // id -> { resolve, reject, timer, method }
    this.queue = [];             // رسائل تنتظر فتح القناة
    this.guard = new ReplayGuard();
    this.attempt = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.alive = false;
    this.lastSeen = 0;
    this.rtt = 0;
    this.reconnects = 0;
    this.lastError = '';
    this.remote = { nodeId: this.id, role: 'worker', maxSessions: 0, sessionCount: 0, version: '' };
    this.stopped = false;
    this.connecting = null;
  }

  get wsUrl() {
    const base = this.url.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${base.replace(/\/+$/, '')}/internal/cluster/ws`;
  }

  status() {
    return {
      id: this.id, label: this.label, url: this.url, state: this.state, alive: this.alive,
      rtt: this.rtt, lastSeen: this.lastSeen, reconnects: this.reconnects,
      sessionCount: this.remote.sessionCount || 0, maxSessions: this.remote.maxSessions || 0,
      version: this.remote.version || '', lastError: this.lastError || '',
    };
  }

  /* ───────────── الاتصال ───────────── */

  async connect() {
    if (this.stopped) throw new ClusterError(ERR.INTERNAL, 'القناة مغلقة نهائياً');
    if (this.state === 'open') return this;
    if (this.connecting) return this.connecting;
    this.connecting = this.#open().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  #open() {
    return new Promise((resolve, reject) => {
      this.state = 'connecting';
      let settled = false;
      const done = (fn, value) => { if (!settled) { settled = true; fn(value); } };
      let ws;
      try {
        ws = new WebSocket(this.wsUrl, {
          headers: { authorization: `Bearer ${this.secret}`, 'x-cluster-node': this.masterId },
          handshakeTimeout: Math.max(4000, this.timeoutMs),
          maxPayload: MAX_FRAME_BYTES,
          perMessageDeflate: false,
        });
      } catch (e) {
        this.state = 'closed';
        return done(reject, new ClusterError(ERR.INTERNAL, `تعذر إنشاء قناة ${this.id}: ${e.message}`));
      }
      this.ws = ws;
      const failTimer = setTimeout(() => {
        if (this.state !== 'open') {
          try { ws.terminate(); } catch { /* ignore */ }
          this.state = 'closed';
          done(reject, new ClusterError(ERR.TIMEOUT, `انتهت مهلة الاتصال بالعامل ${this.id}`));
        }
      }, Math.max(5000, this.timeoutMs));
      failTimer.unref?.();

      ws.on('open', async () => {
        clearTimeout(failTimer);
        this.state = 'open';
        this.alive = true;
        this.lastSeen = nowMs();
        try {
          const hello = await this.#request(METHODS.HELLO, {
            nodeId: this.masterId, role: 'master', protocol: PROTOCOL_VERSION,
            capabilities: ['session.patch', 'session.feature', 'sock.call', 'pair', 'snapshot'],
            at: nowMs(),
          }, { timeoutMs: this.timeoutMs });
          if (!hello || hello.nodeId !== this.id) {
            throw new ClusterError(ERR.INTERNAL, `NODE_ID غير مطابق: العامل يعرّف نفسه ${hello?.nodeId}`);
          }
          this.remote = { ...this.remote, ...hello };
          this.attempt = 0;
          this.#startHeartbeat();
          this.#flushQueue();
          this.emit('ready', this.status());
          logger.info('cluster', `قناة ${this.id} مفتوحة — جلسات العامل: ${hello.sessionCount}`);
          done(resolve, this);
        } catch (e) {
          this.emit('error-link', e);
          try { ws.close(); } catch { /* ignore */ }
          this.state = 'closed';
          done(reject, e);
        }
      });

      ws.on('message', (data) => this.#onMessage(data));

      ws.on('pong', () => { this.lastSeen = nowMs(); });

      ws.on('close', (code, reasonBuf) => {
        clearTimeout(failTimer);
        const reason = String(reasonBuf || '').slice(0, 200);
        const wasOpen = this.state === 'open';
        this.state = 'closed';
        this.alive = false;
        this.#stopHeartbeat();
        this.#failPending(new ClusterError(ERR.INTERNAL, `انقطعت القناة مع ${this.id}${reason ? ` (${reason})` : ''}`));
        this.emit('down', { id: this.id, code, reason });
        if (!settled) done(reject, new ClusterError(ERR.INTERNAL, `أُغلقت القناة مع ${this.id} (${code})`));
        else if (wasOpen) logger.warn('cluster', `قناة ${this.id} أُغلقت (${code}) — إعادة اتصال`);
        this.#scheduleReconnect();
      });

      ws.on('error', (e) => {
        clearTimeout(failTimer);
        this.lastError = e.message;
        this.emit('error-link', e);
        if (!settled) {
          this.state = 'closed';
          done(reject, new ClusterError(ERR.INTERNAL, `قناة ${this.id}: ${e.message}`));
        }
      });
    });
  }

  #scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const backoff = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** Math.min(this.attempt, 5));
    const wait = backoff + Math.floor(Math.random() * Math.max(120, backoff * 0.2));
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      this.reconnects += 1;
      this.connect().catch((e) => logger.warn('cluster', `إعادة اتصال ${this.id}: ${e.message}`));
    }, wait);
    this.reconnectTimer.unref?.();
  }

  #startHeartbeat() {
    this.#stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.state !== 'open' || !this.ws) return;
      const sentAt = nowMs();
      try { this.ws.ping(); } catch { /* ignore */ }
      this.call(METHODS.PING, { at: sentAt }, { timeoutMs: Math.max(3000, this.heartbeatMs) })
        .then((res) => {
          this.rtt = Math.max(1, nowMs() - sentAt);
          this.lastSeen = nowMs();
          this.alive = true;
          if (res && Number.isFinite(res.sessionCount)) this.remote.sessionCount = res.sessionCount;
          if (res && Number.isFinite(res.maxSessions)) this.remote.maxSessions = res.maxSessions;
        })
        .catch(() => {
          this.alive = false;
          if (nowMs() - this.lastSeen > this.heartbeatMs * 2) {
            logger.warn('cluster', `العامل ${this.id} لا يستجيب — قطع القناة لإعادة الاتصال`);
            try { this.ws?.terminate(); } catch { /* ignore */ }
          }
        });
    }, this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  #stopHeartbeat() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  /* ───────────── الإرسال/الاستقبال ───────────── */

  #onMessage(data) {
    const text = typeof data === 'string' ? data : data.toString('utf8');
    if (text.length > MAX_FRAME_BYTES) return;
    const opened = openEnvelope(this.secret, text, { skewMs: this.skewMs, seen: this.guard });
    if (!opened.ok) {
      logger.warn('cluster', `رسالة مرفوضة من ${this.id}: ${opened.code}`);
      this.emit('rejected', opened);
      return;
    }
    const env = opened.envelope;
    this.lastSeen = nowMs();
    this.alive = true;

    if (env.type === 'res') {
      const entry = this.pending.get(env.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(env.id);
      if (env.error) entry.reject(reviveError(env.error));
      else entry.resolve(env.payload?.data ?? env.payload);
      return;
    }
    if (env.type === 'req') {
      // الرئيسي لا ينفّذ أوامر من العامل إلا ping — الباقي مرفوض بأمان.
      const payload = env.method === METHODS.PING ? { at: nowMs(), role: 'master' } : null;
      const error = env.method === METHODS.PING ? null : { code: ERR.UNKNOWN_METHOD, message: `Master لا ينفّذ ${env.method}` };
      this.#rawSend(sealReply(this.secret, { id: env.id, nodeId: this.masterId, method: env.method, payload, error }));
      return;
    }
    this.emit('event', { method: env.method, data: env.payload, from: this.id });
    this.emit(`evt:${env.method}`, env.payload);
  }

  #rawSend(envelope) {
    if (!this.ws || this.state !== 'open') return false;
    try {
      this.ws.send(JSON.stringify(envelope));
      return true;
    } catch (e) {
      logger.warn('cluster', `فشل الإرسال إلى ${this.id}: ${e.message}`);
      return false;
    }
  }

  #flushQueue() {
    if (!this.queue.length) return;
    const items = this.queue.splice(0, this.queue.length);
    for (const item of items) if (!this.#rawSend(item.envelope)) this.queue.push(item);
  }

  /**
   * إرسال طلب وانتظار الرد.
   * idempotent=true يسمح بمحاولة ثانية عند المهلة (للعمليات الآمنة فقط:
   * ping/snapshot/get/feature)، أما patch/pair فلا يُعاد إرسالها تلقائياً
   * حتى لا يتكرر الربط أو التعديل.
   */
  async call(method, params = {}, { timeoutMs = this.timeoutMs, idempotent = false } = {}) {
    if (this.state !== 'open') {
      await this.connect().catch(() => {});
      if (this.state !== 'open') {
        throw new ClusterError(ERR.INTERNAL, `العامل ${this.id} غير متاح الآن (${this.lastError || 'لا اتصال'})`, { retryable: true });
      }
    }
    return this.#request(method, params, { timeoutMs, retries: idempotent ? 1 : 0 });
  }

  #request(method, params, { timeoutMs = this.timeoutMs, retries = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const env = sealEnvelope(this.secret, { nodeId: this.masterId, type: 'req', method, payload: params });
      const attemptSend = (left) => {
        if (this.state !== 'open' || !this.ws) {
          return reject(new ClusterError(ERR.INTERNAL, `قناة ${this.id} غير مفتوحة`, { retryable: true }));
        }
        const timer = setTimeout(() => {
          this.pending.delete(env.id);
          if (left > 0) return attemptSend(left - 1);
          reject(new ClusterError(ERR.TIMEOUT, `انتهت مهلة ${method} على العامل ${this.id} (${timeoutMs}ms)`, { retryable: true }));
        }, timeoutMs);
        timer.unref?.();
        this.pending.set(env.id, { resolve, reject, timer, method });
        if (!this.#rawSend(env)) {
          clearTimeout(timer);
          this.pending.delete(env.id);
          if (left > 0) return attemptSend(left - 1);
          reject(new ClusterError(ERR.INTERNAL, `تعذر إرسال ${method} إلى ${this.id}`, { retryable: true }));
        }
      };
      attemptSend(retries);
    });
  }

  #failPending(error) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  /** بث حدث إلى العامل (يُستخدم لإشعار الإيقاف/الصيانة). */
  notify(method, data = {}) {
    const env = sealEnvelope(this.secret, { nodeId: this.masterId, type: 'evt', method, payload: data });
    if (!this.#rawSend(env)) this.queue.push({ envelope: env });
    return true;
  }

  close() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.#failPending(new ClusterError(ERR.INTERNAL, 'أُغلقت القناة'));
    try { this.ws?.close(1000, 'master shutdown'); } catch { /* ignore */ }
    this.state = 'closed';
    this.alive = false;
  }
}

export default NodeLink;
