// panels.js — ★ لوحات الميزات المنقولة من wa-bot-v9.3 إلى نسخة wa-telegram-linker
// ─────────────────────────────────────────────────────────────────────────────
// أقسام مستقلة بالكامل مسجّلة من bot.js بنداء واحد: installPanels(bot, manager, ctl)
//   • fw_  : النشر التلقائي من قنوات الواتساب إلى قناتي (نسخ بلا توجيه وبلا حقوق)
//   • tw_  : النشر التلقائي من قنوات تليجرام إلى قناتي على الواتساب
//   • dn_  : الرد الآلي / وضع عدم الإزعاج للرسائل الخاصة
//   • ai_  : الذكاء الاصطناعي (نفس بنود v9.3: المفتاح/الحالة/الحذف/التجربة/الشرح)
//   • dl_  : التحميل من كل المنصات (yt-dlp): منصات ← رابط ← دقة ← إرسال الفيديو
//   • pwd_ : كلمة المرور الرقمية لفتح إعدادات الرقم المربوط في الموقع
// التخزين داخل db.json (d.web.*) فتصمد بعد إعادة التشغيل، والتنفيذ الحيّ من runtime.js
// عبر onWaMessage(). الأمان: نصوص مهرَّبة، وكل خطأ يُطبع بدل إسقاط البوت.
// ─────────────────────────────────────────────────────────────────────────────
import { InlineKeyboard, InputFile } from 'grammy';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as db from '../db/store.js';
import { config } from '../config.js';
import logger from '../utils/logger.js';
import { hashPassword } from '../web/webcore.js';
import {
  cookiesFile, cookiesReady, download as dlDownload, updateYtdlp as dlUpdate,
  QUALITIES as DL_QUALITIES, PLATFORMS as DL_PLATFORMS, MAX_TG_MB as DL_MAX_TG_MB,
  ytdlpAvailable as dlAvailable,
} from '../wa/downloader.js';
import { mediaNode, mediaPayload } from '../wa/media.js';
import {
  resolveNewsletterInput, sendNewsletter, downloadNewsletterMedia,
  sameNewsletter, isNewsletterJid, verifyNewsletterTarget,
} from '../wa/newsletter.js';
import { forwardWaChannelPost, forwardTelegramPostToWa } from '../wa/forward-engine.js';
import { cleanCaption } from '../wa/clean.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const digits = (v) => String(v || '').replace(/\D/g, '');
const BACK_MAIN = () => new InlineKeyboard().text('⬅️ القائمة الرئيسية', 'home');

/* ═══════════════ التخزين ═══════════════ */
function webBucket(key, blank) {
  const d = db.get();
  d.web ||= {};
  if (!d.web[key]) d.web[key] = {};
  return { bucket: d.web[key], d };
}
function userState(key, userId, blank = {}) {
  const { bucket, d } = webBucket(key);
  const id = String(userId);
  if (!bucket[id]) bucket[id] = { enabled: false, links: [], stats: { posts: 0, sent: 0, failed: 0 }, ...blank };
  if (!Array.isArray(bucket[id].links)) bucket[id].links = [];
  return { st: bucket[id], d, bucket };
}
function saveBucket(d, delay = 300) { db.save(delay); }
function lastErrLine(bucketKey, uid) {
  const { st } = userState(bucketKey, uid);
  const e = st?.stats?.lastError;
  return e ? `\n\n\u26a0\ufe0f <b>\u0622\u062e\u0631 \u062e\u0637\u0623:</b> <code>${esc(String(e).slice(0, 220))}</code>` : '';
}


/* ═══════════════ أدوات واتساب ═══════════════ */
function activeSessionOf(userId) {
  const list = db.sessionsOf(userId);
  return list.find((s) => s.active) || list[0] || null;
}
function runtimeOf(userId) {
  const rec = activeSessionOf(userId);
  return rec ? { rec, rt: rtOf(rec.id) } : { rec: null, rt: null };
}
function rtOf(id) { return global.__linkerManager?.get?.(id) || null; }

async function waSendText(rt, jid, text) {
  if (!rt?.sock) throw new Error('الجلسة غير متصلة');
  return rt.sock.sendMessage(jid, { text: String(text).slice(0, 4000) });
}
const mediaKind = (inner) => inner?.imageMessage ? ['image', inner.imageMessage]
  : inner?.videoMessage ? ['video', inner.videoMessage]
  : inner?.audioMessage ? ['audio', inner.audioMessage]
  : inner?.stickerMessage ? ['sticker', inner.stickerMessage]
  : inner?.documentMessage ? ['document', inner.documentMessage] : null;

async function waCopyMedia(rt, jid, msg, inner, caption = '') {
  if (!rt?.sock) throw new Error('الجلسة غير متصلة');
  const [kind, node] = mediaKind(inner) || [];
  if (!kind) return false;
  const buf = (await downloadNewsletterMedia(rt, msg, 64 * 1024 * 1024)) || await rt.sock.downloadMediaMessage(msg);
  const payload = { caption: caption || undefined };
  payload[kind === 'sticker' ? 'sticker' : kind] = buf;
  if (kind === 'document') { payload.fileName = node.fileName || 'file'; payload.mimetype = node.mimetype || 'application/octet-stream'; }
  await rt.sock.sendMessage(jid, payload);
  return true;
}

/* ═══════════════ الذكاء الاصطناعي (منطق v9.3) ═══════════════ */
export function getAiKey(phone = '') {
  const { bucket } = webBucket('aiKeys');
  return bucket[digits(phone)] || '';
}
export function setAiKey(phone, key) {
  const { bucket, d } = webBucket('aiKeys');
  bucket[digits(phone)] = String(key || '').trim();
  saveBucket(d);
}
export function clearAiKey(phone) {
  const { bucket, d } = webBucket('aiKeys');
  delete bucket[digits(phone)];
  saveBucket(d);
}
const maskKey = (k) => (k ? k.slice(0, 4) + '••••••' + k.slice(-4) : '—');

export async function askAi(phone, question, instruction = '') {
  const key = getAiKey(phone);
  if (key) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: instruction ? `${instruction}\n\n${question}` : question }] }] }),
      });
      const j = await res.json();
      const t = j?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('');
      if (t) return { ok: true, text: t, src: 'gemini (مفتاحك)' };
    } catch (e) { /* سقوط آمن للنقطة المجانية */ }
  }
  const res = await fetch(`https://engez.a7a.online/api/v1/ai/gemini?q=${encodeURIComponent(question)}`);
  const j = await res.json().catch(() => null);
  if (!j?.success) throw new Error(j?.error || 'فشل الاتصال بمزوّد الذكاء الاصطناعي');
  return { ok: true, text: String(j.response), src: key ? 'احتياطي مجاني' : 'مجاني (بدون مفتاح)' };
}

/* ═══════════════ التحميل من المنصات (yt-dlp الحديث) ═══════════════ */
const DL_DIR = path.join(config.dataDir, 'downloads');
const PLATFORMS = DL_PLATFORMS.map((x) => ({ id: x.id, label: x.label }));
const QUALITIES = DL_QUALITIES.map((x) => ({ id: x.id, label: x.label }));
const MAX_TG_MB = DL_MAX_TG_MB;

/** ينزّل بأي دقة عبر المحرك الموحّد ويعيد مسار الملف (لا يترك أثراً عند الفشل) */
export async function downloadVideo(url, quality = '720') {
  const r = await dlDownload(url, { quality, maxMb: MAX_TG_MB });
  if (!r.ok) throw new Error(String(r.error || 'تعذّر التحميل'));
  return { file: r.file, size: r.size, title: r.title, kind: r.kind, quality: r.quality || quality };
}

/* ═══════════════ كلمة المرور الرقمية ═══════════════ */
function phonePasswordRecord(phone, { create = true } = {}) {
  const d = db.get();
  d.web ||= {}; d.web.phonePasswords ||= {};
  const p = digits(phone);
  if (!d.web.phonePasswords[p] && create) {
    const password = String(Math.floor(100000 + Math.random() * 900000));
    d.web.phonePasswords[p] = { ...hashPassword(password), plain: password };
    db.save();
  }
  return d.web.phonePasswords[p] || null;
}

/* ═══════════════ التسجيل الرئيسي ═══════════════ */
export function installPanels(bot, manager, ctl) {
  global.__linkerManager = manager;
  const state = (ctx) => ctx.user.state;

  /* ─────────── 📡 النشر من قنوات الواتساب إلى قناتي (fw_) ─────────── */
  const fwText = (ctx) => {
    const { st } = userState('forwardUsers', ctx.from.id);
    const { rec } = runtimeOf(ctx.from.id);
    return [
      '📡 <b>النشر التلقائي من قنوات الواتساب إلى قناتي</b>', '',
      `◈ الرقم المربوط: <code>${esc(rec ? '+' + rec.phone : '—')}</code> — ${rec?.status === 'connected' ? 'متصل ✅' : 'غير متصل ⚪'}`,
      `◈ الحالة: ${st.enabled ? '✅ مفعّل' : '⛔ متوقّف'}`,
      `◈ الروابط: <b>${st.links.length}</b> • منشورات نُسخت: <b>${st.stats.posts}</b> (✅ ${st.stats.sent} • ❌ ${st.stats.failed})`, '',
      '<b>ماذا يحدث عند التفعيل؟</b>',
      '• كل منشور جديد في قناة المصدر يُنسخ في قناتك الهدف.',
      '• النص يُرسل كرسالة جديدة <b>بلا «محوَّل»</b> وبلا اسم المصدر ⇒ بلا أي حقوق.',
      '• الصور/الفيديو/الملفات تُنزَّل وتُرسل كوسيط جديد.', '',
      '⚠️ يجب أن يكون رقمك مشتركاً في قناة المصدر ومالكاً/مشرفاً في قناة الهدف.',
    ].join('\n');
  };
  const fwPanel = (ctx) => {
    const { st } = userState('forwardUsers', ctx.from.id);
    const kb = new InlineKeyboard();
    st.links.forEach((l, i) => kb.text(`🗑️ ${i + 1}. ${String(l.srcName || l.srcId || 'قناة').slice(0, 14)} ⟶ ${String(l.dstName || l.dstId || 'قناة').slice(0, 14)}`, `fw_del:${i}`).row());
    kb.text('➕ إضافة قناة (رابط المصدر ثم رابط قناتي)', 'fw_add').row()
      .text(st.enabled ? '⏸️ إيقاف النشر' : '▶️ تفعيل النشر', st.enabled ? 'fw_off' : 'fw_on').row()
      .text('📝 اختبار النشر في قناتي', 'fw_test').row()
      .text('🗑️ حذف كل الروابط', 'fw_clear').row()
      .text('⬅️ القائمة الرئيسية', 'home');
    return kb;
  };
  const showFw = (ctx) => ctx.editMessageText(fwText(ctx) + lastErrLine('forwardUsers', ctx.from.id), { parse_mode: 'HTML', reply_markup: fwPanel(ctx) }).catch(() => ctx.reply(fwText(ctx), { parse_mode: 'HTML', reply_markup: fwPanel(ctx) }));

  bot.callbackQuery('fw', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showFw(ctx); });
  bot.callbackQuery('fw_add', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط. اربط رقمك أولاً من 🔗 ربط رقم.');
    ctx.user.state = { step: 'fw_src', expires: Date.now() + 300000 };
    db.save(200);
    return ctx.reply('🔗 أرسل رابط قناة الواتساب <b>المصدر</b> (انسخه: القناة ← مشاركة ← نسخ الرابط)\nللإلغاء /cancel', { parse_mode: 'HTML' });
  });
  bot.callbackQuery('fw_on', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('forwardUsers', ctx.from.id);
    if (!st.links.length) return ctx.reply('⚠️ أضف رابطاً واحداً على الأقل أولاً.');
    st.enabled = true; saveBucket(d);
    return showFw(ctx);
  });
  bot.callbackQuery('fw_off', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('forwardUsers', ctx.from.id);
    st.enabled = false; saveBucket(d);
    return showFw(ctx);
  });
  bot.callbackQuery('fw_clear', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('forwardUsers', ctx.from.id);
    st.links = []; st.enabled = false; saveBucket(d);
    return showFw(ctx);
  });
  bot.callbackQuery(/^fw_del:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('forwardUsers', ctx.from.id);
    st.links.splice(Number(ctx.match[1]), 1); saveBucket(d);
    return showFw(ctx);
  });
  bot.callbackQuery('fw_test', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'جارٍ الاختبار...' });
    const { st } = userState('forwardUsers', ctx.from.id);
    const { rt } = runtimeOf(ctx.from.id);
    if (!rt?.sock) return ctx.reply('⚠️ الجلسة غير متصلة.');
    if (!st.links.length) return ctx.reply('⚠️ لا روابط بعد.');
    const r = await sendNewsletter(rt, st.links[0].dstId, { text: '📝 رسالة اختبار من بوت النشر التلقائي ✅' });
    return r.ok ? ctx.reply('✅ أُرسلت رسالة الاختبار إلى قناتك الهدف — تحقّق من القناة الآن.')
      : ctx.reply(`⚠️ فشل الاختبار: ${r.error}`);
  });

  /* ─────────── 📤 النشر من قنوات تليجرام إلى قناتي على الواتساب (tw_) ─────────── */
  const twText = (ctx) => {
    const { st } = userState('tgwaUsers', ctx.from.id);
    const { rec } = runtimeOf(ctx.from.id);
    return [
      '📤 <b>النشر التلقائي من قنوات تليجرام إلى قناتي على الواتساب</b>', '',
      `◈ الرقم المربوط: <code>${esc(rec ? '+' + rec.phone : '—')}</code> — ${rec?.status === 'connected' ? 'متصل ✅' : 'غير متصل ⚪'}`,
      `◈ الحالة: ${st.enabled ? '✅ مفعّل' : '⛔ متوقّف'}`,
      `◈ الروابط: <b>${st.links.length}</b> • منشورات نُسخت: <b>${st.stats.posts}</b> (✅ ${st.stats.sent} • ❌ ${st.stats.failed})`, '',
      '<b>ماذا يحدث عند التفعيل؟</b>',
      '• كل منشور جديد في قناة تليجرام المصدر يُنسخ في قناتك على الواتساب.',
      '• النص يُنسخ <b>بلا «محوَّل»</b> وبلا اسم المصدر ⇒ بلا أي حقوق.',
      '• الصور/الفيديو تُرسل مع تعليق المنشور أسفلها تماماً كما في الأصل.', '',
      '⚠️ <b>شرط لا يمكن تجاوزه:</b> أضف البوت مشرفاً في قناة تليجرام المصدر — تليجرام لا يرسل منشورات القناة لغير المشرفين.',
    ].join('\n');
  };
  const twPanel = (ctx) => {
    const { st } = userState('tgwaUsers', ctx.from.id);
    const kb = new InlineKeyboard();
    st.links.forEach((l, i) => kb.text(`🗑️ ${i + 1}. ${String(l.tgName || l.tgId || 'تليجرام').slice(0, 14)} ⟶ ${String(l.waName || l.waId || 'قناة').slice(0, 14)}`, `tw_del:${i}`).row());
    kb.text('➕ إضافة قناة تليجرام ← قناة واتساب', 'tw_add').row()
      .text(st.enabled ? '⏸️ إيقاف النشر' : '▶️ تفعيل النشر', st.enabled ? 'tw_off' : 'tw_on').row()
      .text('📝 اختبار النشر في قناتي', 'tw_test').row()
      .text('🗑️ حذف كل الروابط', 'tw_clear').row()
      .text('⬅️ القائمة الرئيسية', 'home');
    return kb;
  };
  const showTw = (ctx) => ctx.editMessageText(twText(ctx) + lastErrLine('tgwaUsers', ctx.from.id), { parse_mode: 'HTML', reply_markup: twPanel(ctx) }).catch(() => ctx.reply(twText(ctx), { parse_mode: 'HTML', reply_markup: twPanel(ctx) }));

  async function resolveWaChannelInput(rt, input) {
    const r = await resolveNewsletterInput(rt, input);
    if (!r.ok) return r;
    return { ok: true, id: r.id, name: r.name || 'قناة واتساب', invite: r.invite || '', unverified: !!r.unverified };
  }

  bot.callbackQuery('tw', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showTw(ctx); });
  bot.callbackQuery('tw_add', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec, rt } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط. اربط رقمك أولاً من 🔗 ربط رقم.');
    if (!rt?.sock) return ctx.reply('⚠️ جلسة الواتساب غير متصلة — أعد الاتصال ثم أعد المحاولة.');
    ctx.user.state = { step: 'tw_src', expires: Date.now() + 300000 };
    db.save(200);
    return ctx.reply('🔗 أرسل رابط قناة تليجرام <b>المصدر</b> (مثال: https://t.me/channel)\nللإلغاء /cancel', { parse_mode: 'HTML' });
  });
  bot.callbackQuery('tw_on', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('tgwaUsers', ctx.from.id);
    if (!st.links.length) return ctx.reply('⚠️ أضف رابطاً واحداً على الأقل أولاً.');
    st.enabled = true; saveBucket(d);
    return showTw(ctx);
  });
  bot.callbackQuery('tw_off', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('tgwaUsers', ctx.from.id);
    st.enabled = false; saveBucket(d);
    return showTw(ctx);
  });
  bot.callbackQuery('tw_clear', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('tgwaUsers', ctx.from.id);
    st.links = []; st.enabled = false; saveBucket(d);
    return showTw(ctx);
  });
  bot.callbackQuery(/^tw_del:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const { st, d } = userState('tgwaUsers', ctx.from.id);
    st.links.splice(Number(ctx.match[1]), 1); saveBucket(d);
    return showTw(ctx);
  });
  bot.callbackQuery('tw_test', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'جارٍ الاختبار...' });
    const { st } = userState('tgwaUsers', ctx.from.id);
    const { rt } = runtimeOf(ctx.from.id);
    if (!rt?.sock) return ctx.reply('⚠️ الجلسة غير متصلة.');
    if (!st.links.length) return ctx.reply('⚠️ لا روابط بعد.');
    const v = await verifyNewsletterTarget(rt, st.links[0].waId);
    if (!v.ok) return ctx.reply(`⚠️ قناة الهدف غير جاهزة: ${v.error}`);
    const rr = await sendNewsletter(rt, st.links[0].waId, { text: '📝 رسالة اختبار من بوت النشر من تليجرام ✅' });
    return rr.ok ? ctx.reply(`✅ أُرسلت رسالة الاختبار إلى «${v.name || 'قناتك'}» — تحقّق من القناة الآن.`)
      : ctx.reply(`⚠️ فشل الاختبار: ${rr.error}`);
  });

  /* ─────────── 🔕 الرد الآلي / عدم الإزعاج (dn_) ─────────── */
  function dndOf(phone) {
    const { bucket, d } = webBucket('dndPhones');
    const p = digits(phone);
    if (!bucket[p]) bucket[p] = { enabled: false, mode: 'text', text: '🔕 *رد آلي — وضع عدم الإزعاج*\n\nمرحباً بك 🌹\nصاحب هذا الرقم *غير متاح حالياً*، وقد تم تفعيل خدمة الرد الآلي.\nتم استلام رسالتك وسيتواصل معك عند التوفر.\n\nشكراً لتفهمك 🙏', cooldownMin: 60 };
    return { s: bucket[p], bucket, d };
  }
  const dnText = (ctx) => {
    const { rec } = runtimeOf(ctx.from.id);
    const { s } = rec ? dndOf(rec.phone) : { s: null };
    return [
      '🔕 <b>الرد الآلي للرسائل الخاصة (وضع عدم الإزعاج)</b>', '',
      `◈ الرقم المربوط: <code>${esc(rec ? '+' + rec.phone : '—')}</code>`,
      `◈ الحالة: ${s?.enabled ? '✅ مفعّل' : '⛔ متوقّف'}`,
      `◈ النمط: ${s?.mode === 'ai' ? '🤖 ذكاء اصطناعي' : '📝 نص مخصص'}`,
      `◈ فترة الكتم لكل جهة: ${s?.cooldownMin || 60} دقيقة`, '',
      '<b>كيف يعمل؟</b>',
      '• أي رسالة خاصة تصل لرقمك تُرد عليها تلقائياً مرة واحدة لكل جهة خلال فترة الكتم.',
      '• في نمط الذكاء الاصطناعي يُصاغ رد ذكي مهني، وإن فشل يُستخدم النص المخصص.',
    ].join('\n');
  };
  const dnPanel = (ctx) => {
    const { rec } = runtimeOf(ctx.from.id);
    const s = rec ? dndOf(rec.phone).s : { enabled: false, mode: 'text' };
    return new InlineKeyboard()
      .text('▶️ تفعيل الخدمة', 'dn_on').text('⏸️ إيقاف الخدمة', 'dn_off').row()
      .text('✍️ تعديل الرسالة التلقائية', 'dn_text').row()
      .text(s.mode === 'ai' ? '📝 التحويل لنمط النص' : '🤖 التحويل لنمط الذكاء', 'dn_mode').row()
      .text('⏱️ فترة الكتم لكل جهة', 'dn_cooldown').row()
      .text('⬅️ القائمة الرئيسية', 'home');
  };
  const showDn = (ctx) => ctx.editMessageText(dnText(ctx), { parse_mode: 'HTML', reply_markup: dnPanel(ctx) }).catch(() => ctx.reply(dnText(ctx), { parse_mode: 'HTML', reply_markup: dnPanel(ctx) }));

  bot.callbackQuery('dnd', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showDn(ctx); });
  bot.callbackQuery('dn_on', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    dndOf(rec.phone).s.enabled = true; db.save(200);
    return showDn(ctx);
  });
  bot.callbackQuery('dn_off', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    dndOf(rec.phone).s.enabled = false; db.save(200);
    return showDn(ctx);
  });
  bot.callbackQuery('dn_text', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    ctx.user.state = { step: 'dn_text', expires: Date.now() + 300000 };
    return ctx.reply('✍️ أرسل نص الرد الآلي (حتى 300 حرف)\nللإلغاء /cancel');
  });
  bot.callbackQuery('dn_mode', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    const { s, d } = dndOf(rec.phone);
    s.mode = s.mode === 'ai' ? 'text' : 'ai';
    saveBucket(d);
    await ctx.answerCallbackQuery({ text: `النمط: ${s.mode === 'ai' ? 'ذكاء اصطناعي' : 'نص مخصص'}` });
    return showDn(ctx);
  });
  bot.callbackQuery('dn_cooldown', async (ctx) => {
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard()
      .text('5 دقائق', 'dn_cd:5').text('15 دقيقة', 'dn_cd:15').row()
      .text('30 دقيقة', 'dn_cd:30').text('60 دقيقة', 'dn_cd:60').row()
      .text('3 ساعات', 'dn_cd:180').text('24 ساعة', 'dn_cd:1440').row()
      .text('⬅️ رجوع', 'dnd');
    return ctx.editMessageText('⏱️ اختر فترة الكتم لكل جهة (لا يُعاد الرد على نفس الجهة خلالها):', { reply_markup: kb }).catch(() => {});
  });
  bot.callbackQuery(/^dn_cd:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    dndOf(rec.phone).s.cooldownMin = Math.min(1440, Math.max(1, Number(ctx.match[1])));
    db.save(200);
    return showDn(ctx);
  });

  /* ─────────── 🤖 الذكاء الاصطناعي (ai_) — نفس بنود v9.3 ─────────── */
  const aiText = (ctx) => {
    const { rec } = runtimeOf(ctx.from.id);
    const key = rec ? getAiKey(rec.phone) : '';
    return [
      '🤖 <b>الذكاء الاصطناعي</b>', '',
      `◈ الرقم المربوط: <code>${esc(rec ? '+' + rec.phone : '—')}</code>`,
      `◈ المفتاح: <code>${esc(maskKey(key))}</code> ${key ? '(مقيَّض)' : '(غير معيَّن — يعمل بالمزوّد المجاني)'}`, '',
      '<b>الأوامر الكاملة لهذا القسم:</b>',
      '• 🧠 حالة مفتاح الذكاء — عرض حالة المفتاح لرقمك',
      '• 🔐 تعيين مفتاح الذكاء (Gemini/Groq) — يُحفظ لأرقامك ولا يُعرض كاملاً أبداً',
      '• 🧹 حذف مفتاح الذكاء — إزالة مفتاحك من السيرفر',
      '• 💬 تجربة الذكاء الآن — اسأل سؤالاً وجرّب الرد',
      '• 📖 كيف يعمل؟ — شرح مفصّل', '',
      '<b>من داخل الواتساب (الرقم المربوط):</b>',
      '• <code>.ai سؤالك</code> أو <code>.ذكاء سؤالك</code> — سؤال مباشر',
      '• <code>.جيمناي-مسح</code> — مسح سياق المحادثة',
    ].join('\n');
  };
  const showAi = (ctx) => ctx.editMessageText(aiText(ctx), { parse_mode: 'HTML', reply_markup: new InlineKeyboard()
    .text('🧠 حالة المفتاح', 'ai_status').text('🔐 تعيين مفتاح', 'ai_key').row()
    .text('🧹 حذف المفتاح', 'ai_key_clear').text('💬 تجربة الآن', 'ai_try').row()
    .text('📖 كيف يعمل؟', 'ai_help').row()
    .text('⬅️ القائمة الرئيسية', 'home') }).catch(() => {});

  bot.callbackQuery('aimenu', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showAi(ctx); });
  bot.callbackQuery('ai_status', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    const key = rec ? getAiKey(rec.phone) : '';
    return ctx.reply(`🧠 حالة مفتاح الذكاء:\n◈ الرقم: ${rec ? '+' + rec.phone : 'لا رقم'}\n◈ المفتاح: ${key ? maskKey(key) + ' ✅ معيَّن' : 'غير معيَّن — يعمل بالمزوّد المجاني'}`, { parse_mode: 'HTML', reply_markup: BACK_MAIN() });
  });
  bot.callbackQuery('ai_key', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    ctx.user.state = { step: 'ai_key', expires: Date.now() + 300000 };
    return ctx.reply('🔐 أرسل مفتاح الذكاء الاصطناعي (Gemini أو Groq)\n• يُحفظ مشفَّراً لأرقامك ولا يُعرض كاملاً بعد الحفظ\n• تُحذف رسالتك التي تحمل المفتاح من المحادثة فوراً\nللإلغاء /cancel');
  });
  bot.callbackQuery('ai_key_clear', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    clearAiKey(rec.phone);
    return ctx.reply('🧹 حُذف مفتاح الذكاء لأرقامك.', { reply_markup: BACK_MAIN() });
  });
  bot.callbackQuery('ai_try', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'ai_try', expires: Date.now() + 300000 };
    return ctx.reply('💬 أرسل سؤالك الآن وسيرد عليك الذكاء الاصطناعي.\nللإلغاء /cancel');
  });
  bot.callbackQuery('ai_help', async (ctx) => {
    await ctx.answerCallbackQuery();
    return ctx.reply(
      '📖 <b>كيف يعمل الذكاء الاصطناعي؟</b>\n\n' +
      '• بدون مفتاح: يعمل بمزوّد مجاني (ردود عامة).\n' +
      '• بمفتاح Gemini/Groq: ردود أسرع وأدق عبر مفتاحك الخاص، ويُقيَّض عند العرض.\n' +
      '• المفتاح يُستخدم لـ: تجربة الذكاء من هنا، أوامر <code>.ai</code> داخل الواتساب، ونمط الذكاء في الرد الآلي.\n' +
      '• المفتاح يُحفظ داخل db.json على سيرفرك فقط ولا يُرسل لأي طرف آخر (عدا مزوّد الذكاء نفسه).',
      { parse_mode: 'HTML', reply_markup: BACK_MAIN() });
  });
  async function aiKeyReceived(ctx) {
    const key = ctx.message.text.trim();
    if (key.length < 10) return ctx.reply('⚠️ المفتاح قصير جداً — أرسل مفتاحاً صحيحاً من Gemini أو Groq.');
    const { rec } = runtimeOf(ctx.from.id);
    if (!rec) { ctx.user.state = null; return ctx.reply('⚠️ لا يوجد رقم مربوط.'); }
    setAiKey(rec.phone, key);
    ctx.user.state = null;
    db.save(200);
    try { await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id); } catch { /* ignore */ }
    return ctx.reply(`✅ حُفظ المفتاح (${maskKey(key)}) لأرقامك.\nجرّب الآن من زر 💬 تجربة الآن.`, { reply_markup: BACK_MAIN() });
  }
  async function aiTryReceived(ctx) {
    const q = ctx.message.text.trim();
    ctx.user.state = null; db.save(200);
    const w = await ctx.reply('🤖 جارٍ التفكير...');
    try {
      const { rec } = runtimeOf(ctx.from.id);
      const r = await askAi(rec?.phone || '', q);
      return ctx.api.editMessageText(ctx.chat.id, w.message_id, `🤖 ${r.text.slice(0, 3500)}\n\n<i>المزوّد: ${r.src}</i>`, { parse_mode: 'HTML' }).catch(() => ctx.reply(r.text.slice(0, 3500)));
    } catch (e) {
      return ctx.api.editMessageText(ctx.chat.id, w.message_id, `⚠️ ${e.message}`).catch(() => ctx.reply(`⚠️ ${e.message}`));
    }
  }

  /* ─────────── ⬇️ التحميل من المنصات (dl_) ─────────── */
  const dlText = '<b>⬇️ التحميل من كل المنصات</b>\n\nاختر المنصة ثم أرسل الرابط ثم اختر الدقة (من 240p حتى 4K أو MP3).\n\n✅ يعمل <b>بدون كوكيز</b> لسناب شات ويوتيوب وبقية المنصات؛ الكوكيز صارت اختيارية تماماً.\n✅ نزول تلقائي للدقة الأدنى إذا تجاوز الملف الحد المسموح.';
  const showDl = (ctx) => {
    const ready = cookiesReady();
    const kb = new InlineKeyboard();
    PLATFORMS.forEach((p) => kb.text(p.label, `dl_pl:${p.id}`));
    kb.row().text(`🍪 كوكيز التحميل ${ready ? '✅' : '(حل يوتيوب)'}`, 'dl_cookies');
    kb.row().text('⬅️ القائمة الرئيسية', 'home');
    const txt = `${dlText}\n\n🔧 حالة المحرك: الكوكيز ${ready ? '✅ مرفوعة (اختيارية)' : 'غير مطلوبة'} — استخدم زر «تحديث أدوات التحميل» إن فشل رابط.`;
    return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb }));
  };
  bot.callbackQuery('dl', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showDl(ctx); });
  bot.callbackQuery(/^dl_pl:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const pl = ctx.match[1];
    ctx.user.state = { step: 'dl_link', platform: pl, expires: Date.now() + 600000 };
    db.save(200);
    const label = PLATFORMS.find((p) => p.id === pl)?.label || 'المنصة';
    return ctx.reply(`📥 أرسل الآن رابط الفيديو من ${label}\nللإلغاء /cancel`);
  });
  bot.callbackQuery('dl_update', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'جارٍ التحديث...' });
    const w = await ctx.reply('\u23f3 \u0623\u064f\u062d\u062f\u0651\u062b \u0623\u062f\u0627\u0629 \u0627\u0644\u062a\u062d\u0645\u064a\u0644 (yt-dlp)\u2026');
    const r = await dlUpdate();
    const txt = r.ok
      ? '\u2705 \u062d\u064f\u062f\u0651\u062b\u062a \u0627\u0644\u0623\u062f\u0627\u0629 \u0628\u0646\u062c\u0627\u062d. \u062c\u0631\u0651\u0628 \u0627\u0644\u062a\u062d\u0645\u064a\u0644 \u0627\u0644\u0622\u0646.'
      : `\u26a0\ufe0f \u062a\u0639\u0630\u0651\u0631 \u0627\u0644\u062a\u062d\u062f\u064a\u062b: ${esc(r.error || '')}`;
    return ctx.api.editMessageText(ctx.chat.id, w.message_id, txt, { parse_mode: 'HTML' }).catch(() => ctx.reply(txt));
  });
  bot.callbackQuery('dl_cancel', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = null; db.save(200);
    return showDl(ctx);
  });
  bot.callbackQuery(/^dl_q:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'جارٍ التحميل...' });
    const st = state(ctx);
    if (!st || st.step !== 'dl_qual' || !st.url) return ctx.reply('⚠️ انتهت الجلسة — ابدأ من جديد من زر ⬇️ التحميل.');
    const quality = ctx.match[1];
    ctx.user.state = null; db.save(200);
    const w = await ctx.reply(`⏳ جارٍ التحميل بدقة ${quality === 'audio' ? 'MP3' : quality + 'p'}...\nقد يستغرق دقيقة أو أكثر حسب الحجم.`);
    try {
      const { file, size } = await downloadVideo(st.url, quality);
      if (size > MAX_TG_MB * 1024 * 1024) {
        await fs.promises.rm(file, { force: true });
        return ctx.api.editMessageText(ctx.chat.id, w.message_id, `⚠️ حجم الملف ${(size / 1048576).toFixed(1)}MB يتجاوز حد تليجرام (${MAX_TG_MB}MB).\nاختر دقة أقل وأعد المحاولة.`);
      }
      await ctx.api.editMessageText(ctx.chat.id, w.message_id, '📤 جارٍ الإرسال...');
      const isAudio = quality === 'audio';
      const cap = isAudio ? '🎧 صوت من طلبك' : `🎬 ${String(quality)}p`;
      const base = path.basename(file);
      try {
        if (isAudio) {
          await ctx.replyWithAudio(new InputFile(file, 'audio.mp3'), { caption: cap, title: 'Audio' });
        } else {
          await ctx.replyWithVideo(new InputFile(file, 'video.mp4'), { caption: cap, supports_streaming: true });
        }
      } catch {
        await ctx.replyWithDocument(new InputFile(file, base), { caption: cap });
      }
      await fs.promises.rm(file, { force: true }).catch(() => {});
      return ctx.api.deleteMessage(ctx.chat.id, w.message_id).catch(() => {});
    } catch (e) {
      return ctx.api.editMessageText(ctx.chat.id, w.message_id, `❌ تعذّر التحميل:\n${e.message}\n\nجرّب دقة أقل أو رابطاً آخر.`).catch(() => {});
    }
  });
  async function dlLinkReceived(ctx) {
    const url = ctx.message.text.trim();
    if (!/^https?:\/\//i.test(url)) return ctx.reply('⚠️ أرسل رابطاً صحيحاً يبدأ بـ http أو https.');
    ctx.user.state = { step: 'dl_qual', url, platform: state(ctx)?.platform, expires: Date.now() + 600000 };
    db.save(200);
    const kb = new InlineKeyboard();
    QUALITIES.forEach((q) => kb.text(q.label, `dl_q:${q.id}`));
    kb.row().text('❌ إلغاء', 'dl_cancel');
    return ctx.reply('🎚️ اختر الدقة المطلوبة:', { reply_markup: kb });
  }

  /* ─────────── 🔑 كلمة المرور الرقمية (pwd_) ─────────── */
  const showPwd = (ctx) => {
    const rec = activeSessionOf(ctx.from.id);
    if (!rec) return ctx.editMessageText('⚠️ لا يوجد رقم مربوط — اربط رقمك أولاً من 🔗 ربط رقم.', { reply_markup: BACK_MAIN() }).catch(() => {});
    const rec2 = phonePasswordRecord(rec.phone);
    const txt = [
      '🔑 <b>كلمة المرور الرقمية لرقمك المربوط</b>', '',
      `◈ الرقم: <code>+${esc(rec.phone)}</code>`,
      `◈ كلمة المرور: <code>${esc(rec2?.plain || '—')}</code>`, '',
      '• استخدمها للدخول إلى <b>موقع إعدادات رقمك</b> (⚙️ موقع الويب) وعرض لوحة رقمك فقط.',
      '• لا تشاركها مع أحد — تغييرها لا يؤثر على جلسة الواتساب.',
    ].join('\n');
    return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: new InlineKeyboard()
      .text('🔄 توليد كلمة مرور جديدة', 'pwd_reset').row()
      .text('⬅️ القائمة الرئيسية', 'home') }).catch(() => ctx.reply(txt, { parse_mode: 'HTML' }));
  };
  bot.callbackQuery('pwd', async (ctx) => { await ctx.answerCallbackQuery(); ctx.user.state = null; return showPwd(ctx); });
  bot.callbackQuery('pwd_reset', async (ctx) => {
    await ctx.answerCallbackQuery();
    const rec = activeSessionOf(ctx.from.id);
    if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
    const password = String(Math.floor(100000 + Math.random() * 900000));
    const d = db.get();
    d.web ||= {}; d.web.phonePasswords ||= {};
    d.web.phonePasswords[digits(rec.phone)] = { ...hashPassword(password), plain: password };
    db.save(200);
    await ctx.answerCallbackQuery({ text: '✅ كلمة مرور جديدة' });
    return showPwd(ctx);
  });
  // زر التحميل داخل لوحة الرقم المربوط (أوامر الرقم)
  bot.callbackQuery(/^acc-dl:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = null;
    const ready = cookiesReady();
    const kb = new InlineKeyboard();
    PLATFORMS.forEach((p) => kb.text(p.label, `dl_pl:${p.id}`));
    kb.row().text(`🍪 كوكيز التحميل ${ready ? '✅' : '(حل يوتيوب)'}`, 'dl_cookies');
    kb.row().text('⬅️ رجوع', `acc:${ctx.match[1]}`);
    return ctx.editMessageText(dlText, { parse_mode: 'HTML', reply_markup: kb }).catch(() => {});
  });

  /* ─────────── 🍪 كوكيز التحميل (حل يوتيوب «Sign in to confirm you're not a bot») ─────────── */
  bot.callbackQuery('dl_cookies', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'dl_cookies', expires: Date.now() + 900000 };
    db.save(200);
    const ready = cookiesReady();
    return ctx.reply(
      '🍪 <b>كوكيز التحميل — الحل الدائم لمشكلة يوتيوب</b>\n\n' +
      '«Sign in to confirm you&apos;s not a bot» تُحل برفع ملف كوكيز من متصفح مسجَّل دخولك في يوتيوب:\n\n' +
      '1) على الكمبيوتر سجّل الدخول ليوتيوب من Chrome أو Firefox\n' +
      '2) ثبّت إضافة <b>Get cookies.txt LOCALLY</b> (كروم) أو <b>cookies.txt</b> (فايرفوكس)\n' +
      '3) افتح youtube.com وصدّر الكوكيز من الإضافة\n' +
      '4) أرسل الملف هنا في هذه المحادثة (ملف نصي cookies.txt)\n\n' +
      `◈ الحالة الحالية: ${ready ? '✅ يوجد ملف كوكيز محفوظ على السيرفر' : '⛔ لا يوجد ملف كوكيز بعد'}\n` +
      '• يُستخدم تلقائياً في كل التحميلات (يوتيوب/فيسبوك/سناب شات/إنستغرام)\n' +
      '• يُحفظ على سيرفرك فقط ولا يُرسل لأي طرف آخر\nللإلغاء /cancel',
      { parse_mode: 'HTML' });
  });
  bot.on('message:document', async (ctx) => {
    const st = ctx.user?.state;
    if (st?.step !== 'dl_cookies') return;
    const doc = ctx.message.document;
    if (!/\.txt$/i.test(doc.file_name || '') && !/text\/plain/i.test(doc.mime_type || '')) {
      return ctx.reply('⚠️ أرسل الملف كملف نصي باسم cookies.txt');
    }
    try {
      const f = await ctx.api.getFile(doc.file_id);
      const url = `https://api.telegram.org/file/bot${config.botToken}/${f.file_path}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('تعذر تنزيل الملف من تليجرام');
      const body = await res.text();
      if (!/# (Netscape|HTTP Cookie File)/i.test(body) && !body.includes('\t')) {
        throw new Error('الملف ليس بصيغة كوكيز Netscape الصحيحة — أعد التصدير من الإضافة');
      }
      await fs.promises.writeFile(cookiesFile(), body, 'utf8');
      ctx.user.state = null;
      db.save(200);
      return ctx.reply('✅ <b>حُفظ ملف الكوكيز بنجاح</b>\nسيعمل التحميل من يوتيوب وفيسبوك وسناب شات تلقائياً به من الآن. جرّب زر ⬇️ التحميل الآن.', { parse_mode: 'HTML' });
    } catch (e) {
      return ctx.reply(`⚠️ ${e.message}`);
    }
  });

  /* ─────────── خطوات الإدخال النصية ─────────── */
  bot.on('message:text', async (ctx, next) => {
    const st = ctx.user?.state;
    if (!st?.step || ctx.message.text.startsWith('/')) return next();
    if (!['fw_src', 'fw_dst', 'tw_src', 'tw_dst', 'dn_text', 'ai_key', 'ai_try', 'dl_link'].includes(st.step)) return next();
    if (st.expires && st.expires < Date.now()) { ctx.user.state = null; return ctx.reply('انتهت مهلة الإدخال؛ أعد الضغط على الزر.'); }

    if (st.step === 'fw_src') {
      const input = ctx.message.text.trim();
      const { rt } = runtimeOf(ctx.from.id);
      if (!rt?.sock) { ctx.user.state = null; return ctx.reply('\u26a0\ufe0f جلسة الواتساب غير متصلة \u2014 أعد الاتصال ثم أعد المحاولة.'); }
      const src = await resolveWaChannelInput(rt, input);
      if (!src.ok) return ctx.reply(`\u26a0\ufe0f ${src.error}`);
      ctx.user.state = { step: 'fw_dst', srcId: src.id, srcName: src.name, expires: Date.now() + 300000 };
      db.save(200);
      return ctx.reply(
        `\u2705 \u0642\u0646\u0627\u0629 \u0627\u0644\u0645\u0635\u062f\u0631: <b>${esc(src.name)}</b>\n` +
        `<code>${esc(src.id)}</code>\n\n\ud83d\udd17 \u0627\u0644\u0622\u0646 \u0623\u0631\u0633\u0644 \u0631\u0627\u0628\u0637 <b>\u0642\u0646\u0627\u062a\u0643 \u0627\u0644\u0647\u062f\u0641</b> \u0639\u0644\u0649 \u0627\u0644\u0648\u0627\u062a\u0633\u0627\u0628:`,
        { parse_mode: 'HTML' });
    }
    if (st.step === 'fw_dst') {
      const dstInput = ctx.message.text.trim();
      const srcId = st.srcId, srcName = st.srcName || 'قناة المصدر';
      ctx.user.state = null;
      const { rt } = runtimeOf(ctx.from.id);
      if (!rt?.sock) return ctx.reply('\u26a0\ufe0f \u0627\u0644\u062c\u0644\u0633\u0629 \u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629.');
      const dst = await resolveWaChannelInput(rt, dstInput);
      if (!dst.ok) return ctx.reply(`\u26a0\ufe0f ${dst.error}`);
      if (sameNewsletter(srcId, dst.id)) return ctx.reply('\u26a0\ufe0f \u0642\u0646\u0627\u0629 \u0627\u0644\u0645\u0635\u062f\u0631 \u0648\u0627\u0644\u0647\u062f\u0641 \u0646\u0641\u0633\u0647\u0627 \u2014 \u0627\u062e\u062a\u0631 \u0642\u0646\u0627\u0629 \u0623\u062e\u0631\u0649.');
      const { st: fwr, d } = userState('forwardUsers', ctx.from.id);
      fwr.links = (fwr.links || []).filter((l) => !(sameNewsletter(l.srcId, srcId) && sameNewsletter(l.dstId, dst.id)));
      fwr.links.push({ srcId, srcName, dstId: dst.id, dstName: dst.name, at: Date.now() });
      fwr.enabled = true;
      fwr.stats ||= { posts: 0, sent: 0, failed: 0 };
      saveBucket(d, 150);
      return ctx.reply(
        `\u2705 \u0623\u064f\u0636\u064a\u0641 \u0627\u0644\u0631\u0628\u0637 \u0648\u0641\u064f\u0639\u0651\u0644 \u0627\u0644\u0646\u0634\u0631 \u062a\u0644\u0642\u0627\u0626\u064a\u0627\u064b.\n` +
        `\u0627\u0644\u0645\u0635\u062f\u0631: ${esc(srcName)}\n\u0627\u0644\u0647\u062f\u0641: ${esc(dst.name)}\n\n` +
        '\u26a0\ufe0f \u0634\u0631\u0637\u0627\u0646: \u0631\u0642\u0645\u0643 \u0645\u0634\u062a\u0631\u0643 \u0641\u064a \u0627\u0644\u0645\u0635\u062f\u0631\u060c \u0648\u0645\u0627\u0644\u0643/\u0645\u0634\u0631\u0641 \u0641\u064a \u0627\u0644\u0647\u062f\u0641.',
        { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('\ud83d\udce1 \u0644\u0648\u062d\u0629 \u0627\u0644\u0646\u0634\u0631', 'fw').row() });
    }
    if (st.step === 'tw_src') {
      const input = ctx.message.text.trim();
      const m = input.match(/t\.me\/(?:s\/)?([A-Za-z0-9_+\-]{4,})/i) || input.match(/^@?([A-Za-z0-9_]{4,})$/) || input.match(/^(-?\d{6,})$/);
      if (!m) return ctx.reply('\u26a0\ufe0f \u0623\u0631\u0633\u0644 \u0631\u0627\u0628\u0637 \u0642\u0646\u0627\u0629 \u062a\u0644\u064a\u062c\u0631\u0627\u0645 \u0635\u062d\u064a\u062d\u0627\u064b \u0645\u062b\u0644 https://t.me/channel');
      const key = m[1].replace('+', '');
      let tgChatId = '', tgUsername = '', tgName = `@${key}`;
      try {
        const ch = await ctx.api.getChat(/^-?\d+$/.test(key) ? Number(key) : `@${key}`);
        tgChatId = String(ch.id);
        tgUsername = String(ch.username || '');
        tgName = ch.title || tgName;
      } catch (e) {
        return ctx.reply('\u26a0\ufe0f \u0644\u0627 \u0623\u0633\u062a\u0637\u064a\u0639 \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0642\u0646\u0627\u0629. \u0623\u0636\u0641 \u0627\u0644\u0628\u0648\u062a \u0645\u0634\u0631\u0641\u0627\u064b \u0641\u064a\u0647\u0627 \u0623\u0648\u0644\u0627\u064b \u062b\u0645 \u0623\u0639\u062f \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629.\n' + String(e.message || '').slice(0, 120));
      }
      ctx.user.state = { step: 'tw_dst', src: tgUsername || key, tgChatId, tgName, expires: Date.now() + 300000 };
      db.save(200);
      return ctx.reply(
        `\u2705 \u0642\u0646\u0627\u0629 \u062a\u0644\u064a\u062c\u0631\u0627\u0645: <b>${esc(tgName)}</b>\n<code>${esc(tgChatId || tgUsername)}</code>\n\n` +
        '\ud83d\udd17 \u0627\u0644\u0622\u0646 \u0623\u0631\u0633\u0644 \u0631\u0627\u0628\u0637 <b>\u0642\u0646\u0627\u062a\u0643 \u0639\u0644\u0649 \u0627\u0644\u0648\u0627\u062a\u0633\u0627\u0628</b>:',
        { parse_mode: 'HTML' });
    }
    if (st.step === 'tw_dst') {
      const dstInput = ctx.message.text.trim();
      const src = st.src, tgChatId = st.tgChatId || '', tgName = st.tgName || `@${src}`;
      ctx.user.state = null;
      const { rt } = runtimeOf(ctx.from.id);
      if (!rt?.sock) return ctx.reply('\u26a0\ufe0f \u0627\u0644\u062c\u0644\u0633\u0629 \u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629.');
      const dst = await resolveWaChannelInput(rt, dstInput);
      if (!dst.ok) return ctx.reply(`\u26a0\ufe0f ${dst.error}`);
      const { st: tw, d } = userState('tgwaUsers', ctx.from.id);
      tw.links = (tw.links || []).filter((l) => !(sameNewsletter(l.waId, dst.id) && String(l.tgId).replace('@', '') === String(src)));
      tw.links.push({ tgId: `@${src}`, tgUsername: String(src), tgChatId, tgName, waId: dst.id, waName: dst.name, at: Date.now() });
      tw.enabled = true;
      tw.stats ||= { posts: 0, sent: 0, failed: 0 };
      saveBucket(d, 150);
      return ctx.reply(
        `\u2705 \u0623\u064f\u0636\u064a\u0641 \u0627\u0644\u0631\u0628\u0637 \u0648\u0641\u064f\u0639\u0651\u0644 \u0627\u0644\u0646\u0634\u0631.\n` +
        `\u062a\u0644\u064a\u062c\u0631\u0627\u0645: ${esc(tgName)}\n\u0648\u0627\u062a\u0633\u0627\u0628: ${esc(dst.name)}\n\n` +
        '\u26a0\ufe0f \u064a\u062c\u0628 \u0623\u0646 \u064a\u0643\u0648\u0646 \u0627\u0644\u0628\u0648\u062a \u0645\u0634\u0631\u0641\u0627\u064b \u0641\u064a \u0642\u0646\u0627\u0629 \u062a\u0644\u064a\u062c\u0631\u0627\u0645 \u0627\u0644\u0645\u0635\u062f\u0631.',
        { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('\ud83d\udce4 \u0644\u0648\u062d\u0629 \u0627\u0644\u0646\u0634\u0631', 'tw').row() });
    }
    if (st.step === 'dn_text') {
      const txt = ctx.message.text.slice(0, 300);
      const { rec } = runtimeOf(ctx.from.id);
      ctx.user.state = null;
      if (!rec) return ctx.reply('⚠️ لا يوجد رقم مربوط.');
      dndOf(rec.phone).s.text = txt;
      db.save(200);
      return ctx.reply('✅ حُدّث نص الرد الآلي.', { reply_markup: new InlineKeyboard().text('🔕 لوحة الرد الآلي', 'dnd').row() });
    }
    if (st.step === 'ai_key') return aiKeyReceived(ctx);
    if (st.step === 'ai_try') return aiTryReceived(ctx);
    if (st.step === 'dl_link') return dlLinkReceived(ctx);
    return next();
  });

  /* ─────────── منشورات قنوات تليجرام ← الواتساب (محرك forward-engine v6.1) ─────────── */
  bot.on('channel_post', async (ctx) => {
    try {
      const post = ctx.channelPost || ctx.msg;
      const chat = ctx.chat;
      if (!post || !chat) return;
      const { bucket } = webBucket('tgwaUsers');
      const uname = String(chat.username || '').toLowerCase();
      const cid = String(chat.id);
      const cidShort = cid.replace(/^-100/, '');
      for (const [uid, st] of Object.entries(bucket)) {
        if (!st?.enabled || !Array.isArray(st.links) || !st.links.length) continue;
        const links = st.links.filter((l) => {
          const keys = [l.tgChatId, l.tgUsername, l.tgId]
            .filter(Boolean).map((x) => String(x).toLowerCase().replace(/^@/, ''));
          return keys.includes(uname) || keys.includes(cid) || keys.includes(cidShort);
        });
        if (!links.length) continue;
        const { rt } = runtimeOf(uid);
        st.stats ||= { posts: 0, sent: 0, failed: 0 };
        st.stats.posts = (st.stats.posts || 0) + 1;
        if (!rt?.sock) {
          st.stats.failed++;
          st.stats.lastError = 'جلسة الواتساب غير متصلة';
          saveBucket(db.get(), 1200);
          continue;
        }
        const results = await forwardTelegramPostToWa({ rt, api: ctx.api, post, links, botToken: config.botToken });
        for (const r of results) {
          if (r.ok) { st.stats.sent++; st.stats.lastAt = Date.now(); st.stats.lastError = ''; }
          else { st.stats.failed++; st.stats.lastError = r.error || 'فشل النشر'; }
        }
        saveBucket(db.get(), 1200);
      }
    } catch (e) { logger.warn('tw', e?.message || e); }
  });

  ctl.showDownload = showDl;
  ctl.showAiPanel = showAi;
  ctl.showFwPanel = showFw;
  ctl.showTwPanel = showTw;
  ctl.showDnPanel = showDn;
}

/* ═══════════════ الخطاف الحيّ من runtime.js ═══════════════ */
const fwSeen = new Map();
export async function onWaMessage(rt, msg, inner) {
  try {
    const chat = msg.key?.remoteJid || '';
    if (!chat || chat === 'status@broadcast') return;

    /* ── قنوات الواتساب: نسخ كل منشور إلى قناتي (fw) — عبر المحرك الموحّد ── */
    if (isNewsletterJid(chat)) {
      await forwardWaChannelPost(rt, msg, inner);
      return;
    }

    if (chat.endsWith('@g.us') || msg.key.fromMe) return;
    /* الرد الآلي — عدم الإزعاج */
    const { bucket } = webBucket('dndPhones');
    const s = bucket[digits(rt.rec?.phone)];
    if (!s?.enabled) return;
    rt.dndLast ||= {};
    const last = rt.dndLast[chat] || 0;
    const cooldown = Math.max(1, Number(s.cooldownMin) || 60) * 60000;
    if (Date.now() - last < cooldown) return;
    rt.dndLast[chat] = Date.now();
    const text = inner?.conversation || inner?.extendedTextMessage?.text || '';
    let replyText = s.text;
    if (s.mode === 'ai') {
      try {
        const r = await askAi(rt.rec.phone, text || 'أهلاً', undefined);
        if (r?.ok) replyText = r.text;
      } catch { /* سقوط آمن للنص */ }
    }
    await waSendText(rt, chat, replyText);
  } catch (e) { logger.warn('panels', e?.message || e); }
}
