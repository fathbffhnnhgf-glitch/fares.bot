import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { config, ROOT } from './config.js';

/**
 * قفل "نسخة واحدة لكل مجلد بيانات" — نسخة 2 (مقاومة لإعادة تشغيل الحاويات).
 *
 * سبب إعادة الكتابة: النسخة القديمة كانت تعتبر القفل صالحاً لمجرد نجاح
 * process.kill(pid, 0)، وهذا يتحقق أيضاً عندما يعاد استخدام نفس الرقم PID
 * من عملية أخرى (شائع جداً داخل KataBump / Pterodactyl / Docker لأن مساحة
 * الـ PID تبدأ من جديد بعد كل إعادة تشغيل). النتيجة: ملف .instance.lock قديم
 * يجعل البوت يرفض الإقلاع للأبد برسالة «توجد نسخة أخرى تعمل…» ثم exit(1)
 * فتتوقف اللوحة عن إعادة التشغيل التلقائي.
 *
 * الآن يتم التحقق الحقيقي من هوية العملية عبر /proc:
 *   - هل الـ PID موجود؟         → إن لا: قفل ميت.
 *   - هل الجهاز أُعيد تشغيله؟   → boot_id مختلف: قفل ميت.
 *   - هل وقت بدء العملية نفسه؟  → starttime مختلف: الـ PID أُعيد استخدامه.
 *   - هل سطر الأوامر هو Node + نفس ملف الدخول؟ → إن لا: ليس نسختنا.
 */

const LOCK_NAME = '.instance.lock';
const MAX_LOCK_AGE_MS = Number(process.env.LOCK_MAX_AGE_MS || 12 * 60 * 60 * 1000);
/** أقل عمر (بالمللي ثانية) يُعتبر بعده القفل غير القابل للتحقق «ميتاً» */
const LOCK_GRACE_MS = Number(process.env.LOCK_GRACE_MS || 15000);
const FORCE = String(process.env.IGNORE_INSTANCE_LOCK || '').toLowerCase() === '1'
  || String(process.env.IGNORE_INSTANCE_LOCK || '').toLowerCase() === 'true';

const ENTRY = path.resolve(process.argv[1] || path.join(ROOT, 'src', 'index.js'));

const lockFile = () => path.join(config.dataDir, LOCK_NAME);
const warn = (msg) => { try { process.stderr.write(`[lock] ${msg}\n`); } catch { /* ignore */ } };
const info = (msg) => { if (config.logLevel !== 'silent') { try { process.stdout.write(`[lock] ${msg}\n`); } catch { /* ignore */ } } };

function bootId() {
  try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { return ''; }
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}

function procInfo(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const startTicks = Number(after[19]); // الحقل 22 في /proc/pid/stat
    let cmd = '';
    try {
      cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ');
    } catch { /* العملية ليست لنا — نكتفي بالحالة */ }
    return { startTicks: Number.isFinite(startTicks) ? startTicks : null, cmd };
  } catch { return null; }
}

/** يعيد {state:'stale'|'active'|'unknown', why} */
function classify(old) {
  if (!old || !Number.isInteger(old.pid) || old.pid <= 0) return { state: 'stale', why: 'ملف قفل بلا pid صالح' };
  const bid = bootId();
  if (old.boot && bid && old.boot !== bid) return { state: 'stale', why: 'الحاوية/الجهاز أُعيد تشغيله بعد كتابة القفل' };
  if (!isAlive(old.pid)) return { state: 'stale', why: `العملية ${old.pid} لم تعد موجودة` };

  const p = procInfo(old.pid);
  if (!p) return { state: 'unknown', why: `تعذّرت قراءة معلومات العملية ${old.pid}` };
  if (old.startTicks && p.startTicks && old.startTicks !== p.startTicks) {
    return { state: 'stale', why: `الرقم ${old.pid} أُعيد استخدامه لعملية أخرى` };
  }
  if (p.cmd && !/\bnode(js)?\b/i.test(p.cmd)) {
    return { state: 'stale', why: `العملية ${old.pid} ليست Node (${p.cmd.slice(0, 60)})` };
  }
  const names = [path.basename(ENTRY), old.entry && path.basename(old.entry)].filter(Boolean);
  const ours = !!p.cmd && names.some((n) => p.cmd.includes(n));
  if (ours) return { state: 'active', why: `النسخة ${old.pid} تعمل فعلاً` };
  if (!p.cmd) return { state: 'unknown', why: `لا يمكن قراءة سطر أوامر العملية ${old.pid}` };
  return { state: 'stale', why: `العملية ${old.pid} عملية أخرى وليست هذا البوت` };
}

function ageOf(file) {
  try { return Date.now() - fs.statSync(file).mtimeMs; } catch { return 0; }
}

function readLock(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return { raw, parsed: parsed && typeof parsed === 'object' ? parsed : null };
  } catch { return { raw: '', parsed: null }; }
}

export function acquireLock() {
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const file = lockFile();

  const build = () => {
    const p = procInfo(process.pid);
    return {
      pid: process.pid,
      host: os.hostname(),
      boot: bootId(),
      startTicks: p?.startTicks ?? null,
      entry: ENTRY,
      at: Date.now(),
    };
  };
  let value = '';
  const write = () => {
    value = JSON.stringify(build());
    fs.writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
  };

  const release = () => {
    try {
      if (!value) return;
      if (fs.readFileSync(file, 'utf8') === value) fs.unlinkSync(file);
    } catch { /* ignore */ }
  };

  if (FORCE) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    warn('IGNORE_INSTANCE_LOCK=1 — تم تجاهل أي قفل سابق');
    write();
    return release;
  }

  try {
    write();
    return release;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }

  // يوجد قفل سابق: نتحقق من صحته
  const { parsed } = readLock(file);
  const verdict = classify(parsed);
  const age = ageOf(file);
  const sameHost = parsed?.host === os.hostname();

  if (verdict.state === 'active') {
    throw new Error(
      `توجد نسخة أخرى تعمل على مجلد الجلسات نفسه (pid ${parsed.pid}) — `
      + 'أوقفها أولاً أو استخدم IGNORE_INSTANCE_LOCK=1. '
      + `لحذف القفل يدوياً: rm -f "${file}"`,
    );
  }

  if (verdict.state === 'unknown') {
    const trusted = sameHost && age < MAX_LOCK_AGE_MS && age < Math.max(LOCK_GRACE_MS, 1000);
    if (trusted) {
      throw new Error(
        `القفل مملوك لعملية لا يمكن التحقق منها (pid ${parsed?.pid}, host ${parsed?.host || '?'}) — `
        + `إن كنت متأكداً أنها متوقفة: rm -f "${file}" ثم أعد التشغيل.`,
      );
    }
    warn(`قفل غير قابل للتحقق لكنه قديم (${Math.round(age / 1000)}s) — سيتم تجاوزه: ${verdict.why}`);
  } else {
    /* ★ v7.3: بلا رسالة مرئية — تجاوز القفل القديم هو المسار الطبيعي بعد كل إعادة
       تشغيل للحاوية (لوحات KataBump/Pterodactyl تعيد ترقيم PID بعد كل restart)،
       وكانت الرسالة تظهر عند كل إقلاع وتُفهم خطأً كخلل. يبقى التحذير المرئي
       لحالة «unknown» فقط لأنها الوحيدة التي تحتاج تدخلاً يدوياً. */
  }

  try { fs.unlinkSync(file); } catch (e) { warn(`تعذّر حذف القفل القديم: ${e.message}`); }

  try {
    write();
  } catch (e) {
    if (e.code === 'EEXIST') {
      throw new Error(`تعذّر الاستحواذ على القفل "${file}" — قد تكون نسخة أخرى أقلعت للتوّ. أعد المحاولة أو: rm -f "${file}"`);
    }
    throw new Error(`تعذّر كتابة ملف القفل "${file}": ${e.message} — تحقّق من صلاحيات مجلد البيانات (DATA_DIR)`);
  }

  info(`تم الاستحواذ على القفل: ${file}`);
  return release;
}

export default { acquireLock };
