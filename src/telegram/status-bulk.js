// status-bulk.js — لوحة المطور: نشر حالة أو حذفها دفعة واحدة على كل الأرقام المربوطة
// ─────────────────────────────────────────────────────────────────────────────
// الأوامر المضافة (تظهر في /devhelp):
//   /devstatuspub  [on|off] خيار  → مفتاح عالمي لكل الجلسات على الرئيسي والـ Workers
//   /devstatustext <النص>        → تعديل نص منشور الحالات على واتساب
//   /devstatusbulk               → لوحة: نشر حالة على كل الأرقام / حذف حالات كل الأرقام
//   /devstatusdel                → حذف حالات كل الأرقام مباشرة
// كل عملية تُجمَّع في ملخّص واحد: نجح / فشل لكل رقم، مع تأخير صغير بين الأرقام.
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { config } from '../config.js';
import logger from '../utils/logger.js';
import { bulkPublish, bulkDelete, bulkSummary, sessionsOverview } from '../wa/status-broadcast.js';
import { autoStatusPublishEnabled, statusTemplateText, setAutoStatusPublish, setStatusTemplate, DEFAULT_LINK_STATUS } from '../wa/link-bootstrap.js';

const DIV = '▬▬▬▬▬▬▬▬▬▬▬▬▬';
const STATE_TTL = 10 * 60 * 1000;
const TG_FILE_MAX = 20 * 1024 * 1024;   // حد سحب الملفات من تليجرام عبر البوت
const STATUS_MAX = 16 * 1024 * 1024;    // حد وسيط الحالة في واتساب

const ON = ['on', '1', 'true', 'تشغيل', 'تفعيل', 'شغل'];
const OFF = ['off', '0', 'false', 'ايقاف', 'إيقاف', 'تعطيل', 'اطفاء', 'إطفاء', 'stop'];

export function installStatusBulk(bot, manager, ctl) {
  const dev = (ctx) => db.isDev(ctx.from.id);
  const deny = async (ctx) => {
    await ctx.answerCallbackQuery?.({ text: '👑 للمطور فقط', show_alert: true }).catch(() => {});
    await ctx.reply(`👑 هذا القسم للمطور فقط.\nمعرفك: ${ctx.from.id}`).catch(() => {});
  };
  const arg = (ctx) => String(ctx.message?.text || '').split(' ').slice(1).join(' ').trim();

  /* تسجيل أمر مطوّر + إضافته إلى قائمة /devhelp */
  const add = (name, desc, handler, alias = []) => {
    for (const n of [name, ...alias]) ctl.devCommands?.set(n, { desc, handler });
    bot.command([name, ...alias], async (ctx) => {
      if (!dev(ctx)) return deny(ctx);
      try { await handler(ctx); } catch (e) {
        logger.error('dev', `${name}: ${e.message}`);
        await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
      }
    });
  };

  /* ═══════════ لوحة معلومات + أزرار ═══════════ */
  const panelText = () => {
    const list = sessionsOverview(manager);
    const connected = list.filter((s) => s.connected).length;
    const live = list.reduce((n, s) => n + s.live, 0);
    return (
      `╭─────────────────────────╮\n` +
      `   📣 الحالات — دفعة واحدة\n` +
      `╰─────────────────────────╯\n\n` +
      `📱 أرقام مربوطة: *${list.length}*\n` +
      `🟢 متصلة الآن: *${connected}*\n` +
      `📸 حالات حيّة (٢٤س): *${live}*\n` +
      `⚙️ النشر التلقائي عند الربط: *محذوف نهائياً 🚫 (v7.0)*\n` +
      `ℹ️ نشر/حذف الحالات اليدوي من هذه اللوحة يعمل كالمعتاد.\n\n` +
      `📝 *نص المنشور الحالي:*\n${String(statusTemplateText()).slice(0, 300)}\n\n` +
      `اختر العملية 👇`
    );
  };

  const panelKb = () => new InlineKeyboard()
    .text('📤 نشر حالة على كل الأرقام', 'sbulk_pub').row()
    .text('🗑️ حذف حالات كل الأرقام', 'sbulk_del').row()
    .text('📝 تعديل نص المنشور', 'sbulk_text').row()
    .text(`${autoStatusPublishEnabled() ? '⛔ إيقاف' : '✅ تفعيل'} النشر التلقائي عند الربط`, 'sbulk_toggle').row()
    .text('🔄 تحديث', 'sbulk').text('🏠 لوحة المطور', 'devpanel');

  const showPanel = async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    const text = panelText();
    const kb = panelKb();
    if (ctx.callbackQuery) {
      return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb })
        .catch(() => ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb }));
    }
    return ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb });
  };

  add('devstatusbulk', 'لوحة نشر/حذف الحالات على كل الأرقام دفعة واحدة', showPanel, ['sbulk', 'حالات_دفعه']);
  bot.callbackQuery('sbulk', async (ctx) => { await ctx.answerCallbackQuery().catch(() => {}); return showPanel(ctx); });

  /* ═══════════ ١) تشغيل/إيقاف النشر التلقائي عند الربط ═══════════ */
  async function toggleAuto(ctx, raw = '') {
    const w = String(raw || '').trim().toLowerCase();
    let value;
    if (ON.includes(w)) value = true;
    else if (OFF.includes(w)) value = false;
    else value = !autoStatusPublishEnabled();
    const v = setAutoStatusPublish(value);
    // أبقِ مفاتيح كل رقم متوافقة مع أمر المطور، إضافةً إلى المفتاح العام.
    for (const rec of db.allSessions()) {
      if (rec.nodeId && rec.nodeId !== config.nodeId) continue;
      rec.features ||= {};
      rec.features.link_auto_status = v;
    }
    await db.flush({ strict: true });
    const cluster = await manager?.syncStatusPublishAcrossWorkers?.(v).catch((e) => ({
      enabled: v, total: 0, synced: 0, sessions: 0, failed: [{ workerId: 'cluster', error: e.message }],
    }));
    logger.info('status-bulk', `auto publish → ${v}; workers=${cluster?.synced ?? 0}/${cluster?.total ?? 0}`);
    return { enabled: v, cluster: cluster || { enabled: v, total: 0, synced: 0, sessions: 0, failed: [] } };
  }

  add('devstatuspub', 'تفعيل/إيقاف نشر الحالات تلقائياً عند ربط أي رقم', async (ctx) => {
    const { enabled: v, cluster } = await toggleAuto(ctx, arg(ctx));
    const clusterLine = cluster.total
      ? `\n🌐 مزامنة السيرفرات: ${cluster.synced}/${cluster.total} Workers · ${cluster.sessions} جلسة${cluster.failed.length ? `\n⚠️ تعذّر الوصول إلى: ${cluster.failed.map((x) => x.workerId).join('، ')}؛ ستُعاد المزامنة عند رجوع الاتصال.` : ''}`
      : '';
    return ctx.reply(
      `${v ? '✅ *فُعّل* النشر التلقائي للحالات' : '⛔ *أُوقف* النشر التلقائي للحالات'}\n${DIV}\n` +
      (v
        ? 'تم تفعيل الخيار على جلسات واتساب الحالية في الرئيسي والـ Workers، وعلى الأرقام التي ستُربط لاحقاً. النشر يتم عند الربط أو إعادة الربط؛ لا ينشر هذا الأمر حالة جديدة فوراً.'
        : 'تم إيقاف النشر التلقائي على جلسات واتساب الحالية في الرئيسي والـ Workers، وعلى الأرقام الجديدة. الحالات المنشورة سابقاً تبقى كما هي (استخدم /devstatusdel لحذفها).') +
      clusterLine +
      `\n\n${DIV}\n📌 النشر اليدوي دفعة واحدة: /devstatusbulk`,
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('📣 لوحة الحالات', 'sbulk') },
    );
  }, ['statuspub', 'نشر_الحالات']);

  add('devstatus', 'حالة نشر الحالات ونص المنشور الحالي', async (ctx) => showPanel(ctx), ['statusinfo']);

  bot.callbackQuery('sbulk_toggle', async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    await ctx.answerCallbackQuery().catch(() => {});
    const { enabled: v, cluster } = await toggleAuto(ctx);
    const clusterLine = cluster.total
      ? `\n🌐 مزامنة السيرفرات: ${cluster.synced}/${cluster.total} Workers${cluster.failed.length ? `\n⚠️ سيُعاد دفع الإعداد للعقد غير المتصلة عند رجوعها.` : ''}`
      : '';
    return ctx.editMessageText(
      `${v ? '✅ *فُعّل* النشر التلقائي' : '⛔ *أُوقف* النشر التلقائي'}\n${DIV}\n` +
      (v ? 'تم تطبيقه على كل الجلسات الحالية والجديدة. النشر يحدث عند الربط أو إعادة الربط، وليس فور الضغط.' : 'تم إيقافه على كل الجلسات الحالية والجديدة.' ) + clusterLine,
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ اللوحة', 'sbulk') },
    ).catch(() => ctx.reply(`${v ? '✅ مفعّل' : '⛔ متوقف'}`));
  });

  /* ═══════════ ٢) تعديل نص منشور الحالات ═══════════ */
  const saveText = async (body) => {
    const t = String(body || '').trim();
    if (!t) return { ok: false, error: 'أرسل نصاً غير فارغ أو -reset' };
    if (/^-\s*reset$/i.test(t)) { setStatusTemplate(''); await db.flush({ strict: true }).catch(() => {}); return { ok: true, text: DEFAULT_LINK_STATUS, reset: true }; }
    if (t.length > 900) return { ok: false, error: 'الحد الأقصى ٩٠٠ حرف' };
    const saved = setStatusTemplate(t);
    await db.flush({ strict: true }).catch(() => {});
    return { ok: true, text: saved };
  };

  add('devstatustext', 'تعديل نص منشور الحالات على الواتساب', async (ctx) => {
    const body = arg(ctx);
    if (!body) {
      ctx.user.state = { step: 'sbulk-text', expires: Date.now() + STATE_TTL };
      return ctx.reply(
        `📝 *نص منشور الحالات*\n${DIV}\n*الحالي:*\n${String(statusTemplateText()).slice(0, 400)}\n\n` +
        'أرسل النص الجديد الآن (حتى ٩٠٠ حرف) · أو -reset للافتراضي.\n' +
        `يُستخدم فوراً في النشر التلقائي عند الربط وفي النشر دفعة واحدة بدون نص.`,
        { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'sbulk') },
      );
    }
    const r = await saveText(arg(ctx));
    if (!r.ok) return ctx.reply(`⚠️ ${r.error}`);
    return ctx.reply(`${r.reset ? '♻️ أُعيد النص الافتراضي' : '✅ *حُفظ نص المنشور*'}:\n\n${r.text}`, { parse_mode: 'Markdown' });
  }, ['statustext', 'منشور_الحالات']);

  bot.callbackQuery('sbulk_text', async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    await ctx.answerCallbackQuery().catch(() => {});
    ctx.user.state = { step: 'sbulk-text', expires: Date.now() + STATE_TTL };
    return ctx.reply(
      `📝 *نص منشور الحالات*\n${DIV}\n*الحالي:*\n${String(statusTemplateText()).slice(0, 400)}\n\n` +
      `أرسل النص الجديد الآن (حتى ٩٠٠ حرف) · أو -reset للافتراضي.`,
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'sbulk') },
    );
  });

  /* ═══════════ ٣) نشر على كل الأرقام ═══════════ */
  bot.callbackQuery('sbulk_pub', async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    await ctx.answerCallbackQuery().catch(() => {});
    const list = sessionsOverview(manager);
    if (!list.length) return ctx.reply('⚠️ لا توجد أرقام مربوطة بعد.');
    const connected = list.filter((s) => s.connected).length;
    ctx.user.state = { step: 'sbulk-publish', expires: Date.now() + STATE_TTL };
    return ctx.reply(
      `📤 *نشر حالة على كل الأرقام*\n${DIV}\n` +
      `📱 الإجمالي: ${list.length} · 🟢 متصل: ${connected}\n\n` +
      `أرسل الآن:\n• 📝 نصاً (فارغ ⇒ يُستخدم نص المنشور)\n• 🖼️ صورة\n• 🎬 فيديو (حتى ٢٠MB)\n• 🔗 رابط فيديو (يُحمَّل ثم يُنشر)\n\n` +
      `⏳ المهلة ١٠ دقائق · للإلغاء /cancel`,
      { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ رجوع', 'sbulk') },
    );
  });

  /* ═══════════ ٤) حذف من كل الأرقام ═══════════ */
  async function runDelete(ctx, note = null) {
    const edit = async (t) => {
      if (note?.message_id) {
        await ctx.api.editMessageText(ctx.chat.id, note.message_id, t, {
          parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ اللوحة', 'sbulk'),
        }).catch(async () => { await ctx.reply(t, { parse_mode: 'Markdown' }).catch(() => {}); });
      } else {
        await ctx.reply(t, { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('⬅️ اللوحة', 'sbulk') }).catch(() => {});
      }
    };
    try {
      let lastPaint = 0;
      const out = await bulkDelete(manager, {
        onProgress: async ({ done, total, deletedTotal }) => {
          if (Date.now() - lastPaint < 1500 && done !== total) return;
          lastPaint = Date.now();
          await edit(`🗑️ *جارٍ الحذف* ${done}/${total}\n│ حُذفت حتى الآن: ${deletedTotal} حالة`);
        },
      });
      await edit(bulkSummary(out, { action: 'حذف' }));
      logger.info('status-bulk', `bulk delete: ${out.deleted} حالة / ${out.numbers} رقم`);
    } catch (e) {
      await edit(`⚠️ ${String(e.message || e).slice(0, 300)}`);
    }
  }

  add('devstatusdel', 'حذف حالات كل الأرقام المربوطة من واتساب', async (ctx) => {
    const note = await ctx.reply('🗑️ أبدأ الحذف على كل الأرقام…').catch(() => null);
    return runDelete(ctx, note);
  }, ['حذف_حالات_الكل']);

  bot.callbackQuery('sbulk_del', async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    await ctx.answerCallbackQuery().catch(() => {});
    const list = sessionsOverview(manager);
    const live = list.reduce((n, s) => n + s.live, 0);
    const text =
      `🗑️ *حذف حالات كل الأرقام*\n${DIV}\n` +
      `سيُحذف من واتساب فعلياً: *${live}* حالة على *${list.filter((s) => s.connected).length}* رقم متصل.\n` +
      `يشمل حالات الربط التلقائي والمنشورة من الموقع ودفعة واحدة.\n\nهل تريد المتابعة؟`;
    const kb = new InlineKeyboard().text('✅ نعم، احذف الكل', 'sbulk_del_yes').row().text('⬅️ رجوع', 'sbulk');
    return ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => ctx.reply(text, { parse_mode: 'Markdown', reply_markup: kb }));
  });

  bot.callbackQuery('sbulk_del_yes', async (ctx) => {
    if (!dev(ctx)) return deny(ctx);
    await ctx.answerCallbackQuery({ text: '⏳ جارٍ الحذف…' }).catch(() => {});
    const note = await ctx.reply('🗑️ أحذف حالات كل الأرقام…').catch(() => null);
    return runDelete(ctx, note);
  });

  /* ═══════════ استقبال النص/الوسيط ═══════════ */
  async function runPublish(ctx, edit, payload) {
    try {
      const out = await bulkPublish(manager, {
        ...payload,
        onProgress: async ({ done, total, last }) => {
          const line = last ? `\n│ آخر: +${last.phone} ${last.ok ? '✅' : '⚠️ ' + String(last.error || '').slice(0, 40)}` : '';
          await edit(`📤 *جارٍ النشر* ${done}/${total}${line}`);
        },
      });
      return edit(bulkSummary(out, { action: 'نشر', kind: payload.kind }));
    } catch (e) {
      return edit(`⚠️ ${String(e.message || e).slice(0, 300)}`);
    }
  }

  const tgDownload = async (ctx) => {
    const file = await ctx.getFile();
    const url = `https://api.telegram.org/file/bot${bot.token}/${file.file_path}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`تعذّر تنزيل الملف من تليجرام (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  };

  bot.on('message', async (ctx, next) => {
    const st = ctx.user?.state;
    if (!st || !['sbulk-publish', 'sbulk-text'].includes(st.step)) return next();
    const text = String(ctx.message?.text || '');
    if (text.startsWith('/')) { ctx.user.state = null; return next(); }
    if (st.expires && st.expires < Date.now()) { ctx.user.state = null; return ctx.reply('⌛ انتهت المهلة — أعد فتح اللوحة من /devstatusbulk'); }
    if (!dev(ctx)) { ctx.user.state = null; return deny(ctx); }

    /* نص المنشور */
    if (st.step === 'sbulk-text') {
      ctx.user.state = null;
      const r = await saveText(text);
      if (!r.ok) { ctx.user.state = { step: 'sbulk-text', expires: Date.now() + STATE_TTL }; return ctx.reply(`⚠️ ${r.error}`); }
      return ctx.reply(
        `${r.reset ? '♻️ أُعيد النص الافتراضي' : '✅ *حُفظ نص المنشور*'}:\n\n${r.text}\n\n${DIV}\n` +
        `يُستخدم في: النشر التلقائي عند الربط + النشر دفعة واحدة بدون نص.`,
        { parse_mode: 'Markdown', reply_markup: new InlineKeyboard().text('📣 لوحة الحالات', 'sbulk') },
      );
    }

    /* نشر حالة */
    ctx.user.state = null;
    const list = sessionsOverview(manager);
    if (!list.length) return ctx.reply('⚠️ لا توجد أرقام مربوطة بعد.');
    const m = ctx.message || {};
    const caption = String(m.caption || '').trim();
    const note = await ctx.reply(`📤 أبدأ النشر على ${list.length} رقم…`).catch(() => null);
    const edit = async (t) => {
      if (note?.message_id) await ctx.api.editMessageText(ctx.chat.id, note.message_id, t, { parse_mode: 'Markdown' }).catch(async () => { await ctx.reply(t, { parse_mode: 'Markdown' }).catch(() => {}); });
      else await ctx.reply(t, { parse_mode: 'Markdown' }).catch(() => {});
    };

    try {
      /* صورة */
      if (m.photo?.length) {
        const buffer = await tgDownload(ctx);
        if (buffer.length > STATUS_MAX) throw new Error(`الصورة ${(buffer.length / 1048576).toFixed(1)}MB أكبر من حد الحالة ١٦MB`);
        return runPublish(ctx, edit, { kind: 'image', buffer, text: caption });
      }
      /* فيديو أو ملف فيديو */
      if (m.video || (m.document && String(m.document.mime_type || '').startsWith('video/'))) {
        const v = m.video || m.document;
        if (Number(v.file_size || 0) > TG_FILE_MAX) throw new Error(`حجم الفيديو أكبر من ${TG_FILE_MAX / 1048576}MB لسحبه من تليجرام — أرسل رابطاً ليُصغَّر ثم يُنشر.`);
        const buffer = await tgDownload(ctx);
        if (buffer.length > STATUS_MAX) throw new Error(`الفيديو ${(buffer.length / 1048576).toFixed(1)}MB أكبر من حد الحالة ١٦MB — أرسل رابطاً ليُصغَّر تلقائياً.`);
        return runPublish(ctx, edit, { kind: 'video', buffer, text: caption, mimetype: v.mime_type || 'video/mp4' });
      }
      /* رابط فيديو: يُحمَّل ثم يُنشر */
      const urlMatch = text.match(/https?:\/\/\S+/);
      if (urlMatch) {
        const { download: dl, detectPlatform } = await import('../wa/downloader.js');
        const p = detectPlatform(urlMatch[0]);
        if (!p) throw new Error('رابط غير مدعوم للتحميل');
        await edit(`⏳ أُحمّل الرابط لنشره على ${list.length} رقم…\n${urlMatch[0].slice(0, 80)}`);
        const d = await dl(urlMatch[0], { quality: '720', maxMb: 48 });
        if (!d.ok) throw new Error(`تعذّر تحميل الرابط: ${String(d.error || '').slice(0, 200)}`);
        try {
          const fs = await import('node:fs');
          const buffer = await fs.promises.readFile(d.file);
          if (buffer.length > STATUS_MAX) throw new Error(`الفيديو ${(buffer.length / 1048576).toFixed(1)}MB أكبر من حد الحالة ١٦MB`);
          return await runPublish(ctx, edit, { kind: 'video', buffer, text: caption || String(d.title || '').slice(0, 120), mimetype: 'video/mp4' });
        } finally {
          const fs = await import('node:fs');
          await fs.promises.rm(d.file, { force: true }).catch(() => {});
        }
      }
      /* نص */
      const body = text.trim() || caption;
      return await runPublish(ctx, edit, { kind: 'text', text: body });
    } catch (e) {
      logger.warn('status-bulk', `publish: ${e.message}`);
      return edit(`⚠️ ${String(e.message || e).slice(0, 300)}`);
    }
  });

  ctl.showStatusBulk = showPanel;
  return ctl;
}

export default installStatusBulk;
