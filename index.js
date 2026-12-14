import fs from 'node:fs';
import path from 'node:path';
import { config, assertConfig } from './config.js';
import logger from './utils_logger.js';
import * as db from './db_store.js';
import SessionManager from './wa_session.js';
import { installYtdlpAtStartup, sweep as sweepDownloads } from './wa_downloader.js';
import { acquireLock } from './utils_process-lock.js';
import { installQuietConsole, isBenignError, quietStats } from './utils_quiet-console.js';
import { FederatedSessionManager } from './cluster_federation.js';
import { startWorkerService } from './cluster_worker-service.js';
import { startForwardWatcher } from './wa_forward-engine.js';
import { restorePersistentState } from './supabase_state.js';
import './wa_commands_index.js';

/** يُسنَد داخل main ويُستخدم في كل مسارات الخروج/الانهيار */
let releaseLock = () => {};

const banner = `
╔══════════════════════════════════════════╗
║   WA · Telegram Linker  v${config.version}              ║
║   Baileys 7  ·  Pairing Code  ·  Status  ║
║   Master ⇄ Worker  ·  Live Sync  📡      ║
╚══════════════════════════════════════════╝`;

async function main() {
  process.umask(0o077);
  /* ★ v11.1 حاصرة الصمت: تُركَّب قبل أي شيء آخر حتى لا تطبع libsignal
     إشعارات Bad MAC/Session error على مخرجات السيرفر — هذه الطباعات
     كانت تستنزف نفس حلقة أحداث بوت تليجرام والرقم المربوط وتسبّب الثقل. */
  installQuietConsole();
  if (config.logLevel !== 'silent') process.stdout.write(`${banner}\n`);

  const missing = assertConfig();
  if (missing.length) throw new Error(`متغيرات ناقصة/غير صالحة: ${missing.join(', ')}`);

  // Render Free يملك نظام ملفات مؤقتاً؛ استعد النسخة الخارجية قبل قراءة db والجلسات.
  try { await restorePersistentState(); } catch (e) { logger.warn('persistence', `تعذّرت استعادة Supabase: ${e.message}`); }
  releaseLock = acquireLock();
  process.once('exit', releaseLock);
  db.get(); // يهيّئ مجلد البيانات المحلي ويقرأ قاعدة العقدة

  /* ★ حذف تلقائي: تنظيف كل مجلدات التنزيلات عند الإقلاع ثم بدورة قابلة للضبط */
  sweepDownloads().catch(() => {});
  const sweepIntervalMs = Math.max(60_000, Number(process.env.DL_SWEEP_INTERVAL_MS || 600_000));
  const dlSweeper = setInterval(() => sweepDownloads().catch(() => {}), sweepIntervalMs);
  dlSweeper.unref?.();

  installYtdlpAtStartup().then((result) => {
    if (result.ok) logger.info('downloader', 'yt-dlp تم تثبيته/تحديثه عبر pip');
    else logger.warn('downloader', `تعذّر تحديث yt-dlp عند الإقلاع: ${result.error}`);
  }).catch((e) => logger.warn('downloader', `تعذّر تشغيل pip: ${e.message}`));

  const localManager = new SessionManager({
    onEvent: (ev) => {
      try {
        if (ev.type === 'connected') { db.log({ type: 'connected', sid: ev.rt.id, nodeId: config.nodeId }); try { process.stdout.write(`🟢 [LIVE] رقم واتساب متصل: ${ev.rt?.rec?.phone || ev.rt.id}\n`); } catch { /* ignore */ } }
        if (ev.type === 'disconnected') db.log({ type: 'disconnected', sid: ev.rt.id, code: ev.code, nodeId: config.nodeId });
        // ★ دفع فوري لحالة الاتصال إلى الرئيسي (بدل انتظار حلقة الفرق)
        if (ev.rt?.id) workerService?.publishNow(ev.rt.id, { reason: `live:${ev.type}` });
        // ★ الإضافات: تطبيق إضافات المستخدم المفعّلة تلقائياً عند اتصال أي رقم
        //   (تعيد إرسال إعدادات الخصوصية إلى واتساب فعلياً بعد كل اتصال)
        try {
          const owner = ev.rt?.rec?.owner;
          if (owner) import('./wa_addons.js').then((m) => m.applyUserAddons(owner, manager)).catch(() => {});
        } catch { /* معزول */ }
      } catch { /* لا تؤثر أخطاء التسجيل على اتصال واتساب */ }
    },
  });

  let manager = localManager;
  let bot = null;
  let workerService = null;
  let webServer = null;
  let stopKatabumpExpiryReminders = () => {};

  if (config.nodeType === 'worker') {
    // لا يتم استيراد createBot أو startWeb في وضع Worker.
    global.__linkerManager = localManager;
    await localManager.restoreAll().catch((e) => logger.error('boot', e.message));
    workerService = await startWorkerService(localManager);
    global.__linkerWorker = workerService;
    // مزامنة فورية عند أي تغيير في قاعدة البيانات (اقتران، تعديل، حذف)
    logger.info('boot', `Worker ${config.nodeId} جاهز؛ sessions=${localManager.count()}/${config.maxTotalSessions}`);
  } else {
    manager = new FederatedSessionManager(localManager);
    global.__linkerManager = manager;
    await manager.restoreAll().catch((e) => logger.error('boot', e.message));
    // ★ فتح قنوات الـ Workers قبل تشغيل البوت والموقع حتى تكون الجلسات البعيدة
    //   مرئية وقابلة للتحكم من اللحظة الأولى.
    await manager.start().catch((e) => logger.error('cluster', `تعذّر بدء الكلاستر: ${e.message}`));

    const { createBot } = await import('./telegram_bot.js');
    const { startWeb } = await import('./web_server.js');
    const { startKatabumpExpiryReminders } = await import('./telegram_katabump-expiry.js');
    bot = createBot(manager);
    stopKatabumpExpiryReminders = startKatabumpExpiryReminders(bot);
    manager.botApi = bot;
    await startWeb(manager).then((s) => { webServer = s; }).catch((e) => logger.error('web', `فشل تشغيل الموقع: ${e.message}`));

    // ★ شبكة أمان للتفاعل التلقائي على قنوات الواتساب: تمرّ كل 45 ثانية على كاش
    //   الجلسات وتتفاعل مع أي منشور جديد لم يُتفاعل معه (يعالج الأحداث الفائتة
    //   أثناء إعادة الاتصال أو المنشورات التي وصلت قبل التفعيل).
    try {
      const { sweepAutomations } = await import('./wa_channel-emoji-watch.js');
      const sweep = setInterval(() => { sweepAutomations(manager).catch(() => {}); }, 45000);
      sweep.unref?.();
    } catch (e) { logger.warn('channel-watch', `sweep: ${e.message}`); }

    await bot.api.setMyCommands([
      { command: 'start', description: 'القائمة الرئيسية' },
      { command: 'c100', description: '🎛️ ١٠٠ أمر مطوّر — تشغيل/إيقاف فوري على رقمك' },
      { command: 'linkauto', description: '🔗 الربط التلقائي: حالة الواتساب + القناة' },
      { command: 'addons', description: '🧩 الإضافات المدفوعة — تفعيل ١٠٠+ ميزة لرقمك' },
      { command: 'link', description: 'ربط رقم واتساب بكود اقتران' },
      { command: 'accounts', description: 'أرقامي المربوطة' },
      { command: 'status', description: 'حالة الجلسات' },
      { command: 'emoji', description: 'إيموجي التفاعل على الحالات (متعدد)' },
      { command: 'emojimode', description: 'نمط التفاعل مع الحالات' },
      { command: 'engine', description: 'محرك الحالات' },
      { command: 'ghost', description: 'وضع الشبح' },
      { command: 'antidelete', description: 'مضاد الحذف' },
      { command: 'antiviewonce', description: 'كشف العرض لمرة واحدة' },
      { command: 'privacy', description: 'الخصوصية' },
      { command: 'welcome', description: 'ترحيب الأعضاء' },
      { command: 'goodbye', description: 'وداع الأعضاء' },
      { command: 'pick', description: 'الرقم النشط' },
      { command: 'site', description: 'مواقع البوت' },
      { command: 'allcmds', description: 'كل الأوامر بالأزرار' },
      { command: 'autoview', description: 'المشاهدة التلقائية للحالات' },
      { command: 'autoreact', description: 'التفاعل التلقائي للحالات' },
      { command: 'autoreply', description: 'الرد التلقائي على الحالات' },
      { command: 'replytext', description: 'نص الرد على الحالات' },
      { command: 'prefix', description: 'بادئة أوامر الواتساب' },
      { command: 'cmds', description: 'أوامر الواتساب المتاحة' },
      { command: 'find', description: 'البحث عن أمر' },
      { command: 'report', description: 'تقرير استخدامي' },
      { command: 'ping', description: 'سرعة الاستجابة' },
      { command: 'servers', description: 'حالة السيرفرات والـ Workers' },
      { command: 'route', description: 'أين يعمل رقمي؟ (توجيه الجلسة)' },
      { command: 'devpanel', description: 'لوحة المطور' },
      { command: 'devhelp', description: 'أوامر المطور' },
      { command: 'coins', description: 'العملات والتفاعلات' },
      { command: 'invite', description: 'رابط دعوتي (+50 عملة لكل شخص)' },
      { command: 'login', description: 'ربط مفتاح API' },
      { command: 'channel', description: 'قناتي وإيموجيات التفاعل' },
    ]).catch((e) => logger.warn('tg', `setMyCommands: ${e.message}`));
  }

  let stopping = false;
  /* ★ v5.4: نبض حياة — يُكتب كل 30 ثانية. المشغّل (start.sh) يراقب عمر الملف:
     إن توقّف التحديث (تعليق كامل للـ event loop بلا انهيار) يقتل العملية
     قسرياً فيُعاد التشغيل — هذا يغطي حالة «السيرفر حيّ لكن لا يستجيب». */
  const hbFile = path.join(config.dataDir, 'heartbeat');
  const beat = () => { fs.promises.writeFile(hbFile, String(Date.now())).catch(() => {}); };
  beat();
  const hbTimer = setInterval(beat, 30_000);
  hbTimer.unref?.();

  const shutdown = async (sig, exitCode = 0) => {
    if (stopping) return;
    stopping = true;
    clearInterval(hbTimer);
    /* ★ صمام أمان: لو علِق الإغلاق نفسه (flush/شبكة) نخرج قسراً بعد 10 ثوانٍ
       حتى لا يبقى السيرفر معلّقاً بلا إعادة تشغيل إلى الأبد */
    const force = setTimeout(() => { try { process.exit(exitCode); } catch { /* ignore */ } }, 10_000);
    force.unref?.();
    logger.info('boot', `${sig} → flushing`);
    stopKatabumpExpiryReminders();
    try { await manager.shutdown(); } catch (e) { logger.warn('boot', `shutdown sessions: ${e.message}`); }
    try { await workerService?.stop(); } catch (e) { logger.warn('cluster', `shutdown cluster: ${e.message}`); }
    await db.flush();
    if (bot) { try { await bot.stop(); } catch { /* ignore */ } }
    if (webServer) await new Promise((resolve) => webServer.close(resolve));
    process.exit(exitCode);
  };
  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('uncaughtException', (e) => {
    /* ★ v11.1: أخطاء فك التشفير/الشبكة الحميدة (Bad MAC، Connection Closed…)
       لا تُسقط العملية ولا تعيد تشغيل السيرفر — فقط تُسجَّل في الذاكرة.
       كانت سابقاً تُنهي العملية بكود 1 ⇒ إعادة تشغيل كاملة ⇒ ثقل وانقطاع
       على بوت تليجرام وكل الأرقام المربوطة عند كل موجة إشعارات. */
    if (isBenignError(e)) {
      logger.error('benign', String(e?.message || e).slice(0, 200));
      return;
    }
    // نطبع الـ stack كاملاً: الرسالة وحدها كانت تُخفي مكان الانهيار
    logger.error('uncaught', e?.stack || e?.message || 'fatal runtime error');
    /* ★ v11.2: خطأ قاتل يظهر دائماً على الكونسول — لا يُبتلع أبداً */
    try { process.stdout.write(`❌ [LIVE] خطأ قاتل — إعادة تشغيل: ${String(e?.message || e).slice(0, 150)}\n`); } catch { /* ignore */ }
    process.exitCode = 1; // ★ كان 0 سابقاً فتبدو اللوحة كأنها توقفت «بنجاح»
    try { releaseLock(); } catch { /* ignore */ }
    /* ★ v5.4 الإصلاح الجذري: كان shutdown('fatal') ينتهي بـ process.exit(0)
       فتعتبره اللوحة/PM2/start.sh «إيقافاً متعمّداً» ولا تعيد التشغيل أبداً.
       الآن الانهيار القاتل يخرج بكود 1 ← المشغّل يعيد التشغيل تلقائياً. */
    shutdown('fatal', 1).catch(() => process.exit(1));
  });
  process.on('unhandledRejection', (e) => {
    if (isBenignError(e)) return; // ★ v11.1: ضجيج فك تشفير/شبكة — يُتجاهل تماماً
    logger.error('unhandled', String(e && e.message ? e.message : e));
  });

  if (bot) {
    /* ★ v6.1: مراقب قنوات المصدر — ينسخ المنشورات الفائتة بعد انقطاع/إعادة تشغيل */
    try { startForwardWatcher(manager); } catch (e) { logger.warn('forward-watch', e.message); }
    await bot.start({
      /* ★ بدون channel_post هنا لا يستلم البوت منشورات قنوات تليجرام إطلاقاً (سبب توقف النشر) */
      allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post', 'callback_query', 'my_chat_member', 'chat_member', 'inline_query', 'chosen_inline_result', 'pre_checkout_query', 'poll', 'poll_answer'],
      onStart: async (info) => {
        const { count } = await import('./wa_commands_index.js');
        /* ★ v11.2 — سطر «البوت حيّ» يُطبع دائماً (يتجاوز LOG_LEVEL=silent)
           حتى تعرف فوراً من الكونسول أن بوت تليجرام استلم التوكن وبدأ الاستقبال */
        try { process.stdout.write(`✅ [LIVE] بوت تليجرام جاهز ويستقبل الآن: @${info.username} — ${count()} أوامر\n`); } catch { /* ignore */ }
      },
    });
  }
}

main().catch((e) => {
  const msg = e?.message || String(e);
  const isLock = /مقفل|نسخة أخرى|\.instance\.lock|القفل/.test(msg);
  const lockPath = path.join(config.dataDir, '.instance.lock');
  const hint = isLock
    ? `\n💡 الحل السريع:\n   rm -f "${lockPath}"\n   ثم أعد التشغيل، أو شغّل مؤقتاً: IGNORE_INSTANCE_LOCK=1 npm start\n`
    : '';
  process.stderr.write(`❌ فشل التشغيل: ${msg}\n${hint}`);
  try { releaseLock(); } catch { /* ignore */ }
  process.exit(1);
});
