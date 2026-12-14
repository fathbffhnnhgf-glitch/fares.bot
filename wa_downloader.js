// محرك التحميل الحديث — yt-dlp + مُحلّل مباشر لسناب شات
// ─────────────────────────────────────────────────────────────────────────────
// إصلاحات هذه النسخة:
// • سلّم جودات حقيقي (2160/1440/1080/720/480/360/240) مع نزول تلقائي عند تجاوز الحجم.
// • دمج صوت+فيديو بـ ffmpeg عند توفره، وبديل جاهز (progressive) عند غيابه.
// • سلسلة تجاوز فحص يوتيوب بلا كوكيز: مجموعات player_client متعددة تُجرَّب تلقائياً.
// • إصلاح خطأ النسخة السابقة: كان يمرّر --cookies إلى ملف غير موجود فيفشل كل تحميل.
// • مُحلّل سناب شات مباشر (Spotlight / Spotlight share / og:video) بلا كوكيز.
// • تنظيف الملفات المؤقتة عند كل فشل (لا تراكم على القرص).
import fs from 'node:fs';
import { resolveSnapPublic } from './wa_snapchat-public.js';
import { stripSnapWatermark } from './wa_snap-watermark.js';
import { normalizeVideo, isWhatsAppReady, probe } from './wa_video-normalize.js';
import { downloadToFile } from './wa_safe-download.js';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import logger from './utils_logger.js';
import { enqueue } from './wa_dl-guard.js';
import { YOUTUBE_CLIENT_SETS, poTokenArgs, classifyError } from './wa_yt-hardening.js';
import { resolveToolSync, commandFor, envWithPath, missingToolMessage, resetToolCache } from './wa_tool-path.js';

export const DL_DIR = path.join(config.dataDir, 'downloads');
/** كوكيز اختيارية فقط — التحميل يعمل بدونها. */
export const cookiesFile = () => process.env.YTDLP_COOKIES || path.join(config.dataDir, 'cookies.txt');
export const cookiesReady = () => { try { return fs.existsSync(cookiesFile()) && fs.statSync(cookiesFile()).size > 40; } catch { return false; } };
/** ★ المسار الحقيقي لأداة yt-dlp (ملف تنفيذي أو python3 -m yt_dlp) */
const BIN = () => process.env.YTDLP_BIN || 'yt-dlp';
export const ytdlpCmd = () => commandFor(BIN());
let startupInstallPromise = null;
let ytdlpOkCache = null;
export const MAX_TG_MB = Number(process.env.MAX_TG_MB || 49);
export const MAX_WA_MB = Number(process.env.MAX_WA_MB || 64);
export const YTDLP_TARGET_VERSION = '2026.10.26';
const DL_TIMEOUT_MS = Math.max(60_000, Math.min(3_600_000, Number(process.env.DL_TIMEOUT_MS) || 900_000));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const FFMPEG = () => process.env.FFMPEG_BIN || 'ffmpeg';

/* ═══════════ المنصات المدعومة ═══════════ */
export const PLATFORMS = [
  { id: 'youtube', label: '▶️ يوتيوب', key: 'dl_youtube', test: /(youtube\.com|youtu\.be|music\.youtube\.com|youtube-nocookie\.com)/i },
  { id: 'tiktok', label: '🎵 تيك توك', key: 'dl_tiktok', test: /(tiktok\.com|vt\.tiktok|vm\.tiktok)/i },
  { id: 'instagram', label: '📸 إنستغرام', key: 'dl_instagram', test: /(instagram\.com|instagr\.am)/i },
  { id: 'facebook', label: '👤 فيسبوك', key: 'dl_facebook', test: /(facebook\.com|fb\.watch|fb\.me)/i },
  { id: 'snapchat', label: '👻 سناب شات', key: 'dl_snapchat', test: /(snapchat\.com|snap\.com|snapchat\.app)/i },
  { id: 'twitter', label: '🐦 تويتر / X', key: 'dl_twitter', test: /(twitter\.com|(?:^|[\/.])x\.com|t\.co\/)/i },
  { id: 'soundcloud', label: '🔊 ساوند كلاود', key: 'dl_soundcloud', test: /soundcloud\.com/i },
  { id: 'pinterest', label: '📌 بنترست', key: 'dl_pinterest', test: /(pinterest\.|pin\.it)/i },
  { id: 'reddit', label: '🟠 ريديت', key: 'dl_reddit', test: /(reddit\.com|redd\.it)/i },
  { id: 'threads', label: '🧵 ثريدز', key: 'dl_threads', test: /threads\.(net|com)/i },
  { id: 'other', label: '🌐 أي رابط آخر', key: 'dl_other', test: /^https?:\/\//i },
];

export const QUALITIES = [
  { id: '2160', label: '🎬 2160p (4K)' }, { id: '1440', label: '🎬 1440p (2K)' },
  { id: '1080', label: '🎬 1080p' }, { id: '720', label: '🎬 720p' },
  { id: '480', label: '🎞️ 480p' }, { id: '360', label: '🎞️ 360p' },
  { id: '240', label: '🎞️ 240p' }, { id: 'audio', label: '🎧 صوت فقط (MP3)' },
];
const LADDER = ['2160', '1440', '1080', '720', '480', '360', '240'];

export function detectPlatform(url = '') {
  const u = String(url || '').trim();
  return PLATFORMS.find((p) => p.test.test(u)) || null;
}

export function platformAllowed(rec, url) {
  const p = detectPlatform(url);
  if (!p) return { ok: false, error: 'رابط غير مدعوم' };
  if (!rec) return { ok: true, platform: p };
  const allowed = rec.features?.dl_enabled === undefined ? true : !!rec.features.dl_enabled;
  if (!allowed) return { ok: false, error: 'التحميل موقوف من إعدادات رقمك', platform: p };
  if (rec.features?.[p.key] === false) return { ok: false, error: `التحميل من ${p.label} موقوف في إعداداتك`, platform: p };
  return { ok: true, platform: p };
}

/* ═══════════ أدوات التشغيل ═══════════
 * ★ إصلاح: كان يُعاد الوعد المُخزَّن حتى مع spawnImpl مخصص (اختبارات/استدعاءات ثانوية)
 *   فلا يُنفَّذ أي أمر إطلاقاً. الآن التخزين يخص الاستدعاءات الافتراضية فقط. */
export function installYtdlpAtStartup({ spawnImpl = spawn, timeoutMs = 240000 } = {}) {
  const isDefaultSpawn = spawnImpl === spawn;
  if (isDefaultSpawn && startupInstallPromise) return startupInstallPromise;
  const userBin = path.join(os.homedir(), '.local', 'bin');
  process.env.PATH = `${userBin}${path.delimiter}/usr/local/bin${path.delimiter}${process.env.PATH || ''}`;
  const pending = (async () => {
    /* ★ الإصلاح: اختصار «مثبّت مسبقاً» يخص الاستدعاء الافتراضي فقط؛
     *  الاستدعاء بـ spawnImpl مخصص = طلب تثبيت صريح يجب تنفيذه دائماً */
    if (isDefaultSpawn && await ytdlpVersion() === YTDLP_TARGET_VERSION) return { ok: true, mode: 'already-current' };
    return new Promise((resolve) => {
      let stderr = '';
      let p;
      try {
        p = spawnImpl('python3', ['-m', 'pip', 'install', '--user', '--upgrade', '--break-system-packages', `yt-dlp[default]==${YTDLP_TARGET_VERSION}`], {
          env: { ...process.env, PIP_BREAK_SYSTEM_PACKAGES: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1' },
          stdio: ['ignore', 'ignore', 'pipe'], timeout: timeoutMs,
        });
      } catch (e) { resolve({ ok: false, error: e?.message || 'تعذّر تشغيل pip' }); return; }
      p.stderr?.on('data', (c) => { stderr = (stderr + c.toString()).slice(-1500); });
      p.on('error', (e) => resolve({ ok: false, error: e?.message || 'Python/pip غير متاح' }));
      p.on('close', (code) => {
        if (code === 0) resetToolCache();
        resolve(code === 0
          ? { ok: true, mode: `pip ${YTDLP_TARGET_VERSION}` }
          : { ok: false, error: String(stderr).trim().split('\n').filter(Boolean).at(-1) || `pip exit ${code}` });
      });
    });
  })();
  if (isDefaultSpawn) startupInstallPromise = pending;
  return pending;
}

export async function ytdlpAvailable() {
  /* ★ v10.5 — فحص يُخزَّن مرة واحدة: كان كل طلب تحميل يشغّل عملية --version
     جديدة (حتى ثانية ونصف لكل طلب) قبل بدء التنزيل الفعلي. */
  if (ytdlpOkCache !== null) return ytdlpOkCache;
  if (startupInstallPromise) await startupInstallPromise.catch(() => {});
  const tool = resolveToolSync(BIN());
  if (!tool || tool.missing) { ytdlpOkCache = false; return false; }
  const ok = await new Promise((resolve) => {
    let done = false;
    try {
      const p = spawn(tool.cmd, [...tool.args, '--version'], { timeout: 20000, env: envWithPath(), stdio: ['ignore','ignore','ignore'] });
      p.on('error', () => { if (!done) { done = true; resolve(false); } });
      p.on('close', (c) => { if (!done) { done = true; resolve(c === 0); } });
    } catch { resolve(false); }
  });
  ytdlpOkCache = ok;
  return ok;
}

export async function ytdlpVersion() {
  return new Promise((resolve) => {
    let out = '';
    const { cmd, args } = ytdlpCmd();
    let p;
    try { p = spawn(cmd, [...args, '--version'], { timeout: 15000, env: envWithPath() }); } catch { return resolve(''); }
    p.stdout?.on('data', (c) => { out += c; });
    p.on('error', () => resolve(''));
    p.on('close', () => resolve(out.trim()));
  });
}

let ffmpegCache = null;
export async function ffmpegAvailable() {
  if (ffmpegCache !== null) return ffmpegCache;
  ffmpegCache = await new Promise((resolve) => {
    let done = false;
    let p;
    try {
      const ff = resolveToolSync(FFMPEG());
      if (!ff || ff.missing) return resolve(false);
      p = spawn(ff.cmd, [...ff.args, '-version'], { timeout: 10000, env: envWithPath(), stdio: ['ignore','ignore','ignore'] });
    } catch { return resolve(false); }
    p.on('error', () => { if (!done) { done = true; resolve(false); } });
    p.on('close', (c) => { if (!done) { done = true; resolve(c === 0); } });
  });
  return ffmpegCache;
}

/**
 * ★ تشغيل yt-dlp بالمسار المطلق + PATH مُصلَح.
 * سبب رسالة «ionice: failed to execute yt-dlp: No such file or directory»:
 * الاسم المجرّد غير موجود في PATH لعملية الطفل. هنا نستخدم المسار المطلق دائماً،
 * ونمرّر PATH يحتوي ~/.local/bin (تثبيت pip --user).
 */
function run(args, timeoutMs = DL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const { cmd, args: argv } = ytdlpCmd();
    let p;
    try {
      p = spawn(cmd, [...argv, ...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env: envWithPath(), stdio: ['ignore','pipe','pipe'] });
    } catch (e) { return reject(e); }
    let err = '';
    let out = '';
    p.stdout?.on('data', (c) => { out += c; if (out.length > 4e6) out = out.slice(-2e6); });
    p.stderr?.on('data', (c) => { err += c; if (err.length > 16000) err = err.slice(-8000); });
    p.on('error', (e) => reject(Object.assign(new Error(String(e?.message || e)), { raw: err })));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(Object.assign(new Error(cleanError(err)), { raw: err }))));
  });
}

function cleanError(stderr = '') {
  const lines = String(stderr).split('\n').map((l) => l.trim()).filter(Boolean);
  const pick = lines.filter((l) => /ERROR|Unsupported|Unable|not available|Sign in|confirm/i.test(l)).pop() || lines.pop() || '';
  return pick.replace(/^ERROR:\s*/i, '').slice(0, 260) || 'تعذّر التحميل';
}

export async function updateYtdlp() {
  return enqueue(() => new Promise((resolve) => {
    const p = spawn('python3', ['-m', 'pip', 'install', '--user', '--upgrade', '--break-system-packages', '--quiet', `yt-dlp[default]==${YTDLP_TARGET_VERSION}`], {
      timeout: 240000,
      env: { ...process.env, PIP_BREAK_SYSTEM_PACKAGES: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1' },
    });
    p.on('error', () => resolve({ ok: false, error: 'pip غير متاح' }));
    p.on('close', (c) => {
      if (c === 0) resetToolCache();
      resolve(c === 0 ? { ok: true, mode: `pip ${YTDLP_TARGET_VERSION}` } : { ok: false, error: 'فشل التحديث عبر pip' });
    });
  }));
}


/* ═══════════ ★ v6.1: تسريع التحميل الحقيقي (aria2c متعدد الاتصالات) ═══════════ */
let aria2Cache = null;
export function aria2Args() {
  if (aria2Cache === null) {
    try {
      const t = resolveToolSync(process.env.ARIA2C_BIN || 'aria2c');
      aria2Cache = t && !t.missing ? t.cmd : '';
    } catch { aria2Cache = ''; }
  }
  if (!aria2Cache) return [];
  const conns = Math.max(4, Math.min(32, Number(process.env.DL_ARIA2_CONNS || 16)));
  return ['--downloader', aria2Cache, '--downloader-args',
    `aria2c:-x ${conns} -s ${conns} -j ${conns} -k 1M --file-allocation=none --max-tries=3 --retry-wait=2`];
}

/* ═══════════ اختيار الصيغة ═══════════ */
export function fmtFor(quality, platformId, ffmpeg) {
  if (quality === 'audio') return 'bestaudio/best';
  const cap = Number(quality) || 720;
  /* ★ v10.5 — الأولوية المطلقة للصيغة المدمجة أحادية الملف mp4 (progressive):
     لا دمج ffmpeg إطلاقاً ⇒ يبدأ التنزيل فوراً وينتهي أسرع، والملف جاهز للإرسال
     مباشرة. ثم سلسلة bv*+ba كاحتياطي، وأخيراً b أي صيغة مدمجة متاحة. */
  const prog = `b[height<=?${cap}][ext=mp4]/b[height<=?${cap}]`;
  const split = `bv*[height<=?${cap}][ext=mp4]+ba[ext=m4a]/bv*[height<=?${cap}]+ba`;
  return `${prog}/${split}/b/bv*+ba`;
}

export function ladderFrom(quality) {
  if (quality === 'audio') return ['audio'];
  const start = LADDER.indexOf(String(quality));
  // روابط بعض المنصات تعرض ارتفاعات فعلية غير قياسية مثل 1628p؛ احتفظ بها
  // كسقف الجودة الأول ثم تدرّج إلى الدقات القياسية عند عدم التوفر/تجاوز الحجم.
  const customHeight = Number(quality);
  if (start < 0 && Number.isFinite(customHeight) && customHeight > 0) {
    return [...new Set([String(Math.floor(customHeight)), ...LADDER.filter((h) => Number(h) < customHeight)])];
  }
  return LADDER.slice(start < 0 ? 3 : start);
}

/** مجموعات تجاوز فحص البوت في يوتيوب — من yt-hardening.js (تدوير أوسع) */
function clientSets(platformId, quality) {
  if (platformId !== 'youtube') return [[]];
  return YOUTUBE_CLIENT_SETS;
}

export async function info(url) {
  try {
    const out = await run(['--no-playlist', '--no-warnings', '-J', '--no-progress', '--skip-download',
      '--ignore-config', ...(detectPlatform(url)?.id === 'youtube' ? ['--js-runtimes', `node:${process.execPath}`] : []),
      ...(cookiesReady() ? ['--cookies', cookiesFile()] : []), '--', url], 150000);
    const j = JSON.parse(out.slice(out.indexOf('{')));
    return {
      ok: true,
      title: String(j.title || '').slice(0, 200),
      duration: Number(j.duration || 0),
      uploader: String(j.uploader || j.channel || '').slice(0, 100),
      thumbnail: j.thumbnail || '',
      ext: j.ext || 'mp4',
      heights: [...new Set((j.formats || []).map((x) => Number(x.height)).filter(Boolean))].sort((a, b) => b - a),
    };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function collectFiles(stamp) {
  let files = [];
  try { files = (await fs.promises.readdir(DL_DIR)).filter((x) => x.startsWith(stamp) && !x.endsWith('.part') && !x.endsWith('.ytdl')); } catch { /* ignore */ }
  if (!files.length) return null;
  const stats = await Promise.all(files.map(async (f) => {
    const st = await fs.promises.stat(path.join(DL_DIR, f)).catch(() => null);
    return st ? { f, size: st.size } : null;
  }));
  const valid = stats.filter(Boolean).sort((a, b) => b.size - a.size);
  return valid[0] || null;
}

async function purge(stamp) {
  try {
    const files = await fs.promises.readdir(DL_DIR);
    for (const f of files) if (f.startsWith(stamp)) await fs.promises.rm(path.join(DL_DIR, f), { force: true });
  } catch { /* ignore */ }
}

/* ═══════════ مُحلّل سناب شات المباشر (بدون كوكيز) ═══════════ */
export async function snapResolve(url) {
  return resolveSnapPublic(url, { userAgent: UA });
}

async function snapDirect(url, { maxMb }) {
  try {
    const links = await snapResolve(url);
    await fs.promises.mkdir(DL_DIR, { recursive: true });
    for (const link of links.slice(0, 5)) {
      try {
        const stamp = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const file = path.join(DL_DIR, `${stamp}.mp4`);
        const result = await downloadToFile(link, file, { maxBytes: maxMb * 1048576, headers: { 'user-agent': UA, referer: 'https://www.snapchat.com/' }, allowedTypes: ['video/', 'application/octet-stream'] });
        const handle = await fs.promises.open(file, 'r');
        const magic = Buffer.alloc(16); try { await handle.read(magic, 0, 16, 0); } finally { await handle.close(); }
        if (magic.toString('ascii', 4, 8) !== 'ftyp') { await fs.promises.rm(file, { force: true }); continue; }
        /* ★ إزالة علامة سناب المائية أعلى الفيديو (delogo / قص الشريط) قبل الإرسال */
        const cleaned = await stripSnapWatermark(file);
        let finalFile = cleaned.file;
        let normNote = '';
        let normProbe = null;
        try {
          const norm = await normalizeVideo(finalFile);
          if (norm.normalized) { finalFile = norm.file; normNote = norm.note; normProbe = norm.probe; }
        } catch (e) { logger.warn('dl', `snap normalize: ${e.message}`); }
        if (!normNote) {
          await Promise.allSettled([file, cleaned.file, finalFile].filter(Boolean).map((f) => fs.promises.rm(f, { force: true })));
          continue;
        }
        const st = await fs.promises.stat(finalFile).catch(() => null);
        return {
          ok: true, file: finalFile, size: st?.size || result.size, title: 'سناب شات',
          kind: 'video', ext: 'mp4', platform: detectPlatform(url), normalized: !!normNote, normalizationNote: normNote, duration: Number(normProbe?.duration || 0),
          watermark: cleaned.cleaned ? cleaned.note : `لم تُعالج (${cleaned.note})`,
        };
      } catch { /* جرّب الرابط التالي */ }
    }
    return { ok: false, error: 'تعذّر تنزيل وسيط سناب (كل الروابط رفضت)' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ═══════════ التحميل الرئيسي ═══════════ */
async function attemptDownload(url, platform, quality, { maxMb, cookiePath, ffmpeg }) {
  await fs.promises.mkdir(DL_DIR, { recursive: true });
  const stamp = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const tmpl = path.join(DL_DIR, `${stamp}.%(ext)s`);
  /* ★ v5.3 إصلاح تجميد الرقم: أُزيل فحص info() الثقيل (حتى 150 ثانية قبل كل محاولة) —
     يبدأ التنزيل فوراً. العنوان يُقرأ من اسم الملف الناتج بدلاً منه. */
  const mk = { ok: false, title: '' };
  let lastErr = '';

  /* ★ v5.3: أقصى 3 مجموعات عملاء لليوتيوب بدل 8 — تقليل زمن الفشل/المحاولات
     ويمنع حجز الطابور الذي يجعل الرقم يبدو متوقف الاستجابة */
  const clientList = clientSets(platform.id, quality).slice(0, 3);
  for (const extra of clientList) {
    const args = [
      '--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--no-mtime',
      '--no-embed-metadata', '--no-embed-thumbnail',
      '--retries', '3', '--fragment-retries', '3', '--extractor-retries', '2',
      '--retry-sleep', 'http:exp=1:20', '--socket-timeout', '30',
      '--concurrent-fragments', '16', '--buffer-size', '1M', '--http-chunk-size', '10M', '--geo-bypass', '--no-check-formats',
      '--no-check-certificates', '--no-cache-dir', '--no-write-info-json',
      '--user-agent', UA,
      '-f', fmtFor(quality, platform.id, ffmpeg),
      '-o', tmpl,
      '--max-filesize', `${Math.ceil(maxMb * 1.75)}m`,
    ];
    if (platform.id === 'youtube') { args.push('--js-runtimes', `node:${process.execPath}`); args.push(...poTokenArgs()); }
    if (process.env.FFMPEG_BIN) args.push('--ffmpeg-location', process.env.FFMPEG_BIN);
    if (ffmpeg) args.push('--merge-output-format', 'mp4', '--ffmpeg-location', resolveToolSync(FFMPEG())?.cmd || 'ffmpeg');
    if (quality === 'audio') args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
    if (platform.id === 'tiktok') args.push('--extractor-args', 'tiktok:app_name=musical_ly;app_version=34.0.4;manifest_app_version=2023400040;aid=1988');
    if (cookiePath) args.push('--cookies', cookiePath);
    args.push(...aria2Args());
    args.push(...extra, '--', url);

    try {
      await run(args, DL_TIMEOUT_MS);
      const got = await collectFiles(stamp);
      if (!got) { lastErr = 'لم يُنتج المُحمّل أي ملف'; continue; }
      if (got.size > maxMb * 1024 * 1024) {
        await purge(stamp);
        return { ok: false, error: `TOO_BIG:${(got.size / 1048576).toFixed(1)}MB`, tooBig: true, platform, title: mk.title };
      }
      let file = path.join(DL_DIR, got.f);
      let size = got.size;
      let note = '';
      let normProbe = null;
      /* ★ تطبيع الفيديو قبل الإرسال: كان فيديو إنستقرام (وغيره) يصل بترميز أو
         حاوية لا يقبلها واتساب فيظهر «هذا الفيديو غير متوفر لوجود خطأ في الملف».
         الآن: remux سريع إن كان مطابقاً، وإلا إعادة ترميز H.264/yuv420p/AAC. */
      if (quality !== 'audio') {
        const rawFile = file;
        try {
          const norm = await normalizeVideo(file);
          if (norm.normalized) {
            file = norm.file; size = (await fs.promises.stat(file)).size; note = norm.note; normProbe = norm.probe;
            /* ★ حذف فوري للملف الخام بعد التطبيع — لا ملفات يتيمة على القرص */
            if (norm.file !== rawFile) await fs.promises.rm(rawFile, { force: true }).catch(() => {});
          }
        } catch (e) { logger.warn('dl', `normalize: ${e.message}`); }
        if (!note) {
          await purge(stamp);
          return { ok: false, error: 'تعذّر إصلاح/فحص الفيديو على السيرفر؛ لم أرسل النسخة الخام. تحقق من ffmpeg ثم جرّب جودة أقل.', platform, title: mk.title, errorKind: 'video-invalid' };
        }
      }
      return {
        ok: true,
        file,
        size,
        title: mk.title || path.basename(file),
        kind: quality === 'audio' ? 'audio' : 'video',
        platform,
        ext: (path.extname(file).slice(1) || 'mp4'),
        quality,
        normalized: quality !== 'audio' && !!note,
        normalizationNote: note,
        duration: Number(normProbe?.duration || 0),
      };
    } catch (e) {
      lastErr = String(e.message || e);
      await purge(stamp);
      // أخطاء لا يُفيد معها تبديل العميل
      const cls = classifyError(lastErr);
      if (['unavailable'].includes(cls.kind)) break;           // لا فائدة من عميل آخر
      if (cls.kind === 'botwall' || cls.kind === 'player') continue; // جرّب عميلاً آخر
      if (/404|not found|Unsupported URL/i.test(lastErr)) break;
    }
  }
  return { ok: false, error: lastErr || 'تعذّر التحميل', platform, title: mk.title };
}

/**
 * تنزيل رابط بأفضل جودة ممكنة مع نزول تلقائي عند تجاوز الحد.
 * @returns {Promise<{ok:boolean,file?:string,size?:number,title?:string,kind?:'video'|'audio',platform?:object,error?:string,quality?:string}>}
 */
async function downloadImpl(url, { quality = '720', maxMb = MAX_WA_MB, cookies, retryLower = true } = {}) {
  const platform = detectPlatform(url);
  if (!platform) return { ok: false, error: 'رابط غير مدعوم' };
  if (['mp3', 'audio'].includes(String(quality).toLowerCase())) quality = 'audio';
  const cookiePath = cookies || (cookiesReady() ? cookiesFile() : '');
  const ffmpeg = await ffmpegAvailable();
  const avail = await ytdlpAvailable();
  let lastErr = '';
  if (platform.id === 'snapchat') {
    const s = await snapDirect(url, { maxMb });
    if (s.ok) return s;
    lastErr = s.error || '';
  }
  if (quality === 'audio' && !ffmpeg) return { ok: false, error: 'يلزم ffmpeg لاستخراج الصوت بصيغة MP3', platform };

  if (avail) {
    const ladder = ladderFrom(quality);
    for (const q of ladder.slice(0, 3)) {
      const r = await attemptDownload(url, platform, q, { maxMb, cookiePath, ffmpeg });
      if (r.ok) return r;
      lastErr = r.error || lastErr;
      const sizeHint = String(r.error || '').match(/^TOO_BIG:([\d.]+)MB/);
      if (sizeHint && !retryLower) return { ok: false, error: `الحجم ${sizeHint[1]}MB يتجاوز الحد ${maxMb}MB`, platform };
      if (sizeHint) continue;                       // جرّب جودة أقل
      if (!/Sign in|not a bot|confirm you|403|429|Too Many Requests|player|PO token|Unable to extract/i.test(lastErr)) break;
    }
  } else {
    lastErr ||= missingToolMessage('yt-dlp');
  }

  const cls = classifyError(lastErr);
  /* ★ محاولة أخيرة مضمونة: أفضل صيغة مدموجة متاحة (b) بلا أي قيود دقة */
  if (avail && ['format', 'botwall', 'player', 'other'].includes(cls.kind)) {
    try {
      await fs.promises.mkdir(DL_DIR, { recursive: true });
      const stamp = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const tmpl = path.join(DL_DIR, `${stamp}.%(ext)s`);
      const args = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--no-mtime',
        '--no-check-formats', '--no-check-certificates', '--no-embed-metadata', '--no-embed-thumbnail', '--retries', '2',
        '--socket-timeout', '30', '--user-agent', UA, '-f', 'b/bv*+ba', '-o', tmpl,
        '--max-filesize', `${Math.ceil(maxMb * 1.75)}m`, ...aria2Args(), '--', url];
      if (platform.id === 'youtube') args.push('--js-runtimes', `node:${process.execPath}`);
      if (process.env.FFMPEG_BIN) args.push('--ffmpeg-location', process.env.FFMPEG_BIN);
      await run(args, DL_TIMEOUT_MS);
      const got = await collectFiles(stamp);
      if (got && got.size <= maxMb * 1024 * 1024) {
        let file = path.join(DL_DIR, got.f), normalized = false, duration = 0;
        try {
          const norm = await normalizeVideo(file);
          if (norm.normalized) {
            file = norm.file;
            normalized = true;
            duration = Number(norm.probe?.duration || 0);
          }
        } catch (e) { logger.warn('dl', `fallback normalize: ${e.message}`); }
        if (!normalized) {
          await purge(stamp);
          return { ok: false, error: 'تعذّر إصلاح الفيديو في مسار الاحتياط؛ أُزيل الملف الخام ولم يُرسل لأنه غير موثوق.', platform, errorKind: 'video-invalid' };
        }
        const size = await fs.promises.stat(file).then((s) => s.size).catch(() => got.size);
        return { ok: true, file, size, title: 'فيديو', kind: 'video', platform, ext: (path.extname(file).slice(1) || 'mp4'), quality: 'best', normalized, duration };
      }
      await purge(stamp);
    } catch (e) { lastErr = `${lastErr}\n${cleanError(e?.raw || e?.message || '')}`.slice(0, 400); }
  }
  if (cls.kind === 'format') lastErr += '\nحدّث yt-dlp[built-in] وتحقق من ffmpeg.';
  const hint = cls.hint ? `\n💡 ${cls.hint}` : '';
  return { ok: false, error: String(lastErr).slice(0, 240) + hint, platform, errorKind: cls.kind };
}

/** المسار الأقدم يُسلسَل مع محرك الجودة حتى لا يتجاوز حد التزامن العام. */
export async function download(url, options = {}) {
  return enqueue(() => downloadImpl(url, options));
}

/* ═══════ كاش إعادة الإرسال الفوري (اختياري) ═══════
 * افتراضياً معطّل (0) ⇒ حذف فوري للملف بعد الإرسال.
 * إن ضُبط DL_RESEND_CACHE_MS > 0 يُحتفظ بالملف المُرسل لهذه المدة
 * لإعادة إرساله فوراً بلا إعادة تحميل. الحد 24 ملفاً والأقدم يُحذف تلقائياً. */
const sentCache = new Map();
const SENT_CACHE_MAX = 24;
export const resendCacheTtl = () => Math.max(0, Math.min(3_600_000, Number(process.env.DL_RESEND_CACHE_MS) || 0));
export function sentCacheGet(url) {
  const ttl = resendCacheTtl();
  if (!(ttl > 0)) return null;
  const hit = sentCache.get(String(url));
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) { sentCache.delete(String(url)); return null; }
  return hit.data;
}
export function sentCachePut(url, data, ttlMs = resendCacheTtl()) {
  if (!(Number(ttlMs) > 0)) return;
  sentCache.set(String(url), { at: Date.now(), data });
  if (sentCache.size > SENT_CACHE_MAX) {
    const oldest = sentCache.keys().next().value;
    const old = sentCache.get(oldest);
    if (old?.data?.file) { try { fs.rmSync(old.data.file, { force: true }); } catch { /* ignore */ } }
    sentCache.delete(oldest);
  }
}
export function sentCacheDrop(url) { sentCache.delete(String(url)); }
export const sentCacheSize = () => sentCache.size;

export async function cleanup(file) {
  if (!file) return;
  try { await fs.promises.rm(file, { force: true }); } catch { /* ignore */ }
}

/**
 * عمر ملف التنزيل قبل حذفه. يمكن تغييره من البيئة دون إعادة بناء المشروع.
 * لا نلمس ملفات yt-dlp الجزئية حتى لا نقطع عملية تنزيل نشطة.
 */
export const downloadSweepTtlMs = () => Math.max(
  60_000,
  Number(process.env.DL_SWEEP_TTL_MS || 3600_000),
);

const isActiveDownloadFile = (name) => /(?:\.part|\.ytdl|\.tmp|\.download)$/i.test(String(name));

async function listDownloadFiles(dir, out = []) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await listDownloadFiles(full, out);
    else out.push({ path: full, name: entry.name });
  }
  return out;
}

/** حذف بقايا التحميلات: كاش منتهٍ + ملفات يتيمة قديمة في كل المجلدات الفرعية */
export async function sweep() {
  let removed = 0;
  try {
    const now = Date.now();
    const ttl = resendCacheTtl();
    for (const [k, v] of sentCache) {
      if (ttl <= 0 || now - v.at > ttl) {
        if (v.data?.file) await fs.promises.rm(v.data.file, { force: true }).catch(() => {});
        sentCache.delete(k);
      }
    }
    const files = await listDownloadFiles(DL_DIR);
    const ttlMs = downloadSweepTtlMs();
    for (const { path: p, name } of files) {
      if (isActiveDownloadFile(name)) continue;
      const st = await fs.promises.stat(p).catch(() => null);
      if (st && now - st.mtimeMs > ttlMs) {
        await fs.promises.rm(p, { force: true });
        removed++;
      }
    }
  } catch (e) { logger.warn('dl', `sweep: ${e.message}`); }
  return removed;
}

export default {
  download, info, detectPlatform, PLATFORMS, QUALITIES, ytdlpAvailable, ytdlpVersion,
  updateYtdlp, cleanup, sweep, cookiesFile, cookiesReady, ffmpegAvailable, snapResolve,
  normalizeVideo, probe, isWhatsAppReady,
  sentCacheGet, sentCachePut, sentCacheDrop, sentCacheSize, resendCacheTtl,
  MAX_TG_MB, MAX_WA_MB, DL_DIR,
};
