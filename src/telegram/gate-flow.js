// gate-flow.js — 🔒 واجهة وتطبيق «البوت المدفوع بالدعوات»
// ─────────────────────────────────────────────────────────────────────────────
// • كل مستخدم له رابط خاص: https://t.me/<BOT_USERNAME>?start=<uid>
// • كل من يفتح البوت لأول مرة من رابطك يُحتسب لك مرة واحدة فقط.
// • لا ربط رقم ولا استخدام أي زر/أمر قبل إكمال العدد المطلوب (5 افتراضياً).
// • إشعار فوري لصاحب الرابط عند كل دخول جديد + الإحصائيات والباقي.
// • المطور (DEV_IDS/admins) بلا أي قيود.
// ─────────────────────────────────────────────────────────────────────────────
import { InlineKeyboard } from 'grammy';
import { config } from '../config.js';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';
import * as gate from '../db/gate.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nf = (n) => Number(n || 0).toLocaleString('en-US');

/** شريط تقدّم نصّي */
export function progressBar(count, need) {
  const slots = 10;
  const ratio = need > 0 ? Math.min(1, Math.max(0, count / need)) : 0;
  const filled = Math.round(ratio * slots);
  return '▰'.repeat(filled) + '▱'.repeat(slots - filled);
}

/** الإعلان المميز الذي يظهر تحت الرابط (قابل للتعديل من المطور) */
export function promoText() {
  const custom = String(db.get()?.dev?.gatePromo || '').trim();
  if (custom) return custom;
  const link = `https://t.me/${config.botUsername}`;
  return [
    '📣 <b>إعلان مميز</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '⚡ <b>بوت إدارة أرقام واتساب</b>',
    '🔗 ربط رقمك بكود اقتران في ثوانٍ — بلا QR',
    '👁️ مشاهدة وتفاعل تلقائي على الحالات',
    '🛡️ مضاد الحذف · وضع الشبح · كشف العرض لمرة واحدة',
    '⬇️ تحميل من كل المنصات · 🤖 ذكاء اصطناعي',
    '🧩 أكثر من 100 ميزة وأمر جاهز',
    '',
    `🔗 <b>رابط البوت:</b> ${esc(link)}`,
    '<i>انشره في مجموعاتك — كل من يدخل منه يزيد رصيد دعواتك</i>',
  ].join('\n');
}

function nameOf(uid) {
  try {
    const u = db.get().users?.[String(uid)];
    if (!u) return String(uid);
    return u.name || (u.username ? `@${u.username}` : String(uid));
  } catch {
    return String(uid);
  }
}

/* ═══════════════ 1) لوحة القفل (كل الأزرار غير متاحة) ═══════════════ */
export function lockedText(ctx) {
  const st = ctx.gate || gate.status(ctx.from?.id);
  return [
    '╭━━━━━━━━━━━━━━━━━━━━━━━╮',
    '   🔒 بـوت مـدفـوع بالـدعـوات',
    '╰━━━━━━━━━━━━━━━━━━━━━━━╯',
    '',
    `أهلاً ${esc(ctx.from?.first_name || 'صديقي')} 👋`,
    '',
    `لفتح البوت وربط رقمك يجب أن يدخل من رابطك <b>${st.required}</b> أشخاص جدد.`,
    '',
    `📊 مدعووك: <b>${nf(st.count)}</b> من <b>${nf(st.required)}</b>`,
    `${progressBar(st.count, st.required)}  ${Math.round((st.count / Math.max(1, st.required)) * 100)}%`,
    st.remaining ? `⏳ باقي <b>${nf(st.remaining)}</b> أشخاص لتفتح كل الأزرار` : '✅ اكتمل العدد — اضغط تحديث',
    '',
    '🔗 اضغط الزر الأول بالأعلى لتحصل على رابطك وتنشره.',
    '<i>كل الأزرار الأخرى مقفلة حتى يكتمل العدد.</i>',
  ].join('\n');
}

export function lockedKeyboard(ctx) {
  const st = ctx.gate || gate.status(ctx.from?.id);
  const kb = new InlineKeyboard();
  kb.text('🔗 رابطك الخاص — انشر وافتح البوت', 'gate_share').row();
  kb.text('📊 حالة مدعويّك والباقي', 'gate_stats').text('🔄 تحديث', 'gate_refresh').row();
  kb.text('📞 الدعم الفني — متاح الآن', 'support').row();

  kb.text('▬▬▬ 🔒 مقفلة حتى تكتمل الدعوات ▬▬▬', 'gate_locked').row();
  kb.text('🔗 ربط رقم جديد', 'gate_locked').text('📱 أرقامي', 'gate_locked').row();
  kb.text('🎛️ ١٠٠ أمر مطوّر', 'gate_locked').text('👁️ محرك الحالات', 'gate_locked').row();
  kb.text('😀 إيموجي الحالات', 'gate_locked').text('🛡️ مضاد الحذف', 'gate_locked').row();
  kb.text('👻 وضع الشبح', 'gate_locked').text('🔐 الخصوصية', 'gate_locked').row();
  kb.text('⬇️ التحميل من المنصات', 'gate_locked').text('🤖 الذكاء الاصطناعي', 'gate_locked').row();
  kb.text('🪙 العملات والتفاعلات', 'gate_locked').text('📚 أوامر الواتساب', 'gate_locked').row();
  kb.text('⚙️ الإعدادات', 'gate_locked').text('📞 الدعم', 'gate_locked').row();
  if (st.unlocked) kb.text('✅ فُتح لك — القائمة الرئيسية', 'home').row();
  return kb;
}

/** رسالة القفل عند محاولة استخدام أي زر/أمر */
export async function sendLocked(ctx) {
  const st = ctx.gate || gate.status(ctx.from?.id);
  const txt =
    `🔒 <b>هذا الزر مقفل</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `لفتح البوت تحتاج <b>${st.required}</b> أشخاص يدخلون من رابطك.\n` +
    `📊 مدعووك الآن: <b>${nf(st.count)}</b> / ${nf(st.required)}\n` +
    (st.remaining ? `⏳ باقي <b>${nf(st.remaining)}</b> أشخاص.` : '✅ اكتمل العدد — اضغط تحديث.');
  const kb = new InlineKeyboard()
    .text('🔗 رابطك الخاص', 'gate_share')
    .text('🔄 تحديث', 'gate_refresh')
    .row()
    .text('📞 الدعم الفني', 'support');
  if (ctx.callbackQuery) {
    try { await ctx.answerCallbackQuery({ text: `🔒 مقفل — باقي ${nf(st.remaining)} دعوة`, show_alert: true }); } catch { /* تجاهل */ }
  }
  try {
    if (ctx.callbackQuery) return await ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
    return await ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb });
  } catch {
    return null;
  }
}

/* ═══════════════ 2) منع الاستخدام قبل اكتمال الشرط ═══════════════ */
const ALLOWED_CALLBACKS = new Set([
  'gate_share', 'gate_stats', 'gate_refresh', 'gate_promo',
  'support', 'gate_support', 'support_new', 'support_my',
  'noop', 'verifysub',
]);
const ALLOWED_TEXT = /^\/(start|help|menu|gate|رابطي|support|دعم|cancel)(@\w+)?(\s|$)/i;

/** هل يُسمح لهذا الطلب بالمرور وهو مقفل؟ */
export function mayPassWhileLocked(ctx) {
  if (ctx.callbackQuery) {
    const data = String(ctx.callbackQuery.data || '');
    if (ALLOWED_CALLBACKS.has(data)) return true;
    return false;
  }
  /* ✍️ رسالة دعم أثناء الكتابة: يجب أن تمر للمطور حتى لو كان المستخدم مقفلاً */
  if (ctx.user?.state?.step === 'support-msg') return true;
  const text = String(ctx.message?.text || '').trim();
  if (!text) return false;
  if (ALLOWED_TEXT.test(text)) return true;
  /* أرقام/أوامر أثناء خطوة الربط تُمنع أيضاً — إعادة تعيين الخطوة */
  return false;
}

/** يحوّل المستخدم إلى زر «رابطك» فوراً لو حاول الربط */
export function clearPendingLink(ctx) {
  try {
    if (ctx.user?.state?.step === 'link-phone') {
      ctx.user.state = null;
      db.save(50);
      return true;
    }
  } catch { /* تجاهل */ }
  return false;
}

/* ═══════════════ 3) تسجيل الدخول من الرابط + الإشعارات ═══════════════ */
/**
 * يُستدعى من middleware قبل إنشاء سجل المستخدم (لكي نعرف تماماً أنه جديد).
 * @returns {Promise<{registered:boolean, refId?:string, count?:number, required?:number, remaining?:number, unlocked?:boolean}>}
 */
export async function gateTouch(ctx) {
  if (!gate.enabled()) return { registered: false };
  const u = ctx.from;
  if (!u || (ctx.chat && ctx.chat.type !== 'private')) return { registered: false };
  const text = String(ctx.message?.text || '');
  if (!/^\/start(?:@\w+)?(\s|$)/i.test(text)) return { registered: false };

  const refId = gate.parsePayload(text);
  if (!refId) return { registered: false };
  if (!gate.isBrandNew(u.id)) return { registered: false }; // ليس أول مرة — لا تكرار ولا احتيال

  const res = gate.registerJoin(u.id, refId);
  if (!res.ok) {
    logger.info('gate', `skip join uid=${u.id} ref=${refId} code=${res.code}`);
    return { registered: false, code: res.code };
  }
  logger.info('gate', `join uid=${u.id} from=${refId} count=${res.count}/${res.required}`);

  /* إشعارات بلا انتظار (لا تُبطئ رد البوت) */
  void notifyReferrer(ctx, refId, u, res).catch(() => {});
  void notifyJoiner(ctx, refId, res).catch(() => {});
  return { registered: true, ...res };
}

async function notifyReferrer(ctx, refId, joiner, res) {
  const who = [joiner.first_name, joiner.last_name].filter(Boolean).join(' ') || 'مستخدم جديد';
  const handle = joiner.username ? `@${joiner.username}` : `\`${joiner.id}\``;
  const done = res.unlocked;
  const txt = done
    ? [
        '🎉 <b>اكتمل العدد — فُتح لك البوت!</b>',
        '━━━━━━━━━━━━━━━━━━━━━━',
        `👤 آخر من دخل: ${esc(who)} (${handle})`,
        `📊 مدعووك: <b>${nf(res.count)}</b> / ${nf(res.required)}`,
        `${progressBar(res.count, res.required)}  100%`,
        '',
        '✅ يمكنك الآن ربط رقم واتساب واستخدام كل الأوامر والأزرار.',
      ].join('\n')
    : [
        '🎉 <b>شخص جديد دخل من رابطك!</b>',
        '━━━━━━━━━━━━━━━━━━━━━━',
        `👤 المستخدم الجديد: ${esc(who)} (${handle})`,
        `📊 مدعووك: <b>${nf(res.count)}</b> من ${nf(res.required)}`,
        `${progressBar(res.count, res.required)}  ${Math.round((res.count / Math.max(1, res.required)) * 100)}%`,
        `⏳ باقي <b>${nf(res.remaining)}</b> أشخاص لفتح البوت وربط رقمك.`,
        '',
        '💡 انشر رابطك في مجموعاتك وقنواتك — كل دخول جديد يُحتسب لك تلقائياً مرة واحدة لكل شخص.',
      ].join('\n');

  const kb = new InlineKeyboard();
  if (done) kb.text('🔗 اربط رقمك الآن', 'link').row();
  kb.text('📊 إحصائياتي', 'gate_stats').text('🔗 رابطي', 'gate_share');

  try {
    await ctx.api.sendMessage(refId, txt, { parse_mode: 'HTML', reply_markup: kb });
  } catch (e) {
    logger.warn('gate', `notify referrer ${refId} failed: ${e?.message || e}`);
  }
}

async function notifyJoiner(ctx, refId, res) {
  const refName = nameOf(refId);
  const txt = [
    `👋 أهلاً ${esc(ctx.from?.first_name || 'بك')} في بوت <b>${esc(config.botUsername)}</b>`,
    '━━━━━━━━━━━━━━━━━━━━━━',
    `🔗 دخلت عبر رابط: <b>${esc(refName)}</b>`,
    '',
    `🔒 البوت يعمل بنظام الدعوات: لفتح كل الأزرار وربط رقمك تحتاج <b>${nf(res.required)}</b> أشخاص يدخلون من رابطك.`,
    '',
    '① اضغط «🔗 رابطك الخاص» بالأعلى',
    '② انشره في مجموعاتك',
    '③ لما يكمل العدد يُفتح لك الربط فوراً',
  ].join('\n');
  const kb = new InlineKeyboard().text('🔗 رابطك الخاص', 'gate_share').row().text('📊 حالة مدعويّك', 'gate_stats');
  try {
    await ctx.api.sendMessage(ctx.chat.id, txt, { parse_mode: 'HTML', reply_markup: kb });
  } catch { /* قد يكون حظر البوت */ }
}

/* ═══════════════ 4) الواجهات: رابطي / إحصائياتي ═══════════════ */
function shareCard(st) {
  const pct = Math.round((st.count / Math.max(1, st.required)) * 100);
  const lines = [
    '🔗 <b>رابطك الخاص</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `<code>${esc(st.link)}</code>`,
    '',
    `📊 مدعووك: <b>${nf(st.count)}</b> من <b>${nf(st.required)}</b>`,
    `${progressBar(st.count, st.required)}  ${pct}%`,
    st.unlocked
      ? '✅ <b>مفتوح</b> — يمكنك ربط رقمك واستخدام كل الأوامر'
      : `⏳ باقي <b>${nf(st.remaining)}</b> أشخاص لفتح البوت وربط رقمك`,
    '',
    '👤 <b>إحصائياتك</b>',
    `◈ عدد من دخلوا من رابطك: <b>${nf(st.count)}</b>`,
    `◈ حالة الربط: ${st.unlocked ? '✅ مفتوح' : '🔒 مقفل'}${st.privileged ? ' (مطور — بلا قيود)' : ''}`,
    st.referrer ? `◈ أنت دخلت عبر رابط: <b>${esc(nameOf(st.referrer))}</b>` : '',
    '',
    '📌 <b>كيف يعمل الرابط؟</b>',
    '① انشر الرابط في مجموعاتك أو قناتك',
    '② أي شخص يفتح البوت لأول مرة من رابطك يُحتسب لك',
    '③ لا تكرار: كل شخص يُحتسب مرة واحدة فقط',
    '',
    '━━━━━━━━━━━━━━━━━━━━━━',
    promoText(),
  ].filter(Boolean);
  return lines.join('\n');
}

function shareKeyboard(st) {
  const share = encodeURIComponent(
    `⚡ بوت إدارة أرقام واتساب — اربط رقمك وتحكم كامل من التليجرام:\n${st.link}`,
  );
  const kb = new InlineKeyboard()
    .url('📤 مشاركة الرابط', `https://t.me/share/url?url=${encodeURIComponent(st.link)}&text=${share}`)
    .row();
  if (!st.unlocked) kb.text('🔄 تحديث الحالة', 'gate_refresh').text('📊 إحصائياتي', 'gate_stats').row();
    if (st.unlocked) kb.text('🔗 ربط رقمي الآن', 'link').row().text('🏠 القائمة الرئيسية', 'home');
  else kb.text('📞 الدعم الفني', 'support').row();
  return kb;
}

async function replyCard(ctx, txt, kb) {
  if (ctx.callbackQuery) {
    return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true })
      .catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true }));
  }
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
}

/* ═══════════════ 5) التسجيل في البوت ═══════════════ */
export function installGate(bot, manager, ctl) {
  /* 🔒 قائمة /start المقفلة — يُستدعى من معالج /start في bot.js */
  ctl.showLockedMenu = async (ctx) => {
    ctx.gate = gate.status(ctx.from?.id);
    const kb = lockedKeyboard(ctx);
    if (ctx.callbackQuery) return ctx.editMessageText(lockedText(ctx), { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true }).catch(() => {});
    return ctx.reply(lockedText(ctx), { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
  };
  ctl.gateStatus = (ctx) => gate.status(ctx.from?.id);
  /* ---- رابطي + الإعلان ---- */
  bot.callbackQuery(['gate_share', 'gate_refresh'], async (ctx) => {
    const st = gate.status(ctx.from.id);
    ctx.gate = st;
    await replyCard(ctx, shareCard(st), shareKeyboard(st));
    if (!st.unlocked) {
      await ctx.answerCallbackQuery({ text: `باقي ${nf(st.remaining)} دعوة لفتح الربط` }).catch(() => {});
    } else {
      await ctx.answerCallbackQuery({ text: '✅ مفتوح — يمكنك الربط' }).catch(() => {});
    }
    return null;
  });

  bot.callbackQuery('gate_stats', async (ctx) => {
    const st = gate.status(ctx.from.id);
    ctx.gate = st;
    const txt = [
      '📊 <b>إحصائيات دعواتك</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `◈ مدعووك: <b>${nf(st.count)}</b>`,
      `◈ المطلوب: <b>${nf(st.required)}</b>`,
      `◈ الباقي: <b>${nf(st.remaining)}</b>`,
      `${progressBar(st.count, st.required)}`,
      `◈ الحالة: ${st.unlocked ? '✅ مفتوح' : '🔒 مقفل'}`,
      st.joinedAt ? `◈ أول دخول لك: ${new Date(st.joinedAt).toLocaleDateString('ar-EG')}` : '',
      '',
      `🔗 <code>${esc(st.link)}</code>`,
    ].filter(Boolean).join('\n');
    const kb = new InlineKeyboard().text('🔗 رابطي', 'gate_share').row();
    if (st.unlocked) kb.text('🏠 القائمة الرئيسية', 'home');
    return replyCard(ctx, txt, kb);
  });

  bot.callbackQuery('gate_locked', async (ctx) => {
    await sendLocked(ctx);
    return null;
  });

  bot.callbackQuery('gate_promo', async (ctx) => {
    return replyCard(ctx, promoText(), new InlineKeyboard().text('🔗 رابطي', 'gate_share'));
  });

  /* ---- أمر /gate أو /رابطي للمستخدم ---- */
  bot.command(['gate', 'رابطي', 'myinvite'], async (ctx) => {
    const st = gate.status(ctx.from.id);
    ctx.gate = st;
    return replyCard(ctx, shareCard(st), shareKeyboard(st));
  });

  /* ═══════════ أوامر المطور (بلا قيود) ═══════════ */
  const devOnly = (ctx) => db.isDev(ctx.from?.id);

  bot.command(['gatestats', 'بوابة'], async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const g = gate.globalStats();
    const top = g.top.length
      ? g.top.map((r, i) => `${i + 1}) ${esc(nameOf(r.uid))} — <b>${nf(r.count)}</b>`).join('\n')
      : '— لا أحد بعد';
    return ctx.reply([
      '🔒 <b>لوحة بوابة الدعوات</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `◈ الحالة: ${gate.enabled() ? '✅ مفعّلة' : '⛔️ معطّلة'}`,
      `◈ العدد المطلوب: <b>${nf(g.required)}</b>`,
      `◈ عدد أصحاب الروابط: <b>${nf(g.referrers)}</b>`,
      `◈ إجمالي الدعوات المحتسبة: <b>${nf(g.totalInvites)}</b>`,
      `◈ من فُتح له: <b>${nf(g.unlocked)}</b> (يدوياً: ${nf(g.granted)})`,
      '',
      '<b>أعلى الداعين:</b>',
      top,
      '',
      'الأوامر:',
      '/gateset 5 — تغيير العدد المطلوب',
      '/gateon · /gateoff',
      '/gateunlock <uid> · /gatelock <uid>',
      '/gatesetcount <uid> <n>',
      '/gatepromo <نص الإعلان>',
    ].join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('gateset', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const n = Number(String(ctx.match || '').trim() || (ctx.message?.text || '').split(/\s+/)[2]);
    if (!Number.isFinite(n) || n < 1 || n > 1000) return ctx.reply('⚠️ الاستخدام: /gateset 5');
    db.get().dev.gateRequired = Math.round(n);
    db.save(50);
    return ctx.reply(`✅ عدد الدعوات المطلوب أصبح <b>${Math.round(n)}</b> لكل مستخدم.`, { parse_mode: 'HTML' });
  });

  bot.command('gateon', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    db.get().dev.gateDisabled = false; db.save(50);
    return ctx.reply('✅ بوابة الدعوات <b>مفعّلة</b>.', { parse_mode: 'HTML' });
  });

  bot.command('gateoff', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    db.get().dev.gateDisabled = true; db.save(50);
    return ctx.reply('⛔️ بوابة الدعوات <b>معطّلة</b> — كل المستخدمين بلا قيود مؤقتاً.', { parse_mode: 'HTML' });
  });

  bot.command('gateunlock', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const uid = (ctx.message?.text || '').split(/\s+/)[2];
    if (!uid) return ctx.reply('⚠️ الاستخدام: /gateunlock 123456789');
    gate.grantAccess(uid, true);
    return ctx.reply(`✅ فُتح للمستخدم \`${uid}\` يدوياً.`, { parse_mode: 'Markdown' });
  });

  bot.command('gatelock', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const uid = (ctx.message?.text || '').split(/\s+/)[2];
    if (!uid) return ctx.reply('⚠️ الاستخدام: /gatelock 123456789');
    gate.grantAccess(uid, false);
    return ctx.reply(`🔒 أُغلق الفتح اليدوي للمستخدم \`${uid}\`.`, { parse_mode: 'Markdown' });
  });

  bot.command('gatesetcount', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const parts = (ctx.message?.text || '').split(/\s+/);
    const uid = parts[2];
    const n = Number(parts[3]);
    if (!uid || !Number.isFinite(n)) return ctx.reply('⚠️ الاستخدام: /gatesetcount 123456789 5');
    gate.setCount(uid, n);
    const st = gate.status(uid);
    return ctx.reply(`✅ عدد دعوات \`${uid}\` = ${st.count}/${st.required} — ${st.unlocked ? 'مفتوح ✅' : 'مقفل 🔒'}`, { parse_mode: 'Markdown' });
  });

  bot.command('gatepromo', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const txt = String(ctx.message?.text || '').replace(/^\/gatepromo(@\w+)?\s*/i, '').trim();
    if (!txt) return ctx.reply('⚠️ الاستخدام: /gatepromo نص الإعلان المميز (يدعم HTML)');
    db.get().dev.gatePromo = txt.slice(0, 1200);
    db.save(50);
    return ctx.reply('✅ حُفظ الإعلان المميز. سيظهر تحت رابط كل مستخدم.\n\nمعاينة:\n' + promoText(), { parse_mode: 'HTML' });
  });

  bot.callbackQuery('gate_dev', async (ctx) => {
    if (!devOnly(ctx)) return ctx.answerCallbackQuery({ text: '👑 للمطور فقط', show_alert: true });
    const g = gate.globalStats();
    return ctx.reply(`🔒 بوابة الدعوات: ${gate.enabled() ? 'مفعّلة' : 'معطّلة'} — المطلوب ${g.required} — دعوات ${g.totalInvites} — مفتوح ${g.unlocked}`, { parse_mode: 'HTML' });
  });

  logger.info('gate', `بوابة الدعوات ${gate.enabled() ? 'مفعّلة' : 'معطّلة'} — المطلوب ${gate.required()} دعوات — البوت @${config.botUsername}`);
  return ctl;
}

export default { installGate, gateTouch, mayPassWhileLocked, sendLocked, lockedText, lockedKeyboard, progressBar, promoText };
