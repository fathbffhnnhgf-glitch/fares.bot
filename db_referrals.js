// referrals.js — 👥 نظام الإحالة: 50 عملة لصاحب رابط الدعوة عند كل مشترك جديد
// ─────────────────────────────────────────────────────────────────────────────
// القواعد المطبَّقة هنا (بديل «الهدية اليومية» المحذوفة):
//  • رابط الدعوة: https://t.me/Faresw_bot?start=ref_<معرف تليجرام للداعي>
//  • يُصرف المكافأة مرة واحدة فقط لكل مستخدم جديد (لا تكرار ولا احتيال).
//  • لا إحالة للنفس (self-referral) ولا للمستخدم المحظور.
//  • تُسجَّل الإحالة في القاعدة قبل خصم/إضافة أي عملة، ثم تُصرف لصاحب الرابط.
//  • كل شيء محفوظ في db.web.referrals ⇒ يبقى بعد إعادة تشغيل البوت.
import * as db from './db_store.js';

const BUCKET = 'referrals';

export function store() {
  const d = db.get();
  d.web ||= {};
  d.web[BUCKET] ||= { pending: {}, credited: {}, stats: { total: 0, coins: 0 } };
  const s = d.web[BUCKET];
  s.pending ||= {};
  s.credited ||= {};
  s.stats ||= { total: 0, coins: 0 };
  if (!Number.isFinite(Number(s.stats.total))) s.stats.total = 0;
  if (!Number.isFinite(Number(s.stats.coins))) s.stats.coins = 0;
  return s;
}

/** يستخرج معرّف الداعي من حمولة /start (ref_123 / r_123 / ref-123) */
export function parseRefPayload(payload) {
  const raw = String(payload || '').trim();
  if (!raw) return '';
  const m = raw.match(/^(?:ref|r)[_-]([A-Za-z0-9_-]{3,32})$/i);
  return m ? m[1] : '';
}

export function setPending(newUid, refId) {
  const s = store();
  const id = String(newUid || '');
  const ref = String(refId || '');
  if (!id || !ref || id === ref) return false;
  if (s.credited[id]) return false;
  s.pending[id] = { ref, at: Date.now() };
  db.save(100);
  return true;
}

export function getPending(newUid) {
  const s = store();
  const rec = s.pending[String(newUid || '')];
  if (!rec) return '';
  /* صلاحية الرابط 30 يوماً فقط */
  if (Date.now() - Number(rec.at || 0) > 30 * 24 * 3600 * 1000) {
    delete s.pending[String(newUid || '')];
    db.save(100);
    return '';
  }
  return String(rec.ref || '');
}

export function clearPending(newUid) {
  const s = store();
  const id = String(newUid || '');
  if (!s.pending[id]) return false;
  delete s.pending[id];
  db.save(100);
  return true;
}

/** من دعا هذا المستخدم (إن كان قد صُرف له مكافأة) */
export function referredAs(uid) {
  const rec = creditedTo(uid);
  if (!rec) return { referred: false, refId: '', coins: 0, at: 0 };
  return { referred: true, refId: String(rec.ref || ''), coins: Number(rec.coins) || 0, at: Number(rec.at) || 0 };
}

export function creditedTo(newUid) {
  return store().credited[String(newUid || '')] || null;
}

export function alreadyCredited(newUid) {
  return Boolean(creditedTo(newUid));
}

/**
 * صرف مكافأة الإحالة مرة واحدة.
 * @param {{newUid:string, refId:string, reward?:number, credit?:(uid:string,n:number)=>any}} p
 * @returns {{ok:boolean, code?:string, coins?:number, balance?:any, refId?:string}}
 */
export function creditReferral({ newUid, refId, reward = 50, credit } = {}) {
  const s = store();
  const id = String(newUid || '');
  const ref = String(refId || '');
  const amount = Math.max(0, Math.round(Number(reward) || 0));

  if (!id || !ref) return { ok: false, code: 'BAD_INPUT' };
  if (id === ref) return { ok: false, code: 'SELF' };
  if (s.credited[id]) {
    return { ok: false, code: 'ALREADY', coins: s.credited[id].coins || 0, refId: s.credited[id].ref };
  }
  if (db.get().users?.[ref]?.banned) return { ok: false, code: 'REF_BANNED' };
  if (db.get().users?.[id]?.banned) return { ok: false, code: 'USER_BANNED' };
  if (!amount) return { ok: false, code: 'ZERO' };

  let balance = null;
  try {
    balance = typeof credit === 'function' ? credit(ref, amount) : null;
  } catch {
    return { ok: false, code: 'CREDIT_FAILED' };
  }

  s.credited[id] = { ref, coins: amount, at: Date.now(), balance };
  delete s.pending[id];
  s.stats.total = (Number(s.stats.total) || 0) + 1;
  s.stats.coins = (Number(s.stats.coins) || 0) + amount;
  db.save(80);

  return { ok: true, refId: ref, coins: amount, balance, total: s.stats.total };
}

/** إحصاءات دعوات مستخدم معيّن (كم شخصاً دعا وكم عملة كسب) */
export function referralStats(refId) {
  const s = store();
  const ref = String(refId || '');
  let total = 0;
  let coins = 0;
  for (const rec of Object.values(s.credited)) {
    if (String(rec?.ref || '') !== ref) continue;
    total += 1;
    coins += Number(rec.coins) || 0;
  }
  return { total, coins, reward: Number(s.stats?.coins) || 0 };
}

/** آخر من دعاهم هذا المستخدم (للعرض في البطاقة) */
export function referralsOf(refId, limit = 5) {
  const s = store();
  const ref = String(refId || '');
  return Object.entries(s.credited)
    .filter(([, rec]) => String(rec?.ref || '') === ref)
    .map(([uid, rec]) => ({ uid, at: Number(rec.at) || 0, coins: Number(rec.coins) || 0 }))
    .sort((a, b) => b.at - a.at)
    .slice(0, Math.max(1, limit));
}

export function globalReferralStats() {
  const s = store();
  return {
    total: Number(s.stats.total) || 0,
    coins: Number(s.stats.coins) || 0,
    pending: Object.keys(s.pending).length,
  };
}

export default {
  parseRefPayload, setPending, getPending, clearPending, creditedTo, referredAs, alreadyCredited,
  creditReferral, referralStats, referralsOf, globalReferralStats,
};
