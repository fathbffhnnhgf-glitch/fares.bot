// لوحات سريعة في /start: أوامر الشبح كاملة، عدم حذف الحالات، وضع رقمك، وقت عدم الإزعاج
// كل زر يُطبَّق فوراً على كل الأرقام المربوطة للمستخدم (rec + runtime).
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { f, applyFeature, ALL_FEATURES } from '../wa/features.js';

const label = (key) => ALL_FEATURES.find((x) => x[0] === key)?.[1] || key;
const mine = (ctx) => db.sessionsOf(String(ctx.from.id));

/** يطبّق ميزة على كل جلسات المستخدم فوراً */
async function setAll(manager, sessions, key, value) {
  const out = [];
  const rt = (s) => manager.get(s.id);
  for (const s of sessions) {
    // توافق مع الحقول القديمة المستخدمة في runtime
    if (key === 'privacy_ghost_mode') s.ghost = value;
    if (key === 'antidelete_messages') s.antidelete = value;
    if (key === 'viewonce_reveal') s.antiViewOnce = value;
    const r = await applyFeature(s, key, value, rt(s));
    out.push(`${r.ok ? '✅' : '⚠️'} +${s.phone}`);
  }
  db.save(200);
  return out;
}

const GHOST_KEYS = [
  'privacy_ghost_mode', 'privacy_read_receipts_hide', 'privacy_last_seen_none',
  'privacy_online_hide', 'privacy_typing_hide', 'privacy_recording_hide',
  'privacy_status_contacts', 'privacy_profile_contacts', 'privacy_calls_known', 'privacy_group_read_hide',
];
const DEL_KEYS = ['statusdelete_enabled', 'statusdelete_media', 'statusdelete_text', 'statusdelete_audio', 'statusdelete_sender_info', 'statusdelete_notify_telegram'];
const DND_TIMES = [1, 5, 15, 30, 60, 180, 360, 1440];

export function installQuick(bot, manager, ctl) {
  const on = (v) => (v ? '✅' : '❌');

  /* ═════════ لوحة الشبح: كل الأوامر الفرعية ═════════ */
  const ghostPanel = async (ctx) => {
    const sessions = mine(ctx);
    if (!sessions.length) return ctx.reply('لا يوجد رقم مربوط. اربط رقماً أولاً.');
    const s0 = sessions[0];
    const kb = new InlineKeyboard();
    for (const k of GHOST_KEYS) kb.text(`${on(f(s0, k, false))} ${label(k)}`, `ghostset:${k}`).row();
    kb.text('👻 تفعيل الكل', 'ghostall:1').text('⛔ تعطيل الكل', 'ghostall:0').row();
    kb.text('⬅️ رجوع', 'home');
    const active = GHOST_KEYS.filter((k) => f(s0, k, false)).length;
    await ctx.reply(
      `👻 *وضع الشبح — كل الأوامر الفرعية*\n\n` +
      `الأرقام المتأثرة: *${sessions.length}*\nالمفعّل الآن: *${active}/${GHOST_KEYS.length}*\n\n` +
      GHOST_KEYS.map((k) => `${on(f(s0, k, false))} ${label(k)}`).join('\n') +
      `\n\nاضغط أي زر لتفعيله/إيقافه فوراً على رقمك المربوط.`,
      { parse_mode: 'Markdown', reply_markup: kb },
    );
  };

  bot.callbackQuery('ghostpanel', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return ghostPanel(ctx); });
  bot.callbackQuery(/^ghostset:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    const sessions = mine(ctx);
    if (!sessions.length) { await ctx.answerCallbackQuery({ text: 'لا يوجد رقم مربوط' }); return; }
    const next = !f(sessions[0], key, false);
    const res = await setAll(manager, sessions, key, next);
    await ctx.answerCallbackQuery({ text: `${next ? 'مفعّل' : 'معطّل'}: ${label(key)}` }).catch(() => {});
    try { await ctx.editMessageReplyMarkup({ reply_markup: (await ghostKb(sessions)) }); } catch { /* تجاهل */ }
    return ghostPanel(ctx);
  });
  bot.callbackQuery(/^ghostall:(0|1)$/, async (ctx) => {
    const v = ctx.match[1] === '1';
    const sessions = mine(ctx);
    for (const k of GHOST_KEYS) await setAll(manager, sessions, k, v);
    await ctx.answerCallbackQuery({ text: v ? 'طُبِّق على الكل ✅' : 'أُوقف الكل ⛔' }).catch(() => {});
    return ghostPanel(ctx);
  });

  /* ═════════ عدم حذف حالات الواتس ═════════ */
  const statusDelPanel = async (ctx) => {
    const sessions = mine(ctx);
    if (!sessions.length) return ctx.reply('لا يوجد رقم مربوط.');
    const s0 = sessions[0];
    const kb = new InlineKeyboard();
    for (const k of DEL_KEYS) kb.text(`${on(f(s0, k, k === 'statusdelete_enabled'))} ${label(k)}`, `sdel:${k}`).row();
    kb.text('⬅️ رجوع', 'home');
    await ctx.reply(
      `🗑️ *عدم حذف حالات الواتس*\n\nعند حذف أي شخص حالته تُرسل لك كاملة في محادثة رقمك المربوط:\n` +
      `• رقمه الفعلي واسمه المسجّل\n• الوسائط (صورة/فيديو/صوت) والنص\n\n` +
      `${DEL_KEYS.map((k) => `${on(f(s0, k, k === 'statusdelete_enabled'))} ${label(k)}`).join('\n')}`,
      { parse_mode: 'Markdown', reply_markup: kb },
    );
  };
  bot.callbackQuery('statusdel', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return statusDelPanel(ctx); });
  bot.callbackQuery(/^sdel:(.+)$/, async (ctx) => {
    const key = ctx.match[1];
    const sessions = mine(ctx);
    const next = !f(sessions[0], key, key === 'statusdelete_enabled');
    await setAll(manager, sessions, key, next);
    await ctx.answerCallbackQuery({ text: `${next ? 'مفعّل' : 'معطّل'}: ${label(key)}` }).catch(() => {});
    return statusDelPanel(ctx);
  });

  /* ═════════ وضع رقمك: عام / خاص ═════════ */
  const modePanel = async (ctx) => {
    const sessions = mine(ctx);
    if (!sessions.length) return ctx.reply('لا يوجد رقم مربوط.');
    const cur = sessions[0].mode || 'private';
    const kb = new InlineKeyboard()
      .text(`${cur === 'public' ? '✅' : '⬜'} 🌍 وضع عام — أي شخص يرسل .الاوامر`, 'nummode:public').row()
      .text(`${cur === 'private' ? '✅' : '⬜'} 🔒 وضع خاص — المالك فقط`, 'nummode:private').row()
      .text('⬅️ رجوع', 'home');
    await ctx.reply(
      `🎛️ *وضع رقمك*\n\nالوضع الحالي: *${cur === 'public' ? 'عام 🌍' : 'خاص 🔒'}*\n\n` +
      `• *وضع عام*: أي شخص يرسل \`.الاوامر\` يستجيب له رقمك المربوط.\n` +
      `• *وضع خاص*: الأوامر متاحة فقط لك (الرسائل الصادرة من رقمك).\n\n` +
      `الأوامر المتاح تغييرها: الأوامر العامة كلها (${'الاوامر، الحالات، التحميل، الذكاء…'}).`,
      { parse_mode: 'Markdown', reply_markup: kb },
    );
  };
  bot.callbackQuery('nummode', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return modePanel(ctx); });
  bot.callbackQuery(/^nummode:(public|private)$/, async (ctx) => {
    const mode = ctx.match[1];
    const sessions = mine(ctx);
    for (const s of sessions) {
      s.mode = mode;
      s.features = s.features || {};
      s.features.sess_owner_public = mode === 'public';
      s.features.sess_owner_private = mode === 'private';
      const rt = manager.get(s.id);
      if (rt) rt.rec.mode = mode;
    }
    db.save(200);
    await ctx.answerCallbackQuery({ text: mode === 'public' ? '🌍 وضع عام مفعّل' : '🔒 وضع خاص مفعّل' }).catch(() => {});
    return modePanel(ctx);
  });

  /* ═════════ وقت مخصّص لعدم الإزعاج (دقيقة أو أكثر) ═════════ */
  const dndPanel = async (ctx) => {
    const sessions = mine(ctx);
    if (!sessions.length) return ctx.reply('لا يوجد رقم مربوط.');
    const s0 = sessions[0];
    const kb = new InlineKeyboard();
    for (const m of DND_TIMES) kb.text(`${m === 1440 ? 'يوم' : m + ' د'}`, `dndset:${m}`);
    kb.row().text(`${on(f(s0, 'dnd_enabled', false))} تفعيل الرد الآلي`, 'dndtoggle').row();
    kb.text(`${on(f(s0, 'dnd_ai_mode', false))} رد بالذكاء الاصطناعي`, 'dndai').row();
    kb.text('⬅️ رجوع', 'home');
    await ctx.reply(
      `🔕 *الرد الآلي — عدم الإزعاج*\n\n` +
      `الحالة: ${on(f(s0, 'dnd_enabled', false))}\n` +
      `مدة الانتظار بين ردّين لنفس الشخص: *${s0.dndCooldownMin || 60} دقيقة*\n\n` +
      `اختر المدة المطلوبة (دقيقة واحدة أو أكثر):`,
      { parse_mode: 'Markdown', reply_markup: kb },
    );
  };
  bot.callbackQuery('dndtime', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return dndPanel(ctx); });
  bot.callbackQuery(/^dndset:(\d+)$/, async (ctx) => {
    const mins = Math.max(1, Math.min(1440, Number(ctx.match[1])));
    const sessions = mine(ctx);
    for (const s of sessions) {
      s.dndCooldownMin = mins;
      s.features = s.features || {};
      for (const x of DND_TIMES) s.features[`dnd_cooldown_${x}`] = false;
      const match = DND_TIMES.find((x) => x >= mins) || 1440;
      s.features[`dnd_cooldown_${match}`] = true;
      await applyFeature(s, 'dnd_enabled', true, manager.get(s.id));
    }
    db.save(200);
    await ctx.answerCallbackQuery({ text: `⏱️ ${mins} دقيقة` }).catch(() => {});
    return dndPanel(ctx);
  });
  bot.callbackQuery('dndtoggle', async (ctx) => {
    const sessions = mine(ctx);
    const next = !f(sessions[0], 'dnd_enabled', false);
    await setAll(manager, sessions, 'dnd_enabled', next);
    await ctx.answerCallbackQuery({ text: next ? 'مفعّل' : 'معطّل' }).catch(() => {});
    return dndPanel(ctx);
  });
  bot.callbackQuery('dndai', async (ctx) => {
    const sessions = mine(ctx);
    const next = !f(sessions[0], 'dnd_ai_mode', false);
    await setAll(manager, sessions, 'dnd_ai_mode', next);
    await ctx.answerCallbackQuery({ text: next ? 'رد بالذكاء مفعّل' : 'رد نصي' }).catch(() => {});
    return dndPanel(ctx);
  });

  ctl.quick = { ghostPanel, statusDelPanel, modePanel, dndPanel };
}

async function ghostKb(sessions) {
  const kb = new InlineKeyboard();
  for (const k of GHOST_KEYS) kb.text(`${f(sessions[0], k, false) ? '✅' : '❌'} ${label(k)}`, `ghostset:${k}`).row();
  return kb;
}

export default { installQuick };
