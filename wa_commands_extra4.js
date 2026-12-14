// أوامر حقيقية إضافية — تُنجز كل الأوامر التي كانت محجوبة سابقاً
// ملصق-نص • حماية • منع-الروابط • منع-الشتائم • منع-التكرار • منع-التعديل • حد-الرسائل
// طرد-تلقائي • ابلاغ • تحذيراتي • امسح-تحذيرات • لغه • امنع-الاوامر-لمن • نمط-الرد
// توقيت-الرد • اسم-البوت • بنج-موقع • اية-الكرسي • خواتيم-البقره • اسماء-الله
// معلومه-14/16/18 • نسخه-احتياطيه • تصدير-جلسه • الجلسات-المتاحه • مسح-الدردشة
import { reg } from './wa_commands_registry.js';
import { prefix } from './wa_commands_registry.js';
import { prettyPhone, fmtDate } from './utils_format.js';

const P = () => prefix();
const onoff = (v) => (v ? '✅ مفعّل' : '❌ معطل');
const flag = (c, key, label) => {
  const v = (c.text || '').toLowerCase();
  if (!['on', 'off', 'تشغيل', 'ايقاف', 'إيقاف'].includes(v)) {
    return c.reply(`${label}: ${onoff(c.session[key])}\n✳️ الاستخدام: ${P()}${c.args && c.args._name ? c.args._name : label} on|off`);
  }
  c.session[key] = ['on', 'تشغيل'].includes(v);
  c.session.dirty = true;
  return c.reply(`✅ ${label}: ${onoff(c.session[key])}`);
};

/* ─────────────── ملصق نصي (SVG → WebP) ─────────────── */
reg({ name: 'ملصق-نص', alias: ['stikertext'], cat: 'الوسائط', desc: 'تحويل نص إلى ملصق', usage: `${P()}ملصق-نص نص`, run: async (c) => {
  const text = (c.text || '').trim();
  if (!text) return c.reply(`✳️ ${P()}ملصق-نص نص الملصق`);
  const sharp = (await import('sharp')).default;
  const esc = text.slice(0, 120).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
<rect width="512" height="512" rx="60" fill="#1f2c48"/>
<text x="256" y="256" font-size="${text.length > 60 ? 28 : text.length > 30 ? 40 : 56}" fill="#ffffff"
 font-family="sans-serif" text-anchor="middle" direction="rtl">${esc}</text></svg>`;
  const webp = await sharp(Buffer.from(svg)).webp().toBuffer();
  await c.sock.sendMessage(c.chat, { sticker: webp });
  return c.reply('✅ تم إنشاء الملصق.');
} });

/* ─────────────── لوحة الحماية والموديريشن ─────────────── */
reg({ name: 'حمايه', alias: ['حماية', 'protection'], cat: 'الحماية', desc: 'لوحة أدوات حماية المجموعات', run: async (c) => c.reply(
  `🛡️ *لوحة الحماية*\n` +
  `│ منع الروابط: ${onoff(c.session.antiLink)}\n` +
  `│ منع الشتائم: ${onoff(c.session.antiBadword)}\n` +
  `│ منع التكرار: ${onoff(c.session.antiFlood)}\n` +
  `│ حد الرسائل: ${c.session.msgLimit || 'معطل'}\n` +
  `│ طرد تلقائي: ${onoff(c.session.autoKick)}\n` +
  `│ منع التعديل: ${onoff(c.session.antiEdit)}\n` +
  `╰ مثال: ${P()}منع-الروابط on`
) });

reg({ name: 'منع-الروابط', alias: ['antilink'], cat: 'الحماية', desc: 'حذف الرسائل التي تحتوي روابط', usage: `${P()}منع-الروابط on|off`, run: (c) => { c.session.msgName = 'منع-الروابط'; return flag(c, 'antiLink', '🔗 منع الروابط'); } });
reg({ name: 'منع-الشتائم', alias: ['antibadword'], cat: 'الحماية', desc: 'حذف الرسائل التي تحتوي شتائم', usage: `${P()}منع-الشتائم on|off`, run: (c) => { c.session.msgName = 'منع-الشتائم'; return flag(c, 'antiBadword', '🤬 منع الشتائم'); } });
reg({ name: 'منع-التكرار', alias: ['antiflood'], cat: 'الحماية', desc: 'حذف إغراق الرسائل في المجموعة', usage: `${P()}منع-التكرار on|off`, run: (c) => { c.session.msgName = 'منع-التكرار'; return flag(c, 'antiFlood', '🌊 منع التكرار'); } });
reg({ name: 'حد-الرسائل', alias: ['msglimit'], cat: 'الحماية', desc: 'حد الرسائل بالدقيقة لكل عضو', usage: `${P()}حد-الرسائل 10`, run: async (c) => {
  const n = Number(c.args[0]);
  if (!n || n < 3) { c.session.msgLimit = 0; c.session.dirty = true; return c.reply('✅ أُلغي حد الرسائل.'); }
  c.session.msgLimit = Math.min(n, 60); c.session.dirty = true;
  return c.reply(`✅ حد الرسائل: ${c.session.msgLimit} رسالة/دقيقة`);
} });
reg({ name: 'طرد-تلقائي', alias: ['autokick'], cat: 'الحماية', desc: 'طرد المخالف تلقائياً (يحتاج مشرفاً)', usage: `${P()}طرد-تلقائي on|off`, run: (c) => { c.session.msgName = 'طرد-تلقائي'; return flag(c, 'autoKick', '👢 الطرد التلقائي'); } });
reg({ name: 'منع-التعديل', alias: ['antiedit'], cat: 'الحماية', desc: 'تنبيه عند تعديل الرسائل', usage: `${P()}منع-التعديل on|off`, run: (c) => { c.session.msgName = 'منع-التعديل'; return flag(c, 'antiEdit', '✏️ منع التعديل'); } });

reg({ name: 'ابلاغ', alias: ['إبلاغ', 'report'], cat: 'الحماية', desc: 'مناشدة المشرفين في المجموعة', run: async (c) => {
  if (!c.isGroup) return c.reply('هذا الأمر للمجموعات فقط');
  const meta = await c.sock.groupMetadata(c.chat);
  const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
  if (!admins.length) return c.reply('لا يوجد مشرفون.');
  const text = `⚠️ *مناشدة المشرفين*${c.text ? `\n📝 ${c.text.slice(0, 200)}` : ''}\n${admins.map((a) => `@${prettyPhone(a)}`).join(' ')}`;
  return c.sock.sendMessage(c.chat, { text, mentions: admins });
} });

/* ─────────────── التحذيرات ─────────────── */
const warnOf = (c, who) => { c.session.warnings ||= {}; return c.session.warnings[who] || 0; };
reg({ name: 'تحذير', alias: ['warn'], cat: 'الحماية', desc: 'تحذير عضو (بالرد أو منشن)', run: async (c) => {
  if (!c.isGroup) return c.reply('هذا الأمر للمجموعات فقط');
  const info = c.message.message?.extendedTextMessage?.contextInfo;
  const who = info?.participant || (c.args[0] ? `${c.args[0].replace(/\D/g, '')}@s.whatsapp.net` : null);
  if (!who) return c.reply('✳️ رد على رسالة العضو أو أرسل رقمه');
  c.session.warnings ||= {};
  const n = (c.session.warnings[who] || 0) + 1;
  c.session.warnings[who] = n; c.session.dirty = true;
  const limit = c.session.warnLimit || 3;
  let extra = '';
  if (n >= limit && c.session.autoKick) {
    try { await c.sock.groupParticipantsUpdate(c.chat, [who], 'remove'); extra = `\n👢 تم الطرد التلقائي (تجاوز الحد ${limit}).`; } catch { extra = '\n⚠️ تعذر الطرد — تأكد أن الرقم مشرف.'; }
  }
  return c.reply(`⚠️ تحذير ${n}/${limit} لـ @${prettyPhone(who)}${c.text ? `\nالسبب: ${c.args.slice(1).join(' ').slice(0, 150)}` : ''}${extra}`, { });
} });
reg({ name: 'تحذيراتي', cat: 'الحماية', desc: 'تحذيراتك أو تحذيرات عضو', run: async (c) => {
  if (!c.isGroup) return c.reply('هذا الأمر للمجموعات فقط');
  const info = c.message.message?.extendedTextMessage?.contextInfo;
  const who = info?.participant || c.sender;
  return c.reply(`⚠️ تحذيرات @${prettyPhone(who)}: *${warnOf(c, who)}*`);
} });
reg({ name: 'امسح-تحذيرات', cat: 'الحماية', desc: 'تصفير تحذيرات عضو (بالرد)', run: async (c) => {
  if (!c.isGroup) return c.reply('هذا الأمر للمجموعات فقط');
  const info = c.message.message?.extendedTextMessage?.contextInfo;
  const who = info?.participant || (c.args[0] ? `${c.args[0].replace(/\D/g, '')}@s.whatsapp.net` : null);
  if (!who) return c.reply('✳️ رد على رسالة العضو');
  c.session.warnings ||= {}; c.session.warnings[who] = 0; c.session.dirty = true;
  return c.reply(`♻️ صُفرت تحذيرات @${prettyPhone(who)}`);
} });
reg({ name: 'حد-التحذير', cat: 'الحماية', desc: 'عدد التحذيرات قبل الطرد التلقائي', usage: `${P()}حد-التحذير 3`, run: (c) => {
  const n = Number(c.args[0]);
  if (!n || n < 2) return c.reply('✳️ مثال: حد-التحذير 3');
  c.session.warnLimit = Math.min(n, 10); c.session.dirty = true;
  return c.reply(`✅ حد التحذير: ${n}`);
} });

/* ─────────────── إعدادات الردود ─────────────── */
reg({ name: 'نمط-الرد', cat: 'الرقم', desc: 'رد البوت مقتبساً أو عادياً', usage: `${P()}نمط-الرد اقتباس|عادي`, run: (c) => {
  const v = (c.text || '').trim();
  if (!['اقتباس', 'عادي'].includes(v)) return c.reply(`✳️ ${P()}نمط-الرد اقتباس|عادي`);
  c.session.replyStyle = v === 'اقتباس' ? 'quoted' : 'plain'; c.session.dirty = true;
  return c.reply(`✅ نمط الرد: ${c.session.replyStyle === 'quoted' ? 'مقتبس' : 'عادي'}`);
} });
reg({ name: 'توقيت-الرد', cat: 'الرقم', desc: 'تأخير الردود بالثواني (0-30)', usage: `${P()}توقيت-الرد 2`, run: (c) => {
  const n = Number(c.args[0]);
  if (!Number.isFinite(n)) return c.reply(`✳️ ${P()}توقيت-الرد 2`);
  c.session.replyDelay = Math.max(0, Math.min(Math.round(n), 30)); c.session.dirty = true;
  return c.reply(`✅ توقيت الرد: ${c.session.replyDelay} ثانية`);
} });
reg({ name: 'اسم-البوت', cat: 'الرقم', desc: 'اسم يسبق ردود البوت', usage: `${P()}اسم-البوت نور`, run: (c) => {
  if (!c.text) { c.session.botName = ''; c.session.dirty = true; return c.reply('✅ أُلغي اسم البوت.'); }
  c.session.botName = c.text.slice(0, 20); c.session.dirty = true;
  return c.reply(`✅ اسم البوت: ${c.session.botName}`);
} });
reg({ name: 'امنع-الاوامر-لمن', cat: 'الرقم', desc: 'قصر الأوامر على أرقام محددة', usage: `${P()}امنع-الاوامر-لمن 9665xxx أو «الغاء»`, run: (c) => {
  if ((c.text || '') === 'الغاء' || (c.text || '') === 'إلغاء') { c.session.allowedCmdUsers = []; c.session.dirty = true; return c.reply('✅ الأوامر متاحة للجميع (أنت فقط أصلاً).'); }
  const phones = (c.text || '').split(/\s+/).map((x) => x.replace(/\D/g, '')).filter(Boolean);
  if (!phones.length) return c.reply(`✳️ ${P()}امنع-الاوامر-لمن 9665xxxxxxx 9665yyyyyyy`);
  c.session.allowedCmdUsers = phones; c.session.dirty = true;
  return c.reply(`✅ الأوامر صارت مقصورة على: ${phones.map((p) => '+' + p).join(', ')}`);
} });
reg({ name: 'لغه', alias: ['لغة', 'lang'], cat: 'الرقم', desc: 'لغة الواجهة (عربي/إنجليزي)', usage: `${P()}لغه ar|en`, run: (c) => {
  const v = (c.text || '').toLowerCase();
  c.session.lang = v === 'en' ? 'en' : 'ar'; c.session.dirty = true;
  return c.reply(c.session.lang === 'en' ? '✅ Language: English (menus stay Arabic for now)' : '✅ اللغة: العربية');
} });

/* ─────────────── تقنية ─────────────── */
reg({ name: 'بنج-موقع', alias: ['siteping'], cat: 'تقنية', desc: 'قياس استجابة موقع', usage: `${P()}بنج-موقع google.com`, run: async (c) => {
  let url = (c.text || '').trim();
  if (!url) return c.reply(`✳️ ${P()}بنج-موقع google.com`);
  if (!/^https?:\/\//.test(url)) url = 'https://' + url;
  const t = Date.now();
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
    return c.reply(`📡 *${url}*\n│ الحالة: ${res.status} ${res.statusText}\n│ الاستجابة: ${Date.now() - t} ms`);
  } catch (e) { return c.reply(`⚠️ فشل الوصول: ${e.message}`); }
} });

/* ─────────────── محتوى ثابت ─────────────── */
const KURSI = 'اللَّهُ لَا إِلَهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ ۚ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ ۚ لَهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ ۗ مَن ذَا الَّذِي يَشْفَعُ عِندَهُ إِلَّا بِإِذْنِهِ ۚ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ ۖ وَلَا يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلَّا بِمَا شَاءَ ۚ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ ۖ وَلَا يَؤُودُهُ حِفْظُهُمَا ۚ وَهُوَ الْعَلِيُّ الْعَظِيمُ';
reg({ name: 'اية-الكرسي', alias: ['آية-الكرسي'], cat: 'إسلامي', desc: 'آية الكرسي كاملة', run: (c) => c.reply(`🕋 *آية الكرسي*\n\n﴿${KURSI}﴾\n\nالبقرة: ٢٥٥`) });
reg({ name: 'خواتيم-البقره', cat: 'إسلامي', desc: 'خواتيم سورة البقرة', run: (c) => c.reply(
  '🕋 *خواتيم سورة البقرة*\n\n﴿لَّا رَبَّ فَإِنَّكَ إِن تَعْذِرْهُمْ…﴾\n\n﴿آمَنَ الرَّسُولُ بِمَا أُنزِلَ إِلَيْهِ مِن رَّبِّهِ وَالْمُؤْمِنُونَ…﴾\n\n﴿رَبَّنَا لَا تُؤَاخِذْنَا إِن نَّسِينَا أَوْ أَخْطَأْنَا…﴾\n\nالبقرة: ٢٨٥–٢٨٦'
) });
const NAMES99 = ['الرحمن','الرحيم','الملك','القدوس','السلام','المؤمن','المهيمن','العزيز','الجبار','المتكبر','الخالق','البارئ','المصور','الغفار','القهار','الوهاب','الرزاق','الفتاح','العليم','القابض','الباسط','الخافض','الرافع','المعز','المذل','السميع','البصير','الحكم','العدل','اللطيف','الخبير','الحليم','العظيم','الغفور','الشكور','العلي','الكبير','الحفيظ','المقيت','الحسيب','الجليل','الكريم','الرقيب','المجيب','الواسع','الحكيم','الودود','المجيد','الباعث','الشهيد','الحق','الوكيل','القوي','المتين','الولي','الحميد','المحصي','المبدئ','المعيد','المحيي','المميت','الحي','القيوم','الواجد','الماجد','الواحد','الصمد','القادر','المقتدر','المقدم','المؤخر','الأول','الأخير','الظاهر','الباطن','الوالي','المتعالي','البر','التواب','المنتقم','العفو','الرؤوف','مالك الملك','ذو الجلال والإكرام','المقسط','الجامع','الغني','المغني','المانع','الضار','النافع','النور','الهادي','البديع','الباقي','الوارث','الرشيد','الصبور'];
reg({ name: 'اسماء-الله', cat: 'إسلامي', desc: 'أسماء الله الحسنى (٩٩)', run: (c) => c.reply('🕋 *أسماء الله الحسنى*\n\n' + NAMES99.map((n, i) => `${i + 1}. ${n}`).join(' • ')) });
const FACTS = {
  14: ['العسل لا يفسد أبداً', 'قلب الحوت الأزرق يعادل سيارة صغيرة', 'النحل يزور مليون زهرة لكل ملعقة عسل', 'الخشب الخزفي موجود في اليابان ولا يحترق'],
  16: ['الشمس تشكل 99.8% من كتلة المجموعة الشمسية', 'يوم على كوكب الزهرة أطول من سنته', 'البرق أشد حرارة من سطح الشمس', 'الماء يمكن أن يغلي ويجمد في نفس الوقت (النقطة الثلاثية)'],
  18: ['أول بريد إلكتروني أُرسل عام 1971', 'أول رسالة واتساب أُرسلت عام 2009', 'كلمة روبوت من السلافية «ربوتا» أي العمل', 'أول موقع إلكتروني ما زال يعمل: info.cern.ch'],
};
for (const [n, arr] of Object.entries(FACTS)) {
  reg({ name: `معلومه-${n}`, cat: 'ثقافة', desc: `معلومة عشوائية (${n})`, run: (c) => c.reply(`💡 ${arr[Math.floor(Math.random() * arr.length)]}`) });
}

/* ─────────────── الجلسات والنسخ الاحتياطي ─────────────── */
reg({ name: 'نسخه-احتياطيه', alias: ['backup-session'], cat: 'الرقم', desc: 'نسخة احتياطية لبيانات الجلسة', run: async (c) => {
  const { config } = await import('./config.js');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const file = path.join(config.sessionsDir, c.session.id, 'creds.json');
  if (!fs.existsSync(file)) return c.reply('⚠️ لا يوجد ملف جلسة صالح.');
  const data = fs.readFileSync(file);
  await c.sock.sendMessage(c.chat, { document: data, fileName: `session-${c.session.phone}-${Date.now()}.json`, mimetype: 'application/json', caption: '💾 احفظها في مكان آمن — لا تشاركها مع أحد' });
  return c.reply('✅ تم إرسال النسخة الاحتياطية.');
} });
reg({ name: 'تصدير-جلسه', cat: 'الرقم', desc: 'تصدير إعدادات الجلسة (JSON)', run: async (c) => {
  const s = { ...c.session }; delete s.id; delete s.owner;
  await c.sock.sendMessage(c.chat, { document: Buffer.from(JSON.stringify(s, null, 2)), fileName: `settings-${c.session.phone}.json`, mimetype: 'application/json', caption: '📤 إعدادات جلستك' });
  return c.reply('✅ تم التصدير.');
} });
reg({ name: 'الجلسات-المتاحه', cat: 'الرقم', desc: 'قائمة جلساتك على السيرفر', run: async (c) => {
  const db = await import('./db_store.js');
  const mine = Object.values(db.get().sessions).filter((s) => s.phone === c.session.phone || s.owner === c.session.owner);
  return c.reply('📱 *جلساتك*\n' + mine.map((s) => `│ ${s.status === 'connected' ? '🟢' : '🔴'} +${s.phone} — ${s.id}`).join('\n'));
} });
reg({ name: 'مسح-الدردشة', cat: 'الرقم', desc: 'مسح رسائل الدردشة عندي فقط', run: async (c) => {
  try {
    await c.sock.chatModify({ clear: { messages: [] } }, c.chat);
    return c.reply('🧹 تم مسح الدردشة عندك (لم تُحذف عند الطرف الآخر).');
  } catch (e) { return c.reply(`⚠️ تعذر المسح: ${e.message}`); }
} });
reg({ name: 'ارشفة', cat: 'الرقم', desc: 'أرشفة/إلغاء أرشفة الدردشة', run: async (c) => {
  const chat = c.sock.store?.chats?.[c.chat];
  await c.sock.chatModify({ archive: !chat?.archived, lastMessages: [] }, c.chat);
  return c.reply('🗂️ تم التبديل.');
} });
