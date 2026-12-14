// cluster/federation.js — الرئيسي (Master): توجيه كل أمر إلى السيرفر الذي يحمل الرقم
// ─────────────────────────────────────────────────────────────────────────────
// المبدأ: الجلسة المحلية تُدار محلياً بلا أي وسيط (نفس سرعة النسخة القديمة تماماً)،
// والجلسة البعيدة تُدار عبر قناة WebSocket موقّعة مع العامل المالك لها، مع واجهة
// مطابقة تماماً للجلسة المحلية (rt.rec / rt.status / rt.sock.sendMessage …)،
// لذلك كل أزرار التليجرام والموقع تعمل على رقم السيرفر الفرعي بلا تعديل في منطقها.
//
// طبقات التوجيه:
//   localManager      ← الجلسات على هذا السيرفر
//   NodeLink          ← قناة لكل عامل (transport.js)
//   remoteShadow      ← آخر حالة معروفة لكل جلسة بعيدة (لمنع التذبذب والتكرار)
//   SessionRouter     ← get(id)/all()/count() تعرف مكان الجلسة وتوجّه الطلب
// ─────────────────────────────────────────────────────────────────────────────
import { config } from './config.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';
import { ERR, METHODS, EVENTS, ClusterError, isClusterError } from './cluster_protocol.js';
import { NodeLink } from './cluster_transport.js';
import { PATCH_FIELDS, pickSync } from './cluster_fields.js';

/** حقول تُراقَب لتوليد patch تلقائي عند تغييرها على الرئيسي. */
const DIFF_FIELDS = [...PATCH_FIELDS, 'name'];

const clone = (v) => {
  if (v === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** واجهة sock بعيدة: كل دالة مسموحة تُنفَّذ على العامل المالك للجلسة. */
function remoteSock(manager, rec) {
  const allowed = new Set([
    'sendMessage', 'readMessages', 'sendPresenceUpdate', 'updateProfileName', 'updateProfileStatus',
    'updateProfilePicture', 'removeProfilePicture', 'fetchBlocklist', 'updateBlockStatus',
    'groupMetadata', 'groupParticipantsUpdate', 'groupSettingUpdate', 'groupUpdateSubject',
    'groupUpdateDescription', 'groupInviteCode', 'groupRevokeInvite', 'groupLeave', 'groupCreate',
    'profilePictureUrl', 'onWhatsApp', 'fetchStatus', 'newsletterMetadata', 'chatModify',
    'rejectCall', 'getDevices', 'downloadMediaMessage', 'presenceSubscribe', 'sendReceipt',
    'updateMediaMessage',
  ]);
  const base = {
    store: { contacts: {}, chats: {}, messages: {} },
    user: rec?.jid ? { id: rec.jid } : null,
    remote: true,
    nodeId: rec?.nodeId || '',
    async sendMessage(...args) {
      const data = await manager.sockCall(rec.id, 'sendMessage', args);
      return data;
    },
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      if (!allowed.has(prop)) return undefined;
      return async (...args) => manager.sockCall(rec.id, prop, args);
    },
    has(target, prop) {
      return prop in target || (typeof prop === 'string' && allowed.has(prop));
    },
  });
}

/** rt وهمي لجلسة بعيدة — نفس شكل rt المحلي حتى تعمل كل الواجهات بلا تعديل. */
function remoteRuntime(manager, rec) {
  const shadow = db.get().sessions[rec.id] ? db.get().sessions[rec.id] : rec;
  return {
    id: rec.id,
    owner: shadow.owner,
    rec: shadow,
    status: shadow.status,
    remote: true,
    nodeId: shadow.nodeId,
    stopped: false,
    sock: remoteSock(manager, shadow),
    msgCache: new Map(),
    nameCache: new Map(),
    outgoing: new Set(),
    queued: 0,
    async _placeholder() { return null; },
  };
}

export class FederatedSessionManager {
  constructor(localManager) {
    this.local = localManager;
    this.links = new Map();          // workerId -> NodeLink
    this.workerState = new Map();    // workerId -> لقطة حالة (تستخدمها لوحة الويب)
    this.remoteShadow = new Map();   // sessionId -> آخر حالة معروفة من العامل
    this.pushing = new Map();        // sessionId -> Promise (منع تزاحم الدفع)
    this.pairChain = Promise.resolve();
    this.syncTimer = null;
    this.started = false;
    this.lastErrors = [];

    for (const node of config.workerNodes) {
      const link = new NodeLink(node, {
        secret: config.clusterSecret,
        masterId: config.nodeId,
        timeoutMs: config.clusterRequestTimeoutMs,
        heartbeatMs: config.clusterHeartbeatMs,
        skewMs: config.clusterClockSkewMs,
        reconnectMaxMs: config.clusterReconnectMaxMs,
      });
      link.on('ready', (status) => {
        this.#applyLinkStatus(status);
        void this.syncStatusPublishWorker(node.id).catch((e) => this.#noteError(`${node.id}: مزامنة نشر الحالات: ${e.message}`));
      });
      link.on('down', (info) => {
        this.#applyLinkStatus({ ...link.status(), alive: false });
        logger.warn('cluster', `انقطاع ${info.id} (${info.code}) — الجلسات البعيدة ستبقى ظاهرة كغير متصلة`);
      });
      link.on('error-link', (e) => this.#noteError(`${node.id}: ${e.message}`));
      link.on('event', ({ method, data }) => this.#onWorkerEvent(node.id, method, data));
      link.on('rejected', (info) => this.#noteError(`${node.id}: رسالة مرفوضة ${info.code}`));
      this.links.set(node.id, link);
      this.workerState.set(node.id, {
        id: node.id, label: node.label || node.id, url: node.url,
        alive: false, sessionCount: 0, maxSessions: config.maxTotalSessions,
        lastSeen: 0, rtt: 0, state: 'idle', version: '', reconnects: 0,
      });
    }
  }

  /* ═══════════════ الحدود المشتركة ═══════════════ */
  get maxPerUser() { return this.local.maxPerUser; }
  set maxPerUser(value) { this.local.maxPerUser = value; }
  get maxTotal() { return this.local.maxTotal; }
  set maxTotal(value) { this.local.maxTotal = value; }
  get workerCount() { return this.links.size; }

  #noteError(text) {
    this.lastErrors.unshift({ t: Date.now(), text: String(text).slice(0, 300) });
    if (this.lastErrors.length > 40) this.lastErrors.length = 40;
  }

  #applyLinkStatus(status) {
    const current = this.workerState.get(status.id) || { id: status.id };
    this.workerState.set(status.id, {
      ...current,
      ...status,
      alive: !!status.alive,
      lastSeen: status.lastSeen || current.lastSeen || 0,
    });
  }

  /* ═══════════════ التشغيل ═══════════════ */

  /** يفتح القنوات ويبدأ حلقة المزامنة (يُستدعى مرة عند الإقلاع). */
  async start() {
    if (this.started) return this;
    this.started = true;
    if (config.workerNodes.length && !config.clusterSecret) {
      throw new Error('CLUSTER_SECRET مطلوب عندما يكون WORKER_NODES مضبوطاً');
    }
    if (!config.workerNodes.length) {
      logger.info('cluster', 'لا يوجد WORKER_NODES — الرئيسي يعمل بجلسات محلية فقط');
      return this;
    }
    await Promise.allSettled([...this.links.values()].map((link) => link.connect()));
    this.startSync();
    const ok = this.aliveWorkers().length;
    logger.info('cluster', `الكلاستر: ${ok}/${this.links.size} عامل متصل`);
    return this;
  }

  startSync() {
    if (this.syncTimer) return;
    this.syncTimer = setInterval(() => {
      void this.sync().catch((e) => logger.warn('cluster', `sync: ${e.message}`));
      void this.flushPendingPatches().catch(() => {});
    }, Math.max(800, config.clusterSyncMs));
    this.syncTimer.unref?.();
  }

  async shutdown() {
    clearInterval(this.syncTimer);
    this.syncTimer = null;
    for (const link of this.links.values()) link.close();
    this.links.clear();
    await this.local.shutdown();
  }

  /* ═══════════════ أوصاف الحالة ═══════════════ */

  aliveWorkers() { return [...this.workerState.values()].filter((w) => w.alive); }

  workerReport() {
    const rows = [...this.workerState.values()].map((w) => {
      const icon = w.alive ? '🟢' : '🔴';
      const load = `${w.sessionCount || 0}/${w.maxSessions || config.maxTotalSessions}`;
      const rtt = w.rtt ? ` • ${w.rtt}ms` : '';
      return `${icon} ${w.id}: ${load}${rtt}${w.alive ? '' : ` (${w.state || 'offline'})`}`;
    });
    return rows.length ? rows.join('\n') : '— لا Workers مضبوطة —';
  }

  indexReport() {
    const remote = db.allSessions().filter((r) => r.nodeId && r.nodeId !== config.nodeId);
    return [
      this.local.indexReport(),
      `📡 الجلسات البعيدة: ${remote.length}`,
      `🛰️ Workers متاحة: ${this.aliveWorkers().length}/${this.workerState.size}`,
      this.workerReport(),
    ].join('\n');
  }

  /* ═══════════════ البحث والتوجيه ═══════════════ */

  get(id) {
    const local = this.local.get(id);
    if (local) return local;
    const rec = db.get().sessions[id];
    if (!rec) return null;
    if (!rec.nodeId || rec.nodeId === config.nodeId) return null;
    return remoteRuntime(this, rec);
  }

  all() {
    const locals = this.local.all();
    const remotes = Object.values(db.get().sessions)
      .filter((r) => r.nodeId && r.nodeId !== config.nodeId)
      .map((rec) => remoteRuntime(this, rec));
    return [...locals, ...remotes];
  }

  count() { return this.all().length; }
  countOf(owner) { return db.sessionsOf(owner).length; }

  /** مكان الجلسة: local | workerId | unknown */
  locate(id) {
    const rec = db.get().sessions[id];
    if (!rec) return { where: 'unknown', id };
    const nodeId = rec.nodeId || config.nodeId;
    if (nodeId === config.nodeId) return { where: 'local', id, rec };
    return { where: nodeId, id, rec, link: this.links.get(nodeId) || null };
  }

  linkOf(id) {
    const info = this.locate(id);
    if (info.where === 'local' || info.where === 'unknown') return null;
    const link = info.link;
    if (!link) throw new ClusterError(ERR.INTERNAL, `العامل ${info.where} غير مضبوط في WORKER_NODES`);
    return link;
  }

  async restoreAll() { return this.local.restoreAll(); }

  /* ═══════════════ الاقتران (محلي أولاً ثم Workers) ═══════════════ */

  async pair(args) {
    const run = async () => {
      const owner = String(args.owner);
      const phone = String(args.phone || '').replace(/\D/g, '');
      if (db.sessionsOf(owner).length >= this.maxPerUser) {
        throw new Error(`وصلت إلى الحد الأقصى لأرقامك (${this.maxPerUser})`);
      }
      if (db.allSessions().some((s) => s.phone === phone)) {
        throw new Error('الرقم مسجل بالفعل؛ احذف جلسته القديمة أولاً');
      }
      const localCount = db.allSessions().filter((s) => !s.nodeId || s.nodeId === config.nodeId).length;
      if (localCount < this.maxTotal) {
        const result = await this.local.pair(args);
        const rec = db.get().sessions[result.id];
        if (rec) rec.nodeId = config.nodeId;
        db.save(100);
        return result;
      }
      const order = [...this.links.values()].sort((a, b) => {
        const wa = this.workerState.get(a.id) || {};
        const wb = this.workerState.get(b.id) || {};
        const freeA = (wa.maxSessions || config.maxTotalSessions) - (wa.sessionCount || 0);
        const freeB = (wb.maxSessions || config.maxTotalSessions) - (wb.sessionCount || 0);
        return freeB - freeA;
      });
      let lastError = new Error('لا توجد سعة متاحة في السيرفر الرئيسي أو Workers');
      for (const link of order) {
        try {
          const user = db.user(owner);
          const profile = Object.fromEntries(
            ['emoji', 'emojiMode', 'autoView', 'autoReact', 'autoReply', 'replyText', 'prefix', 'ghost', 'antidelete', 'antiViewOnce', 'welcome', 'goodbye']
              .map((key) => [key, user[key]]),
          );
          const data = await link.call(METHODS.PAIR, { ...args, owner, phone, profile }, { timeoutMs: 45000 });
          if (data?.session) {
            db.get().sessions[data.session.id] = { ...data.session, nodeId: link.id };
            this.remoteShadow.set(data.session.id, this.#baselineOf(data.session));
            const ws = this.workerState.get(link.id);
            if (ws) { ws.sessionCount = Number(ws.sessionCount || 0) + 1; ws.lastSeen = Date.now(); }
          }
          db.save(100);
          return { id: data.id, code: data.code, expireAt: data.expireAt, nodeId: link.id };
        } catch (e) {
          lastError = e;
          if (isClusterError(e) && e.code === ERR.FULL) continue; // امتلاء عامل لا يوقف التالي
          if (!isClusterError(e) || e.code === ERR.INTERNAL) continue; // عطل اتصال: جرّب التالي
          // تكرار الرقم على عامل آخر: خطأ نهائي
          if (e.code === ERR.DUPLICATE) throw new Error(e.message);
          continue;
        }
      }
      throw new Error(`تعذر إنشاء الجلسة على السيرفر الرئيسي أو أي Worker: ${lastError.message}`);
    };
    const result = this.pairChain.then(run, run);
    this.pairChain = result.then(() => undefined, () => undefined);
    return result;
  }

  #baselineOf(rec) {
    const base = {};
    for (const key of DIFF_FIELDS) base[key] = clone(rec?.[key]);
    return base;
  }

  /* ═══════════════ أوامر الجلسة (توجيه شفّاف) ═══════════════ */

  async disconnect(id, options = {}) {
    const info = this.locate(id);
    if (info.where === 'local') return this.local.disconnect(id, options);
    if (info.where === 'unknown') return false;
    const link = this.linkOf(id);
    await link.call(METHODS.SESSION_ACTION, { id, action: 'disconnect', remove: !!options.remove }, { timeoutMs: 20000 });
    if (options.remove) {
      db.removeSession(id);
      this.remoteShadow.delete(id);
      db.save(100);
    }
    return true;
  }

  async reconnect(id) {
    const info = this.locate(id);
    if (info.where === 'local') return this.local.reconnect(id);
    if (info.where === 'unknown') return false;
    const link = this.linkOf(id);
    await link.call(METHODS.SESSION_ACTION, { id, action: 'reconnect' }, { timeoutMs: 20000 });
    return true;
  }

  /** تعديل جزئي فوري على العامل + تأكيد الحالة النهائية على الرئيسي. */
  async patchRemote(id, patch) {
    const info = this.locate(id);
    if (info.where === 'local' || info.where === 'unknown') return false;
    const link = this.linkOf(id);
    const data = await link.call(METHODS.SESSION_PATCH, { id, patch }, { timeoutMs: 15000 });
    this.#absorbRemote(data?.session, link.id);
    return true;
  }

  async setRemoteFeature(id, key, value) {
    const info = this.locate(id);
    if (info.where !== 'local' && info.where !== 'unknown') {
      const link = this.linkOf(id);
      const data = await link.call(METHODS.SESSION_FEATURE, { id, key, value: !!value }, { timeoutMs: 15000 });
      this.#absorbRemote(data?.session, link.id);
      return { ok: true, key, value: !!value, remote: true, nodeId: link.id };
    }
    return { ok: false, error: 'الجلسة ليست بعيدة' };
  }

  /** مزامنة مفتاح النشر العام على عامل محدد؛ تستخدم أيضاً عند إعادة الاتصال. */
  async syncStatusPublishWorker(workerId, value = db.get()?.dev?.statusAutoPublish !== false) {
    const link = this.links.get(String(workerId));
    if (!link) throw new ClusterError(ERR.INTERNAL, `العامل ${workerId} غير مضبوط في WORKER_NODES`);
    const data = await link.call(METHODS.DEV_STATUS_PUBLISH, { enabled: !!value }, { timeoutMs: 10000 });
    for (const session of data?.records || []) this.#absorbRemote(session, String(workerId));
    return { workerId: String(workerId), enabled: !!data?.enabled, sessions: Number(data?.sessions || 0) };
  }

  /** تطبيق مفتاح المطور على كل Worker، حتى لو لم تكن عليه جلسات حالياً. */
  async syncStatusPublishAcrossWorkers(value) {
    const workers = [...this.links.keys()];
    const results = await Promise.allSettled(workers.map((id) => this.syncStatusPublishWorker(id, value)));
    const synced = results.filter((r) => r.status === 'fulfilled');
    const failed = results.map((r, i) => r.status === 'rejected' ? { workerId: workers[i], error: String(r.reason?.message || r.reason).slice(0, 180) } : null).filter(Boolean);
    return { enabled: !!value, total: workers.length, synced: synced.length, sessions: synced.reduce((n, r) => n + r.value.sessions, 0), failed };
  }

  /** تنفيذ دالة sock على العامل المالك (يرسل رسالة، يقرأ مجموعة…). */
  async sockCall(id, fn, args = []) {
    const info = this.locate(id);
    if (info.where === 'local') throw new ClusterError(ERR.NO_SESSION, 'الجلسة محلية — استخدم rt.sock مباشرة');
    if (info.where === 'unknown') throw new ClusterError(ERR.NO_SESSION, `الجلسة ${id} غير موجودة`);
    const link = this.linkOf(id);
    const data = await link.call(METHODS.SOCK_CALL, { id, fn, args }, { timeoutMs: Math.max(15000, config.clusterRequestTimeoutMs) });
    return data?.result ?? null;
  }

  /** طلب حالة جلسة لحظية من العامل (تحديث قسري). */
  async refreshSession(id) {
    const info = this.locate(id);
    if (info.where === 'local') {
      const rt = this.local.get(id);
      return { ok: true, local: true, session: db.get().sessions[id] || null, live: !!rt, status: rt?.status };
    }
    if (info.where === 'unknown') return { ok: false, error: 'الجلسة غير معروفة' };
    const link = this.linkOf(id);
    const data = await link.call(METHODS.SESSION_GET, { id }, { timeoutMs: 8000, idempotent: true });
    this.#absorbRemote(data?.session, link.id);
    return { ok: true, local: false, nodeId: link.id, ...data };
  }

  /* ═══════════════ استقبال أحداث العامل ═══════════════ */

  #absorbRemote(session, nodeId) {
    if (!session?.id) return;
    const current = db.get().sessions[session.id];
    const incoming = { ...pickSync(session), nodeId };
    const merged = { ...(current || {}), ...incoming };
    db.get().sessions[session.id] = merged;
    this.remoteShadow.set(session.id, this.#baselineOf(merged));
    return merged;
  }

  #onWorkerEvent(nodeId, method, data) {
    try {
      if (method === EVENTS.SESSION_UPDATE && data?.session) {
        // العامل هو المصدر النهائي للحقيقة لجلساته
        this.#absorbRemote(data.session, nodeId);
        db.save(180);
        const ws = this.workerState.get(nodeId);
        if (ws) { ws.lastSeen = Date.now(); ws.alive = true; }
        return;
      }
      if (method === EVENTS.SNAPSHOT && Array.isArray(data?.sessions)) {
        this.#applySnapshot(nodeId, data);
        return;
      }
      if (method === EVENTS.SESSION_REMOVED && data?.id) {
        const rec = db.get().sessions[data.id];
        if (rec && rec.nodeId === nodeId) {
          db.removeSession(data.id);
          this.remoteShadow.delete(data.id);
          db.save(150);
        }
        return;
      }
      if (method === EVENTS.PAIR_CODE && data?.id) {
        db.log({ type: 'pair-code', sid: data.id, nodeId });
        return;
      }
      if (method === EVENTS.LOG) {
        db.log({ type: 'worker-log', nodeId, txt: String(data?.message || '').slice(0, 200) });
      }
    } catch (e) {
      logger.warn('cluster', `حدث ${method}: ${e.message}`);
    }
  }

  /** لقطة كاملة من العامل: تُطبِّق الجلسات وتمسح ما لم يعد موجوداً عنده. */
  #applySnapshot(nodeId, snapshot) {
    const liveIds = new Set();
    for (const incoming of snapshot.sessions || []) {
      if (!incoming?.id) continue;
      liveIds.add(incoming.id);
      this.#absorbRemote(incoming, nodeId);
    }
    for (const [id, rec] of Object.entries(db.get().sessions)) {
      if (rec.nodeId === nodeId && !liveIds.has(id)) {
        db.removeSession(id);
        this.remoteShadow.delete(id);
      }
    }
    const ws = this.workerState.get(nodeId);
    if (ws) {
      ws.alive = true;
      ws.sessionCount = (snapshot.sessions || []).length;
      ws.maxSessions = Number(snapshot.maxSessions || ws.maxSessions || config.maxTotalSessions);
      ws.lastSeen = snapshot.at || Date.now();
    }
    db.save(250);
  }

  /* ═══════════════ حلقة المزامنة ═══════════════ */

  async sync() {
    await Promise.allSettled([...this.links.values()].map(async (link) => {
      if (link.state !== 'open') {
        const ws = this.workerState.get(link.id);
        if (ws) ws.alive = false;
        return;
      }
      try {
        const snapshot = await link.call(METHODS.SNAPSHOT, {}, { timeoutMs: 10000, idempotent: true });
        if (snapshot?.nodeId && snapshot.nodeId !== link.id) {
          throw new Error(`NODE_ID mismatch (${snapshot.nodeId})`);
        }
        this.#applySnapshot(link.id, snapshot || {});
        this.#applyLinkStatus({ ...link.status(), sessionCount: (snapshot?.sessions || []).length });
      } catch (e) {
        this.#applyLinkStatus({ ...link.status(), alive: false });
        this.#noteError(`${link.id}: ${e.message}`);
      }
    }));
  }

  /**
   * يدفع إلى العامل أي تغيير حدث على نسخة الرئيسي (shadow) لأي جلسة بعيدة.
   * هذا ما يجعل تعديل الإعدادات من لوحة الويب أو التليجرام يصل للرقم فوراً
   * حتى لو غُيّر الحقل مباشرة (rec.emoji = …) بلا نداء صريح.
   */
  async flushPendingPatches() {
    const remotes = Object.values(db.get().sessions).filter((r) => r.nodeId && r.nodeId !== config.nodeId);
    for (const rec of remotes) {
      if (this.pushing.has(rec.id)) continue;
      const baseline = this.remoteShadow.get(rec.id);
      if (!baseline) { this.remoteShadow.set(rec.id, this.#baselineOf(rec)); continue; }
      const patch = {};
      for (const key of DIFF_FIELDS) {
        if (key === 'name' && !rec.name) continue;
        if (!same(rec[key], baseline[key])) patch[key] = clone(rec[key]);
      }
      if (!Object.keys(patch).length) continue;
      const link = this.links.get(rec.nodeId);
      if (!link || link.state !== 'open') continue;
      const job = (async () => {
        try {
          const data = await link.call(METHODS.SESSION_PATCH, { id: rec.id, patch }, { timeoutMs: 10000 });
          if (data?.session) this.#absorbRemote(data.session, link.id);
          else for (const key of Object.keys(patch)) baseline[key] = clone(patch[key]);
          db.save(120);
        } catch (e) {
          this.#noteError(`patch ${rec.id}: ${e.message}`);
        } finally {
          this.pushing.delete(rec.id);
        }
      })();
      this.pushing.set(rec.id, job);
      void job;
    }
  }

  /** حالة كل السيرفرات للوحة/التليجرام. */
  serversReport() {
    const locals = db.allSessions().filter((s) => !s.nodeId || s.nodeId === config.nodeId);
    const rows = [{
      name: 'الرئيسي', nodeId: config.nodeId, isLocal: true, alive: true,
      sessionCount: locals.length, maxSessions: this.maxTotal,
      connected: locals.filter((s) => s.status === 'connected').length, rtt: 0, lastSeen: Date.now(),
    }];
    for (const w of this.workerState.values()) {
      const remoteSessions = Object.values(db.get().sessions).filter((s) => s.nodeId === w.id);
      rows.push({
        name: w.label || w.id, nodeId: w.id, isLocal: false, alive: !!w.alive,
        sessionCount: w.sessionCount || remoteSessions.length, maxSessions: w.maxSessions || config.maxTotalSessions,
        connected: remoteSessions.filter((s) => s.status === 'connected').length,
        rtt: w.rtt || 0, lastSeen: w.lastSeen || 0, url: w.url, state: w.state,
      });
    }
    return rows;
  }
}

export default FederatedSessionManager;
