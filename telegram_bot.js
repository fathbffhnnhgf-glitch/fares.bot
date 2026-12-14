import { Bot, InlineKeyboard } from 'grammy';
import { config } from './config.js';
import logger from './utils_logger.js';
import * as db from './db_store.js';
import { MAIN, BACK, EMOJIS, EMOJI_MODES, ENGINE, pager } from './telegram_keyboards.js';
import { parseEmojiList } from './utils_emojis.js';
import { installUser } from './telegram_user-commands.js';
import { installInteractiveMenus } from './telegram_menus.js';
import { installCommands100 } from './telegram_menus100.js';
import { installCmdControl } from './telegram_cmd-control.js';
import { installStatusAdmin } from './telegram_status-admin.js';
import { installStatusBulk } from './telegram_status-bulk.js';
import { installDlPickerDev } from './wa_dl-picker.js';
import { installDev } from './telegram_dev-commands.js';
import { installPanels, onWaMessage } from './telegram_panels.js';
import { installQuick } from './telegram_quick.js';
import { installNumberSettings, ensurePhonePassword } from './telegram_number-settings.js';
import { installClusterCommands } from './telegram_cluster-commands.js';
import { installCoinPanel } from './telegram_coin-panel.js';
import { addCoins } from './wa_channel-likes.js';
import { withSafeReply } from './telegram_safectx.js';
import { applyFeature, f } from './wa_features.js';
import { rememberInvite, creditPendingInvite, checkForceSubChannels } from './telegram_referral-flow.js';
import { installGate, gateTouch, mayPassWhileLocked, sendLocked } from './telegram_gate-flow.js';
import { installSupport } from './telegram_support-flow.js';
import * as gate from './db_gate.js';
import { installAddons } from './telegram_addon-commands.js';
import { applyUserAddons } from './wa_addons.js';

export function createBot(manager) {
  const bot = new Bot(config.botToken);
  const ctl = { manager, bot, onWaMessage };

  /* ═══════ ★ v10.4 — طبقة السرعة الفائقة (تُطبّق على كل الأزرار قبل أي معالج) ═══════
     1) answerCallbackQuery فوراً لحظة وصول أي ضغطة زر — المستخدم لا يرى "ساعة انتظار"
        أبداً، وكل معالج يستجيب في أجزاء من الثانية.
     2) تعطيل خطأ "message is not modified" نهائياً: أي زر يُضغط مرتين أو يعيد نفس
        المحتوى لا يُسقط البوت ولا يظهر خطأ — يُتجاهل بصمت.
     3) كل استدعاءات answer/edit تُغلّف بـ try/catch صامت لا يسمح لأي خطأ تليجرام
        بكسر المعالجة. */
  bot.use(async (ctx, next) => {
    /* ★ v11.2 — نبض استلام مباشر: سطر واحد صغير لكل تحديث يثبت في الكونسول
       أن البوت يستقبل فعلاً (يتجاوز LOG_LEVEL=silent) — إن ظهر هذا السطر
       ولم يصل ردّ فالعطل في معالج محدّد، وإن لم يظهر فالبوت لا يستقبل أصلاً */
    try {
      const who = ctx.from?.id || ctx.callbackQuery?.from?.id || '?';
      const kind = ctx.callbackQuery ? 'زر' : (ctx.message?.text ? `أمر/نص: ${String(ctx.message.text).slice(0, 40)}` : 'رسالة');
      process.stdout.write(`📩 [LIVE] ${kind} — من ${who}\n`);
    } catch { /* لا يكسر أبداً */ }
    try {
      if (ctx.callbackQuery) {
        const origAnswer = ctx.answerCallbackQuery?.bind(ctx);
        if (origAnswer) {
          ctx.answerCallbackQuery = async (params) => {
            try { return await origAnswer(params); } catch { return null; }
          };
          // إجابة فورية قبل أي معالج — سرعة قصوى
          origAnswer().catch(() => {});
        }
      }
      if (typeof ctx.editMessageText === 'function') {
        const origEdit = ctx.editMessageText.bind(ctx);
        ctx.editMessageText = async (text, opts = {}) => {
          try { return await origEdit(text, opts); }
          catch (e) {
            if (/message is not modified/i.test(e?.message || '') || e?.error_code === 400) return null;
            throw e;
          }
        };
      }
    } catch { /* لا يُسمح لخطأ الطبقة نفسها بكسر أي شيء */ }
    return next();
  });

  /* ---------------- middlewares ---------------- */
  bot.use(async (ctx, next) => {
    // منشورات القنوات (channel_post) يجب أن تمر إلى معالج النشر التلقائي تليجرام ← واتساب
    if (ctx.chat && ctx.chat.type === 'channel') return next();
    if (ctx.chat && ctx.chat.type !== 'private') return;
    const u = ctx.from;
    if (!u) return next();
    /* ═══ 🔒 البوابة المدفوعة: يُسجَّل الدخول من الرابط قبل إنشاء سجل المستخدم
       (كي نعرف تماماً أنه «جديد أول مرة» فلا يُحتسب مرتين لنفس الشخص) ═══ */
    try { ctx.gateJoin = await gateTouch(ctx); } catch { /* معزول */ }
    const rec = db.user(u.id, { name: [u.first_name, u.last_name].filter(Boolean).join(' '), username: u.username });
    ctx.user = rec;
    // ★ الإحالة: حفظ الداعي من حمولة /start قبل فحص الاشتراك (الرسالة قد لا تصل المعالج)
    rememberInvite(ctx);
    if (rec.banned && !db.isDev(u.id)) {
      return ctx.reply('🚫 تم حظرك من استخدام البوت.');
    }
    const dev = db.isDev(u.id);
    const d = db.get();
    if (d.dev.maintenance && !dev) {
      return ctx.reply(d.dev.maintenanceText);
    }
    const subs = d.dev.forceSub || [];
    if (subs.length && !dev) {
      try {
        const missing = await checkSubs(ctx, subs);
        if (missing.length) {
          const kb = new InlineKeyboard();
          for (const ch of missing) kb.url(`📢 ${ch.title}`, ch.link).row();
          kb.text('✅ تحققت من الاشتراك', 'verifysub');
          await ctx.reply('🔒 *اشتراك إجباري*\n\nيجب الاشتراك في القنوات التالية لاستخدام البوت:', { parse_mode: 'Markdown', reply_markup: kb });
          return;
        }
      } catch { return ctx.reply('تعذر التحقق من الاشتراك، حاول لاحقاً'); }
    }
    // ★ صرف مكافأة الدعوة (50 عملة) بعد تأكيد الاشتراك الإجباري — مرة واحدة لكل شخص
    try { await creditPendingInvite(ctx); } catch { /* معزول */ }

    /* ═══════════ 🔒 بوابة الدعوات — تحقق من الخادم لا من الأزرار ═══════════
       كل زر وكل أمر وكل خطوة ربط رقم تمر من هنا: المستخدم غير المفتوح لا يصل
       إلى أي معالج إطلاقاً، فلا يمكن تجاوز القفل بحقن callback أو أمر مباشر.
       المطور (DEV_IDS/admins) مستثنى تماماً — يربط ويستخدم بلا قيود. */
    if (gate.enabled() && !gate.isUnlocked(u.id)) {
      ctx.gate = gate.status(u.id);
      /* أي محاولة للرجوع للقائمة الرئيسية تُعادة توجيهها للقائمة المقفلة */
      const data = String(ctx.callbackQuery?.data || '');
      if (data === 'home') {
        try { await ctx.answerCallbackQuery().catch(() => {}); } catch { /* معزول */ }
        if (typeof ctl.showLockedMenu === 'function') return ctl.showLockedMenu(ctx);
      }
      if (mayPassWhileLocked(ctx)) return next();
      try {
        if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: '🔒 مقفل — أكمل دعواتك أولاً', show_alert: true }).catch(() => {});
      } catch { /* معزول */ }
      return sendLocked(ctx);
    }
    if (gate.enabled()) ctx.gate = gate.status(u.id);
    return next();
  });

  async function checkSubs(ctx, subs) {
    const missing = [];
    for (const ch of subs) {
      try {
        const m = await ctx.api.getChatMember(ch.id, ctx.from.id);
        if (['left', 'kicked'].includes(m.status) || (m.status === 'restricted' && !m.is_member)) missing.push(ch);
      } catch { missing.push(ch); }
    }
    return missing;
  }

  /* ---------------- /start ---------------- */
  bot.command(['start', 'help'], async (ctx) => {
    db.get().stats.starts = (db.get().stats.starts || 0) + 1;
    db.save(2000);
    /* 🔒 مستخدم لم يكمل دعواته ⇒ قائمة مقفلة فيها زر «رابطك» فقط */
    if (gate.enabled() && !gate.isUnlocked(ctx.from.id)) return ctl.showLockedMenu(ctx);
    // ★ احتياط إضافي: صرف مكافأة الدعوة إن كانت معلّقة (العملية لا تتكرر)
    try { await creditPendingInvite(ctx); } catch { /* معزول */ }
    // ★ الإضافات: تحديث زر القائمة (Menu Button) لعرض أوامر إضافات هذا المستخدم
    try { await ctl.syncAddonMenu?.(ctx.api, ctx.from.id, ctx.chat.id); } catch { /* معزول */ }
    return ctl.showUserMenu(ctx, 0);
  });

  bot.command('menu', async (ctx) => ctl.showUserMenu(ctx, 0));
  bot.command('coins', async (ctx) => (ctl.showCoins ? ctl.showCoins(ctx) : ctl.showUserMenu(ctx, 0)));
  bot.command('myid', async (ctx) => ctx.reply(`🆔 معرفك: \`${ctx.from.id}\``, { parse_mode: 'Markdown' }));

  /* ---------------- main menu navigation ---------------- */
  bot.callbackQuery('home', async (ctx) => {
    ctx.user.state = null;
    await ctx.answerCallbackQuery();
    return ctl.showUserMenu(ctx, 0);
  });

  bot.callbackQuery('noop', async (ctx) => ctx.answerCallbackQuery());

  

  bot.callbackQuery('verifysub', async (ctx) => {
    const missing = await checkSubs(ctx, db.get().dev.forceSub || []);
    if (missing.length) return ctx.answerCallbackQuery({ text: '❌ لم تشترك بعد', show_alert: true });
    await ctx.answerCallbackQuery({ text: '✅ تم التحقق' });
    // ★ الاشتراك تأكّد الآن ⇒ صرف المكافأة لصاحب رابط الدعوة
    try { await creditPendingInvite(ctx); } catch { /* معزول */ }
    return ctx.editMessageText('✅ تم التحقق، أرسل /start للمتابعة.');
  });

  /* 🔎 فحص قنوات الاشتراك الإجباري (للمطور فقط) — البوت يجب أن يكون مشرفاً فيها */
  bot.command(['subcheck', 'فحص_الاشتراك'], async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 هذا الأمر للمطور فقط.');
    const subs = db.get().dev.forceSub || [];
    if (!subs.length) return ctx.reply('ℹ️ لا توجد قنوات اشتراك إجباري مضافة сейчас.');
    const rows = await checkForceSubChannels(ctx.api);
    const txt = rows.map((r) => `${r.ok ? '✅' : '⚠️'} ${r.title}\n   ${r.ok ? 'البوت مشرف — الفحص يعمل' : (r.error || `حالة البوت: ${r.status}`)}`).join('\n');
    return ctx.reply('🔎 <b>حالة قنوات الاشتراك الإجباري</b>\n━━━━━━━━━━━━━━━━━━━━━━\n' + txt + '\n\n💡 إن لم يكن البوت مشرفاً، أضفه مشرفاً في القناة ليعمل فحص الاشتراك وصرف مكافآت الدعوة.', { parse_mode: 'HTML' });
  });

  /* ---------------- الربط والأرقام ---------------- */
  bot.callbackQuery('link', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'link-phone' };
    db.save(300);
    await ctx.editMessageText(
      '🔗 *ربط رقم واتساب*\n\n' +
      'أرسل رقمك مع مفتاح الدولة بدون + وبدون مسافات.\n' +
      'مثال: `966512345678`\n\n' +
      '⚠️ سيظهر لك كود من 8 خانات، أدخله في واتساب:\n' +
      'الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف',
      { parse_mode: 'Markdown', reply_markup: BACK() }
    ).catch(() => {});
  });

  bot.callbackQuery('accounts', async (ctx) => {
    await ctx.answerCallbackQuery();
    const list = db.sessionsOf(ctx.from.id);
    if (!list.length) {
      return ctx.editMessageText('📱 لا توجد أرقام مربوطة بعد.', { reply_markup: BACK() }).catch(() => {});
    }
    const kb = new InlineKeyboard();
    for (const s of list) {
      const icon = s.status === 'connected' ? '🟢' : s.status === 'pairing' ? '🟡' : '🔴';
      kb.text(`${icon} +${s.phone} (${s.id})`, `acc:${s.id}`).row();
    }
    kb.text('⬅️ رجوع', 'home');
    await ctx.editMessageText(
      `📱 *أرقامك* (${list.length}/${db.get().dev.maxSessionsPerUser || config.maxSessionsPerUser})\n\nاختر رقماً لإدارته:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    ).catch(() => {});
  });

  bot.callbackQuery(/^acc:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    const rt = manager.get(id);
    const kb = new InlineKeyboard()
      .text('😀 الإيموجي', `acc-emoji:${id}`).text('👁️ المشاهدة', `acc-view:${id}`).row()
      .text('💬 الرد', `acc-reply:${id}`).text('✍️ نص الرد', `acc-text:${id}`).row()
      .text('🔄 إعادة اتصال', `acc-reconnect:${id}`).text('📊 إحصائيات', `acc-stats:${id}`).row()
      .text(rt?.status === 'connected' ? '🔌 فصل' : '⏳ غير متصل', `acc-logout:${id}`).row()
      .text('⬇️ التحميل من المنصات', `acc-dl:${id}`).row()
      .text('🗑️ حذف الجلسة', `acc-del:${id}`).row()
      .text('⬅️ رجوع', 'accounts');
    await ctx.editMessageText(
      `📱 *+${rec.phone}*\n│ المعرف: \`${id}\`\n│ الحالة: ${rec.status}\n│ الإيموجي: ${rec.emoji}\n│ نمط التفاعل: ${rec.emojiMode || 'joined'}\n│ المشاهدة: ${rec.autoView ? '✅' : '❌'}\n│ التفاعل: ${rec.autoReact ? '✅' : '❌'}\n│ الرد: ${rec.autoReply ? '✅' : '❌'}\n│ الأوامر: ${rec.stats?.cmds || 0}`,
      { parse_mode: 'Markdown', reply_markup: kb }
    ).catch(() => {});
  });

  /* ---------------- الحالات: الإيموجي + الأنماط ---------------- */
  bot.callbackQuery('emoji', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText('🎨 اختر إيموجي التفاعل على الحالات:\n💡 يمكنك اختيار أكثر من إيموجي واحداً تلو الآخر — كل اختيار يُضاف لقائمتك (حتى 10):', { reply_markup: EMOJIS() }).catch(() => {});
  });

  bot.callbackQuery(/^emoji:(.+)$/, async (ctx) => {
    const emoji = ctx.match[1];
    const current = parseEmojiList(ctx.user.emoji, []);
    let next;
    if (current.includes(emoji)) next = current.filter((e) => e !== emoji);
    else next = [...current, emoji].slice(0, 10);
    if (!next.length) next = [emoji];
    const joined = next.join(' ');
    ctx.user.emoji = joined;
    for (const s of db.sessionsOf(ctx.from.id)) {
      s.emoji = joined;
      const rt = manager.get(s.id);
      if (rt) rt.rec.emoji = joined;
    }
    db.save(200);
    await ctx.answerCallbackQuery({ text: next.length > 1 ? `✅ ${next.length} إيموجي: ${joined}` : `تم ${emoji}` });
    await ctx.editMessageText(
      `😀 *إيموجياتك على الحالات:*\n${next.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n\n` +
      `🌀 ستتفاعل كلها معاً في تفاعل واحد (أو بالتدوير حسب النمط).\nاضغط إيموجي لإضافته/إزالته:`,
      { parse_mode: 'Markdown', reply_markup: EMOJIS() }
    ).catch(() => {});
  });

  bot.callbackQuery('emoji-custom', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'emoji-custom' };
    await ctx.editMessageText('✍️ أرسل إيموجي أو عدة إيموجي معاً\nمثال: `❤️ 🔥` أو `😎🌟`\n(حتى 10 إيموجي — تبقى المركبة سليمة)', { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('emoji-mine', async (ctx) => {
    await ctx.answerCallbackQuery();
    const list = parseEmojiList(ctx.user.emoji, ['❤️']);
    await ctx.editMessageText(`📜 إيموجياتك الحالية (${list.length}):\n${list.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n\n🌀 النمط: ${ctx.user.emojiMode || 'joined'}`, { parse_mode: 'Markdown', reply_markup: EMOJIS() }).catch(() => {});
  });

  bot.callbackQuery('emojimode-menu', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`🌀 *نمط التفاعل مع الحالات*\nالحالي: ${ctx.user.emojiMode || 'joined'}\n\n• مجمع معاً: كل الإيموجيات في تفاعل واحد\n• تدوير: كل حالة تأخذ إيموجياً مختلفاً بالتناوب\n• الأول فقط: الإيموجي الأول دائماً`, { parse_mode: 'Markdown', reply_markup: EMOJI_MODES() }).catch(() => {});
  });

  bot.callbackQuery(/^emojimode:(joined|rotate|single)$/, async (ctx) => {
    const mode = ctx.match[1];
    ctx.user.emojiMode = mode;
    for (const s of db.sessionsOf(ctx.from.id)) {
      s.emojiMode = mode;
      const rt = manager.get(s.id);
      if (rt) rt.rec.emojiMode = mode;
    }
    db.save(200);
    await ctx.answerCallbackQuery({ text: `✅ النمط: ${mode}` });
    await ctx.editMessageText(`✅ نمط التفاعل: *${mode}*\n\n joined = مجمع • rotate = تدوير • single = الأول فقط`, { parse_mode: 'Markdown', reply_markup: EMOJI_MODES() }).catch(() => {});
  });

  /* ---------------- مفاتيح الحالات والخصوصية (تُطبَّق فوراً على الرقم المربوط) ---------------- */
  const sessionToggle = (userKey, recKey = userKey) => async (ctx) => {
    const featureKey = {
      autoView: 'status_auto_view', autoReact: 'status_auto_react', autoReply: 'status_auto_reply',
      antidelete: 'antidelete_messages', antiViewOnce: 'viewonce_reveal',
      ghost: 'privacy_ghost_mode', welcome: 'groups_welcome', goodbye: 'groups_goodbye',
    }[recKey];
    const sessions = db.sessionsOf(ctx.from.id);
    const v = featureKey && sessions.length ? !f(sessions[0], featureKey, !!ctx.user[userKey]) : !ctx.user[userKey];
    ctx.user[userKey] = v;
    for (const s of sessions) {
      const rt = manager.get(s.id);
      if (featureKey) await applyFeature(s, featureKey, v, rt);
      else {
        s[recKey] = v;
        if (rt) rt.rec[recKey] = v;
      }
    }
    db.save(200);
    await ctx.answerCallbackQuery({ text: v ? '✅ مفعّل' : '❌ معطل' });
    if (recKey === 'autoView' || recKey === 'autoReact' || recKey === 'autoReply') {
      return ctl.showUserMenu(ctx, 0);
    }
    await ctx.editMessageText(`✅ تم ${v ? 'تفعيل' : 'تعطيل'} الميزة — وتُطبَّق فوراً على كل أرقامك.`, { reply_markup: BACK() }).catch(() => {});
  };

  bot.callbackQuery('autoview', sessionToggle('autoView'));
  bot.callbackQuery('autoreact', sessionToggle('autoReact'));
  bot.callbackQuery('autoreply', sessionToggle('autoReply'));
  bot.callbackQuery('ghost', sessionToggle('ghost'));
  bot.callbackQuery('antidelete', sessionToggle('antidelete'));
  bot.callbackQuery('antiviewonce', sessionToggle('antiViewOnce', 'antiViewOnce'));
  bot.callbackQuery('welcome', sessionToggle('welcome'));
  bot.callbackQuery('goodbye', sessionToggle('goodbye'));

  bot.callbackQuery('autoreplytext', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'reply-text' };
    await ctx.editMessageText('✍️ أرسل نص الرد الذي تريده على الحالات:', { reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('replytext', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'reply-text' };
    await ctx.editMessageText('✍️ أرسل نص الرد الذي تريده على الحالات:', { reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('prefix', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'prefix' };
    await ctx.editMessageText('🔤 أرسل البادئة الجديدة (مثال: `!` أو `.` أو `#`)', { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('engine', async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = ctx.user;
    await ctx.editMessageText(
      `👁️ *محرك الحالات*\n\n│ المشاهدة: ${u.autoView ? '✅' : '❌'}\n│ التفاعل: ${u.autoReact ? '✅' : '❌'}\n│ الرد: ${u.autoReply ? '✅' : '❌'}\n│ الإيموجي: ${u.emoji}\n│ النمط: ${u.emojiMode || 'joined'}`,
      { parse_mode: 'Markdown', reply_markup: ENGINE(u) }
    ).catch(() => {});
  });

  bot.callbackQuery('resetstatus', async (ctx) => {
    await ctx.answerCallbackQuery({ text: '♻️ تمت إعادة الضبط' });
    Object.assign(ctx.user, { autoView: true, autoReact: false, autoReply: false, emoji: '❤️', emojiMode: 'joined' });
    for (const s of db.sessionsOf(ctx.from.id)) {
      Object.assign(s, { autoView: true, autoReact: false, autoReply: false, emoji: '❤️', emojiMode: 'joined' });
      s.features ||= {};
      Object.assign(s.features, { status_auto_view: true, status_auto_react: false, status_auto_reply: false });
      const rt = manager.get(s.id);
      if (rt) {
        Object.assign(rt.rec, { autoView: true, autoReact: false, autoReply: false, emoji: '❤️', emojiMode: 'joined' });
        rt.rec.features ||= {};
        Object.assign(rt.rec.features, { status_auto_view: true, status_auto_react: false, status_auto_reply: false });
      }
    }
    db.save(200);
    return ctl.showUserMenu(ctx, 0);
  });

  bot.callbackQuery('pause', async (ctx) => {
    await ctx.answerCallbackQuery();
    const v = !ctx.user.paused;
    ctx.user.paused = v;
    for (const s of db.sessionsOf(ctx.from.id)) { s.paused = v; const rt = manager.get(s.id); if (rt) rt.rec.paused = v; }
    db.save(200);
    await ctx.editMessageText(`⏸️ أوامر الواتساب: *${v ? 'موقوفة مؤقتاً — استئناف من نفس الزر*' : 'تعمل بشكل طبيعي*'}`, { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('quiet', async (ctx) => {
    await ctx.answerCallbackQuery();
    const v = !ctx.user.quiet;
    ctx.user.quiet = v;
    for (const s of db.sessionsOf(ctx.from.id)) { s.quiet = v; const rt = manager.get(s.id); if (rt) rt.rec.quiet = v; }
    db.save(200);
    await ctx.editMessageText(`🔇 وضع الهدوء: *${v ? 'مفعّل (بدون ردود)' : 'معطل'}*`, { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  /* ---------------- الرقم النشط / الحالة / الخصوصية / الموقع ---------------- */
  bot.callbackQuery('pick', async (ctx) => {
    await ctx.answerCallbackQuery();
    const list = db.sessionsOf(ctx.from.id);
    if (!list.length) return ctx.editMessageText('📱 لا توجد أرقام — اربط رقمك أولاً.', { reply_markup: BACK() }).catch(() => {});
    const kb = new InlineKeyboard();
    for (const s of list) kb.text(`${s.status === 'connected' ? '🟢' : '⚪'} +${s.phone}${s.active ? ' ✅' : ''}`, `pickset:${s.id}`).row();
    kb.text('⬅️ رجوع', 'home');
    await ctx.editMessageText('🎯 اختر رقمك النشط (تذهب إليه إعداداتك وأوامرك):', { reply_markup: kb }).catch(() => {});
  });

  bot.callbackQuery(/^pickset:(.+)$/, async (ctx) => {
    const id = ctx.match[1];
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    for (const s of db.sessionsOf(ctx.from.id)) s.active = s.id === id;
    ctx.user.activeSession = id;
    db.save(200);
    await ctx.answerCallbackQuery({ text: `✅ الرقم النشط: +${rec.phone}` });
    return ctl.showUserMenu(ctx, 0);
  });

  bot.callbackQuery('status', async (ctx) => {
    await ctx.answerCallbackQuery();
    const list = db.sessionsOf(ctx.from.id);
    if (!list.length) return ctx.editMessageText('📡 لا جلسات مربوطة.', { reply_markup: BACK() }).catch(() => {});
    const txt = list.map((s) => `│ ${s.status === 'connected' ? '🟢' : '🔴'} +${s.phone} — ${s.status}`).join('\n');
    await ctx.editMessageText(`📡 *حالة الاتصال*\n${txt}`, { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('privacy', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      '🔐 *الخصوصية*\n\n📖 قراءة إعدادات الخصوصية من الرقم المربوط تتم بأمر `.الخصوصية` من واتساب.\n\n🛡️ الخيارات السريعة هنا تتحكم بسلوك البوت على الرقم:',
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard()
        .text('👻 وضع الشبح', 'ghost').text('🛡️ مضاد الحذف', 'antidelete').row()
        .text('🔎 كشف العرض', 'antiviewonce').text('🚫 استثناء رقم', 'blockstatus-menu').row()
        .text('⬅️ رجوع', 'home') }
    ).catch(() => {});
  });

  bot.callbackQuery('blockstatus-menu', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = { step: 'menu-input', kind: 'user', name: 'blockstatus', expires: Date.now() + 120000 };
    await ctx.editMessageText('🚫 أرسل الرقم المراد استثناءه من التفاعل على الحالات\nمثال: 9665xxxxxxx\nللإلغاء /cancel', { reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('site', async (ctx) => {
    await ctx.answerCallbackQuery();
    return ctx.editMessageText(
      '⚙️ *إعدادات رقمك الخاصة*\n\nاختر رقمك المربوط، ثم أرسل كلمة مرور الرقم لفتح جميع إعداداته وأوامره وتطبيقها فوراً.',
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('📱 اختيار الرقم', 'tgset').text('⬅️ رجوع', 'home') },
    ).catch(() => {});
  });

  bot.callbackQuery('settings', async (ctx) => {
    await ctx.answerCallbackQuery();
    const u = ctx.user;
    await ctx.editMessageText(
      `⚙️ *إعداداتك*\n│ الإيموجي: ${u.emoji}\n│ النمط: ${u.emojiMode || 'joined'}\n│ المشاهدة: ${u.autoView ? '✅' : '❌'}\n│ التفاعل: ${u.autoReact ? '✅' : '❌'}\n│ الرد: ${u.autoReply ? '✅' : '❌'}\n│ البادئة: ${u.prefix}\n│ الأرقام: ${db.sessionsOf(u.id).length}`,
      { parse_mode: 'Markdown', reply_markup: BACK() }
    ).catch(() => {});
  });

  bot.callbackQuery('mystats', async (ctx) => {
    await ctx.answerCallbackQuery();
    const list = db.sessionsOf(ctx.from.id);
    const total = list.reduce((a, s) => ({
      cmds: a.cmds + (s.stats?.cmds || 0),
      seen: a.seen + (s.stats?.statusSeen || 0),
      reacts: a.reacts + (s.stats?.reacts || 0),
      replies: a.replies + (s.stats?.replies || 0),
    }), { cmds: 0, seen: 0, reacts: 0, replies: 0 });
    await ctx.editMessageText(
      `📊 *إحصائياتك*\n│ الأرقام: ${list.length}\n│ المتصلة: ${list.filter((s) => s.status === 'connected').length}\n│ الأوامر: ${total.cmds}\n│ الحالات المرصودة: ${total.seen}\n│ التفاعلات: ${total.reacts}\n│ الردود: ${total.replies}`,
      { parse_mode: 'Markdown', reply_markup: BACK() }
    ).catch(() => {});
  });

  bot.callbackQuery('about', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      `ℹ️ *عن البوت*\n\nبوت تليجرام يربط أرقام واتساب عبر كود الاقتران (Pairing Code).\n\n│ الإصدار: 2.0.0\n│ Baileys: 7.0.0-rc14\n│ Node: ${process.version}\n│ تفاعل بعدة إيموجي: مدعوم\n│ موقع ربط + إعدادات + تقييم: مدمج\n│ أوامر تليجرام: كلها تفاعلية بالأزرار`,
      { parse_mode: 'Markdown', reply_markup: BACK() }
    ).catch(() => {});
  });

  bot.callbackQuery('support', async (ctx) => {
    /* 📞 الدعم الفني مفتوح للجميع: لا يحتاج رقم مربوط ولا إكمال دعوات */
    try { await ctx.answerCallbackQuery().catch(() => {}); } catch { /* معزول */ }
    if (typeof ctl.openSupport === 'function') return ctl.openSupport(ctx);
    ctx.user.state = { step: 'support-msg', expires: Date.now() + 600000 };
    db.save(300);
    return ctx.reply('📞 أرسل مشكلتك الآن وستصل مباشرة إلى مطوّر البوت.', { reply_markup: BACK() });
  });

  /* ★ زر رد المطور على رسالة دعم (يظهر فقط للمطور) */
  bot.callbackQuery(/^dreply:(\d+)$/, async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.answerCallbackQuery({ text: '👑 للمطور فقط', show_alert: true });
    await ctx.answerCallbackQuery();
    const target = ctx.match[1];
    ctx.user.state = { step: 'dev-reply', target, expires: Date.now() + 600000 };
    db.save(300);
    await ctx.reply(`✍️ أرسل ردك الآن وسيوصل للمستخدم \`${target}\` مباشرة:\nللإلغاء /cancel`, { parse_mode: 'Markdown' });
  });

  bot.callbackQuery('panel', async (ctx) => {
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard()
      .text('🔗 ربط رقم', 'link').text('📱 أرقامي', 'accounts').row()
      .text('🧩 أدوات', 'tools').text('📚 أوامر الواتساب', 'wacmds').row()
      .text('⬅️ رجوع', 'home');
    await ctx.editMessageText('🎛️ *لوحة التحكم*\nاختر ما تريد إدارته:', { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
  });

  bot.callbackQuery('tools', async (ctx) => {
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard()
      .text('🧮 آلة حاسبة', 'tool:calc').text('🎲 عشوائي', 'tool:rand').row()
      .text('🔐 كلمة سر', 'tool:pass').text('🕒 الوقت', 'tool:time').row()
      .text('📊 حالة السيرفر', 'tool:srv').row()
      .text('⬅️ رجوع', 'home');
    await ctx.editMessageText('🧩 *أدوات سريعة*', { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
  });

  bot.callbackQuery(/^tool:(calc|rand|pass|time|srv)$/, async (ctx) => {
    const t = ctx.match[1];
    await ctx.answerCallbackQuery();
    let txt = '';
    if (t === 'calc') { ctx.user.state = { step: 'calc' }; txt = '🧮 أرسل تعبيراً مثال: 25*4+10'; }
    if (t === 'rand') txt = `🎲 ${Math.floor(Math.random() * 100) + 1}`;
    if (t === 'pass') {
      const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*';
      txt = '🔐 `' + Array.from({ length: 16 }, () => chars[Math.floor(Math.random() * chars.length)]).join('') + '`';
    }
    if (t === 'time') txt = `🕒 ${new Date().toLocaleString('ar-EG')}`;
    if (t === 'srv') {
      const m = process.memoryUsage();
      txt = `📊 Heap ${(m.heapUsed / 1048576).toFixed(1)}MB · RSS ${(m.rss / 1048576).toFixed(1)}MB · Uptime ${Math.floor(process.uptime())}s`;
    }
    await ctx.editMessageText(txt, { parse_mode: 'Markdown', reply_markup: BACK() }).catch(() => {});
  });

  bot.callbackQuery('wacmds', async (ctx) => {
    await ctx.answerCallbackQuery();
    const { CATS, count } = await import('./wa_commands_index.js');
    const items = CATS.map((c, i) => ({ label: `${c.name} (${c.commands.length})`, data: `wacat:${i}` }));
    await ctx.editMessageText(
      `📚 *أوامر الواتساب*\n\nالإجمالي: *${count()}* أمر — أرسل \`.الاوامر\` من الرقم المربوط لعرضها كقائمة تفاعلية داخل واتساب.`,
      { parse_mode: 'Markdown', reply_markup: pager(items, 0, 10, 'wacatp') }
    ).catch(() => {});
  });

  bot.callbackQuery(/^wacatp:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const { CATS, count } = await import('./wa_commands_index.js');
    const items = CATS.map((c, i) => ({ label: `${c.name} (${c.commands.length})`, data: `wacat:${i}` }));
    await ctx.editMessageText(
      `📚 *أوامر الواتساب* (${count()} أمر)`,
      { parse_mode: 'Markdown', reply_markup: pager(items, Number(ctx.match[1]), 10, 'wacatp') }
    ).catch(() => {});
  });

  bot.callbackQuery(/^wacat:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const { CATS } = await import('./wa_commands_index.js');
    const cat = CATS[Number(ctx.match[1])];
    if (!cat) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    const lines = cat.commands.slice(0, 60).map((n) => `│ .${n}`).join('\n');
    await ctx.editMessageText(`🗂 *${cat.name}* (${cat.commands.length})\n${lines}`, { reply_markup: BACK() }).catch(() => {});
  });

  /* ---------------- session action buttons ---------------- */
  bot.callbackQuery(/^acc-(emoji|view|reply|text|reconnect|stats|logout|del):(.+)$/, async (ctx) => {
    const [, action, id] = ctx.match;
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    const rt = manager.get(id);

    if (action === 'text') { await ctx.answerCallbackQuery(); ctx.user.state = { step: 'account-reply-text', id }; return ctx.reply('أرسل نص الرد لهذا الرقم فقط'); }
    if (action === 'emoji') {
      await ctx.answerCallbackQuery();
      const kb = new InlineKeyboard();
      const set = ['❤️', '🔥', '👍', '😍', '😂', '🎉', '💯', '🌟', '🙏', '⚡', '🌹', '☕'];
      set.forEach((e, i) => { kb.text(e, `accset-emoji:${id}:${e}`); if (i % 6 === 5) kb.row(); });
      kb.row().text('⬅️ رجوع', `acc:${id}`);
      return ctx.editMessageText(`🎨 إيموجي الحالات لـ +${rec.phone} (اضغط أكثر من إيموجي لإضافتها):`, { reply_markup: kb }).catch(() => {});
    }
    if (action === 'view') {
      rec.autoView = !rec.autoView;
      if (rt) rt.rec.autoView = rec.autoView;
      db.save(200);
      await ctx.answerCallbackQuery({ text: rec.autoView ? 'مفعلة' : 'معطلة' });
      return ctx.editMessageText(`👁️ المشاهدة: ${rec.autoView ? 'مفعلة' : 'معطلة'}`, { reply_markup: new InlineKeyboard().text('⬅️ رجوع', `acc:${id}`) }).catch(() => {});
    }
    if (action === 'reply') {
      rec.autoReply = !rec.autoReply;
      if (rt) rt.rec.autoReply = rec.autoReply;
      db.save(200);
      await ctx.answerCallbackQuery({ text: rec.autoReply ? 'مفعل' : 'معطل' });
      return ctx.editMessageText(`💬 الرد التلقائي: ${rec.autoReply ? 'مفعل' : 'معطل'}`, { reply_markup: new InlineKeyboard().text('⬅️ رجوع', `acc:${id}`) }).catch(() => {});
    }
    if (action === 'reconnect') {
      await ctx.answerCallbackQuery({ text: 'جارٍ إعادة الاتصال...' });
      await manager.reconnect(id);
      return null;
    }
    if (action === 'stats') {
      await ctx.answerCallbackQuery();
      return ctx.editMessageText(
        `📊 *+${rec.phone}*\n│ الحالة: ${rec.status}\n│ الأوامر: ${rec.stats?.cmds || 0}\n│ الحالات: ${rec.stats?.statusSeen || 0}\n│ التفاعلات: ${rec.stats?.reacts || 0}\n│ الردود: ${rec.stats?.replies || 0}\n│ أنشئت: ${new Date(rec.createdAt).toLocaleString('ar-EG')}`,
        { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ رجوع', `acc:${id}`) }
      ).catch(() => {});
    }
    if (action === 'logout') {
      await ctx.answerCallbackQuery({ text: 'تم الفصل' });
      await manager.disconnect(id, { remove: false });
      return ctx.editMessageText('🔌 تم فصل الجلسة.', { reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'accounts') }).catch(() => {});
    }
    if (action === 'del') {
      await ctx.answerCallbackQuery();
      const kb = new InlineKeyboard().text('⚠️ نعم احذف', `acc-del2:${id}`).text('إلغاء', `acc:${id}`);
      return ctx.editMessageText('⚠️ هل تريد حذف الجلسة نهائياً؟', { reply_markup: kb }).catch(() => {});
    }
    return null;
  });

  bot.callbackQuery(/^accset-emoji:([^:]+):(.+)$/, async (ctx) => {
    const [, id, emoji] = ctx.match;
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    const current = parseEmojiList(rec.emoji, []);
    let next;
    if (current.includes(emoji)) next = current.filter((e) => e !== emoji);
    else next = [...current, emoji].slice(0, 10);
    if (!next.length) next = [emoji];
    rec.emoji = next.join(' ');
    const rt = manager.get(id);
    if (rt) rt.rec.emoji = rec.emoji;
    db.save(200);
    await ctx.answerCallbackQuery({ text: next.length > 1 ? `✅ ${next.length} إيموجي` : `تم ${emoji}` });
    return ctx.editMessageText(`✅ إيموجي +${rec.phone}: ${rec.emoji}`, { reply_markup: new InlineKeyboard().text('⬅️ رجوع', `acc:${id}`) }).catch(() => {});
  });

  bot.callbackQuery(/^acc-del2:(.+)$/, async (ctx) => {
    const id = ctx.match[1];
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
    await manager.disconnect(id, { remove: true });
    await ctx.answerCallbackQuery({ text: 'تم الحذف' });
    return ctx.editMessageText('🗑️ حُذفت الجلسة من البوت وتم تسجيل الخروج من واتساب.', { reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'accounts') }).catch(() => {});
  });

  /* ---------------- text steps ---------------- */
  bot.on('message:text', async (ctx, next) => {
    const st = ctx.user?.state;
    if (!st || !st.step || ctx.message.text.startsWith('/')) return next();

    if (st.step === 'dev-grant-coins-id' || st.step === 'dev-grant-coins-amount') {
      if (!db.isDev(ctx.from.id)) { ctx.user.state = null; db.save(100); return next(); }
      if (st.expires && Date.now() > st.expires) {
        ctx.user.state = null;
        db.save(100);
        return ctx.reply('⌛ انتهت مهلة الطلب. افتح لوحة المطور وابدأ من جديد.');
      }
      if (st.step === 'dev-grant-coins-id') {
        const target = String(ctx.message.text || '').trim();
        if (!/^\d{3,20}$/.test(target)) return ctx.reply('⚠️ المعرّف غير صالح. أرسل أرقام معرّف تيليجرام فقط، أو /cancel للإلغاء.');
        ctx.user.state = { step: 'dev-grant-coins-amount', target, expires: Date.now() + 5 * 60 * 1000 };
        db.save(50);
        return ctx.reply(`أرسل عدد العملات التي تريد منحها للمستخدم ${target} (من 1 إلى 1,000,000).`);
      }
      const target = String(st.target || '');
      const amount = Number(String(ctx.message.text || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim());
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) {
        return ctx.reply('⚠️ العدد غير صالح. أرسل عدداً صحيحاً بين 1 و1,000,000، أو /cancel للإلغاء.');
      }
      ctx.user.state = null;
      addCoins(target, amount, `dev grant by ${ctx.from.id}`);
      gate.grantAccess(target, true);
      db.save(50);
      await ctx.reply(`✅ تم منح المستخدم ${target} عدد ${amount} عملة وفتح له ربط الرقم دون رابط دعوة.`);
      try {
        await ctx.api.sendMessage(target, `🎁 منحك المطور ${amount} عملة وفتح لك ربط الرقم دون الحاجة إلى رابط دعوة. أرسل /start للمتابعة.`);
      } catch { /* يمكن للمستخدم بدء البوت بنفسه إذا لم يفتحه سابقاً */ }
      return null;
    }

    if (st.step === 'link-phone') {
      const phone = ctx.message.text.replace(/\D/g, '');
      if (phone.length < 8) return ctx.reply('❌ رقم غير صالح، أرسل الرقم مع مفتاح الدولة بدون +');
      ctx.user.state = null;
      db.save(200);
      const wait = await ctx.reply('⏳ جارٍ إنشاء كود الاقتران...');
      try {
        const password = ensurePhonePassword(phone).plain;
        /* ★ v7.0 إصلاح تعليق البوت عند الاقتران:
           1) مهلة صريحة 60 ثانية على manager.pair — بعدها يرد البوت فوراً برسالة
              خطأ وزر إعادة المحاولة بدل البقاء معلّقاً بلا رد.
           2) الطلب يكمل في الخلفية بعد المهلة: إن ظهر الكود لاحقاً يُحرَّر نفس
              الرسالة تلقائياً بالكود — لا ضياع للطلب ولا تجميد للبوت.
           3) رسالة «جارٍ الإنشاء» تُرسل قبل التحقق كي لا يبدو البوت متوقفاً. */
        const PAIR_CODE_TIMEOUT_MS = Number(process.env.PAIR_CODE_TIMEOUT_MS || 60000);
        const successEdit = async ({ id, code }) => ctx.api.editMessageText(
          ctx.chat.id, wait.message_id,
          `✅ *كود الاقتران*\n\n\`${code}\`\n\n` +
          `📱 الرقم: +${phone}\n` +
          `🆔 الجلسة: \`${id}\`\n\n` +
          `*طريقة الإدخال:*\n1) افتح واتساب على هاتفك\n2) الإعدادات ← الأجهزة المرتبطة\n3) ربط جهاز ← الربط برقم الهاتف\n4) أدخل الكود: \`${code}\`\n\n` +
          `⏳ صلاحية الكود دقيقة واحدة تقريباً — أعد المحاولة إن انتهى.`,
          { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('📱 أرقامي', 'accounts').text('🏠 الرئيسية', 'home').row() }
        );
        let delivered = false;
        const timeoutErr = Object.assign(new Error(`لم يصل كود الاقتران خلال ${Math.round(PAIR_CODE_TIMEOUT_MS / 1000)} ثانية. اضغط «🔁 المحاولة» — إن ظهر الكود لاحقاً سيظهر هنا تلقائياً.`), { code: 'PAIR_TIMEOUT' });
        const timer = new Promise((_, rej) => { const t = setTimeout(() => rej(timeoutErr), PAIR_CODE_TIMEOUT_MS); t.unref?.(); });
        const backgroundPair = manager.pair({ owner: ctx.from.id, phone, name: ctx.from.first_name, pendingPasswordNotify: password });
        let pairResult;
        try { pairResult = await Promise.race([backgroundPair, timer]); delivered = true; }
        catch (e) {
          if (e === timeoutErr || e?.code === 'PAIR_TIMEOUT') {
            /* الطلب مستمر بالخلفية — عند وصول الكود تُحدَّث نفس الرسالة تلقائياً */
            backgroundPair.then((r) => { if (!delivered) successEdit(r).catch(() => {}); }).catch(() => {});
            throw timeoutErr;
          }
          throw e;
        }
        const { id, code } = pairResult;
        await successEdit({ id, code });
        db.get().stats.links = (db.get().stats.links || 0) + 1;
        db.save(500);
        // ★ الإضافات: تطبيق كل إضافات هذا المستخدم المفعّلة على الرقم المربوط الجديد تلقائياً
        try {
          const applied = await applyUserAddons(ctx.from.id, manager);
          logger.info('addons', `ربط جديد: تُطبّقت ${applied.addons} إضافة (${applied.applied} مفتاح) على +${phone}`);
        } catch (e) { logger.warn('addons', `link: ${e.message}`); }
        try { await ctl.syncAddonMenu?.(ctx.api, ctx.from.id, ctx.chat.id); } catch { /* معزول */ }
      } catch (e) {
        logger.error('tg', `pair: ${e.message}`);
        await ctx.api.editMessageText(ctx.chat.id, wait.message_id,
          `⚠️ *تعذر إنشاء الكود*\n\n${e.message}`,
          { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('🔁 المحاولة', 'link').row() }
        ).catch(() => ctx.reply(`⚠️ ${e.message}`));
      }
      return null;
    }

    if (st.step === 'emoji-custom') {
      const list = parseEmojiList(ctx.message.text, []);
      if (!list.length) return ctx.reply('❌ لم أجد إيموجي صالحاً — أرسل إيموجي مثل: ❤️ 🔥');
      const joined = list.join(' ');
      ctx.user.emoji = joined;
      ctx.user.state = null;
      for (const s of db.sessionsOf(ctx.from.id)) {
        s.emoji = joined;
        const rt = manager.get(s.id);
        if (rt) rt.rec.emoji = joined;
      }
      db.save(200);
      return ctx.reply(`✅ إيموجياتك (${list.length}): ${joined}\n\n🌀 ستُستخدم كلها في تفاعل الحالات حسب النمط المختار.`, { reply_markup: BACK() });
    }

    if (st.step === 'account-reply-text') {
      const rec = db.get().sessions[st.id];
      if (rec?.owner === String(ctx.from.id)) { rec.replyText = ctx.message.text.slice(0, 300); db.save(); }
      ctx.user.state = null;
      return ctx.reply('✅ تم تحديث النص');
    }
    if (st.step === 'reply-text') {
      const txt = ctx.message.text.slice(0, 300);
      for (const s of db.sessionsOf(ctx.from.id)) {
        s.replyText = txt;
        const rt = manager.get(s.id);
        if (rt) rt.rec.replyText = txt;
      }
      ctx.user.replyText = txt;
      ctx.user.state = null;
      db.save(200);
      return ctx.reply(`✅ نص الرد: ${txt}`, { reply_markup: BACK() });
    }

    if (st.step === 'prefix') {
      const p = ctx.message.text.trim().slice(0, 3) || '.';
      for (const s of db.sessionsOf(ctx.from.id)) {
        s.prefix = p;
        const rt = manager.get(s.id);
        if (rt) rt.rec.prefix = p;
      }
      ctx.user.prefix = p;
      ctx.user.state = null;
      db.save(200);
      return ctx.reply(`✅ البادئة: ${p}`, { reply_markup: BACK() });
    }

    if (st.step === 'support-msg') {
      /* 📞 يُحال إلى مسار الدعم الجديد (يعمل بلا رقم مربوط وبلا دعوات + حدود إرسال) */
      if (typeof ctl.relaySupport === 'function') return ctl.relaySupport(ctx);
      ctx.user.state = null;
      db.save(200);
      const txt = String(ctx.message.text || '').slice(0, 3000);
      const u = ctx.from;
      const nums = db.sessionsOf(u.id).map((s) => '+' + s.phone).join(' ، ') || 'لا يوجد';
      const kb = new InlineKeyboard().text('✍️ الرد على المستخدم', `dreply:${u.id}`).row();
      const sent = `📩 *رسالة دعم جديدة*\n\n👤 من: ${u.first_name || ''} ${u.username ? '(@' + u.username + ')' : ''}\n🆔: \`${u.id}\`\n📱 أرقامه: ${nums}\n\n💬 الرسالة:\n${txt}`;
      const ids = [...new Set([...(config.devIds || []), ...(db.get().admins || [])])].filter(Boolean);
      let ok = 0;
      for (const id of ids) {
        try { await ctx.api.sendMessage(id, sent, { parse_mode: 'Markdown', reply_markup: kb }); ok++; } catch { /* تجاهل */ }
      }
      return ctx.reply(ok ? '✅ وصلت رسالتك إلى المطور بنجاح — سيصلك الرد هنا في هذه المحادثة.' : '⚠️ تعذّر الوصول للمطور حالياً — حاول لاحقاً.', { reply_markup: BACK() });
    }

    if (st.step === 'dev-reply') {
      if (!db.isDev(ctx.from.id)) { ctx.user.state = null; return next(); }
      ctx.user.state = null;
      db.save(200);
      const txt = String(ctx.message.text || '').slice(0, 3000);
      try {
        await ctx.api.sendMessage(st.target, `📬 *رد الدعم الفني*\n\n${txt}`);
        return ctx.reply('✅ وصل ردك إلى المستخدم.');
      } catch (e) {
        return ctx.reply('⚠️ تعذّر الإرسال لهذا المستخدم: ' + e.message);
      }
    }

    if (st.step === 'calc') {
      const expr = ctx.message.text.replace(/[^0-9+\-*/().%\s]/g, '');
      ctx.user.state = null;
      try {
        const v = Function(`"use strict";return (${expr})`)();
        return ctx.reply(`🧮 ${expr} = *${v}*`, { parse_mode: 'Markdown', reply_markup: BACK() });
      } catch {
        return ctx.reply('❌ تعبير غير صالح', { reply_markup: BACK() });
      }
    }
    return next();
  });

  /* ---------------- error handling ---------------- */
  bot.catch((err) => {
    const e = err?.error ?? err;
    // ★ خطأ 409 = التوكن نفسه يعمل في مكان آخر (نسخة أخرى على جهاز/بوت آخر).
    //   سابقاً كان يُسجّل كسطر عادي فيبدو التوقف مفاجئاً بلا سبب واضح.
    if (String(e?.error_code || e?.code || '') === '409' || /409|Conflict/i.test(e?.message || '')) {
      logger.error('tg', 'BOT_TOKEN مستخدم في نسخة أخرى تعمل الآن (409 Conflict) — أوقف النسخة الأخرى أو بدّل التوكن');
    }
    logger.error('tg', `handler: ${e?.stack || e?.message || e}`);
  });

  installUser(bot, manager, ctl);
  installDev(bot, manager, ctl);
  installPanels(bot, manager, ctl);
  installCoinPanel(bot, manager, ctl);
  /* 🔒 بوابة الدعوات الجديدة — تُثبّت بعد الأوامر كي تتاح لها ctl.showLockedMenu */
  installGate(bot, manager, ctl);
  /* 📞 الدعم الفني — يُثبّت بعد البوابة ويملك أزراره وأوامره الخاصة */
  installSupport(bot, manager, ctl);
  installAddons(bot, manager, ctl);
  installQuick(bot, manager, ctl);
  installNumberSettings(bot, manager, ctl);
  installClusterCommands(bot, manager);
  installInteractiveMenus(bot, manager, ctl);
  installCommands100(bot, manager, ctl);
  installCmdControl(bot, manager, ctl);
  installStatusAdmin(bot, manager, ctl);
  installStatusBulk(bot, manager, ctl);
  installDlPickerDev(bot, manager, ctl);
  bot.controller = ctl;
  // ★ الإضافات: مزامنة أولية لأوامر زر القائمة لكل مستخدم لديه إضافات مفعّلة
  setImmediate(() => {
    try {
      const d = db.get();
      for (const [uid, u] of Object.entries(d.users || {})) {
        if (u?.addons && Object.values(u.addons).some(Boolean)) ctl.syncAddonMenu?.(bot.api, uid, uid);
      }
    } catch { /* معزول */ }
  });
  return bot;
}
