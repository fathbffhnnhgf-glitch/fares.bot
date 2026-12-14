import { reg, get, addAliases } from './wa_commands_registry.js';
import * as db from './db_store.js';
import { openSettings } from './wa_settings-panel.js';
import { showReference, showCommandHelp } from './wa_command-reference.js';
import { selfJid } from './wa_status-center.js';
import { unwrap, textOf } from './wa_media.js';
import { beginSaveFlow } from './wa_save-flow.js';

function runtime(c) {
  const rt = c.manager.get(c.session.id);
  if (!rt || rt.stopped) throw new Error('الجلسة غير متصلة');
  return rt;
}
reg({ name: 'كل_الاوامر', alias: ['كل_الأوامر', 'كلالاوامر', 'الاوامر_الكاملة', 'كل', 'كلها', 'allcommands', 'cmds'], owner: true, cat: 'N-TECH', desc: 'عرض جميع الأوامر المسجلة ومرادفاتها بصفحات تفاعلية', usage: '.كل_الاوامر 1', run: (c) => showReference(runtime(c), c.chat, { page: Math.max(0, (Number(c.args[0]) || 1) - 1) }) });
reg({ name: 'دليل', alias: ['دليل_الاوامر', 'شرح_الاوامر', 'شرحالاوامر', 'guide', 'commandsguide'], owner: true, cat: 'N-TECH', desc: 'دليل حي للأوامر مع طريقة الاستخدام والصلاحيات والمرادفات العربية والإنجليزية', usage: '.دليل اسم_الأمر', run: (c) => c.text && !/^\d+$/.test(c.text) ? showCommandHelp(runtime(c), c.chat, c.text) : showReference(runtime(c), c.chat, { page: Math.max(0, (Number(c.text) || 1) - 1), guide: true }) });
reg({ name: 'الاعدادات', alias: ['اعدادات', 'إعدادات', 'الإعدادات', 'settings', 'panel'], owner: true, cat: 'N-TECH', desc: 'لوحة إعدادات N-TECH للرقم المربوط؛ رد بالأرقام لتطبيق التغييرات فوراً', run: (c) => openSettings(runtime(c), c.chat) });
reg({ name: 'نكته', alias: ['نكتة', 'joke', 'jokes'], cat: 'N-TECH', desc: 'إرسال نكتة عشوائية من المحتوى المحلي', run: (c) => get(`نكته-${1 + Math.floor(Math.random() * 20)}`).run(c) });
reg({ name: 'معرف', alias: ['هويتي', 'المعرف', 'من-انا', 'من_انا', 'whoami'], cat: 'N-TECH', desc: 'عرض رقم الجلسة المربوطة ومعرفها ومعرف الدردشة', run: (c) => c.reply(`🔎 الرقم المربوط: +${c.session.phone}\n🆔 معرف الرقم: ${selfJid(runtime(c))}\n💬 الدردشة: ${c.chat}`) });
reg({ name: 'خلفية', alias: ['خلفيه', 'خلفيته', 'صورته', 'بروفايل', 'pfp', 'pp'], owner: true, cat: 'N-TECH', desc: 'جلب صورة بروفايل الرقم المذكور أو صاحب الرسالة المقتبسة، حسب الخصوصية', usage: '.خلفية 967713913645', run: async (c) => {
  const phone = String(c.args[0] || '').replace(/\D/g, '');
  const jid = phone ? `${phone}@s.whatsapp.net` : c.quoted?.sender || selfJid(runtime(c));
  try {
    const url = await c.sock.profilePictureUrl(jid, 'image');
    await c.sock.sendMessage(c.chat, { image: { url }, caption: '📸 صورة البروفايل' }, { quoted: c.message });
  } catch { await c.reply('⚠️ الصورة غير متاحة أو تمنعها إعدادات الخصوصية'); }
} });
reg({ name: 'لقب', alias: ['مظهر', 'ملفت', 'badge', 'nickname'], owner: true, developer: true, hidden: true, cat: 'N-TECH', desc: 'تغيير اسم الحساب والنبذة (اختيارياً افصل بينهما بعلامة |)', usage: '..لقب الاسم | النبذة', run: async (c) => {
  const [name, bio] = c.text.split('|').map((x) => x.trim());
  if (!name || name.length > 25 || (bio && bio.length > 139)) return c.reply('✳️ ..لقب الاسم | النبذة — الاسم حتى 25 حرفاً والنبذة حتى 139');
  await c.sock.updateProfileName(name);
  if (bio) { try { await c.sock.updateProfileStatus(bio); } catch (e) { return c.reply(`⚠️ تغيّر الاسم، لكن فشلت النبذة: ${e.message}`); } }
  return c.reply('✅ تم تحديث الملف الشخصي');
} });
reg({ name: 'ارقام', alias: ['ارقام_البوت', 'ارقام_المتصلة', 'connectednumbers'], owner: true, developer: true, hidden: true, cat: 'N-TECH', desc: 'عرض أرقام واتساب المتصلة من هذا السيرفر (للمطور فقط)', run: (c) => {
  const connected = c.manager.all().filter((r) => r.status === 'connected');
  return c.reply(`📱 الأرقام المتصلة محلياً: ${connected.length}\n` + connected.map((r, i) => `${i + 1}. +${r.rec.phone}`).join('\n'));
} });
reg({ name: 'ايقاف', alias: ['إيقاف', 'ايقاف_بوت', 'ايقاف_البوت', 'حذف_جلسه', 'stopbot'], owner: true, developer: true, hidden: true, cat: 'N-TECH', desc: 'حذف جلسة هذا الرقم وتسجيل خروجه، بعد تأكيد صريح', usage: '..ايقاف تأكيد', run: async (c) => {
  if (c.text !== 'تأكيد') return c.reply('⚠️ سيخرج هذا الرقم من البوت وتُحذف جلسة الربط. للتأكيد أرسل ..ايقاف تأكيد');
  await c.reply('🛑 جارٍ تسجيل خروج هذا الرقم وحذف جلسته');
  await c.manager.disconnect(c.session.id, { remove: true });
} });
// Aliases are installed only for compatible, existing implementations. No dummy commands.
const ALIASES = {
  اختفاء: ['اختفاء_الرسائل', 'تلاشي', 'vanish', 'disappear'],
  الشبح: ['شبح', 'ghost'],
  أمر: ['امر', 'أمر_المجموعة', 'امر_المجموعة', 'groupmenu', 'groupcmd'],
  البادئة: ['بادئة', 'بادئه', 'setprefix'],
  انستقرام: ['insta'], تيكتوك: ['تيك', 'تيك_توك', 'tt'],
  'فيس بوك': ['فيسبوك', 'facebook'], يوتيوب: ['يوت', 'ytv'],
  موسيقى: ['اغنيه', 'أغنية', 'أغنيه', 'حمل', 'حمّل', 'song', 'play'],
  ترجم: ['trt'], خاص: ['خصوصية', 'وضع_البوت', 'private'],
  حالات: [], الحالات: ['حالات', 'الحالة', 'status', 'autostatus'],
  حماية: ['حمايه'], صلاحية: ['صلاحيات', 'الصلاحيات', 'صلاحيه', 'perm', 'perms'],
  ظهور: ['اتصال', 'متصل', 'الظهور', 'presence', 'online'],
  مضاد: ['مضاد_حذف_حالات', 'مضاد_حذف_الحالات', 'antistatus'],
  ملصق: ['ستكر', 'sticker', 's'], منع: ['منعالحذف', 'منع_الحذف', 'مانع_الحذف', 'مانعالحذف', 'antidelete'],
  لينك: ['رسائل_لينك', 'رسائللينك', 'linkstyle'],
  قائمه: ['القائمة', 'قائمة'], ping: ['قياس', 'سرعة', 'السرعة', 'p'],
};
for (const [name, aliases] of Object.entries(ALIASES)) if (get(name)) addAliases(name, aliases);
// Save: ينزّل الوسيط إلى ملف، يقرأ حجمه الحقيقي، ويعرض قائمة أحجام تفاعلية.
// الملفات الكبيرة تُرسل كمستند (بلا حد ١٦MB) إلى محادثة الرقم المربوط.
reg({ name: 'حفظ', alias: ['سيف', 'احفظ', 'save', 'sv'], owner: true, cat: 'N-TECH', desc: 'حفظ الوسيط المقتبس في محادثتي مع قائمة أحجام وجودات تفاعلية (بلا حد 16MB)', usage: '.حفظ (بالرد على صورة/فيديو/صوت/مستند)', run: async (c) => {
  if (!c.quoted) {
    const t = get('تحميل_حاله');
    if (t) return t.run(c);
    return c.reply('📥 ردّ على صورة أو فيديو أو صوت ثم أرسل .حفظ — ستظهر قائمة الأحجام والجودات.');
  }
  const rt = runtime(c);
  try {
    await beginSaveFlow(rt, c.chat, c.quoted, { contextMsg: c.message });
  } catch (e) {
    const inner = unwrap(c.quoted.message);
    const text = textOf(inner);
    /* ★ v10.2 — لا نستبدل الخطأ بنسخة نصية عندما يكون السبب غياب مفاتيح التنزيل،
       لأن الإرشاد الحقيقي (كيف تُحفظ الرسالة) هو المطلوب، لا مجرد نصها. */
    const keysIssue = /مفاتيح|عرض لمرة واحدة|directPath|url/i.test(String(e?.message || ''));
    if (text && !keysIssue) {
      const { senderInfo, headerBlock } = await import('./wa_media.js');
      const info = await senderInfo(rt, c.quoted, { pushName: c.quoted.pushName });
      const head = headerBlock({ icon: '📥', title: 'حفظ رسالة', info });
      await c.sock.sendMessage(selfJid(rt), { text: `${head}\n\n${text}` });
      return c.reply('✅ أُرسلت النسخة النصية إلى محادثة رقمك المربوط');
    }
    return c.reply(`⚠️ فشل الأمر *حفظ*:\n${e.message}`);
  }
} });
