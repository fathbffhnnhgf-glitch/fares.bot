// support-flow.js — 📞 الدعم الفني متاح للجميع (حتى بدون رقم مربوط وحتى لو مقفل بالدعوات)
// ─────────────────────────────────────────────────────────────────────────────
// القاعدة الجديدة:
//   • زر/أمر «📞 الدعم» يعمل دائماً: لا يحتاج ربط رقم، ولا يحتاج إكمال دعوات.
//   • الرسالة تصل إلى كل المطورين (DEV_IDS + admins) مع بيانات المرسل كاملة.
//   • رد المطور يصل للمستخدم في نفس المحادثة (زر «✍️ الرد على المستخدم»).
//   • حماية من الإزعاج: مهلة بين الرسائل + سقف بالساعة واليوم (db.web.support).
// ─────────────────────────────────────────────────────────────────────────────
import { InlineKeyboard } from 'grammy';
import { config } from '../config.js';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';
import * as gate from '../db/gate.js';
import * as slog from '../db/support-log.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nf = (n) => Number(n || 0).toLocaleString('en-US');

/** حالة العضو: مربوط؟ مقفول؟ مطوّر؟ */
export function viewerState(ctx) {
  const uid = ctx.from?.id;
  const sessions = (() => { try { return db.sessionsOf(uid); } catch { return []; } })();
  const st = gate.status(uid);
  return {
    uid,
    sessions,
    linked: sessions.length > 0,
    gate: st,
    dev: st.privileged,
    limits: slog.limits(),
    usage: slog.statusOf(uid),
  };
}

function contextLines(v) {
  const out = [];
  out.push(v.linked
    ? `📱 حسابك: مربوط (${nf(v.sessions.length)} رقم)`
    : '📱 حسابك: غير مربوط — لا مشكلة، الدعم يعمل بدون ربط');
  if (!v.dev) {
    out.push(v.gate.unlocked
      ? '🔓 حالة البوابة: مفتوحة لك'
      : `🔒 حالة البوابة: مقفلة (${nf(v.gate.count)}/${nf(v.gate.required)} دعوة)`);
  } else {
    out.push('👑 حساب مطوّر — بلا قيود');
  }
  return out;
}

/* ═══════════════ بطاقة الدعم ═══════════════ */
export function supportText(ctx) {
  const v = viewerState(ctx);
  return [
    '📞 <b>الدعم الفني المباشر</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    'متاح لكل المستخدمين — لا يحتاج ربط رقم، ولا يحتاج إكمال دعوات.',
    '',
    ...contextLines(v),
    '',
    '✍️ اكتب مشكلتك أو استفسارك في رسالة واحدة وسيصل للمطوّر فوراً، والرد يصلك هنا.',
    '',
    `<b>حدود الإرسال:</b> ${nf(v.usage.leftHour)} رسالة متاحة الآن من أصل ${nf(v.limits.perHour)} في الساعة` +
      (v.limits.cooldownMs ? ` · مهلة ${Math.round(v.limits.cooldownMs / 1000)} ثانية بين الرسائل` : ''),
    `📨 إجمالي رسائلك: <b>${nf(v.usage.total)}</b>`,
  ].join('\n');
}

export function supportKeyboard(ctx) {
  const v = viewerState(ctx);
  const kb = new InlineKeyboard()
    .text('✍️ إرسال رسالة للمطوّر', 'support_new').row()
    .text('📊 حالة طلباتي', 'support_my');
  if (!v.gate.unlocked) kb.text('🔗 رابطي', 'gate_share');
  kb.row();
  if (!v.gate.unlocked) kb.text('🔒 البوابة (باقي الدعوات)', 'gate_stats').row();
  else kb.text('🏠 القائمة الرئيسية', 'home').row();
  return kb;
}

async function render(ctx, txt, kb) {
  if (ctx.callbackQuery) {
    return ctx.editMessageText(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true })
      .catch(() => ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true }));
  }
  return ctx.reply(txt, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
}

export async function openSupportPanel(ctx) {
  return render(ctx, supportText(ctx), supportKeyboard(ctx));
}

/* ═══════════════ استقبال رسالة الدعم وإيصالها للمطورين ═══════════════ */
export async function relaySupportMessage(ctx) {
  const txt = String(ctx.message?.text || '').trim();
  const v = viewerState(ctx);
  if (!txt) return null;
  if (txt.startsWith('/')) return null;

  /* 🔒 حد الإرسال (إزعاج) — يُطبَّق على الجميع بلا استثناء */
  const lim = slog.check(v.uid);
  if (!lim.ok) {
    ctx.user.state = null;
    db.save(80);
    return ctx.reply(`🔒 <b>لا يمكن الإرسال الآن</b>\n${esc(lim.message)}\n\n📊 المتاح الآن: ${nf(lim.leftHour || 0)} رسالة`,
      { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('📞 الدعم', 'support').row().text('🏠 رجوع', v.gate.unlocked ? 'home' : 'gate_share') });
  }

  ctx.user.state = null;
  const body = txt.slice(0, 3500);
  slog.record(v.uid, { name: v.uid?.toString(), preview: body.slice(0, 120) });
  logger.info('support', `from=${v.uid} linked=${v.linked} gate=${v.gate.count}/${v.gate.required} len=${body.length}`);

  const nums = v.sessions.map((s) => '+' + s.phone).join(' ، ') || 'لا يوجد رقم مربوط';
  const kb = new InlineKeyboard()
    .text('✍️ الرد على المستخدم', `dreply:${v.uid}`).row()
    .url('👤 فتح الحساب', `tg://user?id=${v.uid}`);

  const head = [
    '📩 <b>رسالة دعم جديدة</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `👤 من: ${esc(ctx.from?.first_name || '')} ${esc(ctx.from?.last_name || '')}`,
    `🔗 اليوزر: ${ctx.from?.username ? '@' + esc(ctx.from.username) : '—'}`,
    `🆔 المعرّف: <code>${v.uid}</code>`,
    `📱 الأرقام: ${esc(nums)}`,
    `🔓 البوابة: ${v.gate.privileged ? 'مطوّر' : v.gate.unlocked ? 'مفتوح' : `مقفول ${v.gate.count}/${v.gate.required}`}`,
    `👥 دعواته: ${nf(v.gate.count)}/${nf(v.gate.required)}`,
    `📨 رسائله السابقة: ${nf(slog.statusOf(v.uid).total - 1)}`,
    '━━━━━━━━━━━━━━━━━━━━━━',
    '<b>الرسالة:</b>',
  ].join('\n');

  const ids = [...new Set([...(config.devIds || []), ...(db.get().admins || [])])].filter(Boolean);
  let delivered = 0;
  for (const id of ids) {
    if (String(id) === String(v.uid)) continue;
    try {
      await ctx.api.sendMessage(id, `${head}\n${esc(body)}`, { parse_mode: 'HTML', reply_markup: kb });
      delivered += 1;
    } catch (e) {
      logger.warn('support', `send to dev ${id} failed: ${e?.message || e}`);
    }
  }

  if (!delivered) {
    return ctx.reply('⚠️ تعذّر إيصال رسالتك الآن (لا يوجد مطوّر متاح). جرّب بعد قليل — رسالتك لم تُحتسب.',
      { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('🔁 المحاولة', 'support_new').row() });
  }

  const after = [
    '✅ <b>وصلت رسالتك إلى المطوّر</b>',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `📨 رسائلك: <b>${nf(slog.statusOf(v.uid).total)}</b> — المتاح الآن: <b>${nf(lim.leftHour)}</b>`,
    '',
    '📬 سيصلك الرد هنا في نفس هذه المحادثة.',
    v.gate.unlocked ? '' : `\n💡 تذكير: البوابة مقفلة (${nf(v.gate.count)}/${nf(v.gate.required)}) — شارك رابطك لفتح البوت.`,
  ].filter(Boolean).join('\n');

  const kb2 = new InlineKeyboard().text('📞 الدعم', 'support').row();
  if (!v.gate.unlocked) kb2.text('🔗 رابطي', 'gate_share').row();
  else kb2.text('🏠 القائمة الرئيسية', 'home').row();
  return ctx.reply(after, { parse_mode: 'HTML', reply_markup: kb2 });
}

/* ═══════════════ التسجيل ═══════════════ */
export function installSupport(bot, manager, ctl) {
  /* ربط دوال الواجهة بـ ctl حتى يستخدمها المعالج الموجود في bot.js */
  ctl.openSupport = openSupportPanel;
  ctl.relaySupport = relaySupportMessage;

  /* زر الدعم (يعمل من القائمة الرئيسية ومن شاشة القفل) */
  bot.callbackQuery(['support', 'gate_support'], async (ctx) => {
    try { await ctx.answerCallbackQuery().catch(() => {}); } catch { /* معزول */ }
    return openSupportPanel(ctx);
  });

  /* بدء كتابة رسالة دعم */
  bot.callbackQuery('support_new', async (ctx) => {
    const lim = slog.check(ctx.from.id);
    if (!lim.ok) {
      try { await ctx.answerCallbackQuery({ text: '⏳ ' + lim.message, show_alert: true }).catch(() => {}); } catch { /* معزول */ }
      return null;
    }
    ctx.user.state = { step: 'support-msg', expires: Date.now() + 15 * 60000 };
    db.save(120);
    const v = viewerState(ctx);
    const txt = [
      '✍️ <b>اكتب رسالتك الآن</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      'أرسل مشكلتك أو استفسارك في رسالة واحدة. تُحال مباشرة إلى مطوّر البوت.',
      '',
      ...contextLines(v),
      '',
      '💡 اذكر: نوع المشكلة · رقمك (إن وُجد) · ما الذي جرّبته.',
      'للإلغاء: /cancel',
    ].join('\n');
    return render(ctx, txt, new InlineKeyboard().text('⬅️ رجوع للدعم', 'support').row());
  });

  /* حالة طلباتي */
  bot.callbackQuery('support_my', async (ctx) => {
    const v = viewerState(ctx);
    const s = slog.statusOf(v.uid);
    const txt = [
      '📊 <b>حالة طلبات الدعم</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `◈ إجمالي رسائلك: <b>${nf(s.total)}</b>`,
      `◈ المتاح الآن: <b>${nf(s.leftHour)}</b> / ${nf(s.limits.perHour)} في الساعة`,
      `◈ المتبقي اليوم: <b>${nf(s.leftDay)}</b> / ${nf(s.limits.perDay)}`,
      `◈ آخر رسالة: ${s.last ? new Date(s.last).toLocaleString('ar-EG') : '—'}`,
      '',
      s.total ? '📬 الردود تصل هنا في المحادثة مباشرة.' : 'لم ترسل أي رسالة دعم بعد.',
    ].join('\n');
    return render(ctx, txt, new InlineKeyboard().text('✍️ رسالة جديدة', 'support_new').row().text('⬅️ الدعم', 'support'));
  });

  /* ═══ أوامر المطور ═══ */
  const devOnly = (ctx) => db.isDev(ctx.from?.id);

  bot.command(['supportstats', 'احصائيات_الدعم'], async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const g = slog.globalStats();
    return ctx.reply([
      '📞 <b>إحصاءات الدعم</b>',
      '━━━━━━━━━━━━━━━━━━━━━━',
      `◈ إجمالي الرسائل: <b>${nf(g.total)}</b>`,
      `◈ غير المقروء: <b>${nf(g.unread)}</b>`,
      `◈ عدد المستخدمين: <b>${nf(g.users)}</b>`,
      `◈ آخر رسالة: ${g.lastAt ? new Date(g.lastAt).toLocaleString('ar-EG') : '—'}`,
      '',
      `⚙️ الحدود: ${nf(g.limits.perHour)}/ساعة · ${nf(g.limits.perDay)}/يوم · مهلة ${Math.round(g.limits.cooldownMs / 1000)}s`,
      '',
      'الأوامر: /supportlimits <ساعة> <يوم> <مهلة>',
    ].join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('supportlimits', async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const p = (ctx.message?.text || '').split(/\s+/);
    const hour = Number(p[2]); const day = Number(p[3]); const cd = Number(p[4]);
    if (!Number.isFinite(hour) || !Number.isFinite(day)) {
      const g = slog.limits();
      return ctx.reply(`⚙️ الحالي: ${g.perHour}/ساعة · ${g.perDay}/يوم · مهلة ${g.cooldownMs / 1000}s\n\nالاستخدام: /supportlimits 10 40 20`);
    }
    db.get().dev.supportPerHour = Math.max(1, Math.round(hour));
    db.get().dev.supportPerDay = Math.max(1, Math.round(day));
    if (Number.isFinite(cd)) db.get().dev.supportCooldownSec = Math.max(0, Math.round(cd));
    db.save(60);
    const g = slog.limits();
    return ctx.reply(`✅ حدود الدعم: ${g.perHour}/ساعة · ${g.perDay}/يوم · مهلة ${g.cooldownMs / 1000}s`);
  });

  bot.command(['supportmark', 'تصفير_الدعم'], async (ctx) => {
    if (!devOnly(ctx)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    slog.markRead();
    return ctx.reply('✅ صُفّر عدّاد رسائل الدعم غير المقروءة.');
  });

  logger.info('support', `الدعم الفني مفتوح للجميع — ${slog.limits().perHour}/ساعة · ${slog.limits().perDay}/يوم`);
  return ctl;
}

export default { installSupport, openSupportPanel, relaySupportMessage, supportText, supportKeyboard, viewerState };
