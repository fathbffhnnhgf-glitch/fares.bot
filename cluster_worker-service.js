// cluster/worker-service.js — خدمة العقدة الفرعية (Worker): تنفّذ الأوامر وتُبثّ الأحداث فوراً
// ─────────────────────────────────────────────────────────────────────────────
// تعمل على NODE_TYPE=worker فقط، ولا تستورد تليجرام ولا موقع الويب إطلاقاً.
//
// ما تفعله:
//  ١) تقبل قناة WebSocket موثّقة من الرئيسي على /internal/cluster/ws.
//  ٢) تنفّذ الطلبات على جلساتها المحلية (اقتران، patch، feature، إجراء، sock.call).
//  ٣) تدفع كل تغيير (حالة اتصال/إعدادات/كود اقتران) إلى الرئيسي لحظياً عبر حدث
//     session.update — إضافة إلى حلقة فرق دورية (diff) احتياطية لا تفوّت شيئاً.
//  ٤) تعرض HTTP للقراءة فقط /internal/cluster/health و /snapshot للمراقبة.
//
// كل رسالة موقّعة HMAC (protocol.js) ويُرفض المكرر (replay) والوقت المنحرف.
// ─────────────────────────────────────────────────────────────────────────────
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';
import {
  ERR, EVENTS, METHODS, PROTOCOL_VERSION, ClusterError, hmac, secureEqual,
  openEnvelope, sealEnvelope, ReplayGuard, MAX_FRAME_BYTES, MAX_INLINE_MEDIA_BYTES,
} from './cluster_protocol.js';
import { PATCH_FIELDS, pickSync, settingsFingerprint } from './cluster_fields.js';

/** دوال sock التي يُسمح للرئيسي باستدعائها عن بُعد على هذا العامل. */
const REMOTE_SOCK_METHODS = new Set([
  'sendMessage', 'readMessages', 'sendPresenceUpdate', 'updateProfileName', 'updateProfileStatus',
  'updateProfilePicture', 'removeProfilePicture', 'fetchBlocklist', 'updateBlockStatus',
  'groupMetadata', 'groupParticipantsUpdate', 'groupSettingUpdate', 'groupUpdateSubject',
  'groupUpdateDescription', 'groupInviteCode', 'groupRevokeInvite', 'groupLeave', 'groupCreate',
  'profilePictureUrl', 'onWhatsApp', 'fetchStatus', 'newsletterMetadata', 'chatModify',
  'rejectCall', 'getDevices', 'downloadMediaMessage', 'presenceSubscribe', 'sendReceipt',
]);

const jsonReply = (res, status, value) => {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
};

function sealReply(secret, { id, nodeId, method, payload, error }) {
  const env = { v: PROTOCOL_VERSION, id, ts: Date.now(), type: 'res', method };
  env.result = payload === undefined ? null : payload;
  if (error) env.error = error;
  env.sig = hmac(secret, JSON.stringify(env));
  return env;
}

export class WorkerService {
  constructor(manager, { onSessionEvent, nodeId, port, host } = {}) {
    this.manager = manager;
    this.onSessionEvent = onSessionEvent || (() => {});
    this.secret = String(config.clusterSecret || '');
    this.nodeId = String(nodeId || config.nodeId);
    this.port = Number(port || config.clusterPort);
    this.host = String(host || config.clusterHost);
    this.startedAt = Date.now();
    this.http = null;
    this.wss = null;
    this.clients = new Set();     // { ws, guard, masterId, alive }
    this.fingerprints = new Map(); // sessionId -> fingerprint
    this.diffTimer = null;
    this.heartbeatTimer = null;
    this.stats = { requests: 0, errors: 0, pairs: 0, patches: 0, features: 0, sockCalls: 0, rejects: 0, eventsSent: 0 };
    this.started = false;
  }

  /* ═══════════════ التشغيل ═══════════════ */

  async start() {
    if (this.started) return this;
    if (!this.secret || this.secret.length < 32) {
      throw new Error('CLUSTER_SECRET مطلوب بطول 32 حرفاً على الأقل لتشغيل خدمة العامل');
    }
    this.http = http.createServer((req, res) => this.#onHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
    this.http.on('upgrade', (req, socket, head) => this.#onUpgrade(req, socket, head));
    this.wss.on('connection', (ws, req) => this.#onSocket(ws, req));

    await new Promise((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(this.port, this.host, () => {
        this.http.off('error', reject);
        resolve();
      });
    });

    this.#seedFingerprints();
    this.diffTimer = setInterval(() => this.#diffLoop(), Math.max(1000, config.clusterSyncMs));
    this.diffTimer.unref?.();
    this.heartbeatTimer = setInterval(() => this.#pingClients(), Math.max(5000, config.clusterHeartbeatMs));
    this.heartbeatTimer.unref?.();
    this.started = true;
    logger.info('cluster', `Worker ${this.nodeId}: WS على ${this.host}:${this.port}/internal/cluster/ws`);
    return this;
  }

  async stop() {
    clearInterval(this.diffTimer);
    clearInterval(this.heartbeatTimer);
    this.diffTimer = null;
    this.heartbeatTimer = null;
    for (const c of this.clients) {
      try { c.ws.close(1001, 'worker shutdown'); } catch { /* ignore */ }
    }
    this.clients.clear();
    await new Promise((resolve) => { try { this.wss?.close(() => resolve()); } catch { resolve(); } });
    await new Promise((resolve) => { try { this.http?.close(() => resolve()); } catch { resolve(); } });
    this.started = false;
  }

  status() {
    return {
      ok: true, nodeId: this.nodeId, role: 'worker', protocol: PROTOCOL_VERSION,
      sessions: this.#localRecords().length, maxSessions: this.manager.maxTotal,
      masters: this.clients.size, uptimeMs: Date.now() - this.startedAt,
      stats: { ...this.stats }, at: Date.now(),
    };
  }

  /* ═══════════════ HTTP (قراءة فقط) ═══════════════ */

  #onHttp(req, res) {
    const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!secureEqual(auth, this.secret)) return jsonReply(res, 401, { ok: false, error: 'غير مصرّح' });
    const url = new URL(req.url || '/', 'http://worker.local');
    if (req.method === 'GET' && (url.pathname === '/internal/cluster/health' || url.pathname === '/health')) {
      return jsonReply(res, 200, this.status());
    }
    if (req.method === 'GET' && url.pathname === '/internal/cluster/snapshot') {
      return jsonReply(res, 200, {
        ok: true, nodeId: this.nodeId, at: Date.now(), maxSessions: this.manager.maxTotal,
        sessions: this.#localRecords().map((rec) => pickSync(rec)),
      });
    }
    if (url.pathname.startsWith('/internal/cluster/session')) {
      return jsonReply(res, 426, {
        ok: false,
        error: 'تعديل الجلسات يجري عبر قناة WebSocket الموقّعة فقط (تتطلب تحديث الرئيسي إلى نفس الإصدار)',
      });
    }
    return jsonReply(res, 404, { ok: false, error: 'المسار غير موجود' });
  }

  #onUpgrade(req, socket, head) {
    const url = new URL(req.url || '/', 'http://worker.local');
    if (url.pathname !== '/internal/cluster/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!secureEqual(auth, this.secret)) {
      logger.warn('cluster', 'مصافحة مرفوضة: سر الكلاستر غير مطابق');
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
  }

  /* ═══════════════ القناة ═══════════════ */

  #onSocket(ws, req) {
    const client = {
      ws,
      guard: new ReplayGuard(),
      masterId: String(req.headers['x-cluster-node'] || 'master'),
      alive: true,
      since: Date.now(),
    };
    this.clients.add(client);
    logger.info('cluster', `قناة داخلية من ${client.masterId} (${this.clients.size} مفوَّض)`);

    ws.on('pong', () => { client.alive = true; });

    ws.on('message', (data) => {
      try {
        this.#onEnvelope(client, data);
      } catch (e) {
        this.stats.errors += 1;
        logger.warn('cluster', `خطأ في معالجة رسالة: ${e.message}`);
      }
    });

    ws.on('close', () => {
      this.clients.delete(client);
      logger.info('cluster', `انقطعت قناة ${client.masterId} (${this.clients.size} متبقٍ)`);
    });

    ws.on('error', (e) => {
      this.stats.errors += 1;
      logger.warn('cluster', `خطأ قناة ${client.masterId}: ${e.message}`);
    });

    // ترحيب فوري بلقطة كاملة (حتى لا ينتظر الرئيسي أول diff)
    this.#emitTo(client, EVENTS.SNAPSHOT, {
      nodeId: this.nodeId, maxSessions: this.manager.maxTotal,
      sessions: this.#localRecords().map((rec) => pickSync(rec)),
    });
  }

  #onEnvelope(client, data) {
    const text = typeof data === 'string' ? data : data.toString('utf8');
    const opened = openEnvelope(this.secret, text, { skewMs: config.clusterClockSkewMs, seen: client.guard });
    if (!opened.ok) {
      this.stats.rejects += 1;
      logger.warn('cluster', `رسالة مرفوضة من ${client.masterId}: ${opened.code} — ${opened.message}`);
      // لا نغلق القناة: قد تكون رسالة قديمة/مكررة فقط.
      return;
    }
    const env = opened.envelope;
    if (env.type !== 'req') return;
    this.stats.requests += 1;
    this.#dispatch(client, env);
  }

  async #dispatch(client, env) {
    const { method, id, payload } = env;
    try {
      const data = await this.#handle(method, payload || {}, client);
      this.#sendResponse(client, { id, method, payload: data });
    } catch (e) {
      this.stats.errors += 1;
      const code = e instanceof ClusterError ? e.code : ERR.INTERNAL;
      if (code !== ERR.NO_SESSION) logger.warn('cluster', `${method}: ${e.message}`);
      this.#sendResponse(client, { id, method, error: { code, message: e.message || 'خطأ داخلي' } });
    }
  }

  #sendResponse(client, { id, method, payload, error }) {
    const env = sealReply(this.secret, { id, nodeId: this.nodeId, method, payload, error });
    try { client.ws.send(JSON.stringify(env)); } catch { /* ignore */ }
  }

  #emitTo(client, method, data) {
    if (!client || client.ws.readyState !== 1) return false;
    try {
      client.ws.send(JSON.stringify(sealEnvelope(this.secret, { nodeId: this.nodeId, type: 'evt', method, payload: data })));
      this.stats.eventsSent += 1;
      return true;
    } catch { return false; }
  }

  broadcast(method, data) {
    let sent = 0;
    for (const client of this.clients) if (this.#emitTo(client, method, data)) sent += 1;
    return sent;
  }

  #pingClients() {
    for (const client of this.clients) {
      if (!client.alive) {
        try { client.ws.terminate(); } catch { /* ignore */ }
        this.clients.delete(client);
        continue;
      }
      client.alive = false;
      try { client.ws.ping(); } catch { /* ignore */ }
    }
  }

  /* ═══════════════ تنفيذ الطلبات ═══════════════ */

  async #handle(method, params, client) {
    switch (method) {
      case METHODS.HELLO:
        return {
          ok: true, nodeId: this.nodeId, role: 'worker', protocol: PROTOCOL_VERSION,
          sessionCount: this.#localRecords().length, maxSessions: this.manager.maxTotal,
          version: config.version, at: Date.now(), capabilities: [...REMOTE_SOCK_METHODS].slice(0, 40),
        };
      case METHODS.PING:
        return { at: Date.now(), sessionCount: this.#localRecords().length, maxSessions: this.manager.maxTotal, role: 'worker' };
      case METHODS.SNAPSHOT:
        return {
          nodeId: this.nodeId, maxSessions: this.manager.maxTotal, at: Date.now(),
          sessions: this.#localRecords().map((rec) => pickSync(rec)),
        };
      case METHODS.PAIR:
        return this.#pair(params);
      case METHODS.SESSION_ACTION:
        return this.#action(params);
      case METHODS.SESSION_PATCH:
        return this.#patch(params);
      case METHODS.SESSION_FEATURE:
        return this.#feature(params);
      case METHODS.SESSION_GET:
        return this.#getSession(params);
      case METHODS.DEV_STATUS_PUBLISH:
        return this.#setStatusPublish(params);
      case METHODS.SOCK_CALL:
        return this.#sockCall(params);
      case METHODS.DRAIN:
        return { ok: true, nodeId: this.nodeId, at: Date.now() };
      default:
        throw new ClusterError(ERR.UNKNOWN_METHOD, `طلب غير مدعوم على العامل: ${method}`);
    }
  }

  #localRecords() {
    return db.allSessions().filter((s) => !s.nodeId || s.nodeId === this.nodeId);
  }

  async #setStatusPublish(params) {
    if (typeof params.enabled !== 'boolean') throw new ClusterError(ERR.BAD_ENVELOPE, 'enabled يجب أن يكون true أو false');
    const state = db.get();
    state.dev ||= {};
    const { applyMasterAutoStatusPublish } = await import('./wa_link-bootstrap.js');
    applyMasterAutoStatusPublish(params.enabled);
    const sessions = this.#localRecords();
    for (const rec of sessions) {
      rec.features ||= {};
      rec.features.link_auto_status = params.enabled;
    }
    await db.flush({ strict: true });
    logger.info('cluster', `نشر الحالات العام ${params.enabled ? 'مفعّل' : 'متوقف'} من الرئيسي`);
    return { ok: true, enabled: state.dev.statusAutoPublish, sessions: sessions.length, records: sessions.map((rec) => pickSync(rec)), nodeId: this.nodeId };
  }

  #locate(id) {
    const rec = db.get().sessions[id];
    if (!rec) throw new ClusterError(ERR.NO_SESSION, `الجلسة ${id} غير موجودة على العامل ${this.nodeId}`);
    if (rec.nodeId && rec.nodeId !== this.nodeId) {
      throw new ClusterError(ERR.NO_SESSION, `الجلسة ${id} لا تخص هذا العامل (${rec.nodeId})`);
    }
    return rec;
  }

  async #pair(params) {
    const owner = String(params.owner || '');
    const phone = String(params.phone || '').replace(/\D/g, '');
    if (!owner) throw new ClusterError(ERR.BAD_ENVELOPE, 'owner مطلوب');
    if (!/^[1-9]\d{7,14}$/.test(phone)) throw new ClusterError(ERR.BAD_ENVELOPE, 'رقم غير صالح');
    if (this.#localRecords().length >= this.manager.maxTotal) {
      throw new ClusterError(ERR.FULL, 'هذا الـ Worker بلغ الحد الأقصى للجلسات');
    }
    if (db.allSessions().some((s) => s.phone === phone)) {
      throw new ClusterError(ERR.DUPLICATE, 'الرقم مسجل بالفعل؛ احذف جلسته القديمة أولاً');
    }
    const result = await this.manager.pair({
      owner,
      phone,
      name: params.name,
      pendingPasswordNotify: params.pendingPasswordNotify,
    });
    const rec = db.get().sessions[result.id];
    if (!rec) throw new ClusterError(ERR.INTERNAL, 'لم يتم حفظ سجل الجلسة على العامل');
    rec.nodeId = this.nodeId;
    const profile = params.profile && typeof params.profile === 'object' ? params.profile : {};
    for (const key of PATCH_FIELDS) {
      if (key === 'features' || profile[key] === undefined) continue;
      rec[key] = profile[key];
    }
    if (profile.features && typeof profile.features === 'object') {
      rec.features = { ...(rec.features || {}), ...profile.features };
    }
    if (result.code) rec.pendingPasswordNotify = rec.pendingPasswordNotify || params.pendingPasswordNotify || null;
    db.save(100);
    this.stats.pairs += 1;
    const session = pickSync(rec);
    this.#publish(session, { reason: 'pair' });
    return { ...result, nodeId: this.nodeId, session };
  }

  async #action(params) {
    const id = String(params.id || '');
    const rec = this.#locate(id);
    const action = String(params.action || '');
    if (action === 'disconnect') await this.manager.disconnect(id, { remove: !!params.remove });
    else if (action === 'reconnect') await this.manager.reconnect(id);
    else throw new ClusterError(ERR.UNKNOWN_METHOD, `إجراء غير مدعوم: ${action}`);
    const after = db.get().sessions[id] || null;
    if (params.remove || !after) {
      this.broadcast(EVENTS.SESSION_REMOVED, { nodeId: this.nodeId, id });
      this.fingerprints.delete(id);
      return { ok: true, removed: true, id };
    }
    this.#publish(pickSync(after), { reason: `action:${action}` });
    return { ok: true, session: pickSync(after) };
  }

  /** يطبّق تعديلاً جزئياً على العامل ويؤكّد النتيجة النهائية للرئيسي. */
  async #patch(params) {
    const id = String(params.id || params.sessionId || '');
    const rec = this.#locate(id);
    const patch = params.patch && typeof params.patch === 'object' ? params.patch : {};
    const rt = this.manager.get(id) || null;
    const appliedKeys = [];

    for (const key of PATCH_FIELDS) {
      if (!Object.hasOwn(patch, key)) continue;
      if (key === 'features') continue; // تُعالَج عبر applyFeature أدناه
      // الحقول الكائنية (reactEmojis/autoReplies/guardAllow/badwords) تُنسخ كما هي
      rec[key] = Array.isArray(patch[key]) ? [...patch[key]] : (patch[key] && typeof patch[key] === 'object' ? { ...patch[key] } : patch[key]);
      appliedKeys.push(key);
    }
    if (patch.features && typeof patch.features === 'object') {
      const { applyFeature } = await import('./wa_features.js');
      const keys = new Set([...Object.keys(rec.features || {}), ...Object.keys(patch.features)]);
      for (const key of keys) {
        const value = !!patch.features[key];
        const was = !!rec.features?.[key];
        if (was !== value) {
          await applyFeature(rec, key, value, rt);
          this.stats.features += 1;
        }
      }
      appliedKeys.push('features');
    }
    if (rt) rt.rec = rec;
    rec.rev = Number(rec.rev || 0) + 1;
    rec.updatedAt = Date.now();
    db.save(120);
    this.stats.patches += 1;

    const session = pickSync(rec);
    this.#publish(session, { reason: 'patch', keys: appliedKeys });
    return { ok: true, nodeId: this.nodeId, session, applied: appliedKeys };
  }

  /** مفتاح ميزة واحد (المسار الأسرع من أزرار التليجرام والموقع). */
  async #feature(params) {
    const id = String(params.id || params.sessionId || '');
    const key = String(params.key || '');
    if (!key) throw new ClusterError(ERR.BAD_ENVELOPE, 'key مطلوب');
    const rec = this.#locate(id);
    const rt = this.manager.get(id) || null;
    const { applyFeature } = await import('./wa_features.js');
    const result = await applyFeature(rec, key, !!params.value, rt);
    if (!result?.ok) throw new ClusterError(ERR.INTERNAL, result?.error || 'تعذر تطبيق الخيار');
    if (rt) rt.rec = rec;
    rec.rev = Number(rec.rev || 0) + 1;
    rec.updatedAt = Date.now();
    db.save(150);
    this.stats.features += 1;
    const session = pickSync(rec);
    this.#publish(session, { reason: 'feature', key });
    return { ok: true, nodeId: this.nodeId, key, value: !!params.value, session };
  }

  #getSession(params) {
    const rec = this.#locate(String(params.id || ''));
    const rt = this.manager.get(rec.id);
    return { ok: true, nodeId: this.nodeId, session: pickSync(rec), live: !!rt, status: rt?.status || rec.status };
  }

  /** تنفيذ دالة على sock الحقيقي بالوكالة عن الرئيسي (يرسل رسالة، يقرأ مجموعة…). */
  async #sockCall(params) {
    const id = String(params.id || '');
    const fn = String(params.fn || '');
    if (!REMOTE_SOCK_METHODS.has(fn)) throw new ClusterError(ERR.UNKNOWN_METHOD, `دالة غير مسموحة عن بُعد: ${fn}`);
    const rec = this.#locate(id);
    const rt = this.manager.get(id);
    if (!rt?.sock) throw new ClusterError(ERR.NO_SESSION, 'الجلسة غير متصلة على العامل حالياً');
    const args = Array.isArray(params.args) ? params.args : [];
    // سقف الوسائط المارّة بين العُقد (حماية الذاكرة على الطرفين)
    if (fn === 'sendMessage') {
      const payload = args[1] || {};
      const probe = JSON.stringify(payload, (k, v) => (typeof v === 'string' ? v.slice(0, 64) : v));
      if (probe.length > MAX_INLINE_MEDIA_BYTES) throw new ClusterError(ERR.BAD_ENVELOPE, 'الحمولة أكبر من المسموح');
    }
    this.stats.sockCalls += 1;
    try {
      if (fn === 'downloadMediaMessage') {
        const buf = await rt.sock.downloadMediaMessage(args[0], ...args.slice(1));
        return { ok: true, nodeId: this.nodeId, result: Buffer.isBuffer(buf) ? buf : Buffer.from(buf) };
      }
      const result = await rt.sock[fn](...args);
      return { ok: true, nodeId: this.nodeId, result: result === undefined ? null : result };
    } catch (e) {
      throw new ClusterError(ERR.INTERNAL, `${fn} على العامل ${this.nodeId}: ${e.message}`);
    }
  }

  /* ═══════════════ بثّ التغييرات (فوري + احتياطي) ═══════════════ */

  #publish(session, extra = {}) {
    if (!session?.id) return;
    this.fingerprints.set(session.id, settingsFingerprint(session));
    this.broadcast(EVENTS.SESSION_UPDATE, { nodeId: this.nodeId, session, at: Date.now(), ...extra });
    try { this.onSessionEvent({ type: 'update', session, ...extra }); } catch { /* معزول */ }
  }

  /** ينشر جلسة محددة الآن (يُستدعى من أحداث اتصال واتساب). */
  publishNow(id, extra = {}) {
    const rec = db.get().sessions[id];
    if (!rec || (rec.nodeId && rec.nodeId !== this.nodeId)) return;
    this.#publish(pickSync(rec), { reason: 'live', ...extra });
  }

  publishRemoved(id) {
    this.fingerprints.delete(id);
    this.broadcast(EVENTS.SESSION_REMOVED, { nodeId: this.nodeId, id });
  }

  #seedFingerprints() {
    for (const rec of this.#localRecords()) this.fingerprints.set(rec.id, settingsFingerprint(rec));
  }

  /** حلقة الفرق: تلتقط أي تغيير لم يُعلَن صريحاً (إحصاءات، حالة، اقتران خارجي). */
  #diffLoop() {
    try {
      const live = new Set();
      for (const rec of this.#localRecords()) {
        live.add(rec.id);
        const fp = settingsFingerprint(rec);
        if (this.fingerprints.get(rec.id) === fp) continue;
        this.fingerprints.set(rec.id, fp);
        this.broadcast(EVENTS.SESSION_UPDATE, {
          nodeId: this.nodeId, session: pickSync(rec), at: Date.now(), reason: 'diff',
        });
      }
      for (const id of [...this.fingerprints.keys()]) {
        if (live.has(id)) continue;
        this.fingerprints.delete(id);
        this.broadcast(EVENTS.SESSION_REMOVED, { nodeId: this.nodeId, id });
      }
    } catch (e) {
      logger.warn('cluster', `diff: ${e.message}`);
    }
  }
}

export async function startWorkerService(manager, opts = {}) {
  if (config.nodeType !== 'worker') return null;
  const service = new WorkerService(manager, opts);
  await service.start();
  return service;
}

export default startWorkerService;
