// ═══════════════════════════════════════════════════════════════════════════
// addon-commands.js — أوامر الإضافات المدفوعة في بوت التليجرام
// ───────────────────────────────────────────────────────────────────────────
// • /addons  : قائمة إضافات مصنّفة بأزرار (تفعيل/إيقاف بضغطة) — مجانية لكل
//              شخص عنده رقم مربوط في البوت.
// • كل إضافة مفعّلة تظهر كأمر حقيقي في «زر القائمة» (Menu Button) الخاص
//   بمحادثة المستخدم عبر setMyCommands بنطاق BotCommandScopeChat، ويُحدَّث
//   فوراً عند كل تفعيل/إيقاف. حد تليجرام 100 أمر للنطاق يُدار تلقائياً:
//   زر /addons ثابت + الأوامر الأساسية + أكبر عدد من إضافاتك المفعّلة،
//   والباقي كله متاح دائماً من داخل /addons.
// • التفعيل يُطبَّق لحظياً على الرقم المربوط (features.js ← Baileys) ويُزامن
//   مع بقية سيرفرات الكلاستر.
// ───────────────────────────────────────────────────────────────────────────
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';
import {
  allAddons, addonGroups, addonsCount, getAddon, addonsOf,
  setAddon, disableAllAddons, addonSummary,
} from '../wa/addons.js';

/* الأوامر الأساسية العامة (نفس قائمة index.js) — تبقى ظاهرة دائماً في زر القائمة */
const BASE_COMMANDS = [
  ['start', 'القائمة الرئيسية'], ['link', 'ربط رقم واتساب بكود اقتران'], ['accounts', 'أرقامي المربوطة'],
  ['status', 'حالة الجلسات'], ['emoji', 'إيموجي التفاعل على الحالات'], ['emojimode', 'نمط التفاعل مع الحالات'],
  ['engine', 'محرك الحالات'], ['ghost', 'وضع الشبح'], ['antidelete', 'مضاد الحذف'],
  ['antiviewonce', 'كشف العرض لمرة واحدة'], ['privacy', 'الخصوصية'], ['welcome', 'ترحيب الأعضاء'],
  ['goodbye', 'وداع الأعضاء'], ['pick', 'الرقم النشط'], ['site', 'مواقع البوت'],
  ['allcmds', 'كل الأوامر بالأزرار'], ['autoview', 'المشاهدة التلقائية للحالات'], ['autoreact', 'التفاعل التلقائي للحالات'],
  ['autoreply', 'الرد التلقائي على الحالات'], ['replytext', 'نص الرد على الحالات'], ['prefix', 'بادئة أوامر الواتساب'],
  ['cmds', 'أوامر الواتساب المتاحة'], ['find', 'البحث عن أمر'], ['report', 'تقرير استخدامي'],
  ['ping', 'سرعة الاستجابة'], ['coins', 'العملات والتفاعلات'], ['invite', 'رابط دعوتي'],
];
const TG_LIMIT = 100; // الحد الأقصى لأوامر زر القائمة في نطاق واحد

const PAGE = 12;      // إضافات لكل صفحة داخل القسم
const GRID = 2;       // عدد الأزرار في الصف

const clip = (t, n) => { const s = String(t || ''); return s.length <= n ? s : s.slice(0, n - 1) + '…'; };
const cleanDesc = (t) => clip(String(t || '').replace(/[*_`\[\]~>|#]/g, '').trim() || 'إضافة', 60);

export function installAddons(bot, manager, ctl) {
  const A = () => allAddons();
  const G = () => addonGroups();

  const hasNumbers = (userId) => db.sessionsOf(userId).length > 0;

  /* ── تحديث زر القائمة (Menu Button) لمحادثة المستخدم ── */
  async function syncMenu(api, userId, chatId) {
    try {
      const state = addonsOf(userId);
      const enabled = A().filter((a) => state[a.slug]);
      const head = [{ command: 'addons', description: '🧩 الإضافات المدفوعة — قائمة التفعيل' }];
      const base = BASE_COMMANDS.map(([c, d]) => ({ command: c, description: d }));
      const addonCmds = enabled.map((a) => ({ command: a.slug, description: cleanDesc(a.name) }));
      let cmds;
      let overflow = false;
      if (head.length + addonCmds.length + base.length <= TG_LIMIT) {
        cmds = [...head, ...addonCmds, ...base];
      } else {
        // تجاوز حد تليجرام (100): نُبقي /addons + الأساسية ونملأ الباقي بإضافاتك
        overflow = true;
        const room = TG_LIMIT - head.length - base.length;
        cmds = [...head, ...addonCmds.slice(0, Math.max(0, room)), ...base];
      }
      await api.setMyCommands(cmds, { scope: { type: 'chat', chat_id: Number(chatId) } });
      return { ok: true, shown: cmds.length, overflow, enabled: enabled.length };
    } catch (e) {
      logger.warn('addons-menu', `sync: ${e.message}`);
      return { ok: false, error: e.message };
    }
  }

  /* ── القائمة الرئيسية للإضافات ── */
  async function showHome(ctx, edit = true) {
    const uid = ctx.from.id;
    const sum = addonSummary(uid);
    const nums = db.sessionsOf(uid);
    const txt =
      `🧩 *الإضافات المدفوعة* — ${sum.total} إضافة\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `✅ المفعّل عندك: *${sum.on}* إضافة\n` +
      `📱 أرقامك المربوطة: *${nums.length}*\n\n` +
      `• كل الإضافات *مجانية* لأي شخص عنده رقم مربوط في البوت.\n` +
      `• التفعيل يُطبَّق *فوراً* على الرقم المربوط دون إعادة تشغيل.\n` +
      `• كل إضافة تُفعّلها يظهر أمرها في *زر القائمة* ☰ أعلى المحادثة.\n` +
      `• إضافاتك محفوظة وتُطبَّق تلقائياً على أي رقم تربطه لاحقاً.` +
      (nums.length ? '' : `\n\n⚠️ لا يوجد رقم مربوط — اربط رقمك أولاً عبر /link`) +
      `\n\nاختر قسماً 👇 أو أرسل /adoff لتعطيل الكل`;
    const kb = new InlineKeyboard();
    for (const g of G()) kb.text(`${g.icon} ${clip(g.name, 22)} (${g.addons.length})`, `adc:g:${g.key}:0`).row();
    kb.text('📋 كل إضافاتي المفعّلة', 'admine:0').row();
    if (sum.on) kb.text('⛔ تعطيل كل الإضافات', 'adoff').row();
    kb.text('⬅️ القائمة الرئيسية', 'home');
    const payload = { text: txt, parse_mode: 'Markdown', reply_markup: kb };
    if (edit && ctx.callbackQuery) return ctx.editMessageText(txt, payload).catch(() => ctx.reply(txt, payload));
    return ctx.reply(txt, payload);
  }

  /* ── صفحة قسم ── */
  async function showGroup(ctx, groupKey, page, edit = true) {
    const uid = ctx.from.id;
    const g = G().find((x) => x.key === groupKey);
    if (!g) return showHome(ctx, edit);
    const state = addonsOf(uid);
    const on = g.addons.filter((a) => state[a.slug]).length;
    const pages = Math.max(1, Math.ceil(g.addons.length / PAGE));
    page = Math.max(0, Math.min(pages - 1, Number(page) || 0));
    const txt =
      `${g.icon} *${g.name}*\n${g.desc}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `✅ مفعّل في هذا القسم: *${on}/${g.addons.length}* — الصفحة ${page + 1}/${pages}\n\n` +
      `اضغط على أي إضافة لتفعيلها أو إيقافها — يُطبَّق التغيير فوراً على رقمك المربوط.`;
    const kb = new InlineKeyboard();
    for (let i = 0; i < g.addons.length; i += GRID) {
      g.addons.slice(i, i + GRID).forEach((a) => {
        const mark = state[a.slug] ? '✅' : '❌';
        kb.text(`${mark} ${clip(a.name, 26)}`, `adtoggle:${a.slug}:${groupKey}:${page}`);
      });
      kb.row();
    }
    if (pages > 1) {
      if (page > 0) kb.text('⟵ السابق', `adc:g:${groupKey}:${page - 1}`);
      kb.text(`${page + 1}/${pages}`, 'noop');
      if (page < pages - 1) kb.text('التالي ⟶', `adc:g:${groupKey}:${page + 1}`);
      kb.row();
    }
    kb.text('🧩 كل الأقسام', 'addons').text('⬅️ القائمة الرئيسية', 'home').row();
    const payload = { text: txt, parse_mode: 'Markdown', reply_markup: kb };
    if (edit && ctx.callbackQuery) return ctx.editMessageText(txt, payload).catch(() => ctx.reply(txt, payload));
    return ctx.reply(txt, payload);
  }

  /* ── قائمة إضافاتي المفعّلة ── */
  async function showMine(ctx, page, edit = true) {
    const uid = ctx.from.id;
    const state = addonsOf(uid);
    const on = A().filter((a) => state[a.slug]);
    const per = 14;
    const pages = Math.max(1, Math.ceil(on.length / per));
    page = Math.max(0, Math.min(pages - 1, Number(page) || 0));
    const slice = on.slice(page * per, (page + 1) * per);
    const txt = on.length
      ? `📋 *إضافاتي المفعّلة* (${on.length}) — صفحة ${page + 1}/${pages}\n━━━━━━━━━━━━━━━━━━\n` +
        slice.map((a, i) => `${page * per + i + 1}. ${a.icon} ${a.name}\n    ↳ /${a.slug} — ${a.cat}`).join('\n') +
        `\n\n💡 كل أمر من الأوامر أعلاه يعمل أيضاً من زر القائمة ☰ — إرساله يُبدّل حالته (تفعيل⇄إيقاف).`
      : `📋 لا توجد إضافات مفعّلة بعد.\nافتح /addons واختر ما يناسبك — كلها مجانية.`;
    const kb = new InlineKeyboard();
    if (pages > 1) {
      if (page > 0) kb.text('⟵ السابق', `admine:${page - 1}`);
      kb.text(`${page + 1}/${pages}`, 'noop');
      if (page < pages - 1) kb.text('التالي ⟶', `admine:${page + 1}`);
      kb.row();
    }
    if (on.length) kb.text('⛔ تعطيل الكل', 'adoff').row();
    kb.text('🧩 كل الأقسام', 'addons').text('⬅️ القائمة الرئيسية', 'home').row();
    const payload = { text: txt, parse_mode: 'Markdown', reply_markup: kb };
    if (edit && ctx.callbackQuery) return ctx.editMessageText(txt, payload).catch(() => ctx.reply(txt, payload));
    return ctx.reply(txt, payload);
  }

  /* ── /addons ── */
  bot.command(['addons', 'add_addons', 'الاضافات', 'اضافات', 'الإضافات'], async (ctx) => {
    try { await syncMenu(ctx.api, ctx.from.id, ctx.chat.id); } catch { /* معزول */ }
    return showHome(ctx, false);
  });

  /* ── /adoff : تعطيل الكل ── */
  bot.command(['adoff', 'تعطيل_الاضافات'], async (ctx) => {
    if (!hasNumbers(ctx.from.id)) return ctx.reply('🔗 اربط رقمك أولاً عبر /link ثم استخدم الإضافات.');
    const n = await disableAllAddons(ctx.from.id, manager);
    await syncMenu(ctx.api, ctx.from.id, ctx.chat.id);
    return ctx.reply(`✅ تم تعطيل ${n} إضافة على كل أرقامك.`, { reply_markup: new InlineKeyboard().text('🧩 الإضافات', 'addons').text('🏠 الرئيسية', 'home').row() });
  });

  /* ── أزرار التنقل ── */
  bot.callbackQuery('addons', async (ctx) => { await ctx.answerCallbackQuery(); return showHome(ctx, true); });
  bot.callbackQuery(/^adc:g:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showGroup(ctx, ctx.match[1], ctx.match[2], true);
  });
  bot.callbackQuery(/^admine:(\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); return showMine(ctx, ctx.match[1], true); });

  /* ── تبديل إضافة من الأزرار ── */
  bot.callbackQuery(/^adtoggle:([^:]+):([^:]*):(\d+)$/, async (ctx) => {
    const [, slug, groupKey, page] = ctx.match;
    const ad = getAddon(slug);
    if (!ad) return ctx.answerCallbackQuery({ text: 'إضافة غير معروفة', show_alert: true });
    if (!hasNumbers(ctx.from.id)) {
      await ctx.answerCallbackQuery({ text: '🔗 اربط رقمك أولاً عبر /link', show_alert: true });
      return;
    }
    const r = await setAddon(ctx.from.id, slug, undefined, manager);
    if (!r.ok) return ctx.answerCallbackQuery({ text: r.error || 'فشل التطبيق', show_alert: true });
    await ctx.answerCallbackQuery({ text: `${r.value ? '✅ مُفعّلة' : '⛔ موقوفة'} — ${clip(ad.name, 30)}${r.applied ? ` (${r.applied} رقم)` : ''}` });
    try { await syncMenu(ctx.api, ctx.from.id, ctx.chat.id); } catch { /* معزول */ }
    if (groupKey) return showGroup(ctx, groupKey, page, true);
    return showHome(ctx, true);
  });

  /* ── تعطيل الكل من زر ── */
  bot.callbackQuery('adoff', async (ctx) => {
    if (!hasNumbers(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'اربط رقمك أولاً', show_alert: true });
    const n = await disableAllAddons(ctx.from.id, manager);
    await ctx.answerCallbackQuery({ text: `تم تعطيل ${n} إضافة` });
    try { await syncMenu(ctx.api, ctx.from.id, ctx.chat.id); } catch { /* معزول */ }
    return showHome(ctx, true);
  });

  /* ── إرسال أمر إضافة من زر القائمة يبدّل حالتها ── */
  const slugs = A().map((a) => a.slug);
  if (slugs.length) {
    bot.command(slugs, async (ctx) => {
      const raw = String(ctx.message.text || '').replace(/^\//, '').split(/[\s@]/)[0].toLowerCase();
      const ad = getAddon(raw);
      if (!ad) return;
      if (!hasNumbers(ctx.from.id)) return ctx.reply('🔗 اربط رقمك أولاً عبر /link ثم استخدم الإضافات.');
      const r = await setAddon(ctx.from.id, ad.slug, undefined, manager);
      if (!r.ok) return ctx.reply(`⚠️ ${r.error}`);
      await syncMenu(ctx.api, ctx.from.id, ctx.chat.id);
      const state = addonsOf(ctx.from.id);
      return ctx.reply(
        `${r.value ? '✅' : '⛔'} *${ad.icon} ${ad.name}*\n` +
        `الحالة: ${r.value ? 'مُفعّلة' : 'موقوفة'} على ${r.applied || 0} رقم مربوط\n` +
        `القسم: ${ad.cat}\n\n` +
        `🧩 إجمالي مفعّل عندك: ${Object.values(state).filter(Boolean).length}/${addonsCount()}\n` +
        `☰ حدّثتُ زر القائمة أعلى المحادثة — أغلقها وافتحها لرؤية التغيير.`,
        { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('🧩 الإضافات', 'addons').text('🏠 الرئيسية', 'home').row() }
      );
    });
  }

  /* تعريض الدوال لبقية الملفات (تحديث القائمة عند الربط/الاتصال) */
  ctl.syncAddonMenu = (api, userId, chatId) => syncMenu(api, userId, chatId);
  ctl.addonsHome = (ctx) => showHome(ctx, false);
  logger.info('addons', `تم تسجيل نظام الإضافات: ${addonsCount()} إضافة في ${G().length} قسم`);
  return { syncMenu };
}

export { syncAddonMenuSafe };
function syncAddonMenuSafe(api, userId, chatId) {
  try { return Promise.resolve(api.setMyCommands([{ command: 'addons', description: '🧩 الإضافات المدفوعة' }], { scope: { type: 'chat', chat_id: Number(chatId) } })); }
  catch { return Promise.resolve(null); }
}
