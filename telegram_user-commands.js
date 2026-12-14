import { InlineKeyboard, InputFile } from 'grammy';
import { withSafeReply } from './telegram_safectx.js';
import * as db from './db_store.js';
import { config } from './config.js';
import { fmtDate, duration, prettyPhone } from './utils_format.js';
import { applyFeature } from './wa_features.js';

/**
 * 50 أمراً للمستخدم في التليجرام - معالجات مستقلة؛ اختبار الشبكات الحقيقي مطلوب.
 * تُستدعى من الـ bot مع /name أو من زر الحالة.
 */
export function installUser(bot, manager, ctl) {
  const reg = new Map();

  const add = (name, desc, handler, alias = []) => {
    reg.set(name, { desc, handler });
    for (const a of alias) reg.set(a, { desc, handler });
    bot.command([name, ...alias], async (ctx) => {
      try {
        withSafeReply(ctx);
        await handler(ctx);
      } catch (e) {
        await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
      }
    });
  };

  const mine = (ctx) => db.sessionsOf(ctx.from.id);
  const first = (ctx) => mine(ctx)[0] || null;
  const H = 'المستخدم';

  /* 1-10 : الربط والإدارة الأساسية */
  add('link', 'ربط رقم جديد بكود اقتران', async (ctx) => {
    ctx.user.state = { step: 'link-phone' };
    db.save(200);
    await ctx.reply('📱 اربط رقمك أنت فقط. الاقتران يمنح مشغل السيرفر وصول جهاز مرتبط إلى حسابك؛ يمكنك إلغاءه من واتساب في أي وقت.\nأرسل الرقم بمفتاح الدولة (مثال 966512345678)');
  });

  add('accounts', 'عرض أرقامك المربوطة', async (ctx) => {
    const list = mine(ctx);
    if (!list.length) return ctx.reply('لا أرقام مربوطة. استخدم /link');
    const kb = new InlineKeyboard();
    list.forEach((s) => {
      const icon = s.status === 'connected' ? '🟢' : s.status === 'pairing' ? '🟡' : '🔴';
      kb.text(`${icon} +${s.phone}`, `acc:${s.id}`).row();
    });
    return ctx.reply(`📱 أرقامك (${list.length}):`, { reply_markup: kb });
  });

  add('status', 'حالة كل جلساتك', async (ctx) => {
    const list = mine(ctx);
    if (!list.length) return ctx.reply('لا جلسات.');
    const txt = list.map((s) => {
      const rt = manager.get(s.id);
      return `│ ${s.status === 'connected' ? '🟢' : '🔴'} +${s.phone} — ${rt?.status || s.status} — ${s.id}`;
    }).join('\n');
    return ctx.reply(`📡 *حالة الجلسات*\n${txt}`, { parse_mode: 'Markdown' });
  });

  add('disconnect', 'فصل كل جلساتك', async (ctx) => {
    const list = mine(ctx);
    for (const s of list) await manager.disconnect(s.id, { remove: false });
    return ctx.reply(`🔌 تم فصل ${list.length} جلسة.`);
  });

  add('delete', 'حذف جلسة بالمعرف', async (ctx) => {
    const id = String(ctx.match || '').trim() || (ctx.message.text.split(' ')[1] || '');
    if (!id) return ctx.reply('استخدم: /delete <id>');
    const rec = db.get().sessions[id];
    if (!rec || rec.owner !== String(ctx.from.id)) return ctx.reply('❌ غير موجود.');
    await manager.disconnect(id, { remove: true });
    return ctx.reply('🗑️ حُذفت.');
  }, ['del']);

  add('reconnect', 'إعادة اتصال جلسة', async (ctx) => {
    const id = (ctx.message.text.split(' ')[1] || '').trim();
    const list = id ? mine(ctx).filter(s => s.id === id) : mine(ctx);
    for (const s of list) await manager.reconnect(s.id);
    return ctx.reply(`🔄 جارٍ إعادة الاتصال لـ ${list.length} جلسة.`);
  });

  add('emoji', 'تغيير إيموجي الحالات (واحد أو أكثر)', async (ctx) => {
    const { parseEmojiList } = await import('./utils_emojis.js');
    const e = (ctx.message.text.split(' ').slice(1).join(' ') || '').trim();
    if (!e) return ctx.reply('استخدم: /emoji ❤️ 🔥 (إيموجي واحد أو أكثر حتى 10)');
    const list = parseEmojiList(e, ['❤️']);
    if (!list.length) return ctx.reply('❌ لم أجد إيموجي صالحاً');
    const joined = list.join(' ');
    for (const s of mine(ctx)) {
      s.emoji = joined;
      const rt = manager.get(s.id);
      if (rt) rt.rec.emoji = joined;
    }
    ctx.user.emoji = joined; db.save(200);
    return ctx.reply(`✅ إيموجيات الحالات (${list.length}): ${joined}\nستُستخدم كلها في التفاعل حسب النمط (/emojimode)`);
  }, ['react']);

  add('emojimode', 'نمط التفاعل: مجمع/تدوير/الأول', async (ctx) => {
    const { InlineKeyboard } = await import('grammy');
    const v = (ctx.message.text.split(' ')[1] || '').toLowerCase();
    if (['joined', 'rotate', 'single'].includes(v)) {
      ctx.user.emojiMode = v;
      for (const s of mine(ctx)) { s.emojiMode = v; const rt = manager.get(s.id); if (rt) rt.rec.emojiMode = v; }
      db.save(200);
      return ctx.reply(`✅ نمط التفاعل: ${v}`);
    }
    return ctx.reply(`🌀 النمط الحالي: ${ctx.user.emojiMode || 'joined'}\n\n• joined = كل الإيموجيات معاً في تفاعل واحد\n• rotate = تدوير بين الإيموجيات على الحالات\n• single = الإيموجي الأول فقط\n\nاستخدم: /emojimode joined|rotate|single`, {
      reply_markup: new InlineKeyboard()
        .text('🌀 مجمع معاً', 'emojimode:joined').row()
        .text('🔄 تدوير', 'emojimode:rotate').row()
        .text('1️⃣ الأول فقط', 'emojimode:single').row()
        .text('⬅️ رجوع', 'home'),
    });
  });

  add('autoview', 'تشغيل/إيقاف المشاهدة التلقائية', async (ctx) => {
    const v = (ctx.message.text.split(' ')[1] || '').toLowerCase();
    const val = v === 'on' ? true : v === 'off' ? false : !(first(ctx)?.autoView ?? true);
    for (const s of mine(ctx)) await applyFeature(s, 'status_auto_view', val, manager.get(s.id));
    ctx.user.autoView = val; db.save(200);
    return ctx.reply(`👁️ المشاهدة: ${val ? 'مفعلة' : 'معطلة'}`);
  });

  add('autoreact', 'تشغيل/إيقاف التفاعل التلقائي', async (ctx) => {
    const v = (ctx.message.text.split(' ')[1] || '').toLowerCase();
    const val = v === 'on' ? true : v === 'off' ? false : !(first(ctx)?.autoReact ?? false);
    for (const s of mine(ctx)) await applyFeature(s, 'status_auto_react', val, manager.get(s.id));
    ctx.user.autoReact = val; db.save(200);
    return ctx.reply(`❤️ التفاعل التلقائي: ${val ? 'مفعل' : 'معطل'}`);
  });

  add('autoreply', 'تشغيل/إيقاف الرد التلقائي', async (ctx) => {
    const v = (ctx.message.text.split(' ')[1] || '').toLowerCase();
    const val = v === 'on' ? true : v === 'off' ? false : !(first(ctx)?.autoReply ?? false);
    for (const s of mine(ctx)) await applyFeature(s, 'status_auto_reply', val, manager.get(s.id));
    ctx.user.autoReply = val; db.save(200);
    return ctx.reply(`💬 الرد التلقائي: ${val ? 'مفعل' : 'معطل'}`);
  });

  add('replytext', 'تحديد نص الرد على الحالات', async (ctx) => {
    const t = ctx.message.text.split(' ').slice(1).join(' ');
    if (!t) { ctx.user.state = { step: 'reply-text' }; return ctx.reply('أرسل نص الرد:'); }
    for (const s of mine(ctx)) { s.replyText = t; const rt = manager.get(s.id); if (rt) rt.rec.replyText = t; }
    db.save(200);
    return ctx.reply(`✅ نص الرد: ${t}`);
  });

  /* 11-20 : إعدادات وسلوك */
  add('prefix', 'تغيير بادئة أوامر الواتساب', async (ctx) => {
    const p = (ctx.message.text.split(' ')[1] || '').trim();
    if (!p) { ctx.user.state = { step: 'prefix' }; return ctx.reply('أرسل البادئة:'); }
    for (const s of mine(ctx)) { s.prefix = p.slice(0, 3); const rt = manager.get(s.id); if (rt) rt.rec.prefix = p.slice(0, 3); }
    db.save(200);
    return ctx.reply(`✅ البادئة: ${p}`);
  });

  add('pause', 'إيقاف أوامر الواتساب مؤقتاً', async (ctx) => {
    for (const s of mine(ctx)) { s.paused = true; const rt = manager.get(s.id); if (rt) rt.rec.paused = true; }
    db.save(200);
    return ctx.reply('⏸️ تم الإيقاف. للاستئناف /resume');
  });

  add('resume', 'استئناف أوامر الواتساب', async (ctx) => {
    for (const s of mine(ctx)) { s.paused = false; const rt = manager.get(s.id); if (rt) rt.rec.paused = false; }
    db.save(200);
    return ctx.reply('▶️ تم الاستئناف.');
  });

  add('quiet', 'وضع الهدوء (بدون ردود)', async (ctx) => {
    for (const s of mine(ctx)) { s.quiet = !s.quiet; const rt = manager.get(s.id); if (rt) rt.rec.quiet = s.quiet; }
    db.save(200);
    return ctx.reply('🔇 تم التبديل.');
  });

  add('wastats', 'إحصائيات أوامر الواتساب', async (ctx) => {
    const { count, CATS } = await import('./wa_commands_index.js');
    const list = mine(ctx);
    const cmds = list.reduce((a, s) => a + (s.stats?.cmds || 0), 0);
    return ctx.reply(
      `📊 *إحصائيات*\n│ أوامر متاحة: ${count()}\n│ أقسام: ${CATS.length}\n│ أوامر مستخدمة: ${cmds}\n│ جلسات: ${list.length}`,
      { parse_mode: 'Markdown' }
    );
  });

  add('cmds', 'عرض أقسام أوامر الواتساب', async (ctx) => {
    const { CATS, count } = await import('./wa_commands_index.js');
    return ctx.reply(
      `📚 *${count()} أمر واتساب*\n` + CATS.map((c) => `│ ${c.name}: ${c.commands.length}`).join('\n'),
      { parse_mode: 'Markdown' }
    );
  });

  add('cmdslist', 'قائمة كل أسماء أوامر الواتساب', async (ctx) => {
    const { CATS } = await import('./wa_commands_index.js');
    const parts = [];
    for (const c of CATS) {
      parts.push(`*${c.name}*\n${c.commands.map((n) => `• ${n}`).join(' ')}`);
    }
    const text = parts.join('\n\n');
    for (let i = 0; i < text.length; i += 3500) {
      await ctx.reply(text.slice(i, i + 3500), { parse_mode: 'Markdown' }).catch(async () => {
        await ctx.reply(text.slice(i, i + 3500));
      });
    }
    return null;
  }, ['allcmd']);

  add('find', 'البحث عن أمر واتساب', async (ctx) => {
    const q = ctx.message.text.split(' ').slice(1).join(' ').trim();
    if (!q) return ctx.reply('استخدم: /find ملصق');
    const { CATS } = await import('./wa_commands_index.js');
    const hits = [];
    for (const c of CATS) for (const n of c.commands) if (n.includes(q)) hits.push(`.${n} (${c.name})`);
    return ctx.reply(hits.length ? hits.slice(0, 50).join('\n') : '❌ لا نتائج.');
  });

  add('whoami', 'معلومات حسابك', async (ctx) => ctx.reply(
    `👤 ${[ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ')}\n🆔 ${ctx.from.id}\n📛 @${ctx.from.username || '—'}\n📱 أرقام: ${mine(ctx).length}\n👑 مطور: ${db.isDev(ctx.from.id) ? 'نعم' : 'لا'}\n📅 ${fmtDate(ctx.user.joinedAt)}`
  ));

  add('uptime', 'مدة تشغيل البوت', async (ctx) => ctx.reply(`⏳ ${duration(Date.now() - (db.get().stats.startedAt || Date.now()))}`));

  add('ping', 'سرعة الاستجابة', async (ctx) => {
    const t = Date.now();
    const m = await ctx.reply('🏓');
    await ctx.api.editMessageText(ctx.chat.id, m.message_id, `🏓 ${Date.now() - t} ms`);
  });

  /* 21-30 : الحالات والتقارير */
  add('statusstats', 'كم حالة تفاعلت معها', async (ctx) => {
    const list = mine(ctx);
    const s = list.reduce((a, x) => ({ seen: a.seen + (x.stats?.statusSeen || 0), r: a.r + (x.stats?.reacts || 0), p: a.p + (x.stats?.replies || 0) }), { seen: 0, r: 0, p: 0 });
    return ctx.reply(`📸 حالات: ${s.seen}\n❤️ تفاعلات: ${s.r}\n💬 ردود: ${s.p}`);
  });

  add('blockstatus', 'استثناء رقم من التفاعل على الحالات', async (ctx) => {
    const n = (ctx.message.text.split(' ')[1] || '').replace(/\D/g, '');
    if (!n) return ctx.reply('استخدم: /blockstatus 9665xxxxxxx');
    for (const s of mine(ctx)) s.statusBlock = [...new Set([...(s.statusBlock || []), n])];
    db.save(200);
    return ctx.reply(`🚫 استُثني +${n}`);
  });

  add('unblockstatus', 'إلغاء استثناء رقم', async (ctx) => {
    const n = (ctx.message.text.split(' ')[1] || '').replace(/\D/g, '');
    for (const s of mine(ctx)) s.statusBlock = (s.statusBlock || []).filter((x) => x !== n);
    db.save(200);
    return ctx.reply(`✅ سُمح +${n}`);
  });

  add('blocked', 'الأرقام المستثناة', async (ctx) => {
    const all = new Set();
    for (const s of mine(ctx)) for (const n of s.statusBlock || []) all.add(n);
    return ctx.reply(all.size ? [...all].join('\n') : 'لا استثناءات.');
  });

  add('report', 'تقرير شامل عن استخدامك', async (ctx) => {
    const list = mine(ctx);
    if (!list.length) return ctx.reply('لا جلسات.');
    const txt = list.map((s) => `📱 +${s.phone} (${s.id})\n   ${s.status === 'connected' ? '🟢 متصل' : '🔴 غير متصل'}\n   أوامر: ${s.stats?.cmds || 0} | حالات: ${s.stats?.statusSeen || 0} | تفاعل: ${s.stats?.reacts || 0}`).join('\n\n');
    return ctx.reply(`📊 *تقريرك*\n\n${txt}`, { parse_mode: 'Markdown' });
  });

  add('logs', 'آخر الأخطاء في السجل', async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.reply('للمطور فقط؛ استخدم /report لتقرير جلساتك');
    const fs = await import('node:fs');
    const path = await import('node:path');
    try {
      const raw = fs.readFileSync(path.join(config.logsDir, 'errors.log'), 'utf8').split('\n').filter(Boolean).slice(-15);
      return ctx.reply(raw.length ? '```' + raw.join('\n') + '```' : '✅ لا أخطاء مسجلة.', { parse_mode: 'Markdown' });
    } catch { return ctx.reply('✅ لا أخطاء مسجلة.'); }
  });

  add('backup', 'نسخة احتياطية لجلساتك (JSON)', async (ctx) => {
    const list = mine(ctx).map((s) => ({ ...s, lastStatusKey: undefined }));
    const data = JSON.stringify({ exportedAt: Date.now(), sessions: list }, null, 2);
    return ctx.replyWithDocument(new InputFile(Buffer.from(data), `backup-${Date.now()}.json`), { caption: '💾 نسخة احتياطية من إعدادات جلساتك' });
  });

  add('export', 'تصدير قائمة أوامرك المتاحة', async (ctx) => {
    const { CATS } = await import('./wa_commands_index.js');
    const lines = [];
    for (const c of CATS) { lines.push(`[${c.name}]`); lines.push(c.commands.map((n) => '.' + n).join(', ')); }
    return ctx.replyWithDocument(new InputFile(Buffer.from(lines.join('\n\n')), 'wa-commands.txt'), { caption: '📚 كل الأوامر' });
  });

  add('quickhelp', 'مساعدة سريعة', async (ctx) => ctx.reply(
    '📖 *الأوامر*\n' +
    '/link ربط رقم\n/accounts أرقامي\n/status الحالة\n/emoji تغيير إيموجي\n' +
    '/autoview /autoreact /autoreply التبديل\n/prefix البادئة\n/report تقرير\n/dev لوحة المطور',
    { parse_mode: 'Markdown' }
  ));

  add('invite', 'مشاركة البوت', async (ctx) => {
    const me = await ctx.api.getMe();
    return ctx.reply(`🔗 https://t.me/${me.username}`);
  });

  /* 31-40 : أدوات عملية */
  add('time', 'الوقت الآن', async (ctx) => ctx.reply(`🕒 ${new Date().toLocaleString('ar-EG')}`));

  add('date', 'التاريخ الآن', async (ctx) => ctx.reply(`📅 ${fmtDate()}`));

  add('calc', 'آلة حاسبة', async (ctx) => {
    const expr = ctx.message.text.split(' ').slice(1).join(' ');
    if (!expr) { ctx.user.state = { step: 'calc' }; return ctx.reply('أرسل التعبير:'); }
    const safe = expr.replace(/[^0-9+\-*/().%\s]/g, '');
    try {
      // eslint-disable-next-line no-new-func
      const v = Function(`"use strict";return (${safe})`)();
      return ctx.reply(`🧮 ${safe} = ${v}`);
    } catch { return ctx.reply('❌ تعبير غير صالح'); }
  });

  add('tip', 'نصيحة عشوائية', async (ctx) => {
    const tips = ['اشرب ماء كفاية 💧', 'نم 7-8 ساعات 😴', 'امشِ 20 دقيقة 🚶', 'اقرأ 10 صفحات 📖', 'قلل السكر 🍬', 'فعّل التحقق بخطوتين 🔐', 'خذ نسخة احتياطية 💾'];
    return ctx.reply('🌿 ' + tips[Math.floor(Math.random() * tips.length)]);
  });

  add('quote', 'اقتباس عشوائي', async (ctx) => {
    const q = ['الصبر مفتاح الفرج', 'من جدّ وجد', 'الوقت كالسيف', 'العلم نور', 'القناعة كنز'];
    return ctx.reply(`💬 "${q[Math.floor(Math.random() * q.length)]}"`);
  });

  add('dice', 'رمي نرد', async (ctx) => ctx.reply(`🎲 ${1 + Math.floor(Math.random() * 6)}`));

  add('coin', 'رمي عملة', async (ctx) => ctx.reply(Math.random() > 0.5 ? '🪙 ملك' : '🪙 كتاب'));

  add('id', 'معرفك الرقمي', async (ctx) => ctx.reply(`🆔 \`${ctx.from.id}\``, { parse_mode: 'Markdown' }));

  add('chatinfo', 'معلومات المحادثة', async (ctx) => ctx.reply(`💬 ${ctx.chat.type}\n🆔 ${ctx.chat.id}\n📛 ${ctx.chat.title || ctx.chat.first_name || ''}`));

  add('version', 'إصدارات النظام', async (ctx) => ctx.reply(
    `📦 البوت 1.0.0\n│ Baileys 7.0.0-rc14\n│ Node ${process.version}\n│ ${process.platform}`
  ));

  /* 41-50 : الدعم والمجتمع */
  add('rules', 'شروط الاستخدام', async (ctx) => ctx.reply(
    '📜 *الشروط*\n1) استخدم البوت لأرقامك فقط\n2) لا تشارك كود الاقتران مع أحد\n3) يُمنع الإزعاج أو البث المزعج\n4) نحن غير مسؤولين عن أي استخدام مخالف لسياسة واتساب',
    { parse_mode: 'Markdown' }
  ));

  add('privacy', 'سياسة الخصوصية', async (ctx) => ctx.reply(
    '🔐 *الخصوصية*\n│ الجلسات محفوظة على السيرفر فقط\n│ يعالج السيرفر الرسائل الواردة للحساب لتنفيذ الأوامر؛ مشغل السيرفر يملك ملفات الجلسات\n│ لا يُحفظ تاريخ الرسائل في قاعدة البيانات\n│ يمكنك حذف جلستك في أي وقت بـ /delete',
    { parse_mode: 'Markdown' }
  ));

  add('support', 'طلب دعم', async (ctx) => {
    /* 📞 الدعم متاح للجميع: بلا رقم مربوط وبلا إكمال دعوات */
    if (typeof ctl.openSupport === 'function') return ctl.openSupport(ctx);
    ctx.user.state = { step: 'support-msg', expires: Date.now() + 600000 };
    db.save(300);
    return ctx.reply('📞 أرسل مشكلتك أو استفسارك الآن كرسالة نصية وستصل مباشرة إلى مطوّر البوت، وسيصلك رده هنا.\nللإلغاء /cancel');
  }, ['دعم', 'help_support']);

  add('feedback', 'إرسال ملاحظة للمطور', async (ctx) => {
    const txt = ctx.message.text.split(' ').slice(1).join(' ') || 'بدون نص';
    db.log({ type: 'feedback', from: ctx.from.id, txt });
    return ctx.reply('✅ وصلتنا ملاحظتك، شكراً لك.');
  });

  add('bug', 'الإبلاغ عن خطأ', async (ctx) => {
    const txt = ctx.message.text.split(' ').slice(1).join(' ') || 'بدون تفاصيل';
    db.log({ type: 'bug', from: ctx.from.id, txt });
    return ctx.reply('🐞 تم تسجيل الخطأ، سنراجعه.');
  });

  add('lang', 'حفظ تفضيل اللغة (الواجهة عربية)', async (ctx) => {
    const l = (ctx.message.text.split(' ')[1] || 'ar').toLowerCase();
    ctx.user.lang = l === 'en' ? 'en' : 'ar';
    db.save(200);
    return ctx.reply(`🌐 ${ctx.user.lang}`);
  });

  add('news', 'آخر إشعارات البوت', async (ctx) => {
    const logs = db.get().log.filter((l) => l.type === 'news').slice(0, 5);
    return ctx.reply(logs.length ? logs.map((l) => `• ${l.txt}`).join('\n') : 'لا إشعارات.');
  });

  add('stats_global', 'إحصائيات البوت العامة', async (ctx) => {
    const s = db.stats();
    return ctx.reply(`🌍 *إحصائيات عامة*\n│ مستخدمون: ${s.users}\n│ جلسات: ${s.sessions}\n│ متصلة: ${s.connected}\n│ روابط: ${s.links || 0}\n│ تفاعلات حالات: ${s.statusReacts || 0}`, { parse_mode: 'Markdown' });
  }, ['globalstats']);

  add('developer', 'لوحة المطور', async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 هذا الأمر للمطور فقط. معرفك: ' + ctx.from.id);
    return ctx.reply('👑 لوحة المطور — استخدم /devpanel أو /devhelp', { parse_mode: 'Markdown' });
  });

  add('session_index', 'فهرس جلساتي', async ctx => ctx.reply(mine(ctx).map(s => `${s.id} · +${s.phone} · ${s.status}`).join('\n') || 'لا جلسات'));
  add('cancel', 'إلغاء العملية الحالية', async ctx => { ctx.user.state = null; return ctx.reply('تم الإلغاء'); });
  add('reset_status', 'إعادة ضبط إعدادات الحالات', async ctx => {
    for (const s of mine(ctx)) {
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
    Object.assign(ctx.user, { autoView: true, autoReact: false, autoReply: false, emoji: '❤️', emojiMode: 'joined' });
    db.save();
    return ctx.reply('تمت إعادة الضبط');
  }, ['resetstatus']);

  /* ====== أوامر منقولة من نسخة v9.3 (شغالة على الرقم المربوط) ====== */
  add('pick', 'اختيار الرقم النشط', async (ctx) => {
    const { InlineKeyboard } = await import('grammy');
    const list = mine(ctx);
    if (!list.length) return ctx.reply('لا أرقام مربوطة. استخدم /link');
    const kb = new InlineKeyboard();
    for (const s of list) kb.text(`${s.status === 'connected' ? '🟢' : '⚪'} +${s.phone}${s.active ? ' ✅' : ''}`, `pickset:${s.id}`).row();
    kb.text('⬅️ رجوع', 'home');
    return ctx.reply('🎯 اختر رقمك النشط:', { reply_markup: kb });
  });

  add('engine', 'محرك الحالات (لوحة)', async (ctx) => {
    const { InlineKeyboard } = await import('grammy');
    const u = ctx.user;
    return ctx.reply(
      `👁️ *محرك الحالات*\n│ المشاهدة: ${u.autoView ? '✅' : '❌'}\n│ التفاعل: ${u.autoReact ? '✅' : '❌'}\n│ الرد: ${u.autoReply ? '✅' : '❌'}\n│ الإيموجي: ${u.emoji}\n│ النمط: ${u.emojiMode || 'joined'}`,
      { parse_mode: 'Markdown', reply_markup: (await import('./telegram_keyboards.js')).ENGINE(u) }
    );
  }, ['statusengine', 'محرک-الحالات']);

  add('ghost', 'وضع الشبح (لا إيصال قراءة)', async (ctx) => {
    const v = !ctx.user.ghost;
    ctx.user.ghost = v;
    for (const s of mine(ctx)) { s.ghost = v; const rt = manager.get(s.id); if (rt) rt.rec.ghost = v; }
    db.save(200);
    const { applyGhost } = await import('./wa_privacy.js');
    let applied = '';
    for (const s of mine(ctx)) {
      const rt = manager.get(s.id);
      if (rt?.status === 'connected') {
        const r = await applyGhost(rt.sock, v).catch(() => null);
        if (r?.ok) applied += `\n✅ +${s.phone}: طُبّق على الحساب`; else applied += `\n⚠️ +${s.phone}: ${r?.errors?.[0] || 'تعذر التطبيق'}`;
      }
    }
    return ctx.reply(`👻 وضع الشبح: *${v ? 'مفعّل' : 'معطل'}*${applied || '\nسيُطبّق عند اتصال الأرقام'}`, { parse_mode: 'Markdown' });
  }, ['شبح']);

  add('antidelete', 'مضاد حذف الرسائل والحالات', async (ctx) => {
    const v = !ctx.user.antidelete;
    ctx.user.antidelete = v;
    for (const s of mine(ctx)) await applyFeature(s, 'antidelete_messages', v, manager.get(s.id));
    db.save(200);
    return ctx.reply(`🛡️ مضاد الحذف: *${v ? 'مفعّل — الرسائل المحذوفة تُرسل لدرشتك' : 'معطل'}*`, { parse_mode: 'Markdown' });
  }, ['مضاد-الحذف']);

  add('antiviewonce', 'كشف العرض لمرة واحدة', async (ctx) => {
    const v = !ctx.user.antiViewOnce;
    ctx.user.antiViewOnce = v;
    for (const s of mine(ctx)) await applyFeature(s, 'viewonce_reveal', v, manager.get(s.id));
    db.save(200);
    return ctx.reply(`🔎 كشف العرض لمرة واحدة: *${v ? 'مفعّل' : 'معطل'}*`, { parse_mode: 'Markdown' });
  }, ['كشف-العرض']);

  add('welcome', 'ترحيب الأعضاء الجدد', async (ctx) => {
    const v = !ctx.user.welcome;
    ctx.user.welcome = v;
    for (const s of mine(ctx)) { s.welcome = v; const rt = manager.get(s.id); if (rt) rt.rec.welcome = v; }
    db.save(200);
    return ctx.reply(`👋 ترحيب الأعضاء: *${v ? 'مفعّل' : 'معطل'}*`, { parse_mode: 'Markdown' });
  });

  add('goodbye', 'وداع الأعضاء عند الخروج', async (ctx) => {
    const v = !ctx.user.goodbye;
    ctx.user.goodbye = v;
    for (const s of mine(ctx)) { s.goodbye = v; const rt = manager.get(s.id); if (rt) rt.rec.goodbye = v; }
    db.save(200);
    return ctx.reply(`🚪 وداع الأعضاء: *${v ? 'مفعّل' : 'معطل'}*`, { parse_mode: 'Markdown' });
  });

  add('privacy', 'لوحة الخصوصية', async (ctx) => {
    const { InlineKeyboard } = await import('grammy');
    return ctx.reply('🔐 *الخصوصية*', {
      parse_mode: 'Markdown',
      reply_markup: new InlineKeyboard()
        .text('👻 وضع الشبح', 'ghost').text('🛡️ مضاد الحذف', 'antidelete').row()
        .text('🔎 كشف العرض', 'antiviewonce').text('🚫 استثناء رقم', 'blockstatus-menu').row()
        .text('⬅️ رجوع', 'home'),
    });
  });

  add('site', 'لوحة التحكم من البوت (بدون روابط)', async (ctx) => {
    const { InlineKeyboard } = await import('grammy');
    // ⚠️ لا يظهر أي رابط موقع للمستخدم — كل التحكم من البوت
    return ctx.reply(
      '🎛️ *التحكم الكامل من البوت*\n\n' +
      '⚡ تفاعل على منشور قناتك — تحقق من الملكية ثم اختر الإيموجيات والعدد\n' +
      '👥 رابط دعوتي — 50 عملة لكل شخص جديد\n' +
      '👁️ مشاهدات الحالة الفعلية — للمطور فقط',
      {
        parse_mode: 'Markdown',
        reply_markup: new InlineKeyboard()
          .text('⚡ تفاعل على منشور قناتك', 'rq_start').row()
          .text('👥 رابط دعوتي', 'cinvite').row()
          .text('👁️ مشاهدات الحالة الفعلية (للمطور)', 'statusviews').row()
          .text('⬅️ رجوع', 'home'),
      },
    );
  }, ['web', 'الموقع', 'الاعدادات']);

  add('allcmds', 'عرض كل الأوامر التفاعلية بالأزرار', async (ctx) => {
    return ctl.showCommandsPage ? ctl.showCommandsPage(ctx, 0) : ctx.reply('استخدم /start');
  });
  ctl.userCommands = reg;
}
