// ═══════════════════════════════════════════════════════════════════════════
// menus100.js — لوحة «١٠٠ أمر مطوّر» + لوحة الربط التلقائي (v4.2)
// ───────────────────────────────────────────────────────────────────────────
// • ١٠ أقسام × ١٠ أوامر = ١٠٠ أمر، كل زر يحمل 🔢 رقمه وحالته ✅/❌.
// • الضغط على أي أمر يفتح «قائمته الكاملة»: الوصف، الحالة الحقيقية على رقمك،
//   زر تشغيل/إيقاف يُطبَّق فوراً على الرقم المربوط، وأزرار إجراءات خاصة به.
// • كل التفعيلات تُحفظ في قاعدة البيانات (rec.features) فلا تُفقد بعد إعادة التشغيل.
// ═══════════════════════════════════════════════════════════════════════════
import { InlineKeyboard } from 'grammy';
import * as db from './db_store.js';
import { f, applyFeature, ALL_FEATURES } from './wa_features.js';
import { C100, C100_GROUPS, C100_BY_ID } from './telegram_catalog100.js';
import {
  linkState, linkStatusText, setLinkStatusText, publishLinkStatus,
  followLinkChannel, CHANNEL_URL, BOT_LINK_URL, DEFAULT_LINK_STATUS,
} from './wa_link-bootstrap.js';
import * as lb from './wa_link-bootstrap.js';

const on = (v) => (v ? '✅' : '❌');
const DIV = (t) => `▬▬▬ ${t} ▬▬▬`;
/** القيمة الافتراضية الحقيقية لكل مفتاح — نفس مصدر الحقيقة في features.js */
const DEF = new Map(ALL_FEATURES.map(([key, , def]) => [key, !!def]));
const valOf = (rec, key) => (rec ? f(rec, key, DEF.get(key) ?? false) : (DEF.get(key) ?? false));

/* ─────────── اختيار الجلسة المستهدفة ─────────── */
function targetSession(user, manager) {
  const list = db.sessionsOf(user?.id);
  if (!list.length) return { rec: null, rt: null };
  const active = list.find((s) => s.id === (user.activeSession || list.find((x) => x.active)?.id)) || list[0];
  return { rec: active, rt: manager?.get?.(active.id) || null };
}

function countOf(user, manager) {
  const list = db.sessionsOf(user?.id);
  return list.map((rec) => ({ rec, rt: manager?.get?.(rec.id) || null }));
}

export function installCommands100(bot, manager, ctl) {
  /* 👑 لوحة ١٠٠ أمر للمطور فقط — وتُطبَّق على كل الجلسات المسجّلة */
  const devOnly = async (ctx) => {
    if (db.isDev(ctx.from.id)) return true;
    await ctx.answerCallbackQuery?.({ text: '👑 هذه اللوحة للمطور فقط', show_alert: true }).catch(() => {});
    const id = ctx.from?.id;
    const msg = `👑 لوحة الأوامر (١٠٠) متاحة لمطور البوت فقط.\nمعرفك: ${id}`;
    if (ctx.callbackQuery) await ctx.editMessageText(msg).catch(() => {});
    else await ctx.reply(msg).catch(() => {});
    return false;
  };
  const allTargets = () => db.allSessions().map((rec) => ({ rec, rt: manager?.get?.(rec.id) || null }));

  /* ═══════════ ① لوحة الأقسام ═══════════ */
  async function show100(ctx) {
    if (!(await devOnly(ctx))) return;
    const { rec } = targetSession(ctx.user, manager);
    const enabled = C100.filter((c) => rec && valOf(rec, c.key)).length;
    const head =
      `╭─────────────────────────╮\n` +
      `   🎛️ ١٠٠ أمر مطوّر لرقمك\n` +
      `╰─────────────────────────╯\n\n` +
      (rec ? `📱 الرقم: +${rec.phone}\n` : '⚪ اربط رقماً أولاً ليُطبَّق أي أمر على واتساب\n') +
      `✅ المفعّل الآن: ${rec ? enabled : 0} من ${C100.length}\n` +
      `📱 يُطبَّق على *${db.allSessions().length}* جلسة مسجّلة (لوحة المطور)\n\n` +
      `كل أمر هنا حقيقي: التفعيل يُطبَّق فوراً على رقمك المربوط،\n` +
      `وكل زر يفتح قائمة كاملة خاصة بالأمر 👇`;
    const kb = new InlineKeyboard();
    C100_GROUPS.forEach((g, i) => {
      const n = g.items.filter((it) => rec && valOf(rec, it.key)).length;
      kb.text(`${g.icon} ${g.name} · ${n}/${g.items.length}`, `c100g:${i}`).row();
    });
    kb.text('🔗 لوحة الربط التلقائي', 'linkauto').row();
    kb.text('🏠 القائمة الرئيسية', 'home');
    if (ctx.callbackQuery) return ctx.editMessageText(head, { reply_markup: kb }).catch(() => {});
    return ctx.reply(head, { reply_markup: kb });
  }

  /* ═══════════ ② قسم (١٠ أوامر) ═══════════ */
  async function showGroup(ctx, gi) {
    if (!(await devOnly(ctx))) return;
    const g = C100_GROUPS[gi];
    if (!g) return ctx.answerCallbackQuery({ text: 'قسم غير متاح' });
    const { rec } = targetSession(ctx.user, manager);
    const kb = new InlineKeyboard();
    g.items.forEach((it, ii) => {
      const idx = gi * 10 + ii + 1;
      kb.text(`${on(rec ? valOf(rec, it.key) : (DEF.get(it.key) ?? false))} ${idx}. ${it.title}`, `c100c:${it.id}`).row();
    });
    kb.text('⬅️ الأقسام', 'c100');
    const text =
      `${g.icon} *${g.name}*\n${g.desc}\n\n` +
      (rec ? `📱 يُطبَّق على: +${rec.phone}\n` : '⚠️ لا رقم مربوط — الأوامر تُحفظ وتُطبَّق بعد الربط.\n') +
      `\nاضغط أي أمر لفتح قائمته الكاملة وتبديل حالته 👇`;
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  /* ═══════════ ③ القائمة الكاملة لأمر واحد ═══════════ */
  async function showCommand(ctx, id) {
    if (!(await devOnly(ctx))) return;
    const cmd = C100_BY_ID.get(id);
    if (!cmd) return ctx.answerCallbackQuery({ text: 'أمر غير معروف' });
    const { rec, rt } = targetSession(ctx.user, manager);
    const val = rec ? valOf(rec, cmd.key) : (DEF.get(cmd.key) ?? false);
    const st = rec ? linkState(rec) : null;
    const isLinkCmd = cmd.key.startsWith('link_');
    const extra = [];
    if (isLinkCmd && rec) {
      if (cmd.key === 'link_auto_status') {
        extra.push(`النص الحالي:\n«${linkStatusText(rec).replace(/\n/g, '\n')}»`);
        extra.push(`آخر نشر: ${st.lastAt ? new Date(st.lastAt).toLocaleString('ar-EG') : 'لم تُنشر بعد'}`);
      }
      if (cmd.key === 'link_auto_status_keep') {
        const mins = Math.round(st.remainingMs / 60000);
        extra.push(st.active ? `متبقٍ من نافذة الـ٢٤ ساعة: ${Math.floor(mins / 60)}س ${mins % 60}د` : 'لا توجد حالة ربط فعّالة الآن');
        extra.push(`إعادة نشر: ${st.posts} مرة · ${st.deleted ? 'تم اكتشاف حذف ↩️' : 'لم تُحذف'}`);
      }
      if (cmd.key === 'link_auto_channel') {
        extra.push(st.channelJoined ? `منضم ✅\n${st.channelJid}` : `غير منضم ${st.channelError ? `— ${st.channelError}` : ''}`);
      }
      if (cmd.key === 'link_status_all_contacts') {
        extra.push(`عدد المستلمين في آخر نشر: ${st.audience || 0}`);
      }
    }
    const text =
      `${cmd.icon} *${cmd.index}. ${cmd.title}*\n` +
      `▬▬▬▬▬▬▬▬▬▬▬▬▬▬\n` +
      `${cmd.desc}\n\n` +
      `📂 القسم: ${cmd.groupIcon} ${cmd.groupName}\n` +
      `🔑 المفتاح: \`${cmd.key}\`\n` +
      `📊 الحالة: ${on(val)} ${val ? 'مفعّل على رقمك' : 'متوقف'}\n` +
      (rec ? `📱 الرقم: +${rec.phone}${rt?.status ? ` · ${rt.status === 'connected' ? '🟢 متصل' : '🔴 ' + rt.status}` : ''}\n` : '⚠️ لا رقم مربوط\n') +
      (extra.length ? `\n${extra.join('\n')}\n` : '');
    const kb = new InlineKeyboard();
    kb.text(val ? '⏹️ إيقاف هذا الأمر' : '▶️ تشغيل هذا الأمر', `c100x:${cmd.id}`).row();
    if (cmd.key === 'link_auto_status') {
      kb.text('✍️ تعديل نص الحالة', 'lk_text').text('📤 نشرها الآن', 'lk_publish').row();
    }
    if (cmd.key === 'link_auto_status_keep') {
      kb.text('♻️ إعادة نشر الحالة الآن', 'lk_republish').row();
    }
    if (cmd.key === 'link_auto_channel') {
      kb.text('📡 الانضمام الآن', 'lk_channel').row();
    }
    kb.text('⬅️ القسم', `c100g:${cmd.groupIndex}`);
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => ctx.reply(text, { reply_markup: kb }));
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  /* ═══════════ ④ تبديل أمر (تطبيق فوري) ═══════════ */
  async function toggle(ctx, id) {
    const cmd = C100_BY_ID.get(id);
    if (!cmd) return ctx.answerCallbackQuery({ text: 'أمر غير معروف' });
    if (!(await devOnly(ctx))) return;
    const list = allTargets();
    if (!list.length) {
      await ctx.answerCallbackQuery({ text: 'لا توجد جلسات مسجّلة', show_alert: true });
      return showCommand(ctx, id);
    }
    const first = list[0].rec;
    const next = !valOf(first, cmd.key);
    let applied = 0;
    const errors = [];
    for (const { rec, rt } of list) {
      try {
        rec.features ||= {};
        await applyFeature(rec, cmd.key, next, rt);
        applied++;
        // مفاتيح الربط التلقائي: تنفيذ فوري عند التشغيل
        if (next && rt && rt.status === 'connected') {
          if (cmd.key === 'link_auto_status' || cmd.key === 'link_auto_status_keep') {
            lb.publishLinkStatus(rt, { force: true, reason: 'manual' }).catch(() => {});
            lb.ensureKeeper(rt);
          }
          if (cmd.key === 'link_auto_status_keep') lb.ensureKeeper(rt);
          if (cmd.key === 'link_auto_channel') {
            lb.followLinkChannel(rt, { force: true }).catch(() => {});
          }
        }
      } catch (e) { errors.push(`+${rec.phone}: ${String(e?.message || e).slice(0, 80)}`); }
    }
    db.save(200);
    await ctx.answerCallbackQuery({
      text: errors.length
        ? `${next ? 'شُغّل' : 'أُوقف'} على ${applied} رقم — فشل: ${errors[0]}`
        : `${next ? '✅ شُغّل' : '⏹️ أُوقف'} على ${applied} رقم`,
      show_alert: errors.length > 0,
    });
    return showCommand(ctx, id);
  }

  /* ═══════════ ⑤ لوحة الربط التلقائي ═══════════ */
  async function showLinkPanel(ctx) {
    if (!(await devOnly(ctx))) return;
    const { rec, rt } = targetSession(ctx.user, manager);
    const st = rec ? linkState(rec) : null;
    const text =
      `╭─────────────────────────╮\n` +
      `   🔗 الربط التلقائي لرقمك\n` +
      `╰─────────────────────────╯\n\n` +
      (rec
        ? `📱 الرقم: +${rec.phone} — ${rt?.status === 'connected' ? '🟢 متصل' : '🔴 ' + (rt?.status || rec.status)}\n\n` +
          `📝 *حالة الربط*\n${on(st.statusEnabled)} النشر التلقائي عند الربط\n` +
          `${on(st.keepEnabled)} الإبقاء ٢٤ ساعة وإعادة النشر إن حُذفت\n` +
          `${on(st.allContacts)} الإرسال لكل جهات الاتصال\n` +
          `📤 آخر نشر: ${st.lastAt ? new Date(st.lastAt).toLocaleString('ar-EG') : 'لم تُنشر'}\n` +
          `♻️ مرات إعادة النشر: ${st.posts}\n` +
          (st.active ? `⏳ متبقٍ: ${Math.floor(st.remainingMs / 3600000)}س ${Math.round((st.remainingMs % 3600000) / 60000)}د\n` : '⌛ انتهت نافذة الـ٢٤ ساعة\n') +
          `\n📡 *قناة الواتساب*\n${on(st.channelEnabled)} الانضمام التلقائي بعد الربط\n` +
          `${st.channelJoined ? '✅ منضم: ' + st.channelJid : '⚪ غير منضم' + (st.channelError ? ` (${st.channelError})` : '')}\n\n` +
          `✍️ *نص الحالة الحالي:*\n«${st.text}»\n\n` +
          `💡 ملاحظة: واتساب لا يمنع صاحب الرقم من حذف حالته؛ لذلك يبقى البوت\n` +
          `يعيد نشرها تلقائياً خلال ٢٤ ساعة، وبعدها تنتهي طبيعياً.`
        : '⚠️ لا رقم مربوط بعد — اربط رقماً من «🔗 ربط رقم جديد».')
    ;
    const kb = new InlineKeyboard();
    if (rec) {
      kb.text(`${on(st.statusEnabled)} حالة الربط التلقائية`, 'c100c:auto_link').row();
      kb.text(`${on(st.keepEnabled)} الإبقاء ٢٤ ساعة`, 'c100c:auto_keep').row();
      kb.text(`${on(st.channelEnabled)} الانضمام لقناة الواتساب`, 'c100c:auto_channel').row();
      kb.text(`${on(st.allContacts)} لكل جهات الاتصال`, 'c100c:auto_all').row();
      kb.text('✍️ تعديل نص الحالة', 'lk_text').text('📤 نشر الآن', 'lk_publish').row();
      kb.text('♻️ إعادة نشر', 'lk_republish').text('📡 انضمام للقناة', 'lk_channel').row();
      kb.text('🔗 رابط بوت الربط', 'lk_botlink').text('📋 نسخ رابط القناة', 'lk_copy').row();
    }
    kb.text('🎛️ لوحة الأوامر (١٠٠)', 'c100').row();
    kb.text('🏠 القائمة الرئيسية', 'home');
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  /* ═══════════ ⑥ الأوامر والأزرار ═══════════ */
  const fresh = (ctx) => db.user(ctx.from.id);
  bot.command(['c100', 'commands100', 'اوامر100'], (ctx) => { ctx.user = ctx.user || fresh(ctx); return show100(ctx); });
  bot.command(['linkauto', 'ربط_تلقائي'], (ctx) => { ctx.user = ctx.user || fresh(ctx); return showLinkPanel(ctx); });

  bot.callbackQuery('c100', async (ctx) => { await ctx.answerCallbackQuery(); return show100(ctx); });
  bot.callbackQuery(/^c100g:(\d+)$/, async (ctx) => { await ctx.answerCallbackQuery(); return showGroup(ctx, Number(ctx.match[1])); });
  bot.callbackQuery(/^c100c:([a-z0-9_]+)$/, async (ctx) => { await ctx.answerCallbackQuery(); return showCommand(ctx, ctx.match[1]); });
  bot.callbackQuery(/^c100x:([a-z0-9_]+)$/, (ctx) => toggle(ctx, ctx.match[1]));

  bot.callbackQuery('linkauto', async (ctx) => { await ctx.answerCallbackQuery(); return showLinkPanel(ctx); });
  bot.callbackQuery('linkchannel', async (ctx) => { await ctx.answerCallbackQuery(); return showLinkPanel(ctx); });

  /* ✍️ تعديل نص الحالة */
  bot.callbackQuery('lk_text', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { rec } = targetSession(ctx.user, manager);
    if (!rec) return ctx.reply('⚠️ اربط رقماً أولاً.');
    ctx.user.state = { step: 'link-status-text', expires: Date.now() + 600000 };
    db.save(300);
    return ctx.reply(
      `✍️ أرسل نص حالة الربط الجديد (حتى ٩٠٠ حرف).\n\n` +
      `النص الحالي:\n«${linkStatusText(rec)}»\n\n` +
      `🔗 رابط البوت المستخدم: ${BOT_LINK_URL}\n` +
      `💡 اتركه فارغاً/أرسل «افتراضي» لاستعادة النص الأصلي:\n«${DEFAULT_LINK_STATUS}»\n` +
      `للإلغاء /cancel`,
      { reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'linkauto') },
    );
  });

  /* 📤 نشر الحالة الآن */
  async function publishNow(ctx, { keep = false } = {}) {
    const { rec, rt } = targetSession(ctx.user, manager);
    if (!rec) return ctx.answerCallbackQuery({ text: 'لا رقم مربوط', show_alert: true });
    if (!rt || rt.status !== 'connected') return ctx.answerCallbackQuery({ text: 'الرقم غير متصل الآن', show_alert: true });
    await ctx.answerCallbackQuery({ text: '⏳ جارٍ النشر...' });
    const r = await lb.publishLinkStatus(rt, { force: true, reason: keep ? 'manual-keep' : 'manual' }).catch((e) => ({ ok: false, error: e.message }));
    if (keep) lb.ensureKeeper(rt);
    const msg = r?.ok
      ? `📤 نُشرت حالة الربط على +${rec.phone}\n👥 المستلمون: ${r.audience}\n🆔 \`${r.id}\``
      : `⚠️ تعذّر النشر: ${String(r?.error || 'سبب غير معروف').slice(0, 200)}`;
    try { await ctx.editMessageText(msg, { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ لوحة الربط', 'linkauto') }); }
    catch { await ctx.reply(msg, { reply_markup: new InlineKeyboard().text('⬅️ لوحة الربط', 'linkauto') }); }
    return null;
  }
  bot.callbackQuery('lk_publish', (ctx) => publishNow(ctx));
  bot.callbackQuery('lk_republish', (ctx) => publishNow(ctx, { keep: true }));

  /* 📡 الانضمام للقناة */
  bot.callbackQuery('lk_channel', async (ctx) => {
    const { rec, rt } = targetSession(ctx.user, manager);
    if (!rec) return ctx.answerCallbackQuery({ text: 'لا رقم مربوط', show_alert: true });
    if (!rt || rt.status !== 'connected') return ctx.answerCallbackQuery({ text: 'الرقم غير متصل الآن', show_alert: true });
    await ctx.answerCallbackQuery({ text: '⏳ جارٍ الانضمام...' });
    const r = await lb.followLinkChannel(rt, { force: true }).catch((e) => ({ ok: false, error: e.message }));
    const msg = r?.ok
      ? `✅ تم انضمام +${rec.phone} إلى قناة الواتساب\n${CHANNEL_URL}\n🆔 ${r.jid}${r.already ? '\n(كان منضماً مسبقاً)' : ''}`
      : `⚠️ تعذّر الانضمام: ${String(r?.error || 'سبب غير معروف').slice(0, 220)}`;
    try { await ctx.editMessageText(msg, { reply_markup: new InlineKeyboard().text('⬅️ لوحة الربط', 'linkauto') }); }
    catch { await ctx.reply(msg, { reply_markup: new InlineKeyboard().text('⬅️ لوحة الربط', 'linkauto') }); }
    return null;
  });

  bot.callbackQuery('lk_botlink', async (ctx) => {
    await ctx.answerCallbackQuery();
    return ctx.reply(`🔗 *رابط بوت الربط*\n${BOT_LINK_URL}\n\nيُكتب داخل حالة الربط تلقائياً.`, { parse_mode: 'Markdown' });
  });

  bot.callbackQuery('lk_copy', async (ctx) => {
    await ctx.answerCallbackQuery({ text: '📋 جاهز للنسخ' });
    return ctx.reply(`📋 *رابط قناة الواتساب*\n${CHANNEL_URL}\n\n🔑 كود الدعوة: \`${lb.CHANNEL_INVITE_CODE}\``, { parse_mode: 'Markdown' });
  });

  /* ⌨️ إدخال نص الحالة */
  bot.on('message:text', async (ctx, next) => {
    const st = ctx.user?.state;
    if (st?.step !== 'link-status-text') return next();
    if (String(ctx.message.text || '').startsWith('/')) return next();
    if (st.expires && st.expires < Date.now()) { ctx.user.state = null; return ctx.reply('⌛ انتهت مهلة الإدخال — أعد الضغط على «✍️ تعديل نص الحالة».'); }
    ctx.user.state = null;
    const raw = String(ctx.message.text || '').trim();
    const sessions = db.sessionsOf(ctx.from.id);
    if (!sessions.length) return ctx.reply('⚠️ اربط رقماً أولاً.');
    const value = /^(افتراضي|default|)$/i.test(raw) ? '' : raw.slice(0, 900);
    for (const rec of sessions) setLinkStatusText(rec, value);
    db.save(200);
    return ctx.reply(
      `✅ حُفظ نص حالة الربط:\n«${linkStatusText(sessions[0])}»\n\n` +
      `📤 يُنشر عند ربط رقم جديد، ويمكنك نشره الآن من زر «نشر الآن».`,
      { reply_markup: new InlineKeyboard().text('📤 نشر الآن', 'lk_publish').text('⬅️ لوحة الربط', 'linkauto').row() },
    );
  });

  ctl.show100 = show100;
  ctl.showLinkPanel = showLinkPanel;
}

export default installCommands100;
