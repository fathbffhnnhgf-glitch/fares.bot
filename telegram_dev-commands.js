import { InlineKeyboard, InputFile } from 'grammy';
import { withSafeReply } from './telegram_safectx.js';
import * as db from './db_store.js';
import { config } from './config.js';
import logger from './utils_logger.js';
import fs from 'node:fs';
import path from 'node:path';
import { fmtDate, duration, prettyPhone, num } from './utils_format.js';
import { realInteractionEnabled, setRealInteraction } from './wa_status-own.js';
import { addCoins } from './wa_channel-likes.js';
import {
  KATABUMP_SERVERS, clearKatabumpExpiry, formatKatabumpExpiry,
  katabumpExpiryKeyboard, setKatabumpExpiry,
} from './telegram_katabump-expiry.js';

/**
 * 50+ أوامر المطور — كل واحدة تعدّل فعلياً في قاعدة البيانات/المدير.
 * الحماية: db.isDev فقط.
 */
export function installDev(bot, manager, ctl) {
  const guard = async (ctx, next) => {
    withSafeReply(ctx);
    if (!db.isDev(ctx.from.id)) {
      await ctx.reply('👑 هذا القسم للمطور فقط.\nمعرفك: ' + ctx.from.id).catch(() => {});
      return;
    }
    return next();
  };

  const dev = new Map();
  const add = (name, desc, handler, alias = []) => {
    dev.set(name, { desc, handler });
    for (const a of alias) dev.set(a, { desc, handler });
    bot.command([name, ...alias], guard, async (ctx) => {
      try { await handler(ctx); } catch (e) {
        logger.error('dev', `${name}: ${e.message}`);
        await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
      }
    });
  };

  const d = () => db.get();
  const arg = (ctx) => ctx.message.text.split(' ').slice(1).join(' ').trim();

  /* ============ 1-10 : معلومات النظام ============ */
  add('devpanel', 'لوحة المطور الرئيسية', async (ctx) => {
    if (ctl.showDevMenu) return ctl.showDevMenu(ctx,0);
    const kb = new InlineKeyboard()
      .text('📊 إحصائيات', 'menu_run:dev:devstats').text('👥 المستخدمون', 'menu_run:dev:devusers').row()
      .text('📱 الجلسات', 'menu_run:dev:devsessions').text('📜 السجل', 'menu_run:dev:devlogs').row()
      .text('⚠️ الأخطاء', 'menu_run:dev:deverrors').text('💾 نسخة احتياطية', 'menu_run:dev:devbackup').row()
      .text('📢 الإذاعة', 'menu_run:dev:devbroadcast').text('🔒 الاشتراك', 'menu_run:dev:devforcesub').row()
      .text('📝 رسالة البدء', 'menu_run:dev:devstart').text('🛠️ الصيانة', 'menu_run:dev:devmaintenance').row()
      .text('📅 مواعيد Katabump', 'menu_run:dev:devkatabump').row()
      .text('🧩 التحكم بالأوامر (كل الجلسات)', 'cmdc').row()
      .text('📸 رفع/حذف حالات الواتس', 'stadm').text('🎛️ ١٠٠ أمر', 'c100').row()
      .text('📣 نشر/حذف الحالات لكل الأرقام', 'sbulk').row()
      .text('🩺 فحص محرك يوتيوب', 'dlfix').text('⬇️ لوحة التحميل', 'dlpanel').row()
      .text('🎨 الإيموجي', 'menu_run:dev:devemoji').text('⚙️ الحدود', 'menu_run:dev:devmaxsessions').row()
      .text('🧹 تنظيف كل الجلسات (إعادة اقتران)', 'menu_run:dev:devcleansessions').row()
      .text('👑 المشرفون', 'menu_run:dev:devadmins').text('🔄 إعادة تشغيل', 'menu_run:dev:devrestart').row()
      .text('⬅️ الرئيسية', 'home');
    await ctx.reply(
      `👑 *لوحة المطور*\n│ مستخدمون: ${Object.keys(d().users).length}\n│ جلسات: ${Object.keys(d().sessions).length}\n│ متصلة: ${manager.all().filter((r) => r.status === 'connected').length}\n│ إصدار: ${config.version}`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  add('devgrantcoins', 'إضافة عملات وفتح البوت لمستخدم', async (ctx) => {
    if (!db.isDev(ctx.from?.id)) return ctx.reply('👑 هذا الإجراء للمطور فقط.');
    if (!ctx.user) return ctx.reply('⚠️ تعذّر بدء الطلب؛ أعد فتح لوحة المطور من المحادثة الخاصة.');
    ctx.user.state = { step: 'dev-grant-coins-id', expires: Date.now() + 5 * 60 * 1000 };
    db.save(50);
    return ctx.reply('أرسل معرّف المستخدم في تيليجرام. بعده سأطلب عدد العملات، ثم أضيفها وأفتح له ربط الرقم دون نشر رابط دعوة. أرسل /cancel للإلغاء.');
  }, ['devgrant5']);

  /* ═══════ 🧹 تنظيف الجلسات — كل رقم يرجع كأنه لسّا اربط من جديد ═══════ */
  add('devcleansessions', 'تنظيف كل الجلسات وإعادة الاقتران', async (ctx) => {
    if (!db.isDev(ctx.from?.id)) return ctx.reply('👑 هذا الإجراء للمطور فقط.');
    const sessions = Object.values(d().sessions || {});
    if (!sessions.length) return ctx.reply('ℹ️ لا توجد جلسات مسجّلة أصلاً — لا شيء لتنظيفه.');
    const kb = new InlineKeyboard()
      .text('✅ نعم، نظّف وأعد الاقتران', 'menu_run:dev:devcleansessions_go').row()
      .text('❌ إلغاء', 'menu_run:dev:devpanel');
    await ctx.reply(
      `🧹 *تنظيف كل الجلسات*\n\nسيتم الآن:\n` +
      `│ 1️⃣ تسجيل خروج كل رقم من واتساب (إزالة الجهاز المربوط)\n` +
      `│ 2️⃣ حذف كل بيانات الجلسات من السيرفر نهائياً\n` +
      `│ 3️⃣ كل رقم يصبح كأنه لم يُربط من قبل — يُربط بكود اقتران جديد\n\n` +
      `📱 عدد الجلسات التي ستُنظّف: *${sessions.length}*\n\n⚠️ هل أنت متأكد؟`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  add('devcleansessions_go', 'تنفيذ التنظيف الفعلي للجلسات', async (ctx) => {
    if (!db.isDev(ctx.from?.id)) return ctx.reply('👑 هذا الإجراء للمطور فقط.');
    const sessions = Object.values(d().sessions || {});
    if (!sessions.length) return ctx.reply('ℹ️ لا توجد جلسات مسجّلة أصلاً.');
    await ctx.reply(`🧹 جارٍ تنظيف ${sessions.length} جلسة... سأبلغك عند الانتهاء.`);
    let ok = 0, fail = 0;
    for (const rec of sessions) {
      try {
        /* remove=true ⇒ تسجيل خروج من واتساب + حذف قيدها ومجلد مصادقتها */
        await manager.disconnect(rec.id, { remove: true, logout: true, silentNotify: true });
        ok++;
      } catch (e) {
        fail++;
        logger.error('dev-clean', `${rec.phone || rec.id}: ${e.message}`);
        /* حتى عند فشل الخروج النظيف نحذف بيانات الجلسة يدوياً */
        try { db.removeSession(rec.id); await fs.promises.rm(path.join(config.sessionsDir, rec.id), { recursive: true, force: true }); ok++; fail--; } catch { /* يبقى فاشلاً */ }
      }
    }
    /* مسح أي بقايا مجلدات مصادقة يتيمة */
    let swept = 0;
    try {
      for (const sid of fs.readdirSync(config.sessionsDir)) {
        fs.rmSync(path.join(config.sessionsDir, sid), { recursive: true, force: true }); swept++;
      }
    } catch { /* معزول */ }
    db.save();
    await ctx.reply(
      `✅ *تم تنظيف كل الجلسات بنجاح*\n\n` +
      `│ 🗑️ جلسات مُسجّل خروجها ومحذوفة: ${ok}\n` +
      (fail ? `│ ⚠️ فشلت: ${fail}\n` : '') +
      `│ 🧹 بقايا مصادقة ممسوحة: ${swept}\n\n` +
      `📱 كل الأرقام الآن كأنها لم تُربط من جديد إطلاقاً.\n` +
      `🔗 اربط أي رقم من «🔗 ربط رقم» أو الأمر /link وسيصلك كود اقتران جديد فوراً.`
    );
  });

  add('devstats', 'إحصائيات كاملة', async (ctx) => {
    const s = db.stats();
    const m = process.memoryUsage();
    const { count } = await import('./wa_commands_index.js');
    await ctx.reply(
      `📊 *إحصائيات البوت*\n\n` +
      `👥 مستخدمون: ${s.users}\n📱 جلسات: ${s.sessions} (متصل ${s.connected})\n` +
      `🔗 روابط: ${s.links || 0}\n❤️ تفاعلات حالات: ${s.statusReacts || 0}\n💬 ردود حالات: ${s.statusReplies || 0}\n` +
      `⌨️ أوامر واتساب منفذة: ${num(s.commands)}\n📚 أوامر مسجلة: ${count()}\n\n` +
      `🧠 Heap: ${(m.heapUsed / 1048576).toFixed(1)}MB / RSS: ${(m.rss / 1048576).toFixed(1)}MB\n` +
      `⏱️ التشغيل: ${duration(Date.now() - (s.startedAt || Date.now()))}`,
      { parse_mode: 'Markdown' }
    );
  });

  add('devkatabump', 'مواعيد انتهاء Katabump والتنبيهات', async (ctx) => {
    const parts = arg(ctx).split(/\s+/).filter(Boolean);
    const [action, server, date] = parts;
    if (action === 'set') {
      if (!server || !date) return ctx.reply('الاستخدام: /devkatabump set <master|worker1|worker2|worker3> YYYY-MM-DD');
      const record = setKatabumpExpiry(server, date);
      return ctx.reply(`✅ تم حفظ موعد ${KATABUMP_SERVERS[server]}: ${record.date}\nسيصلك تنبيه قبل الموعد، وزر التجديد يفتح لوحة Katabump.`, {
        reply_markup: katabumpExpiryKeyboard(),
      });
    }
    if (action === 'clear') {
      if (!server) return ctx.reply('الاستخدام: /devkatabump clear <master|worker1|worker2|worker3>');
      const removed = clearKatabumpExpiry(server);
      return ctx.reply(`${removed ? '🧹 تم مسح الموعد.' : 'ℹ️ لم يكن هناك موعد مسجل.'}\n\n${formatKatabumpExpiry()}`, {
        parse_mode: 'Markdown', reply_markup: katabumpExpiryKeyboard(),
      });
    }
    if (action) return ctx.reply('الاستخدام:\n/devkatabump\n/devkatabump set <master|worker1|worker2|worker3> YYYY-MM-DD\n/devkatabump clear <master|worker1|worker2|worker3>');
    return ctx.reply(formatKatabumpExpiry(), { parse_mode: 'Markdown', reply_markup: katabumpExpiryKeyboard() });
  });

  bot.callbackQuery('kbexpiry:refresh', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 هذا القسم للمطور فقط.');
    return ctx.editMessageText(formatKatabumpExpiry(), {
      parse_mode: 'Markdown', reply_markup: katabumpExpiryKeyboard(),
    }).catch(() => ctx.reply(formatKatabumpExpiry(), { parse_mode: 'Markdown', reply_markup: katabumpExpiryKeyboard() }));
  });

  add('devusers', 'قائمة المستخدمين', async (ctx) => {
    const us = Object.values(d().users).sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 40);
    if (!us.length) return ctx.reply('لا مستخدمين.');
    return ctx.reply(
      `👥 *المستخدمون* (${us.length})\n` +
      us.map((u, i) => `${i + 1}. ${u.name || 'بدون اسم'} — \`${u.id}\` ${u.banned ? '🚫' : ''} (${db.sessionsOf(u.id).length} رقم)`).join('\n'),
      { parse_mode: 'Markdown' }
    );
  });

  add('devuser', 'تفاصيل مستخدم', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    const u = d().users[id];
    if (!u) return ctx.reply('❌ غير موجود');
    const list = db.sessionsOf(id);
    return ctx.reply(
      `👤 *${u.name || '—'}*\n│ ID: \`${u.id}\`\n│ @${u.username || '—'}\n│ انضم: ${fmtDate(u.joinedAt)}\n│ آخر ظهور: ${fmtDate(u.lastSeen)}\n│ محظور: ${u.banned ? 'نعم' : 'لا'}\n│ أرقام: ${list.length}\n${list.map((s) => `   • +${s.phone} (${s.status})`).join('\n')}`,
      { parse_mode: 'Markdown' }
    );
  });

  /* ══════════ 🗑️ لوحة الجلسات الميتة (حذف من التليجرام والسيرفر) ══════════ */
  const sessionAlive = (id) => {
    const rt = manager.get(id);
    return !!rt && !rt.stopped && ['connected', 'connecting', 'reconnecting', 'pairing'].includes(String(rt.status));
  };
  const sessionDir = (id) => path.join(config.sessionsDir, id);
  const dirSize = (dir) => {
    try {
      let total = 0;
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        total += st.isDirectory() ? dirSize(p) : st.size;
      }
      return total;
    } catch { return 0; }
  };
  /** الجلسات الميتة = غير حيّة في الذاكرة أو حالتها ليست متصلة */
  const deadSessions = () => Object.values(d().sessions)
    .filter((s) => !sessionAlive(s.id) || s.status !== 'connected')
    .map((s) => ({ ...s, alive: sessionAlive(s.id), dir: sessionDir(s.id) }))
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));

  const sessionsPanel = async (ctx, page = 0) => {
    const all = Object.values(d().sessions);
    if (!all.length) return ctx.reply('📭 لا توجد جلسات على السيرفر.');
    const dead = deadSessions();
    const alive = all.filter((s) => sessionAlive(s.id) && s.status === 'connected');
    const PER = 8;
    const slice = dead.slice(page * PER, page * PER + PER);
    const kb = new InlineKeyboard();
    if (!dead.length) {
      kb.text('🔁 تحديث', 'dsess_refresh').row();
      return ctx.reply(
        `🟢 *كل الجلسات تعمل*\n\n│ على السيرفر: ${all.length}\n│ متصلة: ${alive.length}\n│ ميتة: 0`,
        { parse_mode: 'Markdown', reply_markup: kb }
      );
    }
    for (const s of slice) {
      const sz = (dirSize(s.dir) / 1024).toFixed(0);
      kb.text(`🔴 حذف +${s.phone || '—'} — ${sz}KB`, `dsess_ask:${s.id}`).row();
    }
    if (dead.length > PER) {
      if (page > 0) kb.text('⬅️ السابق', `dsess_pg:${page - 1}`);
      if ((page + 1) * PER < dead.length) kb.text('التالي ➡️', `dsess_pg:${page + 1}`);
      kb.row();
    }
    kb.text('🗑️ حذف كل الميتة', 'dsess_all').row();
    kb.text('🔁 تحديث', 'dsess_refresh').row();
    const lines = slice.map((s) => {
      const status = s.status || 'unknown';
      const age = s.createdAt ? Math.round((Date.now() - s.createdAt) / 3600000) : '?';
      return `🔴 +${s.phone || '—'} \`${s.id.slice(0, 8)}\`\n    │ ${status} · عمرها ${age}h · ${(dirSize(s.dir) / 1024).toFixed(0)}KB`;
    }).join('\n');
    return ctx.reply(
      `🗑️ *الجلسات المعطلة* — ${dead.length} من ${all.length}\n` +
      `│ متصلة: 🟢 ${alive.length}\n\n${lines}\n\n` +
      `_اضغط زر «🔴 حذف» لإزالة الجلسة من التليجرام والسيرفر نهائياً (ملفات الجلسة + قاعدة البيانات)._`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  };

  const purgeSession = async (id) => {
    const rec = d().sessions[id];
    const dir = sessionDir(id);
    const bytes = dirSize(dir);
    let loggedOut = false;
    // ١) إغلاق المقبس وتسجيل الخروج (إن كانت حيّة)
    try {
      const rt = manager.get(id);
      if (rt) { rt.stopped = true; try { await rt.sock?.logout(); loggedOut = true; } catch { /* ignore */ } }
    } catch { /* ignore */ }
    // ٢) الحذف الرسمي (يفصل + يحذف من القاعدة + يحذف مجلد creds)
    try { await manager.disconnect(id, { remove: true, silentNotify: true }); } catch { /* ignore */ }
    // ٣) تأكيد الحذف الفعلي من القرص (حتى لو فشل disconnect)
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    // ٤) تنظيف أي أثر في الذاكرة أو القاعدة
    try { manager.runtimes?.delete(id); manager.drop?.(manager.get(id)); } catch { /* ignore */ }
    db.removeSession(id);
    try {
      d().users && Object.values(d().users).forEach((u) => {
        if (u && u.activeSession === id) delete u.activeSession;
      });
    } catch { /* ignore */ }
    db.save(100);
    return { removed: !fs.existsSync(dir) && !d().sessions[id], bytes, loggedOut, phone: rec?.phone || '—' };
  };

  bot.callbackQuery(/^dsess_(ask|yes|no|all|refresh|pg):?(.+)?$/, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 للمطور فقط');
    const action = ctx.match[1];
    const id = String(ctx.match[2] || '').trim();

    if (action === 'refresh') return sessionsPanel(ctx, 0);
    if (action === 'pg') return sessionsPanel(ctx, Math.max(0, Number(id) || 0));

    if (action === 'ask') {
      const s = d().sessions[id];
      if (!s) { await ctx.reply('❌ الجلسة غير موجودة (حُذفت بالفعل).'); return sessionsPanel(ctx, 0); }
      const sz = (dirSize(sessionDir(id)) / 1024).toFixed(0);
      const kb = new InlineKeyboard()
        .text('✅ نعم، احذف نهائياً', `dsess_yes:${id}`)
        .text('❌ إلغاء', 'dsess_no').row();
      return ctx.reply(
        `⚠️ *تأكيد الحذف النهائي*\n\n│ الرقم: +${s.phone || '—'}\n│ المعرّف: \`${id}\`\n│ الحالة: ${s.status || 'unknown'}\n│ المالك: ${s.owner || '—'}\n│ الحجم على القرص: ${sz} KB\n\n` +
        `سيُحذف: مجلد الجلسة (creds.json) + سجلها في قاعدة البيانات + أي اتصال حالي.\n_هذا الإجراء لا يمكن التراجع عنه._`,
        { parse_mode: 'Markdown', reply_markup: kb }
      );
    }

    if (action === 'no') { await ctx.reply('✅ أُلغي الحذف.'); return sessionsPanel(ctx, 0); }

    if (action === 'yes' && id === '__ALL__') {
      const dead = deadSessions();
      let total = 0, bytes = 0;
      for (const s of dead) { const r = await purgeSession(s.id); if (r.removed) total++; bytes += r.bytes; }
      await ctx.reply(`🗑️ *حُذفت ${total} جلسة معطلة*\n│ أُزيل ${(bytes / 1048576).toFixed(2)} MB من السيرفر`);
      return sessionsPanel(ctx, 0);
    }

    if (action === 'yes') {
      if (!d().sessions[id]) { await ctx.reply('❌ الجلسة غير موجودة.'); return sessionsPanel(ctx, 0); }
      const r = await purgeSession(id);
      await ctx.reply(
        r.removed
          ? `🗑️ *حُذفت الجلسة نهائياً*\n│ +${r.phone}\n│ ${(r.bytes / 1024).toFixed(0)} KB أُزيلت من السيرفر\n│ القاعدة: نُظّفت ✅`
          : `⚠️ حُذفت من القاعدة لكن بقيت ملفات على القرص: \`${sessionDir(id)}\` — راجع صلاحيات السيرفر.`,
        { parse_mode: 'Markdown' }
      );
      return sessionsPanel(ctx, 0);
    }

    if (action === 'all') {
      const dead = deadSessions();
      if (!dead.length) { await ctx.reply('🟢 لا جلسات معطلة.'); return sessionsPanel(ctx, 0); }
      const kb = new InlineKeyboard().text(`✅ احذف ${dead.length} جلسة`, 'dsess_yes:__ALL__').text('❌ إلغاء', 'dsess_no').row();
      return ctx.reply(
        `⚠️ *حذف كل الجلسات المعطلة (${dead.length})*\n\n${dead.map((s) => `🔴 +${s.phone || '—'} \`${s.id.slice(0, 8)}\``).join('\n')}`,
        { parse_mode: 'Markdown', reply_markup: kb }
      );
    }

    if (action === 'yes' && id === '__ALL__') return sessionsPanel(ctx, 0);
    return null;
  });

  add('devsessions', 'كل الجلسات + حذف المعطلة بزر', async (ctx) => sessionsPanel(ctx, 0));
  add('devdeadsessions', 'الجلسات المعطلة 🔴 + حذف', async (ctx) => sessionsPanel(ctx, 0), ['devdead', 'devstoppedsessions', 'devredsessions']);

  add('devsession', 'تفاصيل جلسة', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    const s = d().sessions[id];
    if (!s) return ctx.reply('❌ غير موجود');
    return ctx.reply(
      `📱 *+${s.phone}*\n│ ID: \`${s.id}\`\n│ مالك: ${s.owner}\n│ الحالة: ${s.status}\n│ JID: ${s.jid || '—'}\n│ الإيموجي: ${s.emoji}\n│ المشاهدة: ${s.autoView} | التفاعل: ${s.autoReact} | الرد: ${s.autoReply}\n│ أوامر: ${s.stats?.cmds || 0} | حالات: ${s.stats?.statusSeen || 0}\n│ أُنشئت: ${fmtDate(s.createdAt)}`,
      { parse_mode: 'Markdown' }
    );
  });

  add('devindex', 'تقرير فهرس الجلسات', async (ctx) => ctx.reply(manager.indexReport(), { parse_mode: 'Markdown' }));

  add('devmemory', 'استهلاك الذاكرة', async (ctx) => {
    const m = process.memoryUsage();
    return ctx.reply(`🧠 Heap ${(m.heapUsed / 1048576).toFixed(2)}MB\n📈 Heap Total ${(m.heapTotal / 1048576).toFixed(2)}MB\n🔋 RSS ${(m.rss / 1048576).toFixed(2)}MB\n📦 External ${(m.external / 1048576).toFixed(2)}MB`);
  });

  add('devcpu', 'حمل المعالج', async (ctx) => {
    const os = await import('node:os');
    const load = os.loadavg();
    return ctx.reply(`⚙️ النواة: ${os.cpus().length}\n📊 Load 1m: ${load[0].toFixed(2)}\n📊 Load 5m: ${load[1].toFixed(2)}\n⏱️ Uptime: ${Math.floor(os.uptime() / 60)}m`);
  });

  add('devrestart', 'إعادة تشغيل البوت', async (ctx) => {
    await ctx.reply('🔄 جارٍ إعادة التشغيل...');
    setTimeout(() => process.exit(0), 1200);
  });

  /* ============ 11-20 : إدارة المستخدمين ============ */
  add('devban', 'حظر مستخدم', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    const u = d().users[id];
    if (!u) return ctx.reply('❌ غير موجود');
    u.banned = true;
    db.save(100);
    for (const s of db.sessionsOf(id)) await manager.disconnect(s.id, { remove: false });
    return ctx.reply(`🚫 حُظر ${id} وفُصلت جلساته.`);
  });

  add('devunban', 'إلغاء حظر مستخدم', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    const u = d().users[id];
    if (!u) return ctx.reply('❌ غير موجود');
    u.banned = false;
    db.save(100);
    return ctx.reply(`✅ رُفع الحظر عن ${id}`);
  });

  add('devbanned', 'قائمة المحظورين', async (ctx) => {
    const b = Object.values(d().users).filter((u) => u.banned);
    return ctx.reply(b.length ? b.map((u) => `🚫 ${u.name || ''} \`${u.id}\``).join('\n') : 'لا محظورين.', { parse_mode: 'Markdown' });
  });

  add('devkick', 'فصل جلسة محددة', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    if (!d().sessions[id]) return ctx.reply('❌ غير موجودة');
    await manager.disconnect(id, { remove: false });
    return ctx.reply(`🔌 فُصلت ${id}`);
  });

  add('devdelete', 'حذف جلسة نهائياً', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    if (!d().sessions[id]) return ctx.reply('❌ غير موجودة');
    await manager.disconnect(id, { remove: true });
    return ctx.reply(`🗑️ حُذفت ${id}`);
  });

  add('devwipe', 'حذف كل الجلسات', async (ctx) => {
    if (arg(ctx) !== 'تأكيد') return ctx.reply('⚠️ استخدم: /devwipe تأكيد');
    const ids = Object.keys(d().sessions);
    for (const id of ids) await manager.disconnect(id, { remove: true });
    return ctx.reply(`🗑️ حُذفت ${ids.length} جلسة.`);
  });

  add('devaddadmin', 'إضافة مشرف', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    if (!config.devIds.includes(String(ctx.from.id))) return ctx.reply('للمطور الأساسي فقط');
    if (!id) return ctx.reply('استخدم: /devaddadmin 123456');
    if (!d().admins.includes(id)) d().admins.push(id);
    db.save(100);
    return ctx.reply(`👑 أُضيف ${id} كمشرف.`);
  });

  add('devdeladmin', 'حذف مشرف', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    if (!config.devIds.includes(String(ctx.from.id))) return ctx.reply('للمطور الأساسي فقط');
    d().admins = d().admins.filter((x) => x !== id);
    db.save(100);
    return ctx.reply(`✅ أُزيل ${id}`);
  });

  add('devadmins', 'قائمة المشرفين', async (ctx) => ctx.reply(
    `👑 *المطورون*\n${config.devIds.map((x) => `│ ${x} (env)`).join('\n')}\n👑 *المشرفون*\n${d().admins.map((x) => `│ ${x}`).join('\n') || '│ لا يوجد'}`,
    { parse_mode: 'Markdown' }
  ));

  add('devnotify', 'إرسال رسالة لمستخدم', async (ctx) => {
    const [id, ...rest] = arg(ctx).split(' ');
    const txt = rest.join(' ');
    if (!id || !txt) return ctx.reply('استخدم: /devnotify 123456 النص');
    try {
      await ctx.api.sendMessage(id, `📩 *رسالة من الإدارة*\n\n${txt}`, { parse_mode: 'Markdown' });
      return ctx.reply('✅ أُرسلت.');
    } catch (e) { return ctx.reply(`⚠️ ${e.message}`); }
  });

  /* ============ 21-30 : الإذاعة والاشتراك ============ */
  add('devbroadcast', 'إذاعة لكل المستخدمين', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply('استخدم: /devbroadcast النص');
    const users = Object.keys(d().users);
    let ok = 0;
    for (const id of users) {
      try {
        await ctx.api.sendMessage(id, `📢 *${d().dev.broadcastFooter}*\n\n${txt}`, { parse_mode: 'Markdown' });
        ok += 1;
      } catch { /* blocked by user */ }
    }
    db.log({ type: 'news', txt });
    return ctx.reply(`📢 أُرسلت إلى ${ok}/${users.length}`);
  });

  add('devbc_active', 'إذاعة للمستخدمين النشطين فقط', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply('استخدم: /devbc_active النص');
    const active = Object.values(d().users).filter((u) => Date.now() - u.lastSeen < 7 * 86400000);
    let ok = 0;
    for (const u of active) { try { await ctx.api.sendMessage(u.id, txt); ok += 1; } catch { /* ignore */ } }
    return ctx.reply(`📢 أُرسلت إلى ${ok}/${active.length} نشط.`);
  });

  add('devbc_session', 'إذاعة لحاملي الجلسات', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply('استخدم: /devbc_session النص');
    const owners = [...new Set(Object.values(d().sessions).map((s) => s.owner))];
    let ok = 0;
    for (const id of owners) { try { await ctx.api.sendMessage(id, txt); ok += 1; } catch { /* ignore */ } }
    return ctx.reply(`📢 أُرسلت إلى ${ok}/${owners.length} مالك جلسة.`);
  });

  add('devforcesub', 'إدارة الاشتراك الإجباري', async (ctx) => {
    const subs = d().dev.forceSub;
    return ctx.reply(
      `🔒 *الاشتراك الإجباري* (${subs.length})\n` +
      (subs.length ? subs.map((s, i) => `${i + 1}. ${s.title} — \`${s.id}\``).join('\n') : '│ لا قنوات') +
      `\n\nالأوامر:\n/addsub @channel https://t.me/channel\n/delsub @channel\n/clearsub`,
      { parse_mode: 'Markdown' }
    );
  });

  add('addsub', 'إضافة قناة اشتراك إجباري', async (ctx) => {
    const parts = arg(ctx).split(' ');
    const id = parts[0];
    const link = parts[1] || `https://t.me/${String(id).replace('@', '')}`;
    if (!id) return ctx.reply('استخدم: /addsub @channel https://t.me/channel');
    if(!/^@[a-z0-9_]{5,32}$/i.test(id) && !/^-100\d+$/.test(id)) return ctx.reply('معرف قناة غير صالح');
    if(!/^https:\/\/t\.me\//.test(link)) return ctx.reply('أرسل رابط قناة https://t.me/ فقط');
    const chatId = String(id).startsWith('@') ? String(id) : id;
    d().dev.forceSub.push({ id: chatId, title: chatId.replace('@', ''), link });
    db.save(100);
    return ctx.reply(`✅ أُضيفت ${chatId}\n⚠️ تأكد أن البوت مشرف في القناة ليتمكن من التحقق.`);
  });

  add('delsub', 'حذف قناة اشتراك', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    d().dev.forceSub = d().dev.forceSub.filter((s) => s.id !== id);
    db.save(100);
    return ctx.reply(`🗑️ حُذفت ${id}`);
  });

  add('clearsub', 'حذف كل قنوات الاشتراك', async (ctx) => {
    d().dev.forceSub = [];
    db.save(100);
    return ctx.reply('🗑️ حُذف الكل.');
  });

  add('listsub', 'قائمة قنوات الاشتراك', async (ctx) => {
    const subs = d().dev.forceSub;
    return ctx.reply(subs.length ? subs.map((s) => `│ ${s.title} — ${s.link}`).join('\n') : 'لا قنوات.');
  });

  add('devstart', 'عرض نص /start الحالي', async (ctx) => ctx.reply(d().dev.startText));

  add('devsetstart', 'تغيير نص /start', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply('استخدم: /devsetstart النص الجديد');
    d().dev.startText = txt;
    db.save(100);
    return ctx.reply('✅ حُدّثت رسالة /start');
  });

  add('devresetstart', 'إرجاع /start للافتراضي', async (ctx) => {
    const def = '👋 أهلاً بك في بوت ربط أرقام واتساب\n\n🔗 اربط رقمك عبر كود الاقتران (8 خانات)\n🎛️ تحكم كامل من التليجرام والواتساب\n❤️ تفاعل إيموجي على الحالات\n\nاختر من الأزرار أدناه 👇';
    d().dev.startText = def;
    db.save(100);
    return ctx.reply('♻️ تم.');
  });

  /* ============ 31-40 : التحكم العام ============ */
  add('devmaintenance', 'تشغيل/إيقاف الصيانة', async (ctx) => {
    const v = arg(ctx).toLowerCase();
    d().dev.maintenance = v === 'off' ? false : v === 'on' ? true : !d().dev.maintenance;
    db.save(100);
    return ctx.reply(`🛠️ الصيانة: ${d().dev.maintenance ? 'مفعلة' : 'معطلة'}`);
  });

  add('devmaintext', 'تغيير نص الصيانة', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply('استخدم: /devmaintext النص');
    d().dev.maintenanceText = txt;
    db.save(100);
    return ctx.reply('✅');
  });

  add('devregistration', 'فتح/إغلاق التسجيل', async (ctx) => {
    d().dev.registrationOpen = !d().dev.registrationOpen;
    db.save(100);
    return ctx.reply(`📝 التسجيل: ${d().dev.registrationOpen ? 'مفتوح' : 'مغلق'}`);
  });

  add('devemoji', 'تغيير الإيموجي الافتراضي', async (ctx) => {
    const e = arg(ctx).split(' ')[0];
    if (!e) return ctx.reply(`الحالي: ${d().dev.defaultEmoji}`);
    d().dev.defaultEmoji = e;
    db.save(100);
    return ctx.reply(`✅ الافتراضي: ${e}`);
  });

  add('devmaxsessions', 'تغيير حد الجلسات للمستخدم', async (ctx) => {
    const n = Number(arg(ctx));
    if (!n) return ctx.reply(`الحالي: ${d().dev.maxSessionsPerUser}`);
    if(!Number.isInteger(n) || n<1 || n>100) return ctx.reply('المدى من 1 إلى 100');
    d().dev.maxSessionsPerUser = n;
    manager.maxPerUser = n;
    db.save(100);
    return ctx.reply(`✅ الحد: ${n}`);
  });

  add('devmaxtotal', 'تغيير حد الجلسات الكلي', async (ctx) => {
    const n = Number(arg(ctx));
    if (!n) return ctx.reply(`الحالي: ${manager.maxTotal}`);
    if(!Number.isInteger(n) || n<1 || n>100) return ctx.reply('المدى من 1 إلى 100');
    manager.maxTotal = n; d().dev.maxTotal = n; db.save();
    return ctx.reply(`✅ الكلي: ${n}`);
  });

  add('devbroadcastfooter', 'تغيير توقيع الإذاعة', async (ctx) => {
    const txt = arg(ctx);
    if (!txt) return ctx.reply(`الحالي: ${d().dev.broadcastFooter}`);
    d().dev.broadcastFooter = txt;
    db.save(100);
    return ctx.reply('✅');
  });

  add('devlogs', 'سجل الأحداث', async (ctx) => {
    const logs = d().log.slice(0, 25);
    if (!logs.length) return ctx.reply('لا سجلات.');
    return ctx.reply(logs.map((l) => `${fmtDate(l.t)} · ${l.type} · ${JSON.stringify(l).slice(0, 90)}`).join('\n'));
  });

  add('deverrors', 'أخطاء السيرفر', async (ctx) => {
    const recent=logger.ring().filter(e=>e.level==='error').slice(-15);
    return ctx.reply(recent.map(e=>`${fmtDate(e.t)} · ${e.scope} · ${e.msg}`).join('\n') || 'لا أخطاء في ذاكرة العملية الحالية');
    /* legacy file fallback is intentionally unreachable */
    const fs = await import('node:fs');
    const path = await import('node:path');
    try {
      const raw = fs.readFileSync(path.join(config.logsDir, 'errors.log'), 'utf8').split('\n').filter(Boolean).slice(-25);
      return ctx.reply(raw.length ? '```' + raw.join('\n') + '```' : '✅ لا أخطاء.', { parse_mode: 'Markdown' });
    } catch { return ctx.reply('✅ لا أخطاء.'); }
  });

  /* ============ 41-50+ : أدوات تشغيلية ============ */
  add('devclearlogs', 'تفريغ ملف الأخطاء', async (ctx) => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    try { fs.writeFileSync(path.join(config.logsDir, 'errors.log'), ''); } catch { /* ignore */ }
    logger.clearRing();
    return ctx.reply('🧹 تم.');
  });

  add('devbackup', 'نسخة احتياطية كاملة (JSON)', async (ctx) => {
    const data = JSON.stringify(d(), null, 2);
    return ctx.replyWithDocument(new InputFile(Buffer.from(data), `db-${Date.now()}.json`), { caption: '💾 قاعدة البيانات' });
  });



  add('devcmds', 'إحصاء أوامر الواتساب', async (ctx) => {
    const { CATS, count } = await import('./wa_commands_index.js');
    return ctx.reply(
      `📚 *${count()} أمر واتساب*\n` + CATS.map((c) => `│ ${c.name}: ${c.commands.length}`).join('\n'),
      { parse_mode: 'Markdown' }
    );
  });

  add('devcmdcheck', 'التأكد من سلامة السجل', async (ctx) => {
    const { list, count } = await import('./wa_commands_index.js');
    const all = list();
    const dup = all.length - new Set(all.map((x) => x.name)).size;
    return ctx.reply(`✅ أوامر: ${count()}\n│ كائنات: ${all.length}\n│ مكرر: ${dup}\n│ بلا وصف: ${all.filter((x) => !x.desc).length}`);
  });

  add('devexport', 'تصدير الأوامر كملف نصي', async (ctx) => {
    const { CATS } = await import('./wa_commands_index.js');
    const lines = [];
    for (const c of CATS) { lines.push(`## ${c.name} (${c.commands.length})`); lines.push(c.commands.map((n) => '.' + n).join('\n')); }
    return ctx.replyWithDocument(new InputFile(Buffer.from(lines.join('\n\n')), 'commands.txt'), { caption: '📚' });
  });

  add('devinfo', 'معلومات البيئة', async (ctx) => {
    const os = await import('node:os');
    return ctx.reply(
      `🖥️ ${os.platform()} ${os.arch()}\n│ Node ${process.version}\n│ CPU ${os.cpus().length}\n│ RAM ${(os.totalmem() / 1073741824).toFixed(1)}GB\n│ Free ${(os.freemem() / 1073741824).toFixed(1)}GB\n│ PID ${process.pid}\n│ Dir ${process.cwd()}`
    );
  });

  add('devgc', 'تفريغ الذاكرة يدوياً', async (ctx) => {
    if (global.gc) global.gc();
    for (const rt of manager.all()) if (rt.sock.store) rt.sock.store.messages = {};
    const m = process.memoryUsage();
    return ctx.reply(`🧹 Heap بعد التفريغ: ${(m.heapUsed / 1048576).toFixed(1)}MB`);
  });

  add('devreconnectall', 'إعادة اتصال كل الجلسات', async (ctx) => {
    const list = manager.all();
    for (const rt of list) await manager.reconnect(rt.id);
    return ctx.reply(`🔄 ${list.length} جلسة.`);
  });

  add('devpauseall', 'إيقاف أوامر كل الجلسات', async (ctx) => {
    for (const s of Object.values(d().sessions)) { s.paused = true; const rt = manager.get(s.id); if (rt) rt.rec.paused = true; }
    db.save(100);
    return ctx.reply('⏸️ أُوقفت الكل.');
  });

  add('devresumeall', 'استئناف أوامر كل الجلسات', async (ctx) => {
    for (const s of Object.values(d().sessions)) { s.paused = false; const rt = manager.get(s.id); if (rt) rt.rec.paused = false; }
    db.save(100);
    return ctx.reply('▶️ استُؤنفت الكل.');
  });

  add('devemoji_all', 'تعيين إيموجي لكل الجلسات', async (ctx) => {
    const e = arg(ctx).split(' ')[0];
    if (!e) return ctx.reply('استخدم: /devemoji_all ❤️');
    for (const s of Object.values(d().sessions)) { s.emoji = e; const rt = manager.get(s.id); if (rt) rt.rec.emoji = e; }
    db.save(100);
    return ctx.reply(`✅ ${e} لكل الجلسات.`);
  });

  add('devview_all', 'تشغيل المشاهدة لكل الجلسات', async (ctx) => {
    const v = arg(ctx) !== 'off';
    for (const s of Object.values(d().sessions)) { s.autoView = v; const rt = manager.get(s.id); if (rt) rt.rec.autoView = v; }
    db.save(100);
    return ctx.reply(`👁️ ${v ? 'مفعلة' : 'معطلة'} للكل.`);
  });

  add('devreact_all', 'تشغيل التفاعل لكل الجلسات', async (ctx) => {
    const v = arg(ctx) !== 'off';
    for (const s of Object.values(d().sessions)) { s.autoReact = v; const rt = manager.get(s.id); if (rt) rt.rec.autoReact = v; }
    db.save(100);
    return ctx.reply(`❤️ ${v ? 'مفعل' : 'معطل'} للكل.`);
  });

  add('devreal_all', 'تشغيل/إيقاف التفاعل الحقيقي على الحالات لكل الأرقام', async (ctx) => {
    const sessions = Object.values(d().sessions);
    if (!sessions.length) return ctx.reply('📭 لا توجد أرقام مرتبطة.');
    const raw = arg(ctx).toLowerCase();
    const onWords = ['on', 'true', '1', 'تشغيل', 'تفعيل', 'شغل'];
    const offWords = ['off', 'false', '0', 'إيقاف', 'ايقاف', 'تعطيل', 'إطفاء', 'اطفاء', 'stop'];
    let value;
    if (onWords.includes(raw)) value = true;
    else if (offWords.includes(raw)) value = false;
    else if (!raw) value = !realInteractionEnabled(sessions[0]);
    else return ctx.reply('استخدم: /devreal_all تشغيل أو /devreal_all إيقاف');

    for (const s of sessions) {
      setRealInteraction(s, value);
      const rt = manager.get(s.id);
      if (rt && rt.rec !== s) setRealInteraction(rt.rec, value);
    }
    db.save(100);
    return ctx.reply(`💚 التفاعل الحقيقي على الحالات ${value ? 'مفعّل ✅' : 'متوقف ⛔'} لكل الأرقام المرتبطة (${sessions.length}).`);
  });

  add('devtop', 'أكثر الأوامر استخداماً على السيرفر', async (ctx) => {
    const tally = {};
    for (const s of Object.values(d().sessions)) for (const [k, v] of Object.entries(s.usage || {})) tally[k] = (tally[k] || 0) + v;
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 15);
    return ctx.reply(top.length ? '🏆\n' + top.map(([k, v], i) => `${i + 1}. .${k} — ${v}`).join('\n') : 'لا بيانات.');
  });

  add('devdb', 'حجم قاعدة البيانات', async (ctx) => {
    const fs = await import('node:fs');
    try {
      const st = fs.statSync(config.dbFile);
      return ctx.reply(`💾 ${(st.size / 1024).toFixed(1)} KB\n📅 ${fmtDate(st.mtimeMs)}`);
    } catch { return ctx.reply('لا ملف بعد.'); }
  });

  add('devcleanup', 'تنظيف الجلسات الميتة', async (ctx) => {
    const list = Object.values(d().sessions).filter((s) => s.status !== 'connected' && Date.now() - s.createdAt > 86400000);
    for (const s of list) await manager.disconnect(s.id, { remove: true });
    return ctx.reply(`🧹 حُذفت ${list.length} جلسة ميتة.`);
  });

  add('devsql', 'بحث سريع في قاعدة البيانات', async (ctx) => {
    const q = arg(ctx);
    if (!q) return ctx.reply('استخدم: /devsql كلمة');
    const raw = JSON.stringify(d());
    const idx = raw.indexOf(q);
    return ctx.reply(idx > -1 ? '```' + raw.slice(Math.max(0, idx - 120), idx + 220) + '```' : '❌ لا نتائج.', { parse_mode: 'Markdown' });
  });

  add('devwho', 'معرفة مالك جلسة', async (ctx) => {
    const id = arg(ctx).split(' ')[0];
    const s = d().sessions[id];
    if (!s) return ctx.reply('❌ غير موجودة');
    const u = d().users[s.owner];
    return ctx.reply(`📱 ${id}\n👤 ${u?.name || '—'} (\`${s.owner}\`)`, { parse_mode: 'Markdown' });
  });

  add('devhelp', 'كل أوامر المطور', async (ctx) => {
    const names = [...new Set([...dev.keys()])];
    const rows = [];
    for (let i = 0; i < names.length; i += 25) rows.push(names.slice(i, i + 25).map((n) => `/${n}`).join(' '));
    return ctx.reply(`👑 *${names.length} أمر مطور*\n\n${rows.join('\n\n')}`, { parse_mode: 'Markdown' });
  });

  ctl.devCommands = dev;
}
