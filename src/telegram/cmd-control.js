// cmd-control.js — لوحة المطور للتحكم الكامل بأوامر الواتساب
// ─────────────────────────────────────────────────────────────────────────────
// • للمطور فقط (db.isDev) — لا يصل إليها أي مستخدم عادي.
// • الإيقاف عالمي: يُطبَّق فوراً على **كل الجلسات المسجّلة** لأن الفحص يحدث
//   لحظة تنفيذ الأمر داخل runtime (بلا حاجة لإعادة تشغيل أي جلسة).
// • يُحفظ في قاعدة البيانات (dev.globalDisabledCmds) فلا يُفقد بعد إعادة التشغيل.
// • لا يمكن إيقاف أمر «صلاحية» حتى لا يُقفل المطور نفسه خارج التحكم.
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { list as listCommands, resolve } from '../wa/commands/index.js';
import logger from '../utils/logger.js';

const PAGE = 12;
const PROTECTED = new Set(['صلاحية']);
const DIV = '▬▬▬▬▬▬▬▬▬▬▬▬▬';

/** القائمة العالمية الحقيقية (محفوظة داخل dev لأن المفتاح موجود في المخطط) */
export function globalDisabled() {
  const d = db.get();
  d.dev ||= {};
  d.dev.globalDisabledCmds ||= [];
  return d.dev.globalDisabledCmds;
}

export const isGloballyDisabled = (name) => globalDisabled().includes(String(name || ''));

export function setGlobalDisabled(name, off) {
  const key = String(name || '').trim();
  if (!key || PROTECTED.has(key)) return { ok: false, error: 'هذا الأمر محمي ولا يمكن إيقافه' };
  const arr = globalDisabled();
  const has = arr.includes(key);
  const d = db.get();
  d.dev.globalDisabledCmds = off
    ? [...new Set([...arr, key])]
    : arr.filter((x) => x !== key);
  db.save(200);
  return { ok: true, disabled: off, changed: has !== off, total: d.dev.globalDisabledCmds.length };
}

export function setAllGlobalDisabled(off) {
  const d = db.get();
  d.dev ||= {};
  if (off) {
    const all = listCommands().map((x) => x.name).filter((n) => !PROTECTED.has(n));
    d.dev.globalDisabledCmds = all;
  } else {
    d.dev.globalDisabledCmds = [];
  }
  db.save(200);
  return { ok: true, count: d.dev.globalDisabledCmds.length };
}

export function commandStats() {
  const all = listCommands();
  const off = new Set(globalDisabled());
  const enabled = all.filter((c) => !off.has(c.name)).length;
  return { total: all.length, enabled, disabled: all.length - enabled, sessions: db.allSessions().length };
}

export function installCmdControl(bot, manager, ctl) {
  const guard = async (ctx) => {
    if (!db.isDev(ctx.from.id)) {
      await ctx.answerCallbackQuery?.({ text: '👑 للمطور فقط', show_alert: true }).catch(() => {});
      await ctx.reply(`👑 هذه اللوحة للمطور فقط.\nمعرفك: ${ctx.from.id}`).catch(() => {});
      return false;
    }
    return true;
  };

  async function panel(ctx, page = 0) {
    if (!(await guard(ctx))) return;
    const all = listCommands().slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const off = new Set(globalDisabled());
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    page = Math.max(0, Math.min(pages - 1, Number(page) || 0));
    const slice = all.slice(page * PAGE, (page + 1) * PAGE);
    const st = commandStats();
    const text =
      `╭─────────────────────────╮\n` +
      `   🧩 التحكم بأوامر الواتساب\n` +
      `╰─────────────────────────╯\n\n` +
      `👑 للمطور فقط\n` +
      `📚 إجمالي الأوامر: *${st.total}*\n` +
      `✅ المفعّل: *${st.enabled}*\n` +
      `⛔ الموقوف عالمياً: *${st.disabled}*\n` +
      `📱 الجلسات المسجّلة: *${st.sessions}* — يُطبَّق على كلها فوراً\n\n` +
      `🗂️ الصفحة ${page + 1}/${pages}\n${DIV}`;
    const kb = new InlineKeyboard();
    for (const c of slice) {
      kb.text(`${off.has(c.name) ? '⛔' : '✅'} ${c.name}`, `cmdt:${c.name}`).row();
    }
    if (page > 0) kb.text('⬅️', `cmdp:${page - 1}`);
    kb.text(`${page + 1}/${pages}`, 'cmdnop');
    if (page < pages - 1) kb.text('➡️', `cmdp:${page + 1}`);
    kb.row();
    kb.text('⛔ إيقاف كل الأوامر', 'cmdall:1').text('✅ تشغيل كل الأوامر', 'cmdall:0').row();
    kb.text('🔄 تحديث', `cmdp:${page}`).text('🏠 لوحة المطور', 'devpanel');
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  const cmd = async (name) => resolve(name) || listCommands().find((c) => c.name === name) || null;

  bot.command(['cmdc', 'الاوامر_العالمية', 'globalcmds'], (ctx) => panel(ctx, 0));
  bot.callbackQuery(/^cmdp:(\d+)$/, async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return panel(ctx, Number(ctx.match[1])); });
  bot.callbackQuery('cmdnop', async (ctx) => ctx.answerCallbackQuery({ text: 'صفحة حالية' }).catch(() => {}));

  bot.callbackQuery(/^cmdt:(.+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const def = await cmd(ctx.match[1]);
    const name = def?.name || ctx.match[1];
    const off = !isGloballyDisabled(name);
    const r = setGlobalDisabled(name, off);
    if (!r.ok) return ctx.answerCallbackQuery({ text: r.error, show_alert: true });
    const sessions = db.allSessions();
    await ctx.answerCallbackQuery({
      text: `${off ? '⛔ أُوقف' : '✅ شُغّل'} «${name}» على ${sessions.length} جلسة`,
      show_alert: true,
    });
    return panel(ctx, 0);
  });

  bot.callbackQuery(/^cmdall:([01])$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const off = ctx.match[1] === '1';
    const r = setAllGlobalDisabled(off);
    await ctx.answerCallbackQuery({
      text: off ? `⛔ أُوقفت ${r.count} أمراً على كل الجلسات` : '✅ شُغّلت كل الأوامر على كل الجلسات',
      show_alert: true,
    });
    return panel(ctx, 0);
  });

  /* 🩺 فحص محرك يوتيوب — يكشف الحجب برسالة دقيقة بدل «فشل التحميل» */
  bot.callbackQuery('dlfix', async (ctx) => {
    if (!(await guard(ctx))) return;
    await ctx.answerCallbackQuery({ text: '⏳ جاري الفحص...' }).catch(() => {});
    const { youtubeDoctor, youtubeProbe } = await import('../wa/yt-hardening.js');
    const doc = await youtubeDoctor();
    const probe = await youtubeProbe();
    const okLine = (v, t, f) => `${v ? '✅' : '❌'} ${v ? t : f}`;
    const text =
      `🩺 *فحص محرك التحميل*\n${DIV}\n` +
      `${okLine(doc.ytdlpOk, `yt-dlp ${doc.ytdlp}`, 'yt-dlp غير مثبّت')}\n` +
      `${okLine(doc.ffmpeg, 'ffmpeg متاح', 'ffmpeg غير مثبّت (بعض الجودات لن تُدمج)')}\n` +
      `${okLine(doc.cookies, 'ملف cookies.txt موجود', 'لا يوجد cookies.txt')}\n` +
      `${okLine(doc.poToken, 'PO Token مضبوط', 'لا يوجد YT_PO_TOKEN')}\n` +
      `🔁 مجموعات العملاء المجرّبة: ${doc.clients}\n` +
      `🧩 Node: \`${String(doc.node).split('/').pop()}\`\n\n` +
      `${DIV}\n*اختبار تحميل حقيقي:*\n` +
      (probe.ok
        ? '✅ نجح استخراج فيديو يوتيوب من هذا السيرفر.'
        : `❌ فشل — النوع: \`${probe.kind}\`\n${probe.hint}\n\n\`${String(probe.raw || '').slice(0, 200)}\``);
    const kb = new InlineKeyboard().text('🔄 إعادة الفحص', 'dlfix').text('🏠 لوحة المطور', 'devpanel');
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb }));
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  });

  ctl.showCmdControl = panel;
  ctl.globalDisabled = globalDisabled;
  return ctl;
}

export default installCmdControl;
