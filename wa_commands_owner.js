import { reg } from './wa_commands_registry.js';
import { openMain, openCommand } from './wa_owner-menu.js';

function runtime(c) {
  const rt = c.manager.get(c.session.id);
  if (!rt || rt.stopped) throw new Error('الجلسة غير متصلة');
  return rt;
}
reg({ name: 'قائمه', alias: ['قائمة'], cat: 'قائمة فارس', owner: true, desc: 'القائمة الجديدة: خمسة أقسام مع اختيار رقمي', run: (c) => openMain(runtime(c), c.chat) });
for (const name of ['حماية', 'منع', 'خاص', 'اختفاء', 'صلاحية', 'ظهور', 'الشبح', 'أمر', 'لينك', 'مضاد', 'تحميل_حاله', 'ارسال_حاله', 'مشاهدات_حالتي']) {
  reg({ name, cat: 'قائمة فارس', owner: true, desc: `لوحة تحكم .${name}`, run: (c) => openCommand(runtime(c), c.chat, name) });
}
reg({ name: 'الغاء', alias: ['إلغاء', 'cancel'], cat: 'قائمة فارس', owner: true, desc: 'إلغاء الإدخال الحالي', run: (c) => { runtime(c).ownerFlows?.delete(c.chat); runtime(c).statusSettingsFlows?.delete(c.chat); return c.reply('✅ أُلغي الإدخال'); } });
