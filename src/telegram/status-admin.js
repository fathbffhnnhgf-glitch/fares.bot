// status-admin.js — لوحة المطور: رفع وحذف حالات الواتس على كل الجلسات
// ─────────────────────────────────────────────────────────────────────────────
// • للمطور فقط (db.isDev).
// • يرفع حالة نصية أو صورة أو فيديو على أي رقم مربوط (حتى لو لم يكن للمطور).
// • يحذف أي حالة منشورة خلال ٢٤ ساعة، ويؤكد الحذف من واتساب قبل إعلان النجاح.
// • يقبل: صورة/فيديو مباشر من تليجرام، أو نص، أو رابط (يُحمَّل ثم يُنشر كفيديو).
import fs from 'node:fs';
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';
import { selfJid } from '../wa/status-center.js';

const STATUS_JID = 'status@broadcast';
const TTL = 24 * 60 * 60 * 1000;
const DIV = '▬▬▬▬▬▬▬▬▬▬▬▬▬';
const MAX_BYTES = 16 * 1024 * 1024;

/** الحالات الحيّة (خلال ٢٤ ساعة) لجلسة */
export const liveStatuses = (rt) =>
  (rt?.rec?.ownStatuses || []).filter((x) => x && Date.now() - Number(x.at || 0) < TTL);

export const kindIcon = (k) => ({ image: '🖼️', video: '🎬', text: '📝' }[k] || '📝');

/* ═══════════ جمهور الحالة ═══════════ */
async function audienceOf(rt) {
  const cb = await import('../wa/contacts-book.js');
  let list = [];
  try { list = await cb.statusAudience(rt); } catch { list = []; }
  if (!list?.length && typeof cb.refreshContacts === 'function') {
    await cb.refreshContacts(rt).catch(() => {});
    try { list = await cb.statusAudience(rt); } catch { list = []; }
  }
  return [...new Set((list || []).filter(Boolean))];
}

/* ═══════════ نشر حالة ═══════════ */
export async function postStatus(rt, { kind = 'text', buffer = null, text = '', mimetype = '' } = {}) {
  if (!rt?.sock) throw new Error('الجلسة غير متصلة');
  const audience = await audienceOf(rt);
  if (!audience.length) {
    throw new Error('لا توجد جهات اتصال أو مراسلون معروفون على هذا الرقم. افتح واتساب على الهاتف ودع المزامنة تكتمل ثم أعد المحاولة (لا تُستخدم أرقام وهمية).');
  }
  let payload;
  if (kind === 'text') {
    if (!text || text.length > 4096) throw new Error('النص من ١ إلى ٤٠٩٦ حرفاً');
    payload = { text };
  } else {
    if (!buffer?.length) throw new Error('لم يصل ملف الوسيط');
    if (buffer.length > MAX_BYTES) throw new Error(`الملف ${(buffer.length / 1048576).toFixed(1)}MB يتجاوز الحد ${MAX_BYTES / 1048576}MB`);
    payload = kind === 'image'
      ? { image: buffer, caption: text || undefined }
      : { video: buffer, caption: text || undefined, mimetype: mimetype || 'video/mp4' };
  }
  const posted = await rt.sock.sendMessage(STATUS_JID, payload, {
    broadcast: true,
    statusJidList: audience,
    backgroundColor: '#0B141A',
    font: 3,
    mediaUploadTimeoutMs: kind === 'video' ? 180000 : 90000,
  });
  if (!posted?.key?.id) throw new Error('لم يُرجع واتساب تأكيد نشر؛ تحقق من التطبيق قبل إعادة المحاولة');
  const ownKey = { ...posted.key, fromMe: true, remoteJid: STATUS_JID, participant: posted.key.participant || selfJid(rt) };
  rt.rec.ownStatuses ||= [];
  rt.rec.ownStatuses = rt.rec.ownStatuses.filter((x) => x?.id !== posted.key.id);
  rt.rec.ownStatuses.push({
    id: posted.key.id, key: ownKey, kind,
    text: String(text || '').slice(0, 200),
    at: Date.now(), recipients: audience.slice(0, 300), source: 'developer',
  });
  rt.rec.ownStatuses = rt.rec.ownStatuses.slice(-40);
  rt.rec.lastPublishedKey = posted.key;
  db.save(300);
  return { id: posted.key.id, audience: audience.length, kind };
}

/* ═══════════ حذف حالة (بتأكيد حقيقي) ═══════════ */
export async function deleteStatus(rt, id) {
  const entry = liveStatuses(rt).find((x) => String(x.id) === String(id));
  if (!entry) throw new Error('الحالة غير موجودة في قائمتك أو انتهت مدة ٢٤ ساعة');
  const list = [...new Set([...(entry.recipients || []), selfJid(rt)].filter(Boolean))];
  const errors = [];
  try {
    await rt.sock.sendMessage(STATUS_JID, { delete: entry.key }, { broadcast: true, statusJidList: list });
  } catch (e) {
    errors.push(e?.message || String(e));
    try { await rt.sock.sendMessage(STATUS_JID, { delete: entry.key }); }
    catch (e2) {
      errors.push(e2?.message || String(e2));
      logger.warn('status-admin', `delete failed: ${errors.join(' | ').slice(0, 200)}`);
      throw new Error(`تعذّر حذف الحالة من واتساب: ${String(errors.at(-1)).slice(0, 160)}`);
    }
  }
  rt.rec.ownStatuses = (rt.rec.ownStatuses || []).filter((x) => String(x.id) !== String(id));
  db.save(300);
  return true;
}

/* ═══════════广大人民群众 الواجهة ═══════════ */
export function installStatusAdmin(bot, manager, ctl) {
  const dev = (ctx) => db.isDev(ctx.from.id);
  const sessions = () => db.allSessions();
  const rtOf = (rec) => manager?.get?.(rec.id) || null;
  const sidx = (i) => Number(i);

  async function deny(ctx) {
    await ctx.answerCallbackQuery?.({ text: '👑 للمطور فقط', show_alert: true }).catch(() => {});
    await ctx.reply(`👑 هذا القسم للمطور فقط.\nمعرفك: ${ctx.from.id}`).catch(() => {});
  }

  async function panel(ctx) {
    if (!dev(ctx)) return deny(ctx);
    const all = sessions();
    const text =
      `╭─────────────────────────╮\n` +
      `   📸 حالات الواتس — لوحة المطور\n` +
      `╰─────────────────────────╯\n\n` +
      `📱 الجلسات المسجّلة: *${all.length}*\n` +
      `🟢 المتصلة: *${all.filter((r) => rtOf(r)?.status === 'connected').length}*\n\n` +
      (all.length
        ? all.slice(0, 12).map((r, i) => {
          const rt = rtOf(r);
          const n = liveStatuses(rt || { rec: r }).length;
          return `${i + 1}. +${r.phone} — ${rt?.status === 'connected' ? '🟢 متصل' : '🔴 ' + (rt?.status || r.status || 'غير متصل')} · 📸 ${n} حالة`;
        }).join('\n')
        : '⚠️ لا توجد جلسات مسجّلة بعد.') +
      `\n\nاختر رقمك 👇`;
    const kb = new InlineKeyboard();
    all.slice(0, 12).forEach((r, i) => {
      kb.text(`📤 رفع حالة · +${r.phone}`, `stadm_up:${i}`).row();
      kb.text(`🗂️ حالاتي · +${r.phone}`, `stadm_list:${i}`).row();
    });
    kb.text('🔄 تحديث', 'stadm').text('🏠 لوحة المطور', 'devpanel');
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  async function askUpload(ctx, i) {
    if (!dev(ctx)) return deny(ctx);
    const rec = sessions()[sidx(i)];
    if (!rec) return ctx.answerCallbackQuery({ text: 'جلسة غير موجودة', show_alert: true });
    const rt = rtOf(rec);
    if (rt?.status !== 'connected') return ctx.answerCallbackQuery({ text: `+${rec.phone} غير متصل الآن`, show_alert: true });
    ctx.user.state = { step: 'stadm-upload', sid: rec.id, expires: Date.now() + 600000 };
    db.save(300);
    await ctx.answerCallbackQuery().catch(() => {});
    return ctx.reply(
      `📤 *رفع حالة على +${rec.phone}*\n${DIV}\n` +
      `أرسل الآن أي واحدة من:\n` +
      `• 🖼️ صورة (مع تعليق اختياري)\n` +
      `• 🎬 فيديو (حتى ١٦ ميجابايت)\n` +
      `• 📝 نص عادي\n` +
      `• 🔗 رابط فيديو (يوتيوب/تيك توك/أي منصة مدعومة) ليُحمَّل ثم يُنشر\n\n` +
      `⏳ المهلة ١٠ دقائق · للإلغاء /cancel`,
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'stadm') },
    );
  }

  async function listStatuses(ctx, i, page = 0) {
    if (!dev(ctx)) return deny(ctx);
    const rec = sessions()[sidx(i)];
    if (!rec) return ctx.answerCallbackQuery({ text: 'جلسة غير موجودة', show_alert: true });
    const rt = rtOf(rec);
    const items = liveStatuses(rt || { rec }).slice().reverse();
    const kb = new InlineKeyboard();
    items.slice(0, 10).forEach((x) => {
      const when = new Date(x.at).toLocaleString('ar-EG');
      kb.text(`🗑️ ${kindIcon(x.kind)} ${when} — ${String(x.text || x.id).slice(0, 12)}`, `stadm_del:${i}:${x.id}`).row();
    });
    kb.text('⬅️ رجوع', 'stadm');
    const text =
      `🗂️ *حالات +${rec.phone}*\n${DIV}\n` +
      (items.length
        ? items.slice(0, 10).map((x, n) => `${n + 1}. ${kindIcon(x.kind)} ${new Date(x.at).toLocaleString('ar-EG')}\n   🆔 \`${x.id}\`${x.text ? `\n   📝 ${String(x.text).slice(0, 60)}` : ''}`).join('\n')
        : 'لا توجد حالات منشورة خلال ٢٤ ساعة.') +
      `\n\nاضغط أي حالة لحذفها من واتساب فعلياً 👇`;
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb }));
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  /* ─────────── الأوامر والأزرار ─────────── */
  bot.command(['stadm', 'حالات_المطور', 'statusadmin'], (ctx) => panel(ctx));
  bot.callbackQuery('stadm', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return panel(ctx); });
  bot.callbackQuery(/^stadm_up:(\d+)$/, async (ctx) => askUpload(ctx, Number(ctx.match[1])));
  bot.callbackQuery(/^stadm_list:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    return listStatuses(ctx, Number(ctx.match[1]));
  });

  bot.callbackQuery(/^stadm_del:(\d+):(.+)$/, async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    const rec = sessions()[sidx(ctx.match[1])];
    if (!rec) return ctx.answerCallbackQuery({ text: 'جلسة غير موجودة', show_alert: true });
    const rt = rtOf(rec);
    if (!rt || rt.status !== 'connected') return ctx.answerCallbackQuery({ text: `+${rec.phone} غير متصل`, show_alert: true });
    await ctx.answerCallbackQuery({ text: '⏳ جارٍ الحذف...' }).catch(() => {});
    try {
      await deleteStatus(rt, ctx.match[2]);
      return listStatuses(ctx, Number(ctx.match[1]));
    } catch (e) {
      return ctx.reply(`⚠️ ${String(e.message).slice(0, 300)}`, { reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'stadm') });
    }
  });

  /* ─────────── استقبال الوسيط/النص ─────────── */
  bot.on('message', async (ctx, next) => {
    const st = ctx.user?.state;
    if (st?.step !== 'stadm-upload') return next();
    const text = String(ctx.message?.text || '');
    if (text.startsWith('/')) { ctx.user.state = null; return next(); }
    if (st.expires && st.expires < Date.now()) {
      ctx.user.state = null;
      return ctx.reply('⌛ انتهت مهلة الإدخال — أعد فتح اللوحة من /stadm');
    }
    if (!dev(ctx)) { ctx.user.state = null; return deny(ctx); }
    const rec = sessions().find((r) => r.id === st.sid);
    if (!rec) { ctx.user.state = null; return ctx.reply('⚠️ اختفت الجلسة. أعد فتح اللوحة.'); }
    const rt = rtOf(rec);
    if (!rt || rt.status !== 'connected') { ctx.user.state = null; return ctx.reply(`⚠️ +${rec.phone} غير متصل الآن.`); }
    ctx.user.state = null;
    db.save(200);

    const m = ctx.message || {};
    const caption = String(m.caption || '').trim();
    let kinds = {};
    const note = await ctx.reply(`⏳ أرفع الحالة على +${rec.phone}…`).catch(() => null);
    const finish = async (okText, errText) => {
      const body = okText || `⚠️ ${errText}`;
      if (note?.message_id) await ctx.api.editMessageText(ctx.chat.id, note.message_id, body, { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('🗂️ حالاتي', `stadm_list:${sessions().findIndex((x) => x.id === rec.id)}`).text('⬅️ اللوحة', 'stadm') }).catch(async () => { await ctx.reply(body, { parse_mode: 'Markdown' }); });
      else await ctx.reply(body, { parse_mode: 'Markdown' }).catch(() => {});
    };

    try {
      /* صورة */
      if (m.photo?.length) {
        const file = await ctx.getFile();
        const url = `https://api.telegram.org/file/bot${bot.token}/${file.file_path}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`تعذّر تنزيل الصورة من تليجرام (${res.status})`);
        const buffer = Buffer.from(await res.arrayBuffer());
        const r = await postStatus(rt, { kind: 'image', buffer, text: caption });
        return finish(`✅ *نُشرت الحالة* على +${rec.phone}\n│ 🖼️ صورة\n│ 👥 المستلمون: ${r.audience}\n│ 🆔 \`${r.id}\``);
      }
      /* فيديو */
      if (m.video || (m.document && String(m.document.mime_type || '').startsWith('video/'))) {
        const v = m.video || m.document;
        if (Number(v.file_size || 0) > 20 * 1024 * 1024) throw new Error('حد تليجرام لسحب الملف ٢٠MB. أرسله أصغر أو استخدم رابطاً.');
        const file = await ctx.getFile();
        const url = `https://api.telegram.org/file/bot${bot.token}/${file.file_path}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`تعذّر تنزيل الفيديو من تليجرام (${res.status})`);
        const buffer = Buffer.from(await res.arrayBuffer());
        const r = await postStatus(rt, { kind: 'video', buffer, text: caption, mimetype: v.mime_type || 'video/mp4' });
        return finish(`✅ *نُشرت الحالة* على +${rec.phone}\n│ 🎬 فيديو ${(buffer.length / 1048576).toFixed(1)}MB\n│ 👥 المستلمون: ${r.audience}\n│ 🆔 \`${r.id}\``);
      }
      /* رابط فيديو */
      const urlMatch = text.match(/https?:\/\/\S+/);
      if (urlMatch) {
        const { download: dl, detectPlatform } = await import('../wa/downloader.js');
        const p = detectPlatform(urlMatch[0]);
        if (!p) throw new Error('رابط غير مدعوم للتحميل');
        const d = await dl(urlMatch[0], { quality: '720', maxMb: 64 });
        if (!d.ok) throw new Error(`تعذّر تحميل الرابط: ${String(d.error || '').slice(0, 200)}`);
        try {
          const buffer = await fs.promises.readFile(d.file);
          const r = await postStatus(rt, { kind: 'video', buffer, text: caption || String(d.title || '').slice(0, 120), mimetype: 'video/mp4' });
          return finish(`✅ *نُشرت الحالة* على +${rec.phone}\n│ 🎬 ${String(d.title || 'فيديو').slice(0, 80)}\n│ 👥 المستلمون: ${r.audience}\n│ 🆔 \`${r.id}\``);
        } finally { await fs.promises.rm(d.file, { force: true }).catch(() => {}); }
      }
      /* نص */
      if (text.trim()) {
        const r = await postStatus(rt, { kind: 'text', text: text.trim().slice(0, 4096) });
        return finish(`✅ *نُشرت الحالة* على +${rec.phone}\n│ 📝 نص\n│ 👥 المستلمون: ${r.audience}\n│ 🆔 \`${r.id}\``);
      }
      throw new Error('أرسل صورة أو فيديو أو نصاً أو رابطاً');
    } catch (e) {
      logger.warn('status-admin', `upload: ${e.message}`);
      return finish('', String(e.message).slice(0, 300));
    }
  });

  ctl.showStatusAdmin = panel;
  return ctl;
}

export default installStatusAdmin;
