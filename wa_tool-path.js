// tool-path.js — حلّ مسار أدوات التحميل الحقيقية (yt-dlp / ffmpeg / ffprobe)
// ─────────────────────────────────────────────────────────────────────────────
// سبب الأخطاء الحقيقي الذي عالجه هذا الملف:
//   • `ionice: failed to execute yt-dlp: No such file or directory`
//     أي أن الاسم «yt-dlp» غير موجود في PATH الخاص بعملية الطفل. السبب الشائع:
//     تثبيت pip بـ --user يضع الملف في ~/.local/bin، وهذا المجلد غير مدرج في
//     PATH عندما تُشغَّل الخدمة من systemd/pm2/Docker.
//   • أحياناً لا يكون الملف التنفيذي موجوداً إطلاقاً، والحل هو تشغيل الوحدة
//     بالبايثون: `python3 -m yt_dlp`.
//   • خطأ «Requested format is not available» لا علاقة له بالمسارات، ويُعالجه
//     downloader.js بسلسلة صيغ احتياطية ومفتاح --no-check-formats.
// هذا الملف يبحث عن الملف التنفيذي في مسارات متعددة، ويُرجع **مساراً مطلقاً**
// حتى تعمل أدوات الأولوية (nice/ionice) بلا «No such file or directory».
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const X_OK = fs.constants?.X_OK ?? 1;
const cache = new Map();

/** هل الملف موجود وقابل للتنفيذ؟ */
export function isExecutable(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    fs.accessSync(p, X_OK);
    return true;
  } catch { return false; }
}

const ENV_KEYS = {
  'yt-dlp': ['YTDLP_BIN', 'YT_DLP_BIN'],
  ffmpeg: ['FFMPEG_BIN'],
  ffprobe: ['FFPROBE_BIN'],
};

/** مجلدات البحث: مجلدات النظام + PATH الحقيقي + ~/.local/bin (تثبيت pip) */
export function pathDirs() {
  let home = '/root';
  try { home = os.homedir() || home; } catch { /* تجاهل */ }
  const extra = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.local', 'share', 'yt-dlp', 'bin'),
    '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin',
    '/snap/bin', '/opt/homebrew/bin', '/opt/bin',
  ];
  const raw = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return [...new Set([...extra, ...raw])];
}

/** بيئة تشغيل مُصلَحة — تُمرَّر لكل عملية yt-dlp/ffmpeg */
export function envWithPath() {
  return { ...process.env, PATH: pathDirs().join(path.delimiter) };
}

/** كل المسارات المحتملة لأداة */
export function candidatesFor(bin) {
  const name = String(bin || '').trim();
  if (!name) return [];
  const out = [];
  for (const key of ENV_KEYS[name] || []) {
    const v = String(process.env[key] || '').trim();
    if (v) out.push(v);
  }
  if (name.includes('/') || name.includes('\\')) out.push(name);
  for (const d of pathDirs()) out.push(path.join(d, name));
  return [...new Set(out.filter(Boolean))];
}

/**
 * يحلّ الأداة إلى أمر قابل للتشغيل.
 * @returns {{cmd:string,args:string[],label:string,viaModule:boolean,missing?:boolean}|null}
 */
export function resolveToolSync(bin) {
  const name = String(bin || '').trim();
  if (!name) return null;
  const hit = cache.get(name);
  if (hit && (hit.viaModule || isExecutable(hit.cmd))) return hit;

  for (const c of candidatesFor(name)) {
    if (isExecutable(c)) {
      const resolved = { cmd: c, args: [], label: c, viaModule: false };
      cache.set(name, resolved);
      return resolved;
    }
  }

  /* بديل أخير لـ yt-dlp: تشغيله كوحدة بايثون */
  if (name === 'yt-dlp' || name === 'yt_dlp') {
    const py = [
      '/usr/bin/python3', '/usr/local/bin/python3', '/bin/python3',
      ...pathDirs().map((d) => path.join(d, 'python3')),
    ].find(isExecutable);
    if (py) {
      const r = { cmd: py, args: ['-m', 'yt_dlp'], label: `${py} -m yt_dlp`, viaModule: true };
      cache.set(name, r);
      return r;
    }
  }
  cache.delete(name);
  return { cmd: name, args: [], label: name, viaModule: false, missing: true };
}

/** المسار المطلق للأداة أو '' إن لم تُوجد */
export const resolveToolPath = (bin) => {
  const t = resolveToolSync(bin);
  return t && !t.viaModule && !t.missing ? t.cmd : '';
};

/** الأمر النهائي {cmd,args} جاهزاً لـ spawn */
export function commandFor(bin) {
  const t = resolveToolSync(bin);
  return { cmd: t?.cmd || String(bin || ''), args: t?.args || [], label: t?.label || String(bin || '') };
}

/** يُصفّر الكاش (بعد تثبيت/تحديث الأدوات من لوحة المطور) */
export function resetToolCache() { cache.clear(); }

/** رسالة عربية واحدة صحيحة بدل «فشل التحميل» عند غياب الأدوات */
export function missingToolMessage(bin = 'yt-dlp') {
  return (
    `⚠️ أداة التحميل (${bin}) غير موجودة على السيرفر.\n` +
    `💡 ثبّتها بالأوامر التالية ثم أعد المحاولة:\n` +
    `• python3 -m pip install --user --upgrade --break-system-packages "yt-dlp[default]==2026.10.26"\n` +
    `• sudo apt-get update && sudo apt-get install -y ffmpeg\n` +
    `• أو من التليجرام: /dlupdate (تحديث الأدوات)`
  );
}

/** فحص شامل سريع للأدوات — يعرضه /dlfix و/devstatus في اللوحة */
export function toolsReport() {
  const yt = resolveToolSync('yt-dlp');
  const ff = resolveToolSync('ffmpeg');
  return {
    ytdlp: yt && !yt.missing ? yt.label : '',
    ytdlpModule: !!yt?.viaModule,
    ytdlpPath: yt && !yt.missing && !yt.viaModule ? yt.cmd : '',
    ffmpeg: ff && !ff.missing ? ff.label : '',
    ffmpegPath: ff && !ff.missing ? ff.cmd : '',
    path: pathDirs().join(path.delimiter),
  };
}

export default {
  pathDirs, envWithPath, candidatesFor, isExecutable,
  resolveToolSync, resolveToolPath, commandFor, resetToolCache,
  missingToolMessage, toolsReport,
};
