import { reg } from './wa_commands_registry.js';
import * as db from './db_store.js';
import { showQuran, sendQuran, surahNumber } from './wa_quran.js';
function runtime(c) { const rt = c.manager.get(c.session.id); if (!rt || rt.stopped) throw new Error('الجلسة غير متصلة'); return rt; }
reg({ name: 'قران', alias: ['قرآن', 'القران', 'القرآن', 'quran'], owner: true, cat: 'شخصي', desc: 'جميع سور القرآن بصوت فارس عباد مع قائمة تفاعلية', usage: '.قران / .قران 1 / .قران الفاتحة', run: (c) => c.text ? sendQuran(runtime(c), c.chat, surahNumber(c.text)) : showQuran(runtime(c), c.chat) });
for (const [name, value, aliases] of [['تفعيل_الحفظ', true, ['تشغيل_الحفظ']], ['ايقاف_الحفظ', false, ['إيقاف_الحفظ', 'تعطيل_الحفظ']]]) {
  reg({ name, alias: aliases, owner: true, cat: 'شخصي', desc: `${value ? 'تفعيل' : 'إيقاف'} الحفظ التلقائي لرسائل الخاص في محادثة الرقم المربوط`, run: async (c) => {
    c.session.autoSavePrivate = value; await db.flush({ strict: true });
    return c.reply(value ? '✅ فُعّل الحفظ التلقائي لهذا الرقم المربوط فقط. تُنسخ رسائل الخاص الجديدة مع الاسم والرقم الفعلي المتاح إلى محادثتك. يشمل العرض لمرة واحدة إذا وصل الوسيط وكان قابلاً للتنزيل (حد الوسيط 16 ميجابايت). لا يحفظ رسائل تاريخية أو وسائط غير متاحة، ولا يستخرج رقماً أخفاه واتساب. استخدمه بإذن أصحاب المحتوى. للإيقاف: .ايقاف_الحفظ' : '⛔ أُوقف الحفظ التلقائي لرسائل الخاص لهذا الرقم. إعدادات الحفظ الأخرى المستقلة لا تتغير.');
  } });
}
