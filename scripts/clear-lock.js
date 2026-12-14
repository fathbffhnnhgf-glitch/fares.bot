// حذف ملف القفل القديم بدون تشغيل البوت
// الاستخدام: npm run unlock   أو   node scripts/clear-lock.js
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';

const file = path.join(config.dataDir, '.instance.lock');
try {
  const raw = fs.readFileSync(file, 'utf8');
  fs.unlinkSync(file);
  process.stdout.write(`✔ تم حذف ملف القفل: ${file}\n  المحتوى السابق: ${raw}\n`);
} catch (e) {
  if (e.code === 'ENOENT') {
    process.stdout.write(`لا يوجد ملف قفل — لا شيء لفعله (${file})\n`);
  } else {
    process.stderr.write(`تعذّر حذف القفل: ${e.message}\n`);
    process.exit(1);
  }
}
