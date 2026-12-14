// cluster/protocol.js — بروتوكول العُقد: مظروف موقّع (HMAC) + ترميز آمن للوسائط
// ─────────────────────────────────────────────────────────────────────────────
// كل رسالة بين Master و Worker تُغلَّف بمظروف واحد:
//   { v, id, ts, type, method?, params?|result?|error?, sig }
// • sig = HMAC-SHA256(secret, JSON.stringify(envelope بلا sig))
// • يُرفض أي مظروف: توقيعه خاطئ، أو عمره > CLUSTER_CLOCK_SKEW_MS، أو مُكرَّر (replay)، أو نسخته غير مدعومة.
// الفائدة: الاتصال نفسه موثّقق (Bearer) + كل رسالة موقّعة على حدة، فلا يكفي
// اعتراض الاتصال لتزوير أمر «إيقاف/حذف رقم» أو تعديل إعدادات.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from 'node:crypto';

export const PROTOCOL_VERSION = 1;
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;      // سقف إطار WebSocket
export const MAX_INLINE_MEDIA_BYTES = 5 * 1024 * 1024; // سقف الوسيط الممرَّر بين العُقد

export const METHODS = Object.freeze({
  HELLO: 'hello',
  PING: 'ping',
  SNAPSHOT: 'snapshot',
  PAIR: 'pair',
  SESSION_ACTION: 'session.action',
  SESSION_PATCH: 'session.patch',
  SESSION_FEATURE: 'session.feature',
  SESSION_GET: 'session.get',
  DEV_STATUS_PUBLISH: 'dev.status-publish',
  SOCK_CALL: 'sock.call',
  DRAIN: 'drain',
});

export const EVENTS = Object.freeze({
  READY: 'ready',
  SESSION_UPDATE: 'session.update',
  SESSION_REMOVED: 'session.removed',
  SESSION_STATUS: 'session.status',
  PAIR_CODE: 'pair.code',
  LOG: 'log',
  SNAPSHOT: 'snapshot',
});

export const ERR = Object.freeze({
  UNAUTHORIZED: 'UNAUTHORIZED',
  BAD_ENVELOPE: 'BAD_ENVELOPE',
  BAD_SIGNATURE: 'BAD_SIGNATURE',
  CLOCK_SKEW: 'CLOCK_SKEW',
  REPLAY: 'REPLAY',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  UNKNOWN_METHOD: 'UNKNOWN_METHOD',
  TIMEOUT: 'TIMEOUT',
  NO_SESSION: 'NO_SESSION',
  FULL: 'FULL',
  DUPLICATE: 'DUPLICATE',
  STALE_REV: 'STALE_REV',
  INTERNAL: 'INTERNAL',
});

/** خطأ منظّم يعبر الشبكة ويُعاد بناءه على الطرف الآخر بنفس الرمز. */
export class ClusterError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'ClusterError';
    this.code = code || ERR.INTERNAL;
    Object.assign(this, extra);
  }
  toJSON() {
    return { code: this.code, message: this.message, ...(this.retryable ? { retryable: true } : {}) };
  }
}

export const isClusterError = (e) => !!e && (e instanceof ClusterError || typeof e?.code === 'string');

/** HMAC متساوي الزمن. */
export function hmac(secret, text) {
  return crypto.createHmac('sha256', String(secret || '')).update(String(text)).digest('base64url');
}

export function secureEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  if (x.length !== y.length || x.length === 0) return false;
  return crypto.timingSafeEqual(x, y);
}

/* ═══════════════ ترميز الحمولة (Buffer/Date/Map → JSON والعكس) ═══════════════ */

const B64 = '__b64__';
const DATE = '__date__';
const UNDEF = '__undefined__';

/**
 * تحويل الحمولة إلى JSON قابل للنقل مع الحفاظ على Buffers.
 * أي Buffer أكبر من السقف يُرفض برمز واضح بدل إسقاط الاتصال.
 */
export function encodePayload(value, { maxMedia = MAX_INLINE_MEDIA_BYTES } = {}) {
  let mediaBytes = 0;
  const walk = (v, depth) => {
    if (depth > 12) throw new ClusterError(ERR.BAD_ENVELOPE, 'عمق الحمولة كبير جداً');
    if (v === undefined) return UNDEF;
    if (v === null) return null;
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      mediaBytes += v.length;
      if (mediaBytes > maxMedia) {
        throw new ClusterError(ERR.BAD_ENVELOPE, `الوسيط أكبر من المسموح بين العُقد (${Math.round(maxMedia / 1048576)}MB)`);
      }
      return { [B64]: Buffer.from(v).toString('base64') };
    }
    if (v instanceof Date) return { [DATE]: v.getTime() };
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'function') return UNDEF;
    if (typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'function') continue;
        out[k] = walk(x, depth + 1);
      }
      return out;
    }
    return v;
  };
  return walk(value, 0);
}

export function decodePayload(value, depth = 0) {
  if (depth > 12) return value;
  if (Array.isArray(value)) return value.map((x) => decodePayload(x, depth + 1));
  if (!value || typeof value !== 'object') return value;
  if (typeof value[B64] === 'string') return Buffer.from(value[B64], 'base64');
  if (typeof value[DATE] === 'number') return new Date(value[DATE]);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === UNDEF) continue;
    out[k] = decodePayload(v, depth + 1);
  }
  return out;
}

/* ═══════════════ المظروف ═══════════════ */

let seq = 0;
export function nextMessageId(nodeId = 'node') {
  seq = (seq + 1) % 1e9;
  return `${nodeId}-${Date.now().toString(36)}-${seq.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function bodyOf(type) {
  if (type === 'req') return 'params';
  if (type === 'res') return 'result';
  return 'data';
}

/** يبني مظروفاً موقّعاً. */
export function sealEnvelope(secret, { nodeId = 'node', type = 'req', method = '', payload = {}, error = null } = {}) {
  const env = { v: PROTOCOL_VERSION, id: nextMessageId(nodeId), ts: Date.now(), type, method };
  env[bodyOf(type)] = encodePayload(payload);
  if (error) env.error = error;
  env.sig = hmac(secret, JSON.stringify(env));
  return env;
}

/**
 * يتحقق من المظروف ويعيد { ok, envelope } أو { ok:false, code, message }.
 * لا يرمي استثناءً أبداً — القرار للمستدعي.
 */
export function openEnvelope(secret, raw, { skewMs = 5 * 60 * 1000, seen = null } = {}) {
  let env;
  try {
    env = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, code: ERR.BAD_ENVELOPE, message: 'مظروف غير صالح (JSON)' };
  }
  if (!env || typeof env !== 'object') return { ok: false, code: ERR.BAD_ENVELOPE, message: 'مظروف فارغ' };
  if (Number(env.v) !== PROTOCOL_VERSION) {
    return { ok: false, code: ERR.UNSUPPORTED_VERSION, message: `نسخة بروتوكول غير مدعومة: ${env.v}` };
  }
  if (!['req', 'res', 'evt'].includes(env.type)) return { ok: false, code: ERR.BAD_ENVELOPE, message: 'نوع رسالة غير معروف' };
  if (!env.id || typeof env.id !== 'string' || env.id.length > 160) return { ok: false, code: ERR.BAD_ENVELOPE, message: 'معرّف رسالة غير صالح' };
  const ts = Number(env.ts);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > skewMs) {
    return { ok: false, code: ERR.CLOCK_SKEW, message: 'فرق وقت كبير بين العُقدين — اضبط NTP على السيرفرين' };
  }
  const sig = env.sig;
  delete env.sig;
  const expect = hmac(secret, JSON.stringify(env));
  env.sig = sig;
  if (!secureEqual(sig, expect)) return { ok: false, code: ERR.BAD_SIGNATURE, message: 'توقيع الرسالة غير صحيح' };
  if (seen) {
    if (seen.has(env.id)) return { ok: false, code: ERR.REPLAY, message: 'رسالة مكرّرة (replay)' };
    seen.set(env.id, ts);
  }
  const body = env[bodyOf(env.type)];
  return {
    ok: true,
    envelope: {
      v: env.v,
      id: env.id,
      ts,
      type: env.type,
      method: String(env.method || ''),
      payload: body === undefined ? {} : decodePayload(body),
      error: env.error || null,
    },
  };
}

/** إعادة بناء خطأ قادم من الشبكة. */
export function reviveError(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') return new ClusterError(ERR.INTERNAL, raw);
  return new ClusterError(raw.code || ERR.INTERNAL, raw.message || 'خطأ من العقدة الأخرى', raw);
}

/** Set محدود بمدة يمنع إعادة الإرسال (replay) دون نمو لا نهائي. */
export class ReplayGuard {
  constructor({ ttlMs = 10 * 60 * 1000, max = 20000 } = {}) {
    this.ttl = ttlMs;
    this.max = max;
    this.map = new Map();
  }
  has(id) { return this.map.has(String(id)); }
  set(id, ts = Date.now()) {
    this.map.set(String(id), ts);
    if (this.map.size > this.max) this.sweep(true);
    return this;
  }
  sweep(force = false) {
    const now = Date.now();
    for (const [id, ts] of this.map) {
      if (now - ts > this.ttl) this.map.delete(id);
      else if (!force) break;
    }
    return this;
  }
}

export default {
  PROTOCOL_VERSION, METHODS, EVENTS, ERR, ClusterError, isClusterError,
  hmac, secureEqual, encodePayload, decodePayload, sealEnvelope, openEnvelope,
  reviveError, ReplayGuard, nextMessageId, MAX_FRAME_BYTES, MAX_INLINE_MEDIA_BYTES,
};
