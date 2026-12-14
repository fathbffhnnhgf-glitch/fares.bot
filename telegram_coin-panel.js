// coin-panel.js — 🪙 لوحة العملات والتفاعلات (النسخة 6.0 — تفاعل أصلي من أرقام البوت)
// ─────────────────────────────────────────────────────────────────────────────
// 6.0 — ما تغيّر بالكامل:
//  ① ✅ لا مواقع خارجية ولا كوكيز ولا مفاتيح API — التفاعل يُنفَّذ فعلياً من
//     أرقام واتساب الحقيقية المربوطة في البوت (كل رقم = تفاعل واحد على المنشور).
//  ② 🎁 هدية يومية: زر «🎁 الهدية اليومية» يمنح 10 عملات كل 24 ساعة.
//  ③ 💰 التسعير: كل 3 تفاعلات = 8 عملات (العدد من مضاعفات 3).
//  ④ 🧹 المسار الكامل بالأزرار:
//     🪙 القائمة ← ⚡ إضافة قناتك على الواتساب ← إرسال رابط القناة ←
//     اختيار الإيموجيات ← «التالي» ← اختيار عدد التفاعلات ← تأكيد ← تنفيذ.
//  ⑤ 🛡️ لا تُخصم عملة إلا عند نجاح التفاعل، والفاشل/غير المنفَّذ يُسترد بالتناسب.
// ─────────────────────────────────────────────────────────────────────────────
import { installStatusViewsPanel, showStatusViewsPanel } from './telegram_status-views-panel.js';
import { InlineKeyboard } from 'grammy';
import { config, inviteLinkFor } from './config.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';
import {
  wallet, costOf, validateCount, runReactionOrder, history,
  parseChannelLink, saveChannel, claimGift, giftStatus, connectedSessions, formatWait,
} from './wa_channel-likes.js';
import { referralStats, referralsOf, referredAs } from './db_referrals.js';
import { escapeHtml as esc } from './telegram_referral-flow.js';

const nfmt = (n) => Number(n || 0).toLocaleString('en-US');
const when = (t) => {
  if (!t) return '—';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `قبل ${s} ثانية`;
  if (s < 3600) return `قبل ${Math.floor(s / 60)} دقيقة`;
  if (s < 86400) return `قبل ${Math.floor(s / 3600)} ساعة`;
  return new Date(t).toLocaleString('ar-EG');
};

const BACK_COIN = () => new InlineKeyboard().text('🪙 العملات والتفاعلات', 'coinpanel');
const STEP_TTL_MS = 15 * 60 * 1000;

/* منع النقر المزدوج الذي قد يخصم مرتين لنفس المستخدم */
const inFlight = new Set();

/* تحويل الأرقام العربية إلى لاتينية قبل التحقق من العدد */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const normDigits = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));

/* ═══════════════ لوحة الإيموجيات (تحديد متعدد) ═══════════════ */
const EMOJI_SET = [
  '❤️', '🧡', '💛', '💚', '💙', '💜',
  '🖤', '🤍', '🤎', '🔥', '⭐', '🌟',
  '🎉', '🎊', '👏', '👍', '💯', '😍',
  '😂', '😮', '😢', '🙏', '🌹', '⚡',
];

/* ═══════════════ ① القائمة الرئيسية ═══════════════ */
function menuText(uid) {
  const w = wallet(uid);
  const inv = referralStats(uid);
  const g = giftStatus(uid);
  return [
    '🪙 <b>العملات والتفاعلات</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `◈ رصيدك: <b>${nfmt(w.coins)}</b> عملة`,
    `◈ سعر التفاعل: كل 3 تفاعلات = ${config.coinsPerPack} عملة`,
    `◈ ربحت من الدعوات: ${nfmt(w.earned)} عملة (${nfmt(inv.total)} شخصاً)`,
    w.channel ? `📢 قناتك: <code>${esc(w.channel)}</code>` : '📢 قناتك: — لم تُضف بعد',
    (Array.isArray(w.emojiList) && w.emojiList.length) ? `😀 إيموجياتك: ${esc(w.emojiList.join(' '))}` : '😀 إيموجياتك: — لم تُحدّد بعد',
    '━━━━━━━━━━━━━━━━━━━━━━',
    g.available ? '🎁 الهدية اليومية جاهزة — اضغط الزر بالأسفل واحصل على 10 عملة!' : `🎁 هديتك اليومية التالية بعد ${formatWait(g.remainingMs)}`,
  ].join('\n');
}

function menuKb(uid) {
  const g = giftStatus(uid);
  const kb = new InlineKeyboard();
  if (g.available) kb.text(`🎁 الهدية اليومية (+${g.gift} عملة)`, 'cgift').row();
  kb.text('⚡ إضافة قناتك على الواتساب', 'rq_start').row()
    .text('👥 رابط دعوتي', 'cinvite').text('🧾 سجل طلباتي', 'chistory').row()
    .text('❓ كيف تعمل الخدمة', 'chelp').row()
    .text('⬅️ القائمة الرئيسية', 'home');
  return kb;
}

async function showMenu(ctx) {
  const uid = ctx.from.id;
  const w = wallet(uid);
  w.emojiList = siteEmojis(uid);
  const txt = menuText(uid);
  const kb = menuKb(uid);
  if (ctx.callbackQuery) {
    return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb })
      .catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb }));
  }
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
}

/** إيموجيات المستخدم — تُحفظ في محفظته (نفس سجل العملات) */
function siteEmojis(uid) {
  const w = wallet(uid);
  if (!Array.isArray(w.emojiList)) w.emojiList = [];
  return w.emojiList.filter((e) => EMOJI_SET.includes(e));
}

function saveEmojis(uid, list) {
  const w = wallet(uid);
  w.emojiList = [...new Set((list || []).filter((e) => EMOJI_SET.includes(e)))];
  db.save(80);
  return w.emojiList;
}

/* ═══════════════ الخطوة 1: رابط قناة واتساب ═══════════════ */
async function askPost(ctx) {
  const uid = ctx.from.id;
  ctx.user.state = { step: 'rq_post', expires: Date.now() + STEP_TTL_MS };
  db.save(50);
  const txt = [
    '⚡ <b>إضافة قناتك على الواتساب</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '1️⃣ افتح قناتك في واتساب.',
    '2️⃣ اضغط على اسم القناة ← ⋮ (الثلاث نقاط) ← <b>مشاركة</b> ← <b>نسخ الرابط</b>.',
    '3️⃣ أرسل الرابط هنا.',
    '',
    '✅ الشكل الصحيح:',
    '<code>https://whatsapp.com/channel/الكود</code>',
    '',
    '💡 سيُتفاعل مع آخر منشور منشور في قناتك.',
    'للإلغاء: /cancel',
  ].join('\n');
  const kb = new InlineKeyboard().text('⬅️ رجوع', 'coinpanel');
  if (ctx.callbackQuery) return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb }));
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
}

/* ═══════════════ الخطوة 2: اختيار الإيموجيات ═══════════════ */
function emojiKbFor(selected) {
  const kb = new InlineKeyboard();
  for (let i = 0; i < EMOJI_SET.length; i += 6) {
    EMOJI_SET.slice(i, i + 6).forEach((e) => kb.text(selected.includes(e) ? `${e} ✅` : e, `rq_e:${e}`));
    kb.row();
  }
  kb.text('🖱️ تحديد الكل', 'rq_e:__all__').text('🧹 مسح التحديد', 'rq_e:__none__').row();
  kb.text('التالي ➡️', 'rq_next_emojis').row();
  kb.text('⬅️ رجوع', 'coinpanel');
  return kb;
}

function emojiPickerText(uid, selected) {
  const w = wallet(uid);
  return [
    '😀 <b>اختر الإيموجيات التي تريدها على منشور قناتك</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `📢 قناتك: <code>${esc(w.channel)}</code>`,
    selected.length ? `◇ محدَّد حالياً (${selected.length}): ${esc(selected.join(' '))}` : '◇ لم تحدد شيئاً بعد — اضغط على الإيموجيات لتحديدها.',
    '',
    '✔️ الإيموجي المحدَّد يظهر عليه ✅ — يمكنك تحديد أي عدد تريده.',
  ].join('\n');
}

async function showEmojiPicker(ctx, uid) {
  const selected = siteEmojis(uid);
  saveEmojis(uid, selected);
  const txt = emojiPickerText(uid, selected);
  const kb = emojiKbFor(selected);
  if (ctx.callbackQuery) return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb }));
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
}

/* ═══════════════ الخطوة 3: عدد التفاعلات (كل 3 = 8 عملات) ═══════════════ */
function qtyKb(uid, manager) {
  const w = wallet(uid);
  const sessions = connectedSessions(manager, uid);
  const maxReacts = Math.max(config.likesPerPack, Math.floor(sessions.length / config.likesPerPack) * config.likesPerPack);
  const kb = new InlineKeyboard();
  const options = [3, 6, 9, 12, 15, 30].filter((n) => n <= Math.max(maxReacts, 3) * 2);
  for (const n of options) kb.text(`${nfmt(n)} تفاعلات (${costOf(n)} 🪙)`, `rq_qty:${n}`).row();
  kb.text('⬅️ رجوع للإيموجيات', 'rq_back_emojis').row();
  kb.text('🪙 العملات والتفاعلات', 'coinpanel');
  return kb;
}

async function showQty(ctx, uid, manager) {
  const w = wallet(uid);
  const emojis = siteEmojis(uid);
  const sessions = connectedSessions(manager, uid);
  const maxReacts = Math.max(config.likesPerPack, Math.floor(sessions.length / config.likesPerPack) * config.likesPerPack);
  const txt = [
    '💬 <b>كم تفاعلاً تريد على منشور قناتك؟</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `😀 إيموجياتك: ${esc(emojis.join(' '))}`,
    `📢 القناة: <code>${esc(w.channel)}</code>`,
    `◈ السعر: كل 3 تفاعلات = ${config.coinsPerPack} عملة`,
    `◈ رصيدك: <b>${nfmt(w.coins)}</b> عملة`,
    `◈ أرقامك المتصلة الآن: <b>${nfmt(sessions.length)}</b> ⇒ أقصى تفاعلات متاح: <b>${nfmt(maxReacts)}</b>`,
    '',
    'اختر العدد أو أرسل رقماً من مضاعفات 3 👇',
  ].join('\n');
  /* 🐞 مهم: نغيّر حالة الشاشة إلى rq_qty حتى لا يُفسَّر الرقم المكتوب كرسالة أخرى */
  ctx.user.state = { step: 'rq_qty', expires: Date.now() + STEP_TTL_MS };
  db.save(50);
  if (ctx.callbackQuery) return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: qtyKb(uid, manager) }).catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: qtyKb(uid, manager) }));
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: qtyKb(uid, manager) });
}

/* ═══════════════ الخطوة 4: تأكيد الطلب ═══════════════ */
async function showConfirm(ctx, uid, v) {
  const w = wallet(uid);
  const emojis = siteEmojis(uid);
  const after = w.coins - v.cost;
  const txt = [
    '🧾 <b>تأكيد الطلب</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `📢 القناة: <code>${esc(w.channel)}</code>`,
    `😀 الإيموجيات: ${esc(emojis.join(' '))}`,
    `💬 العدد: <b>${nfmt(v.count)}</b> تفاعل`,
    `◈ التكلفة: <b>${nfmt(v.cost)}</b> عملة`,
    `◈ رصيدك: ${nfmt(w.coins)} ← يصبح ${nfmt(Math.max(0, after))} بعد التنفيذ`,
    '',
    '⚡ سيُنفَّذ التفاعل فعلياً من أرقامك المتصلة في البوت.',
  ].join('\n');
  ctx.user.state = { step: 'rq_confirm', count: v.count, cost: v.cost, expires: Date.now() + STEP_TTL_MS };
  db.save(50);
  const kb = new InlineKeyboard()
    .text('✅ تأكيد وتنفيذ', 'rq_confirm').row()
    .text('✏️ تغيير العدد', 'rq_back_emojis').text('❌ إلغاء', 'coinpanel').row();
  if (ctx.callbackQuery) return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb }));
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
}

/* ═══════════════ ② التثبيت ═══════════════ */
export function installCoinPanel(bot, manager, ctl) {
  installStatusViewsPanel(bot, manager);
  const reply = async (ctx, txt, kb) => {
    const opts = { parse_mode: 'HTML' };
    if (kb) opts.reply_markup = kb;
    if (ctx.callbackQuery) {
      return ctx.editMessageText(txt, opts).catch(() => ctx.reply(txt, opts));
    }
    return ctx.reply(txt, opts);
  };

  /* ═══════ القائمة ═══════ */
  bot.callbackQuery(['coins', 'coinpanel', 'cwallet'], async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    ctx.user.state = null;
    db.save(50);
    return showStatusViewsPanel(ctx, manager);
  });

  /* ═══════ 🎁 الهدية اليومية ═══════ */
  bot.callbackQuery('cgift', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    const uid = ctx.from.id;
    const r = claimGift(uid);
    if (!r.ok) {
      const txt = `🎁 <b>الهدية اليومية</b>\n\n⏳ استلمت هديتك بالفعل — الهديّة التالية بعد <b>${formatWait(r.remainingMs)}</b>.\n\n💡 في كل 24 ساعة تحصل على <b>${r.gift} عملة</b> مجاناً.`;
      return reply(ctx, txt, menuKb(uid));
    }
    const txt = [
      '🎁 <b>مبروك! استلمت الهدية اليومية</b>',
      '',
      `◈ حصلت على: <b>+${r.gift} عملة</b>`,
      `◈ رصيدك الآن: <b>${nfmt(r.coins)}</b> عملة`,
      `◈ الهديّة التالية: ${when(r.nextAt)}`,
      '',
      '⚡ استخدم عملاتك في «⚡ إضافة قناتك على الواتساب».',
    ].join('\n');
    return reply(ctx, txt, menuKb(uid));
  });

  /* ═══════ ⚡ بدء المسار: إضافة قناة الواتساب ═══════ */
  bot.callbackQuery('rq_start', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    return askPost(ctx);
  });

  /* ═══════ 😀 الإيموجيات ═══════ */
  bot.callbackQuery(/^rq_e:(.+)$/, async (ctx) => {
    const uid = ctx.from.id;
    const tag = ctx.match[1];
    let sel = siteEmojis(uid);
    if (tag === '__all__') sel = [...EMOJI_SET];
    else if (tag === '__none__') sel = [];
    else if (EMOJI_SET.includes(tag)) sel = sel.includes(tag) ? sel.filter((e) => e !== tag) : [...sel, tag];
    else { await ctx.answerCallbackQuery().catch(() => {}); return; }
    saveEmojis(uid, sel);
    await ctx.answerCallbackQuery().catch(() => {});
    return ctx.editMessageText(emojiPickerText(uid, sel), { parse_mode: 'HTML', reply_markup: emojiKbFor(sel) }).catch(() => {});
  });

  bot.callbackQuery('rq_next_emojis', async (ctx) => {
    const uid = ctx.from.id;
    const emojis = siteEmojis(uid);
    if (!emojis.length) {
      return ctx.answerCallbackQuery({ text: '😀 حدد إيموجية واحدة على الأقل', show_alert: true }).catch(() => {});
    }
    const w = wallet(uid);
    if (!w.channel) {
      await ctx.answerCallbackQuery({ text: '⚠️ أضف قناتك أولاً', show_alert: true }).catch(() => {});
      return askPost(ctx);
    }
    await ctx.answerCallbackQuery().catch(() => {});
    return showQty(ctx, uid, manager);
  });

  bot.callbackQuery('rq_back_emojis', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    return showEmojiPicker(ctx, ctx.from.id);
  });

  /* ═══════ 💬 العدد والتنفيذ ═══════ */
  bot.callbackQuery(/^rq_qty:(\d+)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const count = Number(ctx.match[1]);
    await ctx.answerCallbackQuery().catch(() => {});
    const v = validateCount(count);
    if (!v.ok) {
      await ctx.answerCallbackQuery({ text: `⚠️ ${v.error.slice(0, 80)}`, show_alert: true }).catch(() => {});
      return showQty(ctx, uid, manager);
    }
    const w = wallet(uid);
    if (w.coins < v.cost) {
      await ctx.answerCallbackQuery({ text: `⚠️ رصيدك ${nfmt(w.coins)} والمطلوب ${nfmt(v.cost)}`, show_alert: true }).catch(() => {});
      return showQty(ctx, uid, manager);
    }
    return showConfirm(ctx, uid, v);
  });

  bot.callbackQuery('rq_confirm', async (ctx) => {
    const uid = String(ctx.from.id);
    const st = ctx.user.state;
    if (!st || st.step !== 'rq_confirm' || !st.count) {
      await ctx.answerCallbackQuery({ text: 'انتهت الجلسة — ابدأ من جديد', show_alert: true }).catch(() => {});
      return showMenu(ctx);
    }
    if (inFlight.has(`order:${uid}`)) {
      await ctx.answerCallbackQuery({ text: '⏳ طلبك قيد التنفيذ — انتظر لحظات', show_alert: true }).catch(() => {});
      return;
    }
    inFlight.add(`order:${uid}`);
    ctx.user.state = null;
    db.save(50);
    await ctx.answerCallbackQuery({ text: '⏳ جارٍ تنفيذ التفاعلات...' }).catch(() => {});
    const wait = await ctx.reply(`⏳ جارٍ تنفيذ ${nfmt(st.count)} تفاعلاً على منشور قناتك من أرقامك المتصلة...`).catch(() => null);
    try {
      const w = wallet(uid);
      const r = await runReactionOrder(uid, manager, { link: w.channel, count: st.count, emojis: siteEmojis(uid) });
      if (!r.ok) {
        const hint = {
          NO_SESSION: '💡 اربط رقماً واتساب بالبوت أو أعد الاتصال ثم أعد المحاولة.',
          NO_BALANCE: '💡 احصل على 🎁 الهدية اليومية أو ادعُ أصدقاءك من «👥 رابط دعوتي».',
          NO_POSTS: '💡 تأكد أن قناتك عامة وأن رقمك مشترك فيها، ثم أعد المحاولة.',
          BAD_LINK: '💡 أرسل رابط قناتك من واتساب: القناة ← مشاركة ← نسخ الرابط.',
        }[r.code] || 'لم تُخصم أي عملة.';
        const txt = `❌ <b>لم يُنفَّذ الطلب</b>\n\n${esc(r.error)}\n\n${hint}`;
        const kb = new InlineKeyboard().text('🎁 الهدية اليومية', 'cgift').row().text('👥 رابط دعوتي', 'cinvite').row().text('🪙 العملات والتفاعلات', 'coinpanel').row();
        if (wait) await ctx.api.editMessageText(ctx.chat.id, wait.message_id, txt, { parse_mode: 'HTML', reply_markup: kb }).catch(() => {});
        else await ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
        return;
      }
      const lines = [
        '✅ <b>تم تنفيذ التفاعلات على منشور قناتك</b>',
        '',
        `◈ المنشور: <code>${esc(String(r.link).slice(0, 60))}</code>`,
        r.channelName ? `◈ القناة: <b>${esc(r.channelName)}</b>` : '',
        `◈ نجح: <b>${nfmt(r.delivered)}</b> تفاعل`,
        r.failed ? `◈ فشل: <b>${nfmt(r.failed)}</b> (استُرد ${nfmt(r.refunded)} عملة)` : '',
        `◈ الإيموجيات: <b>${esc((r.emojis || []).join(' '))}</b>`,
        `◈ التكلفة الفعلية: <b>${nfmt(r.cost)}</b> عملة`,
        `◈ رصيدك المتبقي: <b>${nfmt(r.balance)}</b> عملة`,
      ].filter(Boolean).join('\n');
      const kb = new InlineKeyboard().text('🧾 سجل طلباتي', 'chistory').row().text('🪙 العملات والتفاعلات', 'coinpanel').row();
      if (wait) await ctx.api.editMessageText(ctx.chat.id, wait.message_id, lines, { parse_mode: 'HTML', reply_markup: kb }).catch(() => ctx.reply(lines, { parse_mode: 'HTML', reply_markup: kb }));
      else await ctx.reply(lines, { parse_mode: 'HTML', reply_markup: kb });
    } catch (e) {
      logger.warn('coins', e?.message || e);
      const txt = `⚠️ خطأ غير متوقع: ${esc(String(e?.message || e).slice(0, 200))}`;
      if (wait) await ctx.api.editMessageText(ctx.chat.id, wait.message_id, txt, { parse_mode: 'HTML' }).catch(() => {});
      else await ctx.reply(txt);
    } finally {
      inFlight.delete(`order:${uid}`);
    }
  });

  /* ═══════ 👥 رابط الدعوة ═══════ */
  bot.callbackQuery(['cinvite', 'cinvites', 'cref'], async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    const uid = ctx.from.id;
    const w = wallet(uid);
    const inv = referralStats(uid);
    const list = referralsOf(uid, 5);
    const link = inviteLinkFor(uid);
    const mine = referredAs(uid);
    const share = encodeURIComponent(`🪙 بوت تفاعلات قنوات واتساب — ادخل من رابطي واحصل على خدمات التفاعل:\n${link}`);
    const txt = [
      '👥 <b>رابط دعوتي</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `<code>${esc(link)}</code>`,
      '',
      `🪙 مكافأتك: <b>${config.referralReward}</b> عملة عن كل شخص جديد`,
      `👤 عدد من دعوتهم: <b>${nfmt(inv.total)}</b>`,
      `💰 إجمالي ما ربحته: <b>${nfmt(inv.coins)}</b> عملة`,
      `◈ رصيدك الحالي: <b>${nfmt(w.coins)}</b> عملة`,
      mine.referred ? `\n✓ أنت نفسك دخلت عبر رابط دعوة (+${mine.coins} لمن دعاك)` : '',
      list.length ? '\n<b>آخر من دعوتهم:</b>' : '',
      ...list.map((r, i) => `${i + 1}) <code>${esc(r.uid)}</code> — ${when(r.at)}`),
      '━━━━━━━━━━━━━━━━━━━━━━',
      '📌 كيف تعمل المكافأة:',
      '① الشخص يفتح رابطك ← يضغط START في البوت',
      '② يشترك في قناة الاشتراك الإجباري',
      `③ تصلك <b>${config.referralReward}</b> عملة تلقائياً ومرة واحدة فقط لهذا الشخص`,
    ].filter(Boolean).join('\n');
    const kb = new InlineKeyboard()
      .url('📤 مشاركة الرابط', `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${share}`)
      .row()
      .text('🔄 تحديث', 'cinvite').row()
      .text('🪙 العملات والتفاعلات', 'coinpanel');
    return reply(ctx, txt, kb);
  });

  /* ═══════ 🧾 السجل ═══════ */
  bot.callbackQuery('chistory', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    const list = history(ctx.from.id, 8);
    if (!list.length) {
      return reply(ctx, '🧾 لا توجد طلبات بعد.\n\nاستخدم «⚡ إضافة قناتك على الواتساب» واحصل على 🎁 الهدية اليومية.', BACK_COIN());
    }
    const txt = ['🧾 <b>سجل طلباتك</b>', '', ...list.map((o, i) =>
      `${i + 1}) ${new Date(o.at).toLocaleDateString('ar-EG')} — <b>${nfmt(o.count)}</b> تفاعل • ${nfmt(o.cost)} عملة • ${esc(o.emoji || '—')}`
    )].join('\n');
    return reply(ctx, txt, BACK_COIN());
  });

  /* ═══════ ❓ المساعدة ═══════ */
  bot.callbackQuery('chelp', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    const txt = [
      '❓ <b>كيف تعمل الخدمة؟</b>', '',
      '<b>① التفاعل على منشور قناتك في واتساب:</b>',
      '1) اضغط «⚡ إضافة قناتك على الواتساب».',
      '2) أرسل رابط قناتك من واتساب (القناة ← مشاركة ← نسخ الرابط).',
      '3) اختر الإيموجيات ← «التالي».',
      `4) اختر عدد التفاعلات (كل 3 تفاعلات = ${config.coinsPerPack} عملة) أو أرسل رقماً من مضاعفات 3 ← تأكيد.`,
      '5) يُنفَّذ التفاعل فعلياً من أرقام واتساب الحقيقية المربوطة في البوت — بلا مواقع خارجية.',
      '',
      '<b>② العملات:</b>',
      `🎁 هدية يومية: <b>${config.giftCoins} عملة</b> كل 24 ساعة.`,
      `👥 الدعوة: <b>${config.referralReward}</b> عملة لكل شخص جديد يدخل من رابطك.`,
    ].join('\n');
    return reply(ctx, txt, new InlineKeyboard().text('🎁 الهدية اليومية', 'cgift').row().text('👥 رابط دعوتي', 'cinvite').row().text('🪙 العملات والتفاعلات', 'coinpanel'));
  });

  /* ═══════════════ الإدخال النصي ═══════════════ */
  bot.on('message:text', async (ctx, next) => {
    const st = ctx.user?.state;
    const step = st?.step;
    if (!step || !String(step).startsWith('rq_')) return next();
    const text = String(ctx.message?.text || '').trim();
    if (text.startsWith('/')) return next(); /* /cancel وغيرها تُعالج في مكانها */

    if (st.expires && st.expires < Date.now()) {
      ctx.user.state = null; db.save(50);
      return ctx.reply('انتهت مهلة الإدخال — ابدأ من جديد من 🪙 العملات والتفاعلات.', { reply_markup: BACK_COIN() });
    }

    /* ⚡ الخطوة 1: رابط قناة واتساب */
    if (step === 'rq_post') {
      const uid = ctx.from.id;
      const p = parseChannelLink(text);
      if (p.ok && p.kind === 'telegram') {
        return ctx.reply(
          '⚠️ هذه الخدمة لقنوات <b>واتساب</b> فقط.\n\nأرسل رابط قناتك من واتساب بالشكل:\n<code>https://whatsapp.com/channel/الكود</code>',
          { parse_mode: 'HTML', reply_markup: BACK_COIN() },
        );
      }
      const saved = saveChannel(uid, text);
      if (!saved.ok) {
        return ctx.reply(
          `⚠️ ${saved.error}\n\nافتح قناتك في واتساب ← اضغط على اسمها ← ⋮ مشاركة ← نسخ الرابط، وأرسله هنا.\nالشكل: <code>https://whatsapp.com/channel/الكود</code>`,
          { parse_mode: 'HTML', reply_markup: BACK_COIN() },
        );
      }
      return showEmojiPicker(ctx, uid);
    }

    /* 💬 الخطوة 3: إدخال عدد التفاعلات كتابةً (بديل الأزرار) */
    if (step === 'rq_qty') {
      const uid = String(ctx.from.id);
      const v = validateCount(normDigits(text));
      if (!v.ok) {
        await ctx.reply(`⚠️ ${v.error}`, { reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'rq_back_emojis') }).catch(() => {});
        return;
      }
      const w = wallet(uid);
      if (w.coins < v.cost) {
        await ctx.reply(`⚠️ رصيدك ${nfmt(w.coins)} عملة والمطلوب ${nfmt(v.cost)} عملة.\n💡 احصل على 🎁 الهدية اليومية أو أنقص العدد.`, { reply_markup: BACK_COIN() }).catch(() => {});
        return;
      }
      return showConfirm(ctx, uid, v);
    }

    return next();
  });

  /* 👑 المطور: منح عملات يدوياً */
  bot.command('grant', async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const parts = String(ctx.message?.text || '').trim().split(/\s+/).slice(1);
    const [target, amountRaw] = parts;
    const amount = Number(amountRaw);
    if (!target || !Number.isFinite(amount) || amount === 0) {
      return ctx.reply('الاستخدام: /grant <معرف تليجرام> <عدد العملات>\nمثال: /grant 123456789 1000');
    }
    const w = wallet(target);
    const before = w.coins;
    w.coins = Math.max(0, before + Math.trunc(amount));
    if (amount > 0) w.earned = Math.round(Number(w.earned || 0) + amount);
    db.save(50);
    return ctx.reply(`✅ رصيد ${target}: ${nfmt(before)} ← ${nfmt(w.coins)} عملة`);
  });

  ctl.showCoins = (ctx) => showStatusViewsPanel(ctx, manager);

  /* أوامر مباشرة */
  bot.command(['coins'], async (ctx) => {
    ctx.user.state = null;
    db.save(50);
    return showStatusViewsPanel(ctx, manager);
  });
  bot.command(['invite', 'referral'], async (ctx) => {
    ctx.user.state = null;
    db.save(50);
    const uid = ctx.from.id;
    const inv = referralStats(uid);
    const link = inviteLinkFor(uid);
    const txt = [
      '👥 <b>رابط دعوتك</b>',
      '',
      `<code>${esc(link)}</code>`,
      '',
      `🪙 ${config.referralReward} عملة عن كل شخص جديد`,
      `👤 دعوت: ${nfmt(inv.total)} • ربحت: ${nfmt(inv.coins)} عملة`,
    ].join('\n');
    const kb = new InlineKeyboard()
      .url('📤 مشاركة', `https://t.me/share/url?url=${encodeURIComponent(link)}`).row()
      .text('🪙 العملات والتفاعلات', 'coinpanel');
    return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
  });
}

export default installCoinPanel;
