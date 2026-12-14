// تحقق آلي من كتالوج «١٠٠ أمر»: العدد، التكرار، وتوافق كل مفتاح مع كتالوج الميزات الحقيقي
import { C100, C100_GROUPS, C100_KEYS } from '../src/telegram/catalog100.js';

let fail = 0;
const bad = (m) => { console.error('❌ ' + m); fail++; };

if (C100_GROUPS.length !== 10) bad(`عدد الأقسام ${C100_GROUPS.length} ≠ 10`);
for (const g of C100_GROUPS) if (g.items.length !== 10) bad(`القسم ${g.key} فيه ${g.items.length} ≠ 10`);
if (C100.length !== 100) bad(`الإجمالي ${C100.length} ≠ 100`);

const ids = new Set();
const keys = new Set();
for (const c of C100) {
  if (ids.has(c.id)) bad(`معرف مكرر: ${c.id}`);
  ids.add(c.id);
  if (keys.has(c.key)) bad(`مفتاح مكرر: ${c.key}`);
  keys.add(c.key);
  if (!c.title || !c.desc) bad(`أمر ناقص الوصف: ${c.id}`);
}
if (ids.size !== 100) bad(`المعرفات الفريدة ${ids.size}`);

// توافق المفاتيح مع features.js (مصدر الحقيقة للتفعيل على الرقم)
const { ALL_FEATURES } = await import('../src/wa/features.js');
const known = new Set(ALL_FEATURES.map(([k]) => k));
const missing = C100_KEYS.filter((k) => !known.has(k));
if (missing.length) bad(`مفاتيح غير مسجّلة في features.js: ${missing.join(', ')}`);

// تأكيد أن مفاتيح الربط التلقائي موجودة
for (const k of ['link_auto_status', 'link_auto_status_keep', 'link_auto_channel', 'link_status_all_contacts']) {
  if (!known.has(k)) bad(`مفتاح الربط غير مسجّل: ${k}`);
}

console.log(fail ? `\nفشل التحقق: ${fail} مشكلة` : `✅ ١٠٠ أمر مطوّر — ${C100_GROUPS.length} أقسام × ١٠، كل المفاتيح (${known.size}) متوافقة مع كتالوج الميزات`);
process.exit(fail ? 1 : 0);
