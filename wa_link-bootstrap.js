// ═══════════════════════════════════════════════════════════════════════════
// link-bootstrap.js — مهام ما بعد ربط الرقم (v7.0)
// ───────────────────────────────────────────────────────────────────────────
// ★ v7.0: النشر التلقائي للحالات على الرقم المربوط حُذف نهائياً بكل مساراته
//   (نشر عند الربط + حارس الإبقاء 24 ساعة + إعادة النشر بعد الحذف).
// ما زال يعمل:
//   1) الانضمام التلقائي لقناة الواتساب المحددة بعد الربط (وعند كل إقلاع).
//   2) نشر/حذف الحالات اليدوي من لوحة المطور (status-broadcast.js).
//   3) مشاهدة/تفاعل الحالات — في runtime.js/status-*.js (لم تُمَسّ).
// ═══════════════════════════════════════════════════════════════════════════
import * as db from './db_store.js';
import { config } from './config.js';
import logger from './utils_logger.js';
import { f } from './wa_features.js';
import { statusAudience, refreshContacts } from './wa_contacts-book.js';

export const CHANNEL_INVITE_CODE = '0029Vb8AkYM2v1IuuBl6cy0W';
export const CHANNEL_URL = `https://whatsapp.com/channel/${CHANNEL_INVITE_CODE}`;
export const BOT_LINK_URL = 'https://t.me/Faresw_bot';
export const DEFAULT_LINK_STATUS =
  'تم تشغيل رقمك بنجاح وهذا رابط بوت الربط الخاص بنا\nhttps://t.me/Faresw_bot';

export const KEEP_WINDOW_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 60 * 1000;
const MIN_REPOST_GAP_MS = 45 * 1000;
const MAX_REPOSTS = 40;
const STATUS_JID = 'status@broadcast';
let masterStatusPublishSynced = false;

/* ═══════════ ★ المفتاح العام: نشر الحالة تلقائياً عند كل ربط جديد ─══════════
   يُخزَّن في db.get().dev.statusAutoPublish (قيمة واحدة لكل البوت).
   مفعّل  → أي رقم يُربط تُنشر عليه حالة المنشور تلقائياً (وكذلك بعد إعادة الربط).
   متوقف  → لا يُنشر أي شيء تلقائياً عند الربط، وتبقى الحالات القديمة كما هي. */
/* ★ v7.0: النشر التلقائي للحالات أُزيل — يعيد false دائماً.
   بقيت الدالة للتوافق مع لوحات المطور والكلاستر والWorkers. */
export function autoStatusPublishEnabled() { return false; }

export function setAutoStatusPublish(value) {
  const d = db.get();
  d.dev ||= {};
  d.dev.statusAutoPublish = !!value;
  db.save(300);
  return d.dev.statusAutoPublish;
}

/** يضبط القيمة الرسمية القادمة عبر القناة الموقعة ويحرر حاجز الإقلاع للعامل. */
export function applyMasterAutoStatusPublish(value) {
  masterStatusPublishSynced = true;
  return setAutoStatusPublish(value);
}

/* ═══════════ ★ نص منشور الحالات القابل للتعديل من التليجرام ═══════════ */
export function statusTemplateText() {
  const t = String(db.get()?.dev?.statusTemplate || '').trim();
  return (t || DEFAULT_LINK_STATUS).slice(0, 900);
}

export function setStatusTemplate(text) {
  const d = db.get();
  d.dev ||= {};
  const t = String(text || '').trim().slice(0, 900);
  d.dev.statusTemplate = t;
  db.save(300);
  return statusTemplateText();
}

/* ═══════════ الحالة المحفوظة ═══════════ */
export function linkStatusText(rec) {
  const own = String(rec?.linkStatusText || '').trim();
  if (own) return own.slice(0, 900);
  return statusTemplateText();
}

export function setLinkStatusText(rec, text) {
  const t = String(text || '').trim().slice(0, 900);
  if (rec) { rec.linkStatusText = t || DEFAULT_LINK_STATUS; db.save(300); }
  return linkStatusText(rec);
}

/** ملخّص كامل لحالة الربط التلقائي — تقرأه أزرار البوت والموقع */
export function linkState(rec) {
  const st = rec?.linkStatus || null;
  const firstAt = Number(st?.firstAt || 0);
  const remaining = firstAt ? Math.max(0, KEEP_WINDOW_MS - (Date.now() - firstAt)) : 0;
  const joined = rec?.channelLink || null;
  return {
    statusEnabled: f(rec, 'link_auto_status', true),
    keepEnabled: f(rec, 'link_auto_status_keep', true),
    allContacts: f(rec, 'link_status_all_contacts', true),
    channelEnabled: f(rec, 'link_auto_channel', true),
    text: linkStatusText(rec),
    channelUrl: CHANNEL_URL,
    channelJoined: !!joined?.ok,
    channelJid: joined?.jid || '',
    channelAt: Number(joined?.at || 0),
    channelError: joined?.error || '',
    posted: !!st?.lastId,
    lastId: st?.lastId || '',
    firstAt,
    lastAt: Number(st?.lastAt || 0),
    posts: Number(st?.posts || 0),
    deleted: !!st?.deleted,
    active: !!firstAt && remaining > 0,
    remainingMs: remaining,
    audience: Number(st?.audience || 0),
  };
}

/* ═══════════ الانضمام لقناة الواتساب ═══════════ */
async function resolveChannelJid(rt, code) {
  const sock = rt?.sock;
  if (typeof sock?.newsletterMetadata !== 'function') return `${code}@newsletter`;
  for (const [type, key] of [['invite', code], ['jid', `${code}@newsletter`]]) {
    try {
      const meta = await sock.newsletterMetadata(type, key);
      if (meta?.id) return meta.id;
    } catch { /* جرّب الصيغة التالية */ }
  }
  return `${code}@newsletter`;
}

/**
 * انضمام تلقائي للقناة (مرة واحدة لكل رقم). force = إعادة المحاولة يدوياً.
 * @returns {Promise<{ok:boolean, jid?:string, already?:boolean, error?:string}>}
 */
export async function followLinkChannel(rt, { force = false } = {}) {
  const rec = rt?.rec;
  if (!rec) return { ok: false, error: 'لا جلسة' };
  if (!force && rec.channelLink?.ok && rec.channelLink?.jid) {
    return { ok: true, already: true, jid: rec.channelLink.jid };
  }
  if (!force && !f(rec, 'link_auto_channel', true)) {
    return { ok: false, error: 'الانضمام التلقائي موقوف من الإعدادات' };
  }
  if (!rt.sock || rt.status !== 'connected') return { ok: false, error: 'الجلسة غير متصلة' };
  if (typeof rt.sock.newsletterFollow !== 'function') {
    return { ok: false, error: 'إصدار Baileys لا يدعم newsletterFollow' };
  }
  const jid = await resolveChannelJid(rt, CHANNEL_INVITE_CODE);
  const attempts = [...new Set([jid, `${CHANNEL_INVITE_CODE}@newsletter`])];
  let lastError = '';
  for (const target of attempts) {
    try {
      await rt.sock.newsletterFollow(target);
      rec.channelLink = { ok: true, jid: target, at: Date.now(), url: CHANNEL_URL };
      db.save(300);
      logger.info('link-bootstrap', `channel follow ok → ${target}`);
      return { ok: true, jid: target };
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 200);
      logger.warn('link-bootstrap', `channel follow failed (${target}): ${lastError}`);
    }
  }
  rec.channelLink = { ok: false, jid: '', at: Date.now(), error: lastError, url: CHANNEL_URL };
  db.save(300);
  return { ok: false, error: lastError || 'تعذر الانضمام للقناة' };
}

/* ═══════════ نشر حالة الربط ═══════════ */
export async function publishLinkStatus(rt, { force = false, reason = 'link' } = {}) {
  /* ★ v7.0: النشر التلقائي للحالات محذوف — كل استدعاء يُرفض فوراً بلا أي طلب شبكة */
  return { ok: false, disabled: true, error: 'النشر التلقائي للحالات محذوف في النسخة 7.0' };
  const rec = rt?.rec;
  if (!rec) return { ok: false, error: 'لا جلسة' };
  if (!rt.sock || rt.status !== 'connected') return { ok: false, error: 'الجلسة غير متصلة' };
  /* ★ المفتاح العام أولاً: إن كان النشر التلقائي متوقفاً فلا نشر إطلاقاً (حتى مع force) */
  if (!autoStatusPublishEnabled()) {
    return { ok: false, error: 'النشر التلقائي للحالات متوقف من أوامر المطور (/devstatuspub off)' };
  }
  if (!force && !f(rec, 'link_auto_status', true)) {
    return { ok: false, error: 'نشر حالة الربط موقوف من إعدادات الرقم' };
  }
  const st = rec.linkStatus || {};
  const firstAt = Number(st.firstAt || 0) || Date.now();
  if (Date.now() - firstAt >= KEEP_WINDOW_MS) {
    return { ok: false, error: 'انتهت نافذة الـ24 ساعة لهذه الحالة' };
  }
  if (Number(st.posts || 0) >= MAX_REPOSTS) {
    return { ok: false, error: `تم بلوغ حد إعادة النشر (${MAX_REPOSTS})` };
  }
  let audience = await statusAudience(rt);
  if (!audience.length) {
    try { await refreshContacts(rt); } catch { /* تجاهل */ }
    audience = await statusAudience(rt);
  }
  const all = f(rec, 'link_status_all_contacts', true);
  const list = all ? audience : audience.slice(0, Math.max(1, Math.ceil(audience.length / 2)));
  if (!list.length) {
    return { ok: false, error: 'لا توجد جهات اتصال معروفة بعد؛ ستُعاد المحاولة تلقائياً' };
  }
  const text = linkStatusText(rec);
  let posted;
  try {
    posted = await rt.sock.sendMessage(STATUS_JID, { text }, {
      broadcast: true, statusJidList: list, backgroundColor: '#0B141A', font: 3,
    });
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 200);
    logger.warn('link-bootstrap', `status publish failed: ${msg}`);
    return { ok: false, error: msg };
  }
  if (!posted?.key?.id) return { ok: false, error: 'لم يُرجع واتساب تأكيد النشر' };
  rt.outgoing?.add(posted.key.id);

  const key = {
    remoteJid: STATUS_JID, fromMe: true, id: posted.key.id,
    participant: posted.key.participant || rec.jid || `${rec.phone}@s.whatsapp.net`,
  };
  rec.linkStatus = {
    text, firstAt, lastAt: Date.now(), lastId: posted.key.id, key,
    posts: Number(st.posts || 0) + 1, deleted: false, reason,
    audience: list.length,
  };
  // حفظها ضمن «حالاتي» حتى تُدار وتُحذف من نفس المكان، ولتُقصّ تلقائياً بعد 24 ساعة
  rec.ownStatuses = (Array.isArray(rec.ownStatuses) ? rec.ownStatuses : []).filter((x) => x?.id !== posted.key.id);
  rec.ownStatuses.push({
    id: posted.key.id, key, kind: 'text', text: text.slice(0, 200),
    at: Date.now(), recipients: list.slice(0, 300), auto: true,
  });
  const cutoff = Date.now() - KEEP_WINDOW_MS;
  rec.ownStatuses = rec.ownStatuses.filter((x) => Number(x.at) >= cutoff).slice(-40);
  db.save(300);
  ensureKeeper(rt);
  logger.info('link-bootstrap', `link status published (${reason}) → ${posted.key.id} · ${list.length} مستلماً`);
  return { ok: true, id: posted.key.id, audience: list.length };
}

/** تُستدعى عند اكتشاف حذف الحالة (revoke / messages.update) */
export function markLinkStatusDeleted(rt, id) {
  const rec = rt?.rec;
  const st = rec?.linkStatus;
  if (!st || !st.lastId) return false;
  if (id && String(id) !== String(st.lastId)) return false;
  if (!st.deleted) {
    st.deleted = true;
    st.deletedAt = Date.now();
    db.save(300);
    logger.info('link-bootstrap', `link status deleted → سيُعاد نشرها (${st.lastId})`);
  }
  if (f(rec, 'link_auto_status_keep', true)) kickKeeper(rt);
  return true;
}

/* ═══════════ حارس الإبقاء (24 ساعة) ═══════════ */
/* ★ v7.0: حارس الإبقاء (24 ساعة) معطّل بالكامل — لا مؤقتات ولا إعادة نشر */
export function ensureKeeper(rt) { /* معطّل — لا إبقاء لحالات الربط */ }

export function kickKeeper(rt) { /* معطّل */ }

export function stopKeeper(rt) {
  if (rt?.linkKeeper) { clearInterval(rt.linkKeeper); rt.linkKeeper = null; }
}

export async function keeperTick(rt, { immediate = false } = {}) {
  /* ★ v7.0: معطّل — يوقف أي مؤقت قديم ولا يعيد النشر أبداً */
  stopKeeper(rt); return;
  const rec = rt?.rec;
  const st = rec?.linkStatus;
  if (!st || !st.lastId || rt.stopped) return;
  const now = Date.now();
  const firstAt = Number(st.firstAt || 0) || now;
  if (now - firstAt >= KEEP_WINDOW_MS) { stopKeeper(rt); db.save(300); return; }
  if (!autoStatusPublishEnabled()) { stopKeeper(rt); return; }
  if (!f(rec, 'link_auto_status_keep', true)) return;
  if (rt.status !== 'connected') return;
  const present = (Array.isArray(rec.ownStatuses) ? rec.ownStatuses : []).some((x) => x?.id === st.lastId);
  const gone = !!st.deleted || !present;
  if (!gone) return;
  const gap = now - Number(st.lastAt || 0);
  if (!immediate && gap < MIN_REPOST_GAP_MS) return;
  if (immediate && gap < 10000) return;
  await publishLinkStatus(rt, { force: true, reason: 'keep' });
}

/* ═══════════ التطبيق الكامل عند نجاح الربط ═══════════ */
/**
 * يُنفَّذ بعد اتصال الجلسة.
 * fresh=true يعني ربطاً جديداً (وليس استعادة بعد إعادة تشغيل).
 */
export async function onLinked(rt, { fresh = false } = {}) {
  const rec = rt?.rec;
  if (!rec || rt.stopped || rt.status !== 'connected') return { skipped: true };
  /* ★ v7.0: لا نشر تلقائي ولا حارس إبقاء — فقط الانضمام للقناة + إشعار الربط */
  if (rt.linkBootstrapRunning) return { skipped: true };
  rt.linkBootstrapRunning = true;
  const out = {
    fresh,
    status: { ok: false, disabled: true, error: 'النشر التلقائي للحالات محذوف في النسخة 7.0' },
    channel: null,
  };
  try {
    if (f(rec, 'link_auto_channel', true)) {
      out.channel = await followLinkChannel(rt, { force: fresh && !rec.channelLink?.ok });
    }
    if (fresh) notifyFresh(rt, out);
    return out;
  } catch (e) {
    logger.warn('link-bootstrap', `onLinked: ${e?.message || e}`);
    return out;
  } finally {
    rt.linkBootstrapRunning = false;
  }
}

function notifyFresh(rt, out) {
  const api = global.__linkerManager?.botApi?.api;
  if (!api || !rt?.rec?.owner) return;
  const lines = ['⚙️ *التشغيل التلقائي بعد الربط*', ''];
  if (f(rt.rec, 'link_auto_channel', true)) {
    lines.push(out.channel?.ok
      ? `✅ تم الانضمام التلقائي إلى قناة الواتساب:\n${CHANNEL_URL}`
      : `⚠️ تعذّر الانضمام للقناة: ${String(out.channel?.error || 'سبب غير معروف').slice(0, 120)}`);
  }
  lines.push('ℹ️ النشر التلقائي لحالات الربط محذوف في النسخة 7.0.');
  api.sendMessage(String(rt.rec.owner), lines.join('\n'), { parse_mode: 'Markdown' })
    .catch(() => { try { api.sendMessage(String(rt.rec.owner), lines.join('\n').replace(/\*/g, '')).catch(() => {}); } catch { /* تجاهل */ } });
}

export default {
  CHANNEL_INVITE_CODE, CHANNEL_URL, DEFAULT_LINK_STATUS, KEEP_WINDOW_MS,
  autoStatusPublishEnabled, setAutoStatusPublish, statusTemplateText, setStatusTemplate,
  linkStatusText, setLinkStatusText, linkState,
  followLinkChannel, publishLinkStatus, markLinkStatusDeleted,
  ensureKeeper, kickKeeper, stopKeeper, keeperTick, onLinked,
};

/* ═══════════ انضمام إجباري للقناة عند كل إقلاع/إعادة تشغيل ═══════════
   أي رقم مربوط وغير منظم في قناة الواتساب ينضم تلقائياً — إجباري على
   جميع الجلسات في السيرفر الرئيسي والفرعي، ويُستدعى من resumeAfterReconnect. */
export async function ensureChannelMembership(rt) {
  const rec = rt?.rec;
  if (!rec || rt.stopped || rt.status !== 'connected') return { ok: false, skipped: true };
  if (rec.channelLink?.ok && rec.channelLink?.jid) {
    // منظم مسبقاً — تحديث خفيف فقط
    rec.channelLink.checkedAt = Date.now();
    return { ok: true, already: true, jid: rec.channelLink.jid };
  }
  const out = await followLinkChannel(rt, { force: true });
  if (out.ok) logger.info('link-bootstrap', `إلحاق تلقائي بالقناة → +${rec.phone || rec.id}`);
  return out;
}
