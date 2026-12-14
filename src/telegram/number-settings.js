// إعدادات رقمك الخاصة من بوت التليجرام — تُطبَّق فوراً على الرقم المربوط
// ─────────────────────────────────────────────────────────────────────────────
// إصلاحات هذه النسخة (سبب «أي أمر من إعدادات رقمي لا يعمل»):
// 1) بوابة كلمة المرور كانت تُقفل اللوحة نهائياً: كلمة المرور تُرسل مرة واحدة فقط عند
//    الربط ثم تُحذف من السجل، فلا يستطيع المالك فتح إعداداته بعدها أبداً.
//    الآن: المالك معروف من معرّف تليجرام أصلاً (كل جلسة تحمل owner) ⇒ فتح مباشر،
//    وكلمة المرور تُعرض للمعلومة/الموقع ويمكن توليدها بزر.
// 2) `status()` كان يتجاهل القيمة الافتراضية للميزة فيعرض ❌ لميزة تعمل فعلاً.
// 3) التطبيق كان يعتمد على `ctx.user.state` المؤقّت؛ الآن يُتحقّق من الملكية مباشرة.
// 4) كل تبديل يُطبّق على السجل الحيّ + يُكتب فوراً (flush) + يعيد محاولة تطبيق
//    الخصوصية على الحساب إن كان متصلاً، ويقول للمستخدم صراحةً إن كانت الجلسة غير متصلة.
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { hashPassword, verifyPassword } from '../web/webcore.js';
import { GROUPS_CATALOG, ALL_FEATURES, f, applyFeature, valuesOf } from '../wa/features.js';
import { CATS } from '../wa/commands/registry.js';
import '../wa/commands/index.js';

const digits = (v) => String(v || '').replace(/\D/g, '');
const mine = (ctx) => db.sessionsOf(String(ctx.from.id));
const owned = (ctx, id) => (db.get().sessions[id]?.owner === String(ctx.from.id) ? db.get().sessions[id] : null);

function passwordBucket() {
  const d = db.get();
  d.web ||= {};
  d.web.phonePasswords ||= {};
  return d.web.phonePasswords;
}

export function ensurePhonePassword(phone, { regenerate = false } = {}) {
  const p = digits(phone);
  const bucket = passwordBucket();
  if (!bucket[p] || regenerate) {
    const plain = String(Math.floor(100000 + Math.random() * 900000));
    bucket[p] = { ...hashPassword(plain), plain, at: Date.now() };
    db.save(150);
  }
  return bucket[p];
}

export function checkPhonePassword(phone, password) {
  const rec = passwordBucket()[digits(phone)];
  return !!rec && verifyPassword(String(password || ''), rec.salt, rec.hash);
}

const nav = () => new InlineKeyboard().text('⬅️ أرقامك', 'tgset').text('🏠 الرئيسية', 'home');
const status = (rec, key, def) => (f(rec, key, def) ? '✅' : '❌');
const live = (manager, id) => manager.get(id) || null;

async function showNumbers(ctx, edit = true) {
  const list = mine(ctx);
  if (!list.length) {
    return (edit ? ctx.editMessageText : ctx.reply).call(ctx, '⚙️ لا يوجد رقم مربوط. استخدم 🔗 ربط رقم أولاً.', { reply_markup: nav() }).catch(() => {});
  }
  const kb = new InlineKeyboard();
  for (const s of list) kb.text(`${s.status === 'connected' ? '🟢' : '🔴'} +${s.phone}`, `tgsetnum:${s.id}`).row();
  kb.text('⬅️ القائمة الرئيسية', 'home');
  const text = '⚙️ *إعدادات رقمك الخاصة*\n\nاختر الرقم الذي تريد إدارة إعداداته — كل تغيير يُطبَّق على الرقم فوراً.';
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx, text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

async function showMain(ctx, id, edit = true) {
  const rec = owned(ctx, id);
  if (!rec) return showNumbers(ctx, edit);
  const rt = live(global.__linkerManager || ctx.user.__mgr, id);
  const pw = ensurePhonePassword(rec.phone).plain;
  const kb = new InlineKeyboard();
  GROUPS_CATALOG.forEach((g, i) => kb.text(`${g.icon} ${g.name}`, `tgsetg:${id}:${i}`).row());
  kb.text('🛡️ قوائم الحماية (استثناء/كلمات/إيموجي)', `tgguard:${id}`).row();
  kb.text('🧩 أوامر واتساب', `tgcmdcats:${id}`).row();
  kb.text('🔑 كلمة مرور الموقع', `tgsetpass:${id}`).row();
  kb.text('🔄 إعادة تطبيق كل الإعدادات', `tgapply:${id}`).row();
  kb.text('⬅️ أرقامك', 'tgset');
  const enabled = GROUPS_CATALOG.reduce((n, g) => n + g.features.filter(([k, , d]) => f(rec, k, d)).length, 0);
  const text = [
    `⚙️ *إعدادات +${rec.phone}*`, '',
    `الحالة: ${rec.status === 'connected' ? '🟢 متصل' : '🔴 ' + rec.status}`,
    `الجلسة الحيّة: ${rt ? '✅ موجودة' : '⚠️ غير محمّلة (ستُطبَّق الإعدادات عند الاتصال)'}`,
    `المفعّل: *${enabled}* خيار`,
    `🔑 كلمة مرور موقع الإعدادات: \`${pw}\``, '',
    'اختر قسماً لإدارة إعداداته فورياً:',
  ].join('\n');
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx, text, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

async function showGroup(ctx, id, gi, edit = true) {
  const rec = owned(ctx, id);
  const group = GROUPS_CATALOG[Number(gi)];
  if (!rec || !group) return showMain(ctx, id, edit);
  const kb = new InlineKeyboard();
  for (const [key, label, def] of group.features) {
    kb.text(`${status(rec, key, def)} ${label}`.slice(0, 60), `tgsetf:${id}:${key}`).row();
  }
  kb.text('⬅️ الأقسام', `tgsetmain:${id}`);
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx,
    `${group.icon} *${group.name}*\n\n${group.desc}\n\nاضغط على أي خيار للتفعيل أو الإيقاف — يُطبّق فوراً على الرقم:`,
    { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

async function showCommandCategories(ctx, id, edit = true) {
  const rec = owned(ctx, id);
  if (!rec) return showMain(ctx, id, edit);
  const kb = new InlineKeyboard();
  CATS.forEach((c, i) => kb.text(`📂 ${c.name} (${c.commands.length})`, `tgcmdcat:${id}:${i}:0`).row());
  kb.text('⬅️ الأقسام', `tgsetmain:${id}`);
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx, '🧩 *أوامر واتساب*\n\nاختر قسماً ثم فعّل أو أوقف أي أمر داخله:', { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

async function showCommands(ctx, id, ci, page, edit = true) {
  const rec = owned(ctx, id);
  const cat = CATS[Number(ci)];
  if (!rec || !cat) return showCommandCategories(ctx, id, edit);
  const per = 8;
  const total = Math.max(1, Math.ceil(cat.commands.length / per));
  const p = Math.max(0, Math.min(Number(page) || 0, total - 1));
  const disabled = new Set(rec.disabledCmds || []);
  const kb = new InlineKeyboard();
  cat.commands.slice(p * per, p * per + per).forEach((name) => kb.text(`${disabled.has(name) ? '❌' : '✅'} ${name}`.slice(0, 60), `tgcmd:${id}:${name}`).row());
  if (p > 0) kb.text('⟵ السابق', `tgcmdcat:${id}:${ci}:${p - 1}`);
  kb.text(`${p + 1}/${total}`, 'noop');
  if (p < total - 1) kb.text('التالي ⟶', `tgcmdcat:${id}:${ci}:${p + 1}`);
  kb.row().text('⬅️ الأقسام', `tgcmdcats:${id}`);
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx, `🧩 *${cat.name}*\nصفحة ${p + 1} من ${total}\nاضغط الأمر لتفعيله أو إيقافه:`, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

async function showGuardLists(ctx, id, edit = true) {
  const rec = owned(ctx, id);
  if (!rec) return showMain(ctx, id, edit);
  rec.guardAllow ||= []; rec.badwords ||= [];
  const kb = new InlineKeyboard()
    .text('📋 استثناء أرقام من الحماية', `tgguard_in:${id}:allow`).row()
    .text('🤬 كلمات ممنوعة (سطر لكل كلمة)', `tgguard_in:${id}:bad`).row()
    .text('♻️ تصفير تحذيرات الحماية على الرقم', `tgguard_reset:${id}`).row()
    .text('⬅️ الأقسام', `tgsetmain:${id}`);
  const txt = [
    '🛡️ *قوائم الحماية لرقم +' + rec.phone + '*', '',
    `📋 أرقام مستثناة: *${rec.guardAllow.length}*`,
    rec.guardAllow.length ? '│ ' + rec.guardAllow.slice(0, 12).map((x) => '+' + x).join(' ، ') : '',
    `🤬 كلمات ممنوعة: *${rec.badwords.length}*`,
    rec.badwords.length ? '│ ' + rec.badwords.slice(0, 12).join(' ، ') : '',
    '', 'القوائم تُطبّق فوراً على نظام الحماية في الرقم المربوط.',
  ].filter(Boolean).join('\n');
  return (edit ? ctx.editMessageText : ctx.reply).call(ctx, txt, { parse_mode: 'Markdown', reply_markup: kb }).catch(() => {});
}

export function installNumberSettings(bot, manager, ctl) {
  global.__linkerManager = manager;

  bot.callbackQuery('tgset', async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.user.state = null;
    return showNumbers(ctx);
  });

  bot.callbackQuery(/^tgsetnum:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const rec = owned(ctx, ctx.match[1]);
    if (!rec) return ctx.reply('❌ الرقم غير متاح.');
    ctx.user.state = null;
    return showMain(ctx, rec.id, false);
  });

  bot.callbackQuery(/^tgsetmain:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showMain(ctx, ctx.match[1]);
  });

  bot.callbackQuery(/^tgsetg:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showGroup(ctx, ctx.match[1], ctx.match[2]);
  });

  bot.callbackQuery(/^tgguard:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showGuardLists(ctx, ctx.match[1]);
  });

  bot.callbackQuery(/^tgguard_in:([^:]+):(allow|bad)$/, async (ctx) => {
    const id = ctx.match[1], kind = ctx.match[2];
    const rec = owned(ctx, id);
    if (!rec) return ctx.answerCallbackQuery({ text: 'الرقم غير متاح', show_alert: true });
    ctx.user.state = { step: kind === 'allow' ? 'guard_allow' : 'guard_badwords', tgSettingsId: id };
    db.save(150);
    return ctx.reply(kind === 'allow'
      ? '📋 أرسل الأرقام المستثناة من الحماية — رقم في كل سطر أو مفصولة بمسافة (بمفتاح الدولة، مثال: 966512345678)\nللإلغاء /cancel'
      : '🤬 أرسل الكلمات الممنوعة — كلمة في كل سطر\nللإلغاء /cancel');
  });

  bot.callbackQuery(/^tgguard_reset:(.+)$/, async (ctx) => {
    const rec = owned(ctx, ctx.match[1]);
    if (!rec) return ctx.answerCallbackQuery({ text: 'الرقم غير متاح', show_alert: true });
    const rt = manager.get(rec.id);
    if (rt?.guardStrikes) rt.guardStrikes.clear();
    if (rt?.rec) rt.rec.guardStrikes = {};
    rec.guardStrikes = {};
    await db.flush().catch(() => {});
    await ctx.answerCallbackQuery({ text: '✅ صُفّرت التحذيرات' });
    return showGuardLists(ctx, rec.id);
  });

  /* التبديل الأساسي: يكتب على السجل الحيّ ثم يُطبّق على الحساب إن أمكن */
  bot.callbackQuery(/^tgsetf:([^:]+):(.+)$/, async (ctx) => {
    const id = ctx.match[1], key = ctx.match[2];
    const rec = owned(ctx, id);
    if (!rec) return ctx.answerCallbackQuery({ text: 'الرقم غير متاح', show_alert: true });
    const item = ALL_FEATURES.find(([k]) => k === key);
    if (!item) return ctx.answerCallbackQuery({ text: 'الخيار غير موجود', show_alert: true });
    const next = !f(rec, key, item[2]);
    const rt = manager.get(id);
    await applyFeature(rec, key, next, rt);
    await db.flush().catch(() => {});
    const offline = !rt || rt.status !== 'connected';
    await ctx.answerCallbackQuery({
      text: next
        ? (offline ? '✅ مُفعّل — سيُطبَّق على الحساب عند الاتصال' : '✅ مُفعّل وفعّال على الرقم')
        : (offline ? '⛔ موقوف — سيُطبَّق عند الاتصال' : '⛔ موقوف على الرقم'),
    }).catch(() => {});
    const gi = GROUPS_CATALOG.findIndex((g) => g.features.some(([k]) => k === key));
    if (gi < 0) return showMain(ctx, id);
    return showGroup(ctx, id, gi);
  });

  bot.callbackQuery(/^tgcmdcats:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showCommandCategories(ctx, ctx.match[1]);
  });

  bot.callbackQuery(/^tgcmdcat:([^:]+):(\d+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    return showCommands(ctx, ctx.match[1], ctx.match[2], ctx.match[3]);
  });

  bot.callbackQuery(/^tgcmd:([^:]+):(.+)$/, async (ctx) => {
    const id = ctx.match[1], name = ctx.match[2];
    const rec = owned(ctx, id);
    if (!rec) return ctx.answerCallbackQuery({ text: 'الرقم غير متاح', show_alert: true });
    rec.disabledCmds ||= [];
    const off = rec.disabledCmds.includes(name);
    rec.disabledCmds = off
      ? rec.disabledCmds.filter((x) => x !== name)
      : [...new Set([...rec.disabledCmds, name])].slice(0, 4000);
    const rt = manager.get(id);
    if (rt?.rec) rt.rec.disabledCmds = rec.disabledCmds;
    await db.flush().catch(() => {});
    await ctx.answerCallbackQuery({ text: off ? '✅ الأمر مفعّل' : '⛔ الأمر موقوف' });
    const ci = CATS.findIndex((c) => c.commands.includes(name));
    const page = Math.floor(Math.max(0, CATS[ci]?.commands.indexOf(name) || 0) / 8);
    return showCommands(ctx, id, ci, page);
  });

  bot.callbackQuery(/^tgsetpass:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const rec = owned(ctx, ctx.match[1]);
    if (!rec) return ctx.reply('❌ الرقم غير متاح.');
    const rec2 = ensurePhonePassword(rec.phone, { regenerate: true });
    await ctx.reply(
      `🔑 *كلمة مرور موقع الإعدادات — +${rec.phone}*\n\n\`${rec2.plain}\`\n\n` +
      'استخدمها في موقع الويب: الإعدادات ← إعدادات الرقم.\nكلمة المرور لا تؤثر على جلسة الواتساب.',
      { parse_mode: 'Markdown' },
    ).catch(() => {});
    return showMain(ctx, rec.id);
  });

  /* إعادة تطبيق كل الخصوصية وكل الميزات على الرقم الحيّ */
  bot.callbackQuery(/^tgapply:(.+)$/, async (ctx) => {
    const rec = owned(ctx, ctx.match[1]);
    if (!rec) return ctx.answerCallbackQuery({ text: 'الرقم غير متاح', show_alert: true });
    const rt = manager.get(rec.id);
    let applied = 0;
    for (const [key, , def] of ALL_FEATURES) {
      if (!f(rec, key, def)) continue;
      if (key.startsWith('privacy_') || key === 'sess_online_on_connect') {
        await applyFeature(rec, key, true, rt);
        applied++;
      }
    }
    if (rt?.rec) {
      rt.rec.features = { ...(rt.rec.features || {}), ...valuesOf(rec) };
      rt.rec.disabledCmds = rec.disabledCmds || [];
      rt.rec.mode = rec.mode || rt.rec.mode;
    }
    await db.flush().catch(() => {});
    await ctx.answerCallbackQuery({
      text: rt?.status === 'connected' ? `✅ أُعيد التطبيق (${applied} خيار)` : '⚠️ الجلسة غير متصلة — حُفظت الإعدادات',
    }).catch(() => {});
    return showMain(ctx, rec.id);
  });

  bot.on('message:text', async (ctx, next) => {
    const st = ctx.user?.state;
    if (st?.step === 'guard_allow' || st?.step === 'guard_badwords') {
      const rec = owned(ctx, st.tgSettingsId);
      if (!rec) { ctx.user.state = null; return ctx.reply('انتهت جلسة الإعدادات.'); }
      ctx.user.state = null;
      if (st.step === 'guard_allow') {
        const list = String(ctx.message.text || '').split(/[\n,،\s]+/).map((x) => digits(x)).filter((x) => x.length >= 7);
        rec.guardAllow = [...new Set([...(rec.guardAllow || []), ...list])].slice(0, 100);
        const rt = manager.get(rec.id);
        if (rt?.rec) rt.rec.guardAllow = rec.guardAllow;
        await db.flush().catch(() => {});
        await ctx.reply(`✅ حُفظت ${list.length} رقماً في قائمة الاستثناء.`);
        return showGuardLists(ctx, rec.id);
      }
      rec.badwords = String(ctx.message.text || '').split(/[\n,،]+/).map((x) => x.trim()).filter(Boolean).slice(0, 300);
      const rt = manager.get(rec.id);
      if (rt?.rec) rt.rec.badwords = rec.badwords;
      await db.flush().catch(() => {});
      await ctx.reply(`✅ حُفظت ${rec.badwords.length} كلمة ممنوعة.`);
      return showGuardLists(ctx, rec.id);
    }
    return next();
  });
}
