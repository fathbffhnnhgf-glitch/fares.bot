// support-log.js — 📞 سجل وحدود رسائل الدعم الفني (متاح للجميع بلا رقم مربوط)
// ─────────────────────────────────────────────────────────────────────────────
// لأن الدعم صار مفتوحاً لكل المستخدمين — حتى المقفولين ببوابة الدعوات —
// نحتاج حماية من الإزعاج: مهلة بين الرسائل + سقف بالساعة واليوم.
// كل شيء محفوظ في db.web.support ⇒ يبقى بعد إعادة التشغيل.
// ─────────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';
import { config } from './config.js';

const BUCKET = 'support';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** الحدود الافتراضية: db.dev يعلى على .env ثم القيم الافتراضية */
export function limits() {
  const d = db.get()?.dev || {};
  const num = (dbv, envv, def) => {
    const a = Number(dbv);
    if (Number.isFinite(a) && a >= 0 && dbv !== undefined && dbv !== null && dbv !== '') return a;
    const b = Number(envv);
    return Number.isFinite(b) ? b : def;
  };
  return {
    cooldownMs: Math.max(0, num(d.supportCooldownSec, config.supportCooldownSec, 20) * 1000),
    perHour: Math.max(1, num(d.supportPerHour, config.supportPerHour, 10)),
    perDay: Math.max(1, num(d.supportPerDay, config.supportPerDay, 40)),
  };
}

export function store() {
  const d = db.get();
  d.web ||= {};
  d.web[BUCKET] ||= { users: {}, total: 0, lastAt: 0, unread: 0 };
  const s = d.web[BUCKET];
  s.users ||= {};
  if (!Number.isFinite(Number(s.total))) s.total = 0;
  return s;
}

function rec(uid) {
  const s = store();
  const id = String(uid || '');
  s.users[id] ||= { times: [], total: 0, last: 0, name: '' };
  const r = s.users[id];
  if (!Array.isArray(r.times)) r.times = [];
  /* تنظيف ما تجاوز 24 ساعة */
  const cut = Date.now() - DAY;
  r.times = r.times.filter((t) => Number(t) > cut);
  return r;
}

/**
 * هل يستطيع إرسال رسالة دعم الآن؟
 * @returns {{ok:boolean, reason?:string, waitSec?:number, usedHour?:number, leftHour?:number, message?:string}}
 */
export function check(uid) {
  const L = limits();
  const r = rec(uid);
  const now = Date.now();

  const sinceLast = now - Number(r.last || 0);
  if (r.last && sinceLast < L.cooldownMs) {
    const waitSec = Math.max(1, Math.ceil((L.cooldownMs - sinceLast) / 1000));
    return {
      ok: false, reason: 'COOLDOWN', waitSec,
      message: `⏳ تمهّل قليلاً — أرسل رسالتك التالية بعد ${waitSec} ثانية.`,
    };
  }

  const inHour = r.times.filter((t) => now - Number(t) < HOUR).length;
  if (inHour >= L.perHour) {
    const oldest = r.times.filter((t) => now - Number(t) < HOUR).sort((a, b) => a - b)[0] || now;
    const waitSec = Math.max(1, Math.ceil((HOUR - (now - oldest)) / 1000));
    return {
      ok: false, reason: 'HOURLY', waitSec, usedHour: inHour, leftHour: 0,
      message: `🚫 وصلت الحد الأقصى (${L.perHour} رسالة في الساعة).\nجرّب بعد ${Math.ceil(waitSec / 60)} دقيقة.`,
    };
  }

  const inDay = r.times.length;
  if (inDay >= L.perDay) {
    return {
      ok: false, reason: 'DAILY', usedHour: inHour, leftHour: Math.max(0, L.perHour - inHour),
      message: `🚫 وصلت الحد اليومي (${L.perDay} رسالة). تواصل معنا غداً.`,
    };
  }

  return { ok: true, usedHour: inHour, leftHour: Math.max(0, L.perHour - inHour) };
}

/** يسجّل رسالة دعم مُرسلة */
export function record(uid, { name = '', preview = '' } = {}) {
  const s = store();
  const r = rec(uid);
  const now = Date.now();
  r.times.push(now);
  r.last = now;
  r.total = (Number(r.total) || 0) + 1;
  if (name) r.name = String(name).slice(0, 80);
  s.total = (Number(s.total) || 0) + 1;
  s.lastAt = now;
  s.unread = (Number(s.unread) || 0) + 1;
  db.save(60);
  return r;
}

/** يصفر عدّاد غير المقروء (عند فتح المطور للوحة) */
export function markRead() {
  store().unread = 0;
  db.save(200);
}

/** إحصاء لمستخدم معيّن */
export function statusOf(uid) {
  const L = limits();
  const r = rec(uid);
  const now = Date.now();
  const inHour = r.times.filter((t) => now - Number(t) < HOUR).length;
  return {
    total: Number(r.total) || 0,
    last: Number(r.last) || 0,
    usedHour: inHour,
    leftHour: Math.max(0, L.perHour - inHour),
    leftDay: Math.max(0, L.perDay - r.times.length),
    limits: L,
  };
}

/** إحصاء عام (للمطور) */
export function globalStats() {
  const s = store();
  return {
    total: Number(s.total) || 0,
    unread: Number(s.unread) || 0,
    users: Object.keys(s.users || {}).length,
    lastAt: Number(s.lastAt) || 0,
    limits: limits(),
  };
}

export default { limits, store, check, record, markRead, statusOf, globalStats };
