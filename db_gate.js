// gate.js — 🔒 بوابة «البوت المدفوع بالدعوات»
// ─────────────────────────────────────────────────────────────────────────────
// الفكرة:
//   • كل مستخدم له رابط خاص:  https://t.me/<BOT_USERNAME>?start=<معرّفه>
//   • أي شخص يفتح البوت لأول مرة من رابطك ⇒ يُحتسب لك (مرة واحدة فقط لكل شخص).
//   • المستخدم لا يستطيع ربط رقمه ولا استخدام أي زر/أمر إلا بعد اكتمال العدد
//     المطلوب (افتراضياً 5 أشخاص).
//   • المطور (DEV_IDS / admins) مستثنى من كل القيود: يربط ويستخدم البوت بحرية.
//   • كل شيء محفوظ في db.web.paidGate ⇒ يبقى بعد إعادة التشغيل.
//
// الحالات المحفوظة:
//   refs[uid]     = معرّف صاحب الرابط الذي دخل منه هذا المستخدم (تسجيل واحد لا يتغيّر)
//   counts[refId] = عدد من دخلوا من رابط هذا المستخدم
//   joined[uid]   = تاريخ أول دخول
//   granted[uid]  = فتح يدوي من المطور (يتجاوز الشرط)
// ─────────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';
import { config } from './config.js';

const BUCKET = 'paidGate';

/** يضمن وجود بنية البيانات ويعيدها */
export function store() {
  const d = db.get();
  d.web ||= {};
  d.web[BUCKET] ||= {};
  const s = d.web[BUCKET];
  s.refs ||= {};
  s.counts ||= {};
  s.joined ||= {};
  s.granted ||= {};
  return s;
}

/** العدد المطلوب: db.dev.gateRequired ← ثم .env ← ثم 5 */
export function required() {
  const fromDb = Number(db.get()?.dev?.gateRequired);
  const fromEnv = Number(config.gateRequiredInvites);
  const n = Number.isFinite(fromDb) && fromDb > 0 ? fromDb : fromEnv;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 5;
}

export function enabled() {
  if (!config.gateEnabled) return false;
  /* إيقاف مؤقت من المطور: /gateoff */
  if (db.get()?.dev?.gateDisabled) return false;
  return true;
}

/** كم شخصاً دخل من رابط هذا المستخدم */
export function countOf(uid) {
  return Math.max(0, Number(store().counts[String(uid)] || 0));
}

/** من دخل منه هذا المستخدم (إن كان قد دخل عبر رابط) */
export function referrerOf(uid) {
  return String(store().refs[String(uid)] || '');
}

/** هل المستخدم جديد تماماً (لم يُسجّل سابقاً في البوت) */
export function isBrandNew(uid) {
  return !Boolean(db.get().users?.[String(uid)]);
}

/** هل هو مطوّر/مشرف (بلا قيود) */
export function isPrivileged(uid) {
  try { return db.isDev(uid); } catch { return false; }
}

/** هل فُتح له الربط؟ */
export function isUnlocked(uid) {
  if (!enabled()) return true;
  if (isPrivileged(uid)) return true;
  if (store().granted[String(uid)]) return true;
  return countOf(uid) >= required();
}

/** ملخّص جاهز للعرض */
export function status(uid) {
  const id = String(uid || '');
  const need = required();
  const count = countOf(id);
  const privileged = isPrivileged(id);
  const unlocked = isUnlocked(id);
  return {
    id,
    enabled: enabled(),
    required: need,
    count,
    remaining: Math.max(0, need - count),
    unlocked,
    privileged,
    granted: Boolean(store().granted[id]),
    referrer: referrerOf(id),
    joinedAt: Number(store().joined[id] || 0),
    link: linkFor(id),
  };
}

/** رابط الدعوة الخاص: https://t.me/<bot>?start=<uid> */
export function linkFor(uid) {
  const id = String(uid || '').trim();
  const base = String(config.inviteBaseUrl || `https://t.me/${config.botUsername}`).trim();
  const clean = base.replace(/[?&]start=[^&]*/g, '').replace(/[?&]$/, '');
  const sep = clean.includes('?') ? '&' : '?';
  return `${clean}${sep}start=${id}`;
}

/**
 * يستخرج معرّف الداعي من نص /start.
 * يقبل:  "/start 123456789"  أو  "123456789"  (ومعه ref_123 للتوافق القديم)
 */
export function parsePayload(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const m = raw.match(/^\/start(?:@\w+)?(?:\s+(.+))?$/i);
  const payload = (m ? String(m[1] || '') : raw).trim();
  if (!payload) return '';
  const legacy = payload.match(/^(?:ref|r)[_-](\d{3,20})$/i);
  if (legacy) return legacy[1];
  const plain = payload.match(/^(\d{3,20})$/);
  return plain ? plain[1] : '';
}

/**
 * تسجيل دخول مستخدم جديد من رابط داعٍ — مرة واحدة فقط لكل مستخدم.
 * @returns {{ok:boolean, code?:string, refId?:string, count?:number, required?:number, remaining?:number, unlocked?:boolean}}
 */
export function registerJoin(newUid, refId) {
  const s = store();
  const id = String(newUid || '');
  const ref = String(refId || '');
  const need = required();
  if (!id || !ref) return { ok: false, code: 'BAD_INPUT' };
  if (id === ref) return { ok: false, code: 'SELF' };
  if (s.refs[id]) {
    return { ok: false, code: 'ALREADY', refId: s.refs[id], count: countOf(s.refs[id]), required: need };
  }
  try {
    if (db.get().users?.[ref]?.banned) return { ok: false, code: 'REF_BANNED' };
  } catch { /* تجاهل */ }

  s.refs[id] = ref;
  s.joined[id] = Date.now();
  s.counts[ref] = countOf(ref) + 1;
  db.save(60);

  const count = s.counts[ref];
  return {
    ok: true,
    refId: ref,
    count,
    required: need,
    remaining: Math.max(0, need - count),
    unlocked: count >= need,
  };
}

/** فتح/إغلاق يدوي من المطور */
export function grantAccess(uid, on = true) {
  const s = store();
  const id = String(uid || '');
  if (!id) return false;
  if (on) s.granted[id] = Date.now();
  else delete s.granted[id];
  db.save(60);
  return true;
}

/** تعديل عدد الدعوات يدوياً (للمطور) */
export function setCount(uid, n) {
  const s = store();
  const id = String(uid || '');
  if (!id) return false;
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v === 0) delete s.counts[id];
  else s.counts[id] = v;
  db.save(60);
  return true;
}

/** إحصاء عام (للوحة المطور) */
export function globalStats() {
  const s = store();
  const counts = Object.values(s.counts).map((n) => Number(n) || 0);
  const unlocked = Object.keys(s.counts).filter((uid) => isUnlocked(uid));
  return {
    required: required(),
    referrers: Object.keys(s.counts).length,
    attributed: Object.keys(s.refs).length,
    unlocked: unlocked.length,
    granted: Object.keys(s.granted).length,
    totalInvites: counts.reduce((a, b) => a + b, 0),
    top: Object.entries(s.counts)
      .map(([uid, n]) => ({ uid, count: Number(n) || 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}

export default {
  store, required, enabled, countOf, referrerOf, isBrandNew, isPrivileged, isUnlocked,
  status, linkFor, parsePayload, registerJoin, grantAccess, setCount, globalStats,
};
