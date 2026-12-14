// اختبار حقيقي لمنطق القفل الجديد — يشتغل بدون أي تبعيات
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locktest-'));
process.env.DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'info';
process.env.IGNORE_INSTANCE_LOCK = '';

const { config } = await import(path.join(here, '..', 'src/config.js'));
if (path.resolve(config.dataDir) !== path.resolve(dataDir)) {
  // config يحل المسار من ROOT — نُجبر القيمة عبر env قبل الاستيراد أعلاه
  console.log('dataDir resolved to', config.dataDir, '(expected', dataDir + ')');
}
const { acquireLock } = await import(path.join(here, '..', 'src/utils/process-lock.js'));

const lock = () => path.join(config.dataDir, '.instance.lock');
const results = [];
const check = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${extra ? ' :: ' + extra : ''}`);
};
const reset = () => { try { fs.rmSync(config.dataDir, { recursive: true, force: true }); } catch {} fs.mkdirSync(config.dataDir, { recursive: true }); };

// A) إقلاع نظيف
reset();
let rel = acquireLock();
check('A: إقلاع نظيف يحصل على القفل', fs.existsSync(lock()));
const bodyA = JSON.parse(fs.readFileSync(lock(), 'utf8'));
check('A: القفل يحمل pid وboot وstartTicks', bodyA.pid === process.pid && !!bodyA.boot && bodyA.startTicks != null, JSON.stringify(bodyA).slice(0, 140));
rel();
check('A: الإفراج يحذف الملف', !fs.existsSync(lock()));

// B) قفل ميت: pid غير موجود
reset();
fs.writeFileSync(lock(), JSON.stringify({ pid: 4194303, host: os.hostname(), at: Date.now() - 1000 }));
let err = null;
try { rel = acquireLock(); } catch (e) { err = e; }
check('B: قفل بـ PID ميت يُتجاوز والإقلاع ينجح (هذه كانت علّة التوقف)', !err, err?.message || '');
rel?.(); rel = null;

// C) قفل من إقلاع سابق للحاوية (boot_id مختلف) مع PID حيّ (pid 1)
reset();
fs.writeFileSync(lock(), JSON.stringify({ pid: 1, host: os.hostname(), boot: 'boot-قديم-مختلف', at: Date.now() - 5000 }));
err = null;
try { rel = acquireLock(); } catch (e) { err = e; }
check('C: قفل من إقلاع سابق (boot_id مختلف) يُتجاوز', !err, err?.message || '');
rel?.(); rel = null;

// D) PID أُعيد استخدامه لعملية ليست Node (pid 1 عادةً)
reset();
fs.writeFileSync(lock(), JSON.stringify({ pid: 1, host: os.hostname(), boot: JSON.parse(fs.existsSync(lock()) ? 'null' : 'null')?.boot || undefined, at: Date.now() - 5000 }));
let bid = ''; try { bid = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch {}
fs.writeFileSync(lock(), JSON.stringify({ pid: 1, host: os.hostname(), boot: bid, at: Date.now() - 5000 }));
err = null;
try { rel = acquireLock(); } catch (e) { err = e; }
check('D: PID مُعاد استخدامه لعملية غير Node يُتجاوز', !err, err?.message || '');
rel?.(); rel = null;

// E) نسخة حقيقية تعمل: عملية Node تنفّذ src/index.js
reset();
const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)', 'src/index.js'], { detached: true, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const p = (() => { try { const s = fs.readFileSync(`/proc/${child.pid}/stat`, 'utf8'); const a = s.slice(s.lastIndexOf(')') + 2).split(' '); return { startTicks: Number(a[19]) }; } catch { return null; } })();
fs.writeFileSync(lock(), JSON.stringify({ pid: child.pid, host: os.hostname(), boot: bid, startTicks: p?.startTicks ?? null, entry: path.join(here, '..', 'src/index.js'), at: Date.now() }));
err = null;
try { rel = acquireLock(); } catch (e) { err = e; }
check('E: نسخة تعمل فعلاً تُرفض برسالة واضحة (الحماية تبقى)', !!err && /نسخة أخرى/.test(err?.message || ''), err?.message?.slice(0, 90) || 'لم يُرفض!');
check('E: الرسالة تُخبر المستخدم بمسار القفل', new RegExp(config.dataDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(err?.message || ''));

// F) الحماية تبقى بعد تحويل PID إلى عملية أخرى (PID reuse) — نغيّر startTicks في القفل
fs.writeFileSync(lock(), JSON.stringify({ pid: child.pid, host: os.hostname(), boot: bid, startTicks: (p?.startTicks ?? 0) + 1, entry: path.join(here, '..', 'src/index.js'), at: Date.now() }));
err = null;
try { rel = acquireLock(); } catch (e) { err = e; }
check('F: PID أُعيد استخدامه (startTicks مختلف) يُتجاوز ولا يوقف البوت', !err, err?.message || '');
rel?.(); rel = null;
try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }

// G) الإفراج لا يحذف قفل نسخة أخرى
reset();
fs.writeFileSync(lock(), JSON.stringify({ pid: 1, host: os.hostname(), at: Date.now() }));
const relG = acquireLock();
fs.writeFileSync(lock(), JSON.stringify({ pid: process.pid + 1, host: os.hostname(), at: Date.now() }));
relG();
check('G: الإفراج لا يحذف قفلاً يملكه غيره', fs.existsSync(lock()));

const failed = results.filter((r) => !r.ok);
console.log(`\n== ${results.length - failed.length}/${results.length} PASS ==`);
fs.rmSync(config.dataDir, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
