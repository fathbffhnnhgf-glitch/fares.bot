// الأوامر التفاعلية: كل أوامر البوت تظهر كأزرار في /start — مرتبة ومقسمة ومزخرفة
import { InlineKeyboard } from 'grammy';
import * as db from './db_store.js';
import { MAIN } from './telegram_keyboards.js';
import { safeVirtualCtx } from './telegram_safectx.js';

const PAGE = 10;

/** ترتيب منطقي للأوامر: الربط ← الحالات ← الحماية ← الإعدادات ← المعلومات ← الأدوات ← الدعم */
const ORDER = ['link','accounts','pick','status','engine','emoji','autoreact','autoview','autoreply','replytext','emojimode','resetstatus',
  'ghost','antidelete','antiviewonce','privacy','welcome','goodbye','blockstatus','unblockstatus','blocked',
  'prefix','pause','resume','quiet','wastats','cmds','cmdslist','find','mystats','statusstats','report','session_index','backup','export',
  'whoami','myid','uptime','ping','time','date','calc','tip','quote','dice','coin','id','chatinfo','version',
  'tools','settings','site','wacmds','quickhelp','invite','rules','privacy_','support','feedback','bug','lang','news','stats_global',
  'delete','reconnect','disconnect','cancel','reset_status'];

const SECTIONS = [
  { title: '📱 الأرقام والربط', names: ['link','accounts','pick','status','reconnect','disconnect','delete','session_index'] },
  { title: '👁️ الحالات والتفاعل', names: ['engine','emoji','autoreact','autoview','autoreply','replytext','emojimode','resetstatus','statusstats','blockstatus','unblockstatus','blocked'] },
  { title: '🛡️ الحماية والخصوصية', names: ['ghost','antidelete','antiviewonce','privacy','welcome','goodbye'] },
  { title: '⚙️ الإعدادات', names: ['prefix','pause','resume','quiet','settings'] },
  { title: '📚 الأوامر والتقارير', names: ['wacmds','cmds','cmdslist','find','wastats','mystats','report','backup','export'] },
  { title: '🧰 أدوات ومعلومات', names: ['tools','site','whoami','myid','uptime','ping','time','date','calc','tip','quote','dice','coin','id','chatinfo','version'] },
  { title: '📞 الدعم', names: ['quickhelp','invite','rules','support','feedback','bug','lang','news','stats_global','cancel','reset_status'] },
];

function unique(map) {
  const seen = new Set();
  return [...map].filter(([n, v]) => { if (seen.has(v.handler)) return false; seen.add(v.handler); return true; });
}

export function installInteractiveMenus(bot, manager, ctl) {
  ctl.userMenu = unique(ctl.userCommands).filter(([name]) => name !== 'developer');
  ctl.userMenu.sort((a, b) => {
    const ia = ORDER.indexOf(a[0]), ib = ORDER.indexOf(b[0]);
    return (ia < 0 ? 500 + a[0].length : ia) - (ib < 0 ? 500 + b[0].length : ib);
  });
  ctl.devMenu = unique(ctl.devCommands).filter(([n]) => n !== 'devpanel' && n !== 'devhelp');

  const argHints = {
    delete: 'معرف الجلسة المراد حذفها', reconnect: 'معرف الجلسة، أو اتركه فارغاً لكل أرقامك',
    emoji: 'إيموجي أو عدة إيموجي مثل: ❤️ 🔥', find: 'كلمة البحث عن أمر واتساب',
    blockstatus: 'رقم بمفتاه الدولة مثل 9665xxxxxxx', unblockstatus: 'رقم بمفتاه الدولة',
    calc: 'تعبير حسابي مثل 25*4+10', feedback: 'نص ملاحظتك', bug: 'وصف الخطأ', lang: 'ar أو en',
    devuser: 'معرف تليجرام', devsession: 'معرف الجلسة', devban: 'معرف المستخدم', devunban: 'معرف المستخدم',
    devkick: 'معرف الجلسة', devdelete: 'معرف الجلسة', devwipe: 'اكتب تأكيد لحذف كل الجلسات',
    devaddadmin: 'معرف تليجرام', devdeladmin: 'معرف تليجرام', devnotify: 'المعرف ثم النص',
    devbroadcast: 'نص الإذاعة', devbc_active: 'نص الإذاعة', devbc_session: 'نص الإذاعة',
    devkatabump: 'set/clear ثم master أو worker1/2/3 والتاريخ YYYY-MM-DD',
    addsub: '@channel رابط القناة', delsub: 'معرف القناة', devsetstart: 'رسالة البدء الجديدة',
    devmaintext: 'نص الصيانة', devemoji: 'إيموجي افتراضي واحد', devmaxsessions: 'عدد صحيح', devmaxtotal: 'عدد صحيح',
    devbroadcastfooter: 'نص التوقيع', devemoji_all: 'إيموجي واحد أو أكثر', devview_all: 'on أو off', devreact_all: 'on أو off', devreal_all: 'تشغيل أو إيقاف',
    devsql: 'كلمة البحث', devwho: 'معرف الجلسة', devmaintenance: 'on أو off',
  };

  /** الصفحة الرئيسية المزخرفة (نفس قائمة /start) */
  async function showMain(ctx, page = 0) {
    const d = db.get();
    const s = ctx.user || {};
    const list = db.sessionsOf(ctx.from?.id || '');
    // الحالة تُقرأ مباشرة من إعدادات الرقم المربوط (rec.features) — أي تغيير من
    // ⚙️ إعدادات رقمك أو الموقع ينعكس تلقائياً على أزرار /start في المرة القادمة
    const f = (await import('./wa_features.js')).f;
    const s0 = list[0];
    const feat = (key, legacy, fallback) => {
      if (s0) return !!f(s0, key, fallback);
      return !!s[legacy];
    };
    const state = {
      autoView: feat('status_auto_view', 'autoView', true),
      autoReact: feat('status_auto_react', 'autoReact', false),
      autoReply: feat('status_auto_reply', 'autoReply', false),
      ghost: feat('privacy_ghost_mode', 'ghost', false),
      antidelete: feat('antidelete_messages', 'antidelete', false),
      antiViewOnce: feat('viewonce_reveal', 'antiViewOnce', false),
      welcome: feat('groups_welcome', 'welcome', false),
      goodbye: feat('groups_goodbye', 'goodbye', false),
      guard: s0 ? !!f(s0, 'guard_enabled', false) : false,
      isDev: db.isDev(ctx.from?.id),
    };
    const linked = list.length;
    const connected = list.filter((x) => x.status === 'connected').length;
    const header =
      `╭━━━━━━━━━━━━━━━━━━━━━━━╮\n` +
      `   ⚡ بـوت إدارة أرقـام واتـساب\n` +
      `╰━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
      `أهلاً بك ${ctx.from?.first_name || 'صديقي'} 👋\n` +
      (linked
        ? `🟢 الأرقام المربوطة: ${linked} (${connected} متصل الآن)\n`
        : '⚪ لا يوجد رقم مربوط بعد — اضغط 🔗 ربط رقم\n') +
      `👁️ المشاهدة: ${state.autoView ? '✅' : '❌'} · ❤️ التفاعل: ${state.autoReact ? '✅' : '❌'} · 💬 الرد: ${state.autoReply ? '✅' : '❌'}\n` +
      `👻 الشبح: ${state.ghost ? '✅' : '❌'} · 🛡️ مضاد الحذف: ${state.antidelete ? '✅' : '❌'}\n` +
      `📚 ${ctl.userMenu.length} أمراً تفاعلياً بالأزرار أدناه\n\n` +
      `⚡ اختر من الأزرار أدناه 👇`;
    const kb = MAIN(state);
    if (ctx.callbackQuery) return ctx.editMessageText(header, { reply_markup: kb }).catch(() => {});
    return ctx.reply(header, { reply_markup: kb });
  }

  /** قائمة الأوامر الكاملة كأزرار (صفحات) */
  async function display(ctx, kind, page = 0) {
    if (kind === 'dev' && !db.isDev(ctx.from.id)) return ctx.reply('👑 هذا القسم للمطور فقط');
    const entries = kind === 'dev' ? ctl.devMenu : ctl.userMenu;
    page = Math.max(0, Math.min(Math.floor(page) || 0, Math.max(0, Math.ceil(entries.length / PAGE) - 1)));
    const kb = new InlineKeyboard();
    const slice = entries.slice(page * PAGE, page * PAGE + PAGE);
    slice.forEach(([name, v]) => kb.text(`▪ ${v.desc.slice(0, 26)}`, `menu_run:${kind}:${name}`).row());
    if (page > 0) kb.text('⟵ السابق', `menu_page:${kind}:${page - 1}`);
    kb.text(`${page + 1}/${Math.ceil(entries.length / PAGE)}`, 'noop');
    if ((page + 1) * PAGE < entries.length) kb.text('التالي ⟶', `menu_page:${kind}:${page + 1}`);
    kb.row().text('🏠 القائمة الرئيسية', 'home');
    if (kind === 'user') kb.text('👑 لوحة المطور', 'menu_page:dev:0');
    const text = kind === 'user'
      ? `📚 *كل الأوامر التفاعلية* (${entries.length} أمراً)\nصفحة ${page + 1} — اضغط أي زر لتنفيذه مباشرة 👇`
      : `👑 *أوامر المطور* (${entries.length} أمراً) — صفحة ${page + 1}`;
    if (ctx.callbackQuery) return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => ctx.reply(text, { reply_markup: kb }));
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  }

  ctl.showUserMenu = (ctx, p = 0) => showMain(ctx, p);
  ctl.showDevMenu = (ctx, p) => display(ctx, 'dev', p);
  ctl.showCommandsPage = (ctx, p) => display(ctx, 'user', p);

  bot.command('dev', (ctx) => ctl.showDevMenu(ctx, 0));
  bot.command('allcmds', (ctx) => display(ctx, 'user', 0));
  bot.callbackQuery(/^menu_page:(user|dev):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {}); ctx.user.state = null;
    return display(ctx, ctx.match[1], +ctx.match[2]);
  });

  async function execute(ctx, kind, name, args = '') {
    if (kind === 'dev' && !db.isDev(ctx.from.id)) return ctx.reply('👑 هذا القسم للمطور فقط');
    const entry = (kind === 'dev' ? ctl.devCommands : ctl.userCommands).get(name);
    if (!entry) return ctx.reply('هذا الأمر غير متاح حالياً');
    // تنفيذ آمن: سياق افتراضي بـ chat مضمون ورد آمن (إصلاح Missing information for API call to sendMessage)
    const virtual = safeVirtualCtx(ctx, name, args);
    try { await entry.handler(virtual); }
    catch (e) {
      // ★ رسالة الخطأ الحقيقية بدل الرسالة العامة
      await ctx.reply(`⚠️ فشل تنفيذ *${name}*:\n${String(e?.message || e).slice(0, 300)}`, { parse_mode: 'Markdown' }).catch(() => ctx.reply(`⚠️ فشل تنفيذ ${name}`));
    }
  }
  ctl.executeMenu = execute;

  bot.callbackQuery(/^menu_run:(user|dev):([a-z0-9_]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const [, kind, name] = ctx.match;
    if (kind === 'dev' && !db.isDev(ctx.from.id)) return ctx.reply('👑 هذا القسم للمطور فقط');
    const h = argHints[name];
    if (h) {
      ctx.user.state = { step: 'menu-input', kind, name, expires: Date.now() + 120000 };
      db.save(300);
      return ctx.reply(`📥 أرسل الآن: ${h}\nللإلغاء أرسل /cancel`);
    }
    return execute(ctx, kind, name);
  });

  // أزرار لوحة المطور السريعة → أعِد عرض لوحة المطور
  bot.callbackQuery(/^dp:/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return ctl.showDevMenu(ctx, 0);
  });

  bot.on('message:text', async (ctx, next) => {
    const state = ctx.user?.state;
    if (state?.step !== 'menu-input' || ctx.message.text.startsWith('/')) return next();
    ctx.user.state = null;
    if (state.expires < Date.now()) return ctx.reply('انتهت مهلة الإدخال؛ أعد الضغط على الزر');
    return execute(ctx, state.kind, state.name, ctx.message.text);
  });
}
