// verify-4.7.mjs — فحص ذاتي لمخزن المهام الدائم + كاش التنزيل
// التشغيل: node scripts/verify-4.7.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-verify-'));
process.env.DATA_DIR = tmp;

const jobs = await import('../src/db/jobs.js');
const cache = await import('../src/wa/dl-cache.js');

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); console.log(`${cond ? '✅' : '❌'} ${msg}`); };

/* ١) مهام التحميل */
jobs.putDownload('dl_1', { state: 'awaiting_quality', sid: 's1', chat: 'c@s.whatsapp.net', url: 'https://youtu.be/x', title: 't' });
jobs.putDownload('dl_2', { state: 'chosen', sid: 's1', chat: 'c@s.whatsapp.net', url: 'https://youtu.be/x', height: 720, formatId: '22' });
jobs.putDownload('dl_3', { state: 'done', sid: 's1', chat: 'c@s.whatsapp.net', url: 'https://youtu.be/y' });
await jobs.flush();
const file = path.join(tmp, 'jobs.json');
ok(fs.existsSync(file), 'jobs.json كُتب على القرص');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
ok(Object.keys(raw.download).length === 3, 'كل المهام محفوظة');
ok(raw.download.dl_2.state === 'chosen', 'حالة chosen محفوظة');
ok(jobs.downloadsOf('s1', ['chosen', 'downloading']).length === 1, 'استعلام المهام غير المكتملة يعمل');

/* ٢) الحالات */
jobs.queueStatus('s1', { id: 'st1', ts: Date.now(), participant: '1@s.whatsapp.net' });
jobs.queueStatus('s1', { id: 'st2', ts: Date.now() });
jobs.setStatusState('s1', 'st2', 'done');
await jobs.flush();
ok(jobs.pendingStatuses('s1').length === 1, 'حالة واحدة معلّقة فقط بعد تعليم الثانية done');

/* ٣) الأوامر */
jobs.queueCommand('s1', { id: 'm1', chat: 'c@s.whatsapp.net', text: '.تحميل', name: 'تحميل', args: [] });
jobs.setCommandState('s1', 'm1', 'done');
jobs.queueCommand('s1', { id: 'm2', chat: 'c@s.whatsapp.net', text: '.الحالة', name: 'الحالة', args: [] });
await jobs.flush();
ok(jobs.pendingCommands('s1').length === 1, 'أمر واحد معلّق ليُستأنف');

/* ٤) إعادة تحميل من القرص (محاكاة إعادة تشغيل السيرفر) */
const mod2 = await import(`../src/db/jobs.js?reload=${Date.now()}`);
ok(mod2.pendingStatuses('s1').length === 1 && mod2.pendingCommands('s1').length === 1, 'البيانات تُقرأ بعد إعادة التشغيل');

/* ٥) الكاش */
const src = path.join(tmp, 'sample.mp4');
fs.writeFileSync(src, Buffer.alloc(2048, 7));
const put = cache.cachePut('https://youtu.be/x', '720p', src, { ext: 'mp4', title: 't' });
ok(!!put && fs.existsSync(put.file), 'الكاش يحفظ الملف');
const hit = cache.cacheGet('https://youtu.be/x', '720p');
ok(hit && hit.size === 2048, 'الكاش يعيد نفس الملف');
ok(!cache.cacheGet('https://youtu.be/x', '1080p'), 'لا تصادم بين الجودات');

console.log(`\n${fail.length ? `❌ فشل ${fail.length} فحص` : '✅ كل الفحوص نجحت'}`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail.length ? 1 : 0);
