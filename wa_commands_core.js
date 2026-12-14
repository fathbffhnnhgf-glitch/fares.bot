import { reg, regTable, get, menuPages, count, CATS, prefix } from './wa_commands_registry.js';
import { prettyPhone, duration, fmtDate, num, esc } from './utils_format.js';
import { statusAudience } from './wa_contacts-book.js';
import { unwrap, mediaNode } from './wa_media.js';
import * as db from './db_store.js';
import { parseEmojiList } from './utils_emojis.js';

const P = () => prefix();
const B = '```';
/** الجلسة الحيّة (rt) من سياق الأمر — لازمة لحفظ حالة النشر بشكل دائم. */
const rtOf = (c) => c.manager?.get?.(c.session.id) || null;

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
async function sendMenu(c) {
  // ★ v10: قائمة مزخرفة عمودين + قائمة تفاعلية أصلية + قائمة فرعية لكل أمر
  const rt = rtOf(c);
  if (rt) {
    try {
      const { openCommandsMenu } = await import('./wa_menu-v10.js');
      await openCommandsMenu(rt, c.chat, {
        page: Math.max(0, (Number(c.args[0]) || 1) - 1),
        quoted: c.message,
        pushName: c.pushName,
      });
      return null;
    } catch { /* نكمل للنص */ }
  }
  const pages = menuPages({customPrefix:c.prefix});
  const idx = Math.max(1, Math.min(pages.length, Number(c.args[0]) || 1));
  return c.reply(pages[idx - 1] + `\n\nلصفحة تالية: ${P()}الاوامر ${idx + 1}`);
}

function sessionInfo(c) {
  const s = c.session || {};
  return (
    `╭─「 *معلومات الربط* 」\n` +
    `│ 📱 الرقم: +${prettyPhone(s.jid || s.phone)}\n` +
    `│ 🆔 الجلسة: ${s.id}\n` +
    `│ 🔌 الحالة: ${s.status || 'غير معروف'}\n` +
    `│ 🎨 إيموجي الحالة: ${s.emoji || '❤️'}\n` +
    `│ 👁️ مشاهدة تلقائية: ${s.autoView ? 'مفعل' : 'معطل'}\n` +
    `│ ❤️ تفاعل تلقائي: ${s.autoReact ? 'مفعل' : 'معطل'}\n` +
    `│ 💬 رد تلقائي: ${s.autoReply ? 'مفعل' : 'معطل'}\n` +
    `│ 🕒 متصل منذ: ${duration(Date.now() - (s.connectedAt || Date.now()))}\n` +
    `╰────────────────`
  );
}

/* ------------------------------------------------------------------ */
/* 1) الأساسية - 34                                                   */
/* ------------------------------------------------------------------ */
reg({ name: 'الاوامر', alias: ['أوامر', 'menu', 'help'], cat: 'الأساسية', desc: 'عرض كل أوامر الرقم المربوط (صفحات)', run: sendMenu });
reg({ name: 'بدايه', alias: ['start', 'ابدأ'], cat: 'الأساسية', desc: 'رسالة الترحيب', run: async (c) => c.reply(`👋 أهلاً ${c.pushName || ''}\nأرسل *${P()}الاوامر* لعرض ${count()} أمر متاح على رقمك.`) });
reg({ name: 'ping', alias: ['بنق'], cat: 'الأساسية', desc: 'قياس سرعة استجابة البوت', run: async (c) => {
  const t = Date.now();
  const m = await c.reply('🏓 جارٍ القياس...');
  return c.edit(m, `🏓 *Pong*\n⚡ ${Date.now() - t} ms\n🧠 الذاكرة: ${(process.memoryUsage().heapUsed / 1048576).toFixed(1)} MB`);
} });
reg({ name: 'الوقت', alias: ['time'], cat: 'الأساسية', desc: 'الوقت والتاريخ الحالي', run: async (c) => c.reply(`🕒 ${new Date().toLocaleString('ar-EG')}\n🗓️ ${fmtDate()}`) });
reg({ name: 'التاريخ', alias: ['date'], cat: 'الأساسية', desc: 'تاريخ اليوم بالتفصيل', run: async (c) => {
  const d = new Date();
  const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  return c.reply(`📅 ${days[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`);
} });
reg({ name: 'الحياه', alias: ['uptime'], cat: 'الأساسية', desc: 'مدة تشغيل البوت', run: async (c) => {
  const up = Date.now() - (c.session.startedAt || Date.now());
  return c.reply(`⏳ البوت يعمل منذ: *${duration(up)}*`);
} });
reg({ name: 'الاصدار', alias: ['version'], cat: 'الأساسية', desc: 'إصدار البوت والمكتبات', run: async (c) => c.reply(
  `📦 *الإصدار*\n│ البوت: 1.0.0\n│ Baileys: 7.0.0-rc14\n│ Node: ${process.version}\n│ الأوامر: ${count()}`
) });
reg({ name: 'الجلسة', alias: ['session'], cat: 'الأساسية', desc: 'معلومات الجلسة الحالية', run: async (c) => c.reply(sessionInfo(c)) });
reg({ name: 'الرقم', alias: ['myphone'], cat: 'الأساسية', desc: 'الرقم المربوط', run: async (c) => c.reply(`📱 +${prettyPhone(c.session.jid || c.session.phone)}`) });
reg({ name: 'اسمي', alias: ['me'], cat: 'الأساسية', desc: 'اسمك في واتساب', run: async (c) => c.reply(`👤 ${c.pushName || 'بدون اسم'}`) });
reg({ name: 'معرفي', alias: ['id'], cat: 'الأساسية', desc: 'المعرف الكامل (JID)', run: async (c) => c.reply(`${B}${c.sender}${B}`) });
reg({ name: 'معرف-الدردشة', alias: ['chatid'], cat: 'الأساسية', desc: 'معرف المحادثة الحالية', run: async (c) => c.reply(`${B}${c.chat}${B}`) });
reg({ name: 'الخصوصية', alias: ['privacy'], cat: 'الأساسية', desc: 'قراءة إعدادات الخصوصية', run: async (c) => {
  try {
    const p = await c.sock.fetchPrivacySettings(true);
    const map = { all: 'الجميع', contacts: 'جهات الاتصال', contact_blacklist: 'جهات محددة', none: 'لا أحد', match_last_seen: 'مطابق آخر ظهور' };
    return c.reply('🔐 *الخصوصية*\n' + Object.entries(p).slice(0, 14).map(([k, v]) => `│ ${k}: ${typeof v === 'object' ? JSON.stringify(v) : (map[v] || v)}`).join('\n'));
  } catch (e) { return c.reply(`⚠️ تعذر القراءة: ${e.message}`); }
} });
reg({ name: 'البطارية', alias: ['battery'], cat: 'الأساسية', desc: 'استهلاك الذاكرة الحالي', run: async (c) => {
  const m = process.memoryUsage();
  return c.reply(`🔋 RSS: ${(m.rss / 1048576).toFixed(1)} MB\n🧠 Heap: ${(m.heapUsed / 1048576).toFixed(1)} MB\n⏱️ Uptime: ${Math.floor(process.uptime())}s`);
} });
reg({ name: 'الاحصائيات', alias: ['stats'], cat: 'الأساسية', desc: 'إحصائيات استخدامك للبوت', run: async (c) => c.reply(
  `📊 *إحصائيات*\n│ الحالات: ${c.session.stats?.statusSeen || 0}\n│ التفاعلات: ${c.session.stats?.reacts || 0}\n│ الردود: ${c.session.stats?.replies || 0}\n│ الأوامر: ${c.session.stats?.cmds || 0}`
) });
reg({ name: 'الاجهزه', alias: ['devices'], cat: 'الأساسية', desc: 'الأجهزة المرتبطة بالحساب', run: async (c) => {
  try {
    const d = await c.sock.getDevices?.();
    if (!Array.isArray(d) || !d.length) return c.reply('لا توجد بيانات أجهزة متاحة.');
    return c.reply('📱 *الأجهزة*\n' + d.map((x, i) => `│ ${i + 1}) ${x.name || x.id || 'جهاز'} - ${x.platform || ''}`).join('\n'));
  } catch { return c.reply('⚠️ الحصول على الأجهزة غير مدعوم في هذه النسخة.'); }
} });
reg({ name: 'المتصدرين', alias: ['top'], cat: 'الأساسية', desc: 'أكثر الأوامر استخداماً', run: async (c) => {
  const top = Object.entries(c.session.usage || {}).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (!top.length) return c.reply('لا يوجد سجل استخدام بعد.');
  return c.reply('🏆 *الأكثر استخداماً*\n' + top.map(([k, v], i) => `│ ${i + 1}. ${k} — ${v}`).join('\n'));
} });
reg({ name: 'الفئات', cat: 'الأساسية', desc: 'عدد الأوامر لكل فئة', run: async (c) => c.reply(
  '🗂️ *الفئات*\n' + CATS.map((x) => `│ ${x.name}: ${x.commands.length}`).join('\n') + `\n╰ الإجمالي: ${count()}`
) });
reg({ name: 'ابحث', alias: ['search'], cat: 'الأساسية', desc: 'البحث عن أمر', usage: `${P()}ابحث كلمة`, run: async (c) => {
  const q = c.text.trim();
  if (!q) return c.reply(`✳️ مثال: ${P()}ابحث ملصق`);
  const hits = [];
  for (const cat of CATS) for (const n of cat.commands) if (n.includes(q)) hits.push(`${P()}${n} — ${cat.name}`);
  return c.reply(hits.length ? `🔎 نتائج *${q}*:\n${hits.slice(0, 40).join('\n')}` : '❌ لا نتائج.');
} });
reg({ name: 'الاوامر-المطور', alias: ['dev'], cat: 'الأساسية', desc: 'أوامر المطور المتاحة من واتساب', owner: true, run: async (c) => c.reply('👑 أوامر المطور تُدار من التليجرام عبر /dev') });
reg({ name: 'حظر-قائمة', alias: ['blocklist'], cat: 'الأساسية', desc: 'قائمة المحظورين', run: async (c) => {
  try {
    const b = await c.sock.fetchBlocklist();
    return c.reply(b && b.length ? '🚫 *المحظورون*\n' + b.map((x) => `│ ${prettyPhone(x)}`).join('\n') : '✅ لا يوجد محظورون.');
  } catch (e) { return c.reply(`⚠️ ${e.message}`); }
} });
reg({ name: 'جهات-الاتصال', alias: ['contacts'], cat: 'الأساسية', desc: 'عدد جهات الاتصال', run: async (c) => {
  const n = Object.keys(c.sock.store?.contacts || {}).length;
  return c.reply(`📇 جهات الاتصال المحمّلة: *${n}*`);
} });
reg({ name: 'الدردشات', alias: ['chats'], cat: 'الأساسية', desc: 'عدد الدردشات المحمّلة', run: async (c) => {
  const n = Object.keys(c.sock.store?.chats || {}).length;
  return c.reply(`💬 الدردشات: *${n}*`);
} });
reg({ name: 'ارسل-لي', alias: ['note'], cat: 'الأساسية', desc: 'حفظ ملاحظة خاصة بالجلسة', run: async (c) => {
  if (!c.text) return c.reply(`✳️ ${P()}ارسل-لي نص الملاحظة`);
  c.session.note = c.text.slice(0, 1000);
  c.session.dirty = true;
  return c.reply('📝 تم حفظ الملاحظة.');
} });
reg({ name: 'ملاحظتي', alias: ['mynote'], cat: 'الأساسية', desc: 'عرض الملاحظة المحفوظة', run: async (c) => c.reply(c.session.note ? `📝 ${c.session.note}` : 'لا توجد ملاحظة محفوظة.') });
reg({ name: 'امسح-ملاحظتي', cat: 'الأساسية', desc: 'حذف الملاحظة', run: async (c) => { c.session.note = ''; c.session.dirty = true; return c.reply('🗑️ تم الحذف.'); } });
reg({ name: 'تذكير', alias: ['remind'], cat: 'الأساسية', desc: 'تذكير بعدد دقائق', usage: `${P()}تذكير 10 نص`, run: async (c) => {
  const mins = Number(c.args[0]);
  const txt = c.args.slice(1).join(' ');
  if (!mins || !txt) return c.reply(`✳️ ${P()}تذكير 10 نص`);
  if (mins > 1440) return c.reply('⚠️ الحد الأقصى 1440 دقيقة.');
  setTimeout(() => { c.sock.sendMessage(c.chat, { text: `⏰ *تذكير*\n${txt}` }).catch(() => {}); }, mins * 60000).unref?.();
  return c.reply(`✅ سأذكّرك بعد ${mins} دقيقة.`);
} });
reg({ name: 'احسب', alias: ['calc'], cat: 'الأساسية', desc: 'آلة حاسبة آمنة', usage: `${P()}احسب 2*(3+4)`, run: async (c) => {
  const expr = c.text.replace(/[^0-9+\-*/().%\s]/g, '');
  if (!expr.trim()) return c.reply(`✳️ ${P()}احسب 2*(3+4)`);
  try {
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict";return (${expr})`)();
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('bad');
    return c.reply(`🧮 ${expr} = *${v}*`);
  } catch { return c.reply('❌ تعبير غير صالح.'); }
} });
reg({ name: 'عشوائي', alias: ['random'], cat: 'الأساسية', desc: 'رقم عشوائي بين حدين', run: async (c) => {
  const a = Number(c.args[0] ?? 1); const b = Number(c.args[1] ?? 100);
  const lo = Math.min(a, b); const hi = Math.max(a, b);
  return c.reply(`🎲 ${Math.floor(Math.random() * (hi - lo + 1)) + lo}`);
} });
reg({ name: 'قرار', cat: 'الأساسية', desc: 'قرار عشوائي', run: async (c) => {
  const opts = ['نعم', 'لا', 'ربما', 'لا أعلم', 'بالتأكيد', 'مستحيل'];
  return c.reply(`🤔 ${opts[Math.floor(Math.random() * opts.length)]}`);
} });
reg({ name: 'نرد', alias: ['dice'], cat: 'الأساسية', desc: 'رمي نرد', run: async (c) => c.reply(`🎲 ${1 + Math.floor(Math.random() * 6)}`) });
reg({ name: 'عملة', alias: ['coin'], cat: 'الأساسية', desc: 'رمي عملة', run: async (c) => c.reply(Math.random() > 0.5 ? '🪙 ملك' : '🪙 كتاب') });
reg({ name: 'صدفة', cat: 'الأساسية', desc: 'اختيار عشوائي من قائمة', usage: `${P()}صدفة أ ب ج`, run: async (c) => {
  const items = c.text.split(/[,،\n]/).map((s) => s.trim()).filter(Boolean);
  if (items.length < 2) return c.reply(`✳️ ${P()}صدفة تفاح، برتقال، موز`);
  return c.reply(`✨ ${items[Math.floor(Math.random() * items.length)]}`);
} });

/* ------------------------------------------------------------------ */
/* 2) الحالات - 22                                                    */
/* ------------------------------------------------------------------ */
reg({ name: 'الحالات', alias: ['حالات'], owner: true, cat: 'الحالات', desc: 'قائمة تفاعلية لإعدادات الحالات على الرقم المربوط', usage: '.حالات / !حالات نص الحمدلله', run: async (c) => (await import('./wa_status-settings.js')).statusCommand(c) });
reg({ name: 'تفاعل', cat: 'الحالات', desc: 'تفعيل/تعطيل التفاعل التلقائي مع الحالات', usage: `${P()}تفاعل on|off`, run: async (c) => {
  const v = (c.text || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`✳️ ${P()}تفاعل on`);
  c.session.autoReact = v === 'on';
  c.session.features ||= {}; c.session.features.status_auto_react = v === 'on';
  c.session.dirty = true;
  return c.reply(`❤️ التفاعل التلقائي: *${v === 'on' ? 'مفعل' : 'معطل'}*`);
} });
reg({ name: 'مشاهدة', cat: 'الحالات', desc: 'المشاهدة التلقائية للحالات', usage: `${P()}مشاهده on|off`, alias: ['مشاهده'], run: async (c) => {
  const v = (c.text || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`✳️ ${P()}مشاهده on`);
  c.session.autoView = v === 'on';
  c.session.features ||= {}; c.session.features.status_auto_view = v === 'on';
  c.session.dirty = true;
  return c.reply(`👁️ المشاهدة التلقائية: *${v === 'on' ? 'مفعلة' : 'معطلة'}*`);
} });
reg({ name: 'رد-تلقائي', alias: ['autoreply'], cat: 'الحالات', desc: 'الرد التلقائي على الحالات', usage: `${P()}رد-تلقائي on|off`, run: async (c) => {
  const v = (c.text || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`✳️ ${P()}رد-تلقائي on`);
  c.session.autoReply = v === 'on';
  c.session.features ||= {}; c.session.features.status_auto_reply = v === 'on';
  c.session.dirty = true;
  return c.reply(`💬 الرد التلقائي على الحالات: *${v === 'on' ? 'مفعل' : 'معطل'}*`);
} });
reg({ name: 'رد-الحاله', cat: 'الحالات', desc: 'تحديد نص الرد على الحالة', usage: `${P()}رد-الحاله ماشاء الله`, run: async (c) => {
  if (!c.text) return c.reply(`✳️ ${P()}رد-الحاله ماشاء الله`);
  c.session.replyText = c.text.slice(0, 300);
  c.session.dirty = true;
  return c.reply(`✅ نص الرد: ${c.session.replyText}`);
} });
reg({ name: 'ايموجي', alias: ['emoji'], cat: 'الحالات', desc: 'تغيير إيموجي التفاعل على الحالات (واحد أو أكثر حتى ١٠)', usage: `${P()}ايموجي ❤️ 🔥`, run: async (c) => {
  const { parseEmojiList } = await import('./utils_emojis.js');
  const e = (c.text || '').trim();
  if (!e) return c.reply(`🎨 إيموجي الحالات الحالي: ${c.session.emoji}\n✳️ ${P()}ايموجي ❤️ 🔥 (واحد أو أكثر حتى 10)`);
  const list = parseEmojiList(e, ['❤️']);
  if (!list.length) return c.reply('❌ لم أجد إيموجي صالحاً');
  delete c.session.statusReactionMode;
  c.session.emoji = list.join(' ');
  c.session.dirty = true;
  return c.reply(`✅ إيموجيات الحالات (${list.length}): ${c.session.emoji}\n🌀 النمط: ${c.session.emojiMode || 'joined'} — غيّره بـ ${P()}نمط-ايموجي`);
} });
reg({ name: 'نمط-ايموجي', alias: ['emoji-mode'], cat: 'الحالات', desc: 'نمط التفاعل: مجمع/تدوير/الأول', usage: `${P()}نمط-ايموجي joined|rotate|single`, run: async (c) => {
  const v = (c.text || '').toLowerCase();
  if (!['joined', 'rotate', 'single'].includes(v)) return c.reply(
    `🌀 النمط الحالي: ${c.session.emojiMode || 'joined'}\n\n` +
    `• joined = كل الإيموجيات معاً في تفاعل واحد\n` +
    `• rotate = تدوير بين الإيموجيات على الحالات المتتالية\n` +
    `• single = الإيموجي الأول فقط\n\n✳️ الاستخدام: ${P()}نمط-ايموجي joined|rotate|single`
  );
  delete c.session.statusReactionMode;
  c.session.emojiMode = v; c.session.dirty = true;
  return c.reply(`✅ نمط التفاعل: ${v}`);
} });
reg({ name: 'ايموجيات', cat: 'الحالات', desc: 'كل إيموجيات التفاعل المتاحة', run: async (c) => c.reply(
  '❤️ 🧡 💛 💚 💙 💜 🤍 🤎 🔥 🎉 👏 👍 😍 😂 😮 😢 🙏 💯 ⭐ 🌹 ☕ 🍀 ⚡\n' + `✳️ اختر ثم: ${P()}ايموجي ❤️`
) });
reg({ name: 'حالاتي', cat: 'الحالات', desc: 'عدد الحالات التي تفاعلت معها الجلسة', run: async (c) => c.reply(`📸 الحالات المرصودة: *${c.session.stats?.statusSeen || 0}*`) });
reg({ name: 'تفاعلاتي', cat: 'الحالات', desc: 'عدد التفاعلات المرسلة', run: async (c) => c.reply(`❤️ التفاعلات: *${c.session.stats?.reacts || 0}*\n💬 الردود: ${c.session.stats?.replies || 0}`) });
reg({ name: 'ارسل-حاله', alias: ['ارسال_حالتي', 'ارسال-حالتي', 'ارسل_حالتي', 'ارسل-حاله-صوره', 'ارسل_حاله_صوره', 'ارسل-حاله-فيديو', 'ارسل_حاله_فيديو'], cat: 'الحالات', desc: 'نشر حالة نص أو صورة أو فيديو فوراً', usage: `${P()}ارسال_حالتي نص الحالة — أو أرفق/رد على صورة أو فيديو`, run: async (c) => {
  try {
    const media = await getQuotedMedia(c);
    const rt = rtOf(c);
    if (!media && !String(c.text || '').trim()) {
      if (!rt) return c.reply('⚠️ الجلسة غير متصلة؛ أعد ربط الرقم.');
      const { beginPublish } = await import('./wa_status-center.js');
      await beginPublish(rt, c.chat);
      return null;
    }
    if (!rt) throw new Error('الجلسة غير متصلة؛ أعد ربط الرقم.');
    if (media && !['image', 'video'].includes(media.kind)) throw new Error('المدعوم في الحالة: نص أو صورة أو فيديو فقط.');
    if (media?.kind === 'video') await c.reply('⏳ وصل الفيديو. جارٍ تجهيزه ورفعه كحالة؛ قد يستغرق ذلك حسب حجمه وسرعة السيرفر. لا تعِد إرساله حتى يصلك التأكيد.');
    let input;
    if (media) {
      const inner = { ...media.inner };
      const field = media.kind === 'image' ? 'imageMessage' : media.kind === 'video' ? 'videoMessage' : 'documentMessage';
      const caption = String(c.text || '').trim() || (media.source === c.quoted ? media.node.caption || '' : '');
      inner[field] = { ...media.node, caption };
      input = { ...media.source, message: inner };
    } else {
      input = { ...(c.message || {}), message: { conversation: String(c.text).trim() } };
    }
    const { publishStatus } = await import('./wa_status-center.js');
    const posted = await publishStatus(rt, input);
    if (!posted?.key?.id) throw new Error('لم يؤكد واتساب نشر الحالة؛ تحقق من التطبيق قبل إعادة المحاولة.');
    const typeLabel = media?.kind === 'image' ? 'الصورة' : media?.kind === 'video' ? 'الفيديو' : 'الحالة النصية';
    return c.reply(`✅ أكد واتساب نشر ${typeLabel} على رقمك المربوط، وأُضيفت إلى قائمة حالاتك. يشمل الجمهور جهات الاتصال المتاحة والمراسلين المباشرين المعروفين لهذا الرقم.\n⚠️ ظهور الحالة أو مشاهدتها غير مضمون: إعدادات الخصوصية وكون الطرف الآخر قد حفظ رقمك يحددهما واتساب؛ لا يمكن إجبار أحد على المشاهدة.\n🗂️ للحذف استخدم ${P()}حذف-حالتي`);
  } catch (e) { return c.reply(`⚠️ فشل نشر الحالة: ${e.message}`); }
} });
reg({ name: 'حذف-حالتي', alias: ['حذف_حالتي', 'حذف-حالاتي'], cat: 'الحالات', desc: 'قائمة تفاعلية بكل حالاتك لحذف أي واحدة منها فعلياً', usage: `${P()}حذف-حالتي`, run: async (c) => {
  const rt = rtOf(c);
  if (!rt) return c.reply('⚠️ الجلسة غير متصلة؛ أعد ربط الرقم.');
  // ★ لم يعد الحذف «آخر حالة» فقط: تُعرض كل حالاتك المحفوظة في قائمة تفاعلية،
  //   ولا تُطبع رسالة نجاح إلا بعد تأكيد واتساب لعملية الحذف نفسه.
  const { showMyStatuses } = await import('./wa_status-own.js');
  await showMyStatuses(rt, c.chat);
  return null;
} });
reg({ name: 'التفعيل_الحقيقي', alias: ['التفعيل-الحقيقي', 'تفعيل_حقيقي', 'تفعيل-حقيقي', 'التفعيل_حقيقي', 'real'], cat: 'الحالات', desc: 'تفعيل/إيقاف التفاعل الحقيقي على الحالات (مشاهدة ← إيموجي ← القلب الأخضر 💚)', usage: `${P()}التفعيل_الحقيقي تشغيل | ايقاف`, run: async (c) => {
  const rt = rtOf(c);
  if (!rt) return c.reply('⚠️ الجلسة غير متصلة؛ أعد ربط الرقم.');
  const { realInteractionText, setRealInteraction, realInteractionEnabled } = await import('./wa_status-own.js');
  const v = (c.args[0] || '').trim();
  if (['تشغيل', 'تفعيل', 'on', '1'].includes(v)) setRealInteraction(c.session, true);
  else if (['ايقاف', 'إيقاف', 'تعطيل', 'off', '0'].includes(v)) setRealInteraction(c.session, false);
  else if (v) return c.reply(`✳️ الاستخدام: ${P()}التفعيل_الحقيقي تشغيل | ايقاف`);
  else setRealInteraction(c.session, !realInteractionEnabled(c.session));
  c.session.dirty = true;
  return c.reply(realInteractionText(c.session));
} });
reg({ name: 'جهات-الحاله', cat: 'الحالات', desc: 'عدد من ستُرسل لهم الحالة', run: async (c) => c.reply(`📤 سيتم النشر إلى: *${(await contactsList(c)).length}* جهة اتصال.`) });
/* ═══════════ ★ v8.1 — مفتاح التفاعل التلقائي على كل الحالات (بدون رد) ═══════════
   كان `.تفاعل-يدوي` يتطلب عمل «رد» على الحالة في كل مرة، وهو غير عملي.
   الآن الأمر صار مفتاحاً دائماً: يُشغّل/يوقف التفاعل التلقائي على كل حالة جديدة
   ترفعها أي جهة اتصال على رقمك المربوط، ويُحفظ الاختيار في قاعدة البيانات
   (features.status_manual_auto_react) فيبقى بعد إعادة التشغيل.
   الاسم القديم `.تفعيل-يدوي` يعمل كاسم بديل (alias) لنفس الأمر. */
export const MANUAL_AUTO_KEY = 'status_manual_auto_react';
const manualAutoOn = (rec) => !!(rec?.features?.[MANUAL_AUTO_KEY]);

function manualAutoText(rec) {
  const on = manualAutoOn(rec);
  const emojis = parseEmojiList(rec.emoji, ['❤️']).join(' ') || '❤️';
  const n = rec.stats?.reacts || 0;
  return (
    `*╮━━━〔 ⚡ التفاعل التلقائي على الحالات 〕━━━╭*\n\n` +
    `*‏⚙️ الحالة:* ${on ? 'مفعّل ✅' : 'متوقف ⛔'}\n` +
    `*‏🎯 الوضع:* ${on ? 'تلقائي — كل حالة جديدة تُشاهد ويُتفاعل عليها فوراً' : 'لا تفاعل تلقائي'}\n` +
    `*‏✨ الإيموجي:* ${emojis}\n` +
    `*‏👁️ المشاهدة:* ${on ? 'تلقائية ✅' : 'تتبع إعداد .حالات'}\n` +
    `*‏📊 تفاعلات ناجحة:* ${n}\n\n` +
    `*‏⚡ السرعة:* مشاهدة + تفاعل تلقائي فوري على النص والصورة والفيديو والصوت (أقل من ثانية).\n` +
    `*‏🔢 المشمول:* كل حالة جديدة ترفعها أي جهة اتصال على رقمك المربوط — بلا حاجة للرد.\n\n` +
    `*‏📌 للتحكم:*\n` +
    `‏   ${P()}التفاعل-لكل-الحالات تشغيل\n` +
    `‏   ${P()}التفاعل-لكل-الحالات ايقاف\n` +
    `‏   ${P()}التفاعل-لكل-الحالات (بدون كلمة = تبديل + تفاعل فوري على كل غير المتفاعل)\n\n` +
    `*‏ℹ️ لا حاجة للرد على الحالة بعد الآن — يكفي أن يكون الأمر مفعّلاً.*\n\n` +
    `*╯━━━━━━━━━━━━━━━━╰*`
  );
}

reg({ name: 'التفاعل-لكل-الحالات', alias: ['التفاعل_لكل_الحالات', 'تفاعل-لكل-الحالات', 'تفاعل_لكل_الحالات', 'تفاعل-يدوي', 'تفاعل_يدوي', 'تفاعل-تلقائي', 'تفاعل_تلقائي', 'تفعيل-يدوي', 'تفعيل_يدوي'], cat: 'الحالات', desc: 'تشغيل/إيقاف التفاعل على كل الحالات + تفاعل فوري على كل المخزون غير المتفاعل', usage: `${P()}التفاعل-لكل-الحالات تشغيل | ايقاف`, run: async (c) => {
  const s = c.session;
  const chat = String(c.chat || '');
  /* ★ v8.4: الأمر يعمل فقط في محادثة الرقم المربوط نفسها (المحادثة الذاتية) —
     لا يعمل داخل مجموعة أو قناة أو محادثة جهة أخرى. */
  if (chat.endsWith('@g.us') || chat.endsWith('@newsletter')) {
    return c.reply(`✳️ أرسل الأمر في محادثة الرقم المربوط نفسها: ${P()}التفاعل-لكل-الحالات`);
  }
  const selfPhone = String(c.session?.phone || String(c.sock?.user?.id || '').split('@')[0].replace(/:.+$/, '') || '').replace(/\D/g, '');
  const chatPhone = String(chat || '').split('@')[0].replace(/\D/g, '');
  if (!selfPhone || !chatPhone || chatPhone !== selfPhone) {
    return c.reply(`✳️ هذا الأمر يعمل فقط داخل محادثة الرقم المربوط مع نفسه — افتح محادثتك الخاصة (Message yourself) وأرسل: ${P()}التفاعل-لكل-الحالات تشغيل`);
  }
  const v = String(c.args?.[0] || '').trim();
  const before = manualAutoOn(s);
  let on;
  if (['تشغيل', 'تفعيل', 'on', '1', 'شغل'].includes(v)) on = true;
  else if (['ايقاف', 'إيقاف', 'تعطيل', 'off', '0', 'اوقف', 'أوقف'].includes(v)) on = false;
  else if (v) return c.reply(`✳️ الاستخدام: ${P()}التفاعل-لكل-الحالات تشغيل | ايقاف`);

  if (on === undefined) on = !before;   // تبديل

  s.features ||= {};
  s.features[MANUAL_AUTO_KEY] = on;

  if (on) {
    /* تفعيل كل ما يلزم كي تنجح المشاهدة والتفاعل بلا خطوة إضافية من المستخدم */
    s.features.status_system_enabled = true;
    s.features.status_auto_react = true;
    s.features.status_auto_view = true;
    s.features.status_react_text = true;
    s.features.status_react_image = true;
    s.features.status_react_video = true;
    s.features.status_react_audio = true;
    s.autoReact = true; s.autoView = true;
    /* ★ v8.2: تصفير خنق التفاعل فوراً كي تُعالج الحالة القادمة بلا أي انتظار */
    try { const rr = rtOf(c); if (rr) { rr.lastReact = 0; rr.autoReactedIds = new Set(); } } catch { /* معزول */ }
    /* إيموجي واحد فقط يعطي أعلى نسبة قبول من خادم واتساب، والقائمة المجمّعة
       تُرفض أحياناً كاملة — لذلك نُثبّت إيموجياً واحداً عند التفعيل. */
    const list = parseEmojiList(s.emoji, ['❤️']);
    s.emoji = list[0] || '❤️';
    if (s.statusReactionMode === 'text' && !String(s.statusReactionText || '').trim()) s.statusReactionMode = 'single';
    s.manualAutoSince = Date.now();
  }

  /* إن أرسل الأمر كـ «رد» على حالة، يُتفاعل معها فوراً أيضاً (سلوك توافقي) */
  if (on && c.quoted?.key?.remoteJid === 'status@broadcast') {
    try {
      const { sendStatusReaction } = await import('./wa_status-reactions.js');
      const emojis = parseEmojiList(s.emoji, ['❤️']);
      await sendStatusReaction(c.sock, c.quoted, emojis.slice(0, 1).join('') || '❤️', { extraRecipients: await contactsList(c) });
    } catch { /* معزول — التفعيل نفسه نجح */ }
  }

  /* ★ v8.4: عند التفعيل يتفاعل فوراً على كل الحالات المخزّنة التي لم يُتفاعل عليها بعد،
     مع تتبّع دائم لمعرّفات الحالات المتفاعلة (يُحفظ في قاعدة البيانات فلا يتكرر أبداً) */
  let backlogDone = 0, backlogSkip = 0, backlogFail = 0;
  if (on) {
    try {
      const rt = rtOf(c);
      if (rt?.statusInbox?.size) {
        s.reactedStatusIds = Array.isArray(s.reactedStatusIds) ? s.reactedStatusIds : [];
        const reactedSet = new Set(s.reactedStatusIds);
        const entries = [...rt.statusInbox.values()]
          .filter((e) => !e.isOwn && e.message?.key?.id)
          .sort((a, b) => b.at - a.at)
          .slice(0, 120);
        const { sendStatusReaction: reactOne } = await import('./wa_status-reactions.js');
        const emojiOne = parseEmojiList(s.emoji, ['❤️'])[0] || '❤️';
        const recipients = await contactsList(c).catch(() => []);
        for (const e of entries) {
          const mid = e.message.key.id;
          if (reactedSet.has(mid)) { backlogSkip++; continue; }
          try {
            const res = await reactOne(c.sock, e.message, emojiOne, { extraRecipients: recipients });
            if (res?.ok) {
              backlogDone++;
              reactedSet.add(mid);
              s.reactedStatusIds.push(mid);
              s.stats ||= {};
              s.stats.reacts = (s.stats.reacts || 0) + 1;
            } else backlogFail++;
          } catch { backlogFail++; }
          await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 500)));
        }
        if (s.reactedStatusIds.length > 2000) s.reactedStatusIds = s.reactedStatusIds.slice(-1200);
      }
    } catch { /* معزول — التفعيل نفسه نجح */ }
  }

  s.dirty = true;
  try { db.save(0); } catch { /* يُحفظ في الدورة التالية */ }
  const backlogNote = on
    ? `\n\n*‏🚀 التنفيذ الفوري:* تفاعل على *${backlogDone}* حالة غير متفاعلة من المخزن`
      + (backlogSkip ? ` — تجاهل *${backlogSkip}* مُتفاعل عليها سابقاً` : '')
      + (backlogFail ? ` — فشل *${backlogFail}*` : '')
    : '';
  return c.reply(manualAutoText(s) + backlogNote + (before !== on ? `\n\n*‏🔄 تم ${on ? 'التشغيل ✅' : 'الإيقاف ⛔'} الآن.*` : ''));
} });
reg({ name: 'الايموجي-الافتراضي', cat: 'الحالات', desc: 'عرض الإيموجي الافتراضي للبوت', run: async (c) => c.reply(`🎨 الافتراضي: ❤️ — الحالي: ${c.session.emoji}`) });
reg({ name: 'اعادة-ضبط-الحالات', cat: 'الحالات', desc: 'إرجاع إعدادات الحالات للافتراضي', run: async (c) => {
  c.session.emoji = '❤️'; c.session.autoReact = false; c.session.autoView = true; c.session.autoReply = false;
  c.session.features ||= {};
  Object.assign(c.session.features, { status_auto_react: false, status_auto_view: true, status_auto_reply: false });
  c.session.dirty = true;
  return c.reply('♻️ تم إرجاع إعدادات الحالات للافتراضي.');
} });
reg({ name: 'سبب-التفاعل', cat: 'الحالات', desc: 'شرح التفاعل وحدوده', run: async (c) => c.reply(
  'ℹ️ يرسل البوت reactionMessage للحالة، ويمكنه إرسال رد نصي مقتبس. لا يضمن ذلك ميزة الإعجاب الأصلية ولا لون الواجهة؛ العرض يحدده تطبيق واتساب.'
) });
reg({ name: 'تقرير-الحالات', cat: 'الحالات', desc: 'تقرير مختصر عن نشاط الحالات', run: async (c) => c.reply(
  `📊 *تقرير الحالات*\n│ مرصودة: ${c.session.stats?.statusSeen || 0}\n│ تفاعلات: ${c.session.stats?.reacts || 0}\n│ ردود: ${c.session.stats?.replies || 0}\n│ الإيموجي: ${c.session.emoji}\n╰ آخر حالة: ${c.session.lastStatusAt ? fmtDate(c.session.lastStatusAt) : '—'}`
) });
reg({ name: 'امنع-الحاله', cat: 'الحالات', desc: 'استثناء رقم من التفاعل', usage: `${P()}امنع-الحاله 9665xxxxxxx`, run: async (c) => {
  const n = (c.args[0] || '').replace(/\D/g, '');
  if (!n) return c.reply(`✳️ ${P()}امنع-الحاله 9665xxxxxxx`);
  c.session.statusBlock = Array.from(new Set([...(c.session.statusBlock || []), n]));
  c.session.dirty = true;
  return c.reply(`🚫 تم استثناء ${n} من التفاعل على الحالات.`);
} });
reg({ name: 'اسمح-الحاله', cat: 'الحالات', desc: 'إلغاء استثناء رقم', usage: `${P()}اسمح-الحاله 9665xxxxxxx`, run: async (c) => {
  const n = (c.args[0] || '').replace(/\D/g, '');
  c.session.statusBlock = (c.session.statusBlock || []).filter((x) => x !== n);
  c.session.dirty = true;
  return c.reply(`✅ تم السماح لـ ${n}.`);
} });
reg({ name: 'المستثنون', cat: 'الحالات', desc: 'الأرقام المستثناة من التفاعل', run: async (c) => c.reply((c.session.statusBlock || []).length ? '🚫 ' + c.session.statusBlock.join('\n🚫 ') : 'لا يوجد استثناءات.') });

/* ------------------------------------------------------------------ */
/* 3) التحكم بالرقم / الجلسة - 20                                     */
/* ------------------------------------------------------------------ */
reg({ name: 'حالتي-الرقم', alias: ['mystatus'], cat: 'الرقم', desc: 'حالة اتصال الرقم', run: async (c) => c.reply(sessionInfo(c)) });
reg({ name: 'افصل', alias: ['logout'], cat: 'الرقم', desc: 'فصل الجلسة نهائياً (يتطلب تأكيد)', usage: `${P()}افصل تأكيد`, run: async (c) => {
  if ((c.args[0] || '') !== 'تأكيد') return c.reply(`⚠️ أرسل: ${P()}افصل تأكيد — سيتم حذف الجلسة نهائياً.`);
  await c.manager.disconnect(c.session.id, { remove: true });
  return c.reply('👋 تم فصل الجلسة وحذفها.');
} });
reg({ name: 'اعادة-اتصال', alias: ['reconnect'], cat: 'الرقم', desc: 'إعادة تشغيل الاتصال', run: async (c) => {
  c.manager.reconnect(c.session.id);
  return c.reply('🔄 جارٍ إعادة الاتصال...');
} });
reg({ name: 'حالة-الاتصال', alias: ['conn'], cat: 'الرقم', desc: 'تفاصيل الاتصال التقني', run: async (c) => c.reply(
  `🛰️ *الاتصال*\n│ الحالة: ${c.session.status}\n│ WS: ${c.sock.ws?.readyState === 1 ? 'مفتوح' : 'مغلق/جاري'}\n│ محاولات إعادة الاتصال: ${c.session.retries || 0}\n│ منذ: ${duration(Date.now() - (c.session.startedAt || Date.now()))}`
) });
reg({ name: 'نسخة-واتساب', alias: ['waversion'], cat: 'الرقم', desc: 'إصدار واتساب المستخدم', run: async (c) => c.reply(`📱 ${String(c.session.waVersion || 'غير معروف') || 'غير معروف'}`) });
reg({ name: 'اسم-الجلسة', cat: 'الرقم', desc: 'تسمية الجلسة', usage: `${P()}اسم-الجلسة اسم`, run: async (c) => {
  if (!c.text) return c.reply(`✳️ ${P()}اسم-الجلسة اسم`);
  c.session.name = c.text.slice(0, 60);
  c.session.dirty = true;
  return c.reply(`✅ اسم الجلسة: ${c.session.name}`);
} });
reg({ name: 'البادئة', alias: ['prefix'], cat: 'الرقم', desc: 'تغيير بادئة الأوامر', usage: `${P()}البادئة !`, run: async (c) => {
  const v = (c.text || '').trim();
  if (!v || v.length > 3) return c.reply(`✳️ ${P()}البادئة ! (حرف واحد إلى 3)`);
  c.session.prefix = v;
  c.session.dirty = true;
  return c.reply(`✅ البادئة الآن: ${v}`);
} });
reg({ name: 'ايقاف-الاوامر', cat: 'الرقم', desc: 'تعطيل استجابة الأوامر مؤقتاً', run: async (c) => { c.session.paused = true; c.session.dirty = true; return c.reply('⏸️ تم إيقاف الأوامر. للاستئناف: ' + P() + 'تشغيل'); } });
reg({ name: 'تشغيل', alias: ['resume'], cat: 'الرقم', desc: 'استئناف الأوامر', run: async (c) => { c.session.paused = false; c.session.dirty = true; return c.reply('▶️ تم استئناف الأوامر.'); } });
reg({ name: 'وضع-الهدوء', cat: 'الرقم', desc: 'إخفاء ردود البوت (أوامر فقط)', run: async (c) => { c.session.quiet = !c.session.quiet; c.session.dirty = true; return c.reply(`🔇 وضع الهدوء: ${c.session.quiet ? 'مفعل' : 'معطل'}`); } });
reg({ name: 'اسم-العرض', cat: 'الرقم', desc: 'تغيير اسم العرض في واتساب', usage: `${P()}اسم-العرض الاسم`, run: async (c) => {
  if (!c.text) return c.reply(`✳️ ${P()}اسم-العرض الاسم`);
  await c.sock.updateProfileName(c.text.slice(0, 25));
  return c.reply('✅ تم تحديث الاسم.');
} });
reg({ name: 'الحاله-النصيه', alias: ['bio'], cat: 'الرقم', desc: 'تغيير النبذة (About)', usage: `${P()}الحاله-النصيه نص`, run: async (c) => {
  if (!c.text) return c.reply(`✳️ ${P()}الحاله-النصيه نص`);
  await c.sock.updateProfileStatus(c.text.slice(0, 139));
  return c.reply('✅ تم تحديث النبذة.');
} });
reg({ name: 'صورتي', cat: 'الرقم', desc: 'جلب صورة بروفايل رقم', usage: `${P()}صورتي` , run: async (c) => {
  try {
    const url = await c.sock.profilePictureUrl(c.session.jid, 'image');
    return c.sock.sendMessage(c.chat, { image: { url }, caption: '🖼️ صورة البروفايل' });
  } catch { return c.reply('⚠️ لا توجد صورة أو غير متاحة للخصوصية.'); }
} });
reg({ name: 'غير-صورتي', cat: 'الرقم', desc: 'حذف صورة البروفايل', run: async (c) => { await c.sock.removeProfilePicture(c.session.jid); return c.reply('✅ تم حذف الصورة.'); } });
reg({ name: 'وضع-الاختفاء', cat: 'الرقم', desc: 'الرسائل المؤقتة', usage: `${P()}وضع-الاختفاء 86400|0`, run: async (c) => {
  const v = Number(c.args[0] || 0);
  await c.sock.sendMessage(c.chat, { disappearingMessagesInChat: v });
  return c.reply(`✅ وضع الاختفاء: ${v ? duration(v * 1000) : 'معطل'}`);
} });
reg({ name: 'ارشفة', cat: 'الرقم', desc: 'أرشفة/إلغاء أرشفة الدردشة', run: async (c) => {
  const chat = c.sock.store?.chats?.[c.chat];
  await c.sock.chatModify({ archive: !chat?.archived, lastMessages: [] }, c.chat);
  return c.reply('🗂️ تم التبديل.');
} });
reg({ name: 'كتم', alias: ['mute'], cat: 'الرقم', desc: 'كتم الدردشة', run: async (c) => {
  await c.sock.chatModify({ mute: Date.now() + 86400000, lastMessages: [] }, c.chat);
  return c.reply('🔕 تم الكتم 24 ساعة.');
} });
reg({ name: 'فك-الكتم', alias: ['unmute'], cat: 'الرقم', desc: 'إلغاء كتم الدردشة', run: async (c) => {
  await c.sock.chatModify({ mute: null, lastMessages: [] }, c.chat);
  return c.reply('🔔 تم إلغاء الكتم.');
} });
reg({ name: 'مسح-الدردشة', cat: 'الرقم', desc: 'مسح رسائل الدردشة', run: async (c) => {
  await c.sock.chatModify({ clear: true, lastMessages: [] }, c.chat);
  return c.reply('🧹 تم المسح.');
} });
reg({ name: 'الارشيف', cat: 'الرقم', desc: 'قائمة الدردشات المؤرشفة', run: async (c) => {
  const all = Object.values(c.sock.store?.chats || {}).filter((x) => x.archived);
  return c.reply(all.length ? '🗂️ ' + all.map((x) => x.id).join('\n🗂️ ') : 'لا يوجد أرشيف.');
} });

/* ------------------------------------------------------------------ */
/* media helpers used above                                            */
/* ------------------------------------------------------------------ */
export async function contactsList(c) {
  const rt = rtOf(c);
  if (rt) return statusAudience(rt);
  const ids = new Set();
  for (const [id, contact] of Object.entries(c.sock.store?.contacts || {})) {
    for (const value of [id, contact?.id, contact?.jid, contact?.phoneNumber, contact?.pn]) {
      const normalized = String(value || '').replace(/:\d+(?=@)/, '');
      if (/^[1-9]\d{6,14}@s\.whatsapp\.net$/.test(normalized)) ids.add(normalized);
    }
  }
  return [...ids].filter((jid) => jid !== (c.session.jid || `${c.session.phone}@s.whatsapp.net`));
}

export async function getQuotedMedia(c, kind) {
  const candidates = [c.message, c.quoted].filter(Boolean);
  for (const candidate of candidates) {
    const inner = unwrap(candidate.message);
    const media = mediaNode(inner);
    const node = media?.node;
    if (!node) continue;
    const detected = media.kind;
    if (!detected || (kind && detected !== kind)) continue;
    return { source: candidate, inner, node, mime: node.mimetype, kind: detected };
  }
  return null;
}

export { num, esc };
