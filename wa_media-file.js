// media-file.js — تنزيل الوسائط إلى ملف حقيقي على القرص + قراءة الحجم/النوع الحقيقي
//                  + ضغط الفيديو/الصورة + إرسال بلا حد 16 ميجابايت (مستند حتى ~2GB)
// ─────────────────────────────────────────────────────────────────────────────
// ★ سبب وجود هذا الملف: media.js كان ينادي rt.sock.downloadMediaMessage وهي دالة
//   غير موجودة على كائن الاتصال في Baileys 7 ⇒ كل تنزيل يفشل ويرجع null فتظهر
//   رسالة «تعذر تنزيل الوسيط أو تجاوز حد 16 ميجابايت». هنا نستخدم الدالة الحقيقية
//   downloadMediaMessage من مكتبة Baileys، وننزّل تدفقاً (stream) إلى ملف، فنعرف
//   الحجم الحقيقي من القرص لا من fileLength المعلن، ولا نحمل الفيديو كاملاً في RAM.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import * as baileys from '@whiskeysockets/baileys';
import logger from './utils_logger.js';
import { unwrap, mediaNode } from './wa_media.js';
import { contextInfoOf } from './wa_media-cache.js';

const dlMedia = baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage || null;

export const MB = 1048576;
/** حد واتساب للوسائط العادية (صورة/فيديو/صوت) — افتراضي 16MB */
export const WA_MEDIA_CAP = Math.max(5, Number(process.env.WA_MEDIA_CAP_MB || 16)) * MB;
/** حد المستندات في واتساب — افتراضي 1.9GB */
export const DOC_CAP = Math.max(50, Number(process.env.WA_DOC_CAP_MB || 1900)) * MB;
const TMP = path.join(os.tmpdir(), 'wa-save');

export const fmtSize = (b = 0) => {
  const n = Number(b) || 0;
  if (n >= 1024 * MB) return `${(n / (1024 * MB)).toFixed(2)} GB`;
  if (n >= MB) return `${(n / MB).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
};

/**
 * ★ v10.2 — إصلاح جذري لخطأ «Cannot read properties of undefined (reading 'toString')»:
 *   Baileys 7 يقرأ الوسيط عبر getStream(item) وهي تقبل فقط Buffer أو { stream } أو { url }.
 *   تمرير ReadStream خام لا يملك url ولا stream ⇒ item.url === undefined ⇒ toString() ينفجر
 *   داخل prepareWAMessageMedia عند أي إرسال لصورة/فيديو/صوت/مستند من ملف على القرص.
 *   لذلك نُمرّر دائماً { stream: ReadStream }.
 */
const mediaStream = (file) => ({ stream: fs.createReadStream(file) });

const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/3gpp': '3gp', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'audio/wav': 'wav', 'application/pdf': 'pdf',
};

export function extFor(mime = '', kind = 'file', fileName = '') {
  const fromName = String(fileName || '').split('.').pop();
  if (fileName && fromName && fromName.length <= 5) return fromName.toLowerCase();
  return MIME_EXT[String(mime || '').split(';')[0].trim()] || ({ image: 'jpg', video: 'mp4', audio: 'ogg', sticker: 'webp', document: 'bin' }[kind] || 'bin');
}

/** تشغيل أمر خارجي بأمان وإرجاع مخرجاته */
function run(bin, args, { timeout = 120000 } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let child;
    try { child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    const timer = setTimeout(() => { if (!done) { try { child.kill('SIGKILL'); } catch { /* ignore */ } } }, timeout);
    child.stdout?.on('data', (d) => { out += d.toString(); });
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err }); });
  });
}

let ffmpegProbe = null;
export async function ffmpegReady() {
  if (ffmpegProbe !== null) return ffmpegProbe;
  const r = await run('ffmpeg', ['-version'], { timeout: 8000 });
  ffmpegProbe = r.code === 0;
  return ffmpegProbe;
}

/**
 * تنزيل وسيط رسالة إلى ملف على القرص.
 * @returns {Promise<{file:string,size:number,mime:string,kind:string,caption:string,fileName:string}>}
 */
/** هل الوسيط يحمل مفاتيح تنزيل حقيقية؟ (directPath/url + mediaKey) */
export function hasDownloadKeys(node) {
  if (!node) return false;
  return !!(node.url || node.directPath);
}

/** إعادة بناء رسالة قابلة للتنزيل من رسالة مقتبسة منزوعة المفاتيح */
export function rebuildQuoted(chat, quoted) {
  const ci = contextInfoOf(quoted?.message || {});
  const id = ci?.stanzaId || quoted?.key?.id;
  const participant = ci?.participant || ci?.remoteJid || quoted?.key?.participant || undefined;
  if (!id) return null;
  return {
    key: {
      remoteJid: String(quoted?.key?.remoteJid || chat || ''),
      fromMe: !!quoted?.key?.fromMe,
      id: String(id),
      ...(participant ? { participant } : {}),
    },
    message: quoted?.message,
    pushName: quoted?.pushName || '',
  };
}

export async function downloadToFile(sock, msg, { maxBytes = DOC_CAP, label = '' } = {}) {
  const inner = unwrap(msg?.message || {});
  const media = mediaNode(inner);
  if (!media) throw new Error('لا يوجد وسيط (صورة/فيديو/صوت/مستند) في هذه الرسالة');
  /* ★ v10.4: لا نفشل فوراً عند غياب directPath/url — غالباً ما ينجح التنزيل
     عبر reuploadRequest (sock.updateMediaMessage) الذي يطلب مفاتيح جديدة من
     واتساب لحظة التنزيل. الخطأ يُظهر فقط بعد فشل كل المحاولات فعلياً. */
  if (!hasDownloadKeys(media.node)) {
    logger.warn('media-file', `no directPath/url on node (${media.kind}) — سنحاول التنزيل عبر reuploadRequest`);
  }
  const declared = Number(media.node?.fileLength || 0);
  if (declared && declared > maxBytes) {
    throw new Error(`الحجم المعلن ${fmtSize(declared)} يتجاوز الحد المسموح ${fmtSize(maxBytes)}`);
  }
  if (!dlMedia) {
    throw new Error('إصدار Baileys لا يوفّر downloadMediaMessage — ثبّت @whiskeysockets/baileys@7');
  }
  await fsp.mkdir(TMP, { recursive: true });
  const mime = String(media.node?.mimetype || '').split(';')[0].trim();
  const file = path.join(TMP, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extFor(mime, media.kind, media.node?.fileName)}`);
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      if (attempt > 0) await new Promise((r) => { const t = setTimeout(r, 900 * attempt); t.unref?.(); });
      const stream = await dlMedia(msg, 'stream', {}, {
        logger,
        reuploadRequest: sock?.updateMediaMessage?.bind(sock),
      });
      await pipeline(stream, fs.createWriteStream(file));
      const size = (await fsp.stat(file)).size;
      if (!size) throw new Error('الملف المنزّل فارغ');
      if (size > maxBytes) {
        await fsp.rm(file, { force: true });
        throw new Error(`الحجم الحقيقي ${fmtSize(size)} يتجاوز الحد ${fmtSize(maxBytes)}`);
      }
      logger.info?.('media-file', `ok ${label} ${fmtSize(size)}`);
      return { file, size, mime: mime || 'application/octet-stream', kind: media.kind, caption: media.cap || '', fileName: media.node?.fileName || `media.${extFor(mime, media.kind)}` };
    } catch (e) {
      lastErr = e;
      logger.warn('media-file', `attempt ${attempt + 1} ${label}: ${e.message}`);
    }
  }
  await fsp.rm(file, { force: true }).catch(() => {});
  throw new Error(`تعذر تنزيل الوسيط: ${lastErr?.message || 'خطأ غير معروف'}`);
}

/** قراءة معلومات الوسيط الحقيقية (المدة/الأبعاد/الترميز) — ffprobe ثم sharp للصور */
export async function probeMedia(file, kind = '') {
  const info = { file, size: (await fsp.stat(file)).size, duration: 0, width: 0, height: 0, vcodec: '', acodec: '', bitrate: 0 };
  if (kind === 'video' || kind === 'audio') {
    const r = await run('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file], { timeout: 30000 });
    if (r.code === 0 && r.out) {
      try {
        const j = JSON.parse(r.out);
        const v = (j.streams || []).find((s) => s.codec_type === 'video');
        const a = (j.streams || []).find((s) => s.codec_type === 'audio');
        info.duration = Math.round(Number(j.format?.duration || v?.duration || 0));
        info.bitrate = Math.round(Number(j.format?.bit_rate || 0) / 1000);
        if (v) { info.width = Number(v.width || 0); info.height = Number(v.height || 0); info.vcodec = v.codec_name || ''; }
        if (a) info.acodec = a.codec_name || '';
      } catch { /* معلومات غير حاسمة */ }
    }
  } else if (kind === 'image' || kind === 'sticker') {
    try {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(file).metadata();
      info.width = meta.width || 0; info.height = meta.height || 0; info.vcodec = meta.format || '';
    } catch { /* sharp غير مثبت — نتجاهل */ }
  }
  return info;
}

const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);

/** ضغط فيديو بدقة محددة (720p/480p/360p) — يرجع ملفاً جديداً */
export async function transcodeVideo(file, { height = 720, crf = 30, preset = 'veryfast' } = {}) {
  if (!(await ffmpegReady())) throw new Error('ffmpeg غير مثبت على السيرفر — أرسل الملف كمستند بدلاً من الضغط');
  const out = path.join(TMP, `${path.basename(file, path.extname(file))}-${height}p.mp4`);
  const args = [
    '-y', '-i', file,
    '-vf', `scale=-2:${height}:force_original_aspect_ratio=decrease`,
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-profile:v', 'main', '-level', '4.0',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
    '-movflags', '+faststart', out,
  ];
  const r = await run('ffmpeg', args, { timeout: 15 * 60000 });
  if (r.code !== 0) throw new Error(`فشل ضغط الفيديو: ${(r.err || '').split('\n').slice(-2).join(' ').slice(0, 200)}`);
  return { file: out, size: (await fsp.stat(out)).size };
}

/** استخراج الصوت MP3 */
export async function extractAudio(file) {
  if (!(await ffmpegReady())) throw new Error('ffmpeg غير مثبت على السيرفر');
  const out = path.join(TMP, `${path.basename(file, path.extname(file))}.mp3`);
  const r = await run('ffmpeg', ['-y', '-i', file, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', out], { timeout: 10 * 60000 });
  if (r.code !== 0) throw new Error('فشل استخراج الصوت (ffmpeg)');
  return { file: out, size: (await fsp.stat(out)).size };
}

/** إعادة ضغط صورة JPEG بجودة محددة */
export async function compressImage(file, { quality = 70, maxSide = 1600 } = {}) {
  try {
    const sharp = (await import('sharp')).default;
    const out = path.join(TMP, `${path.basename(file, path.extname(file))}-q${quality}.jpg`);
    await sharp(file).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toFile(out);
    return { file: out, size: (await fsp.stat(out)).size };
  } catch (e) {
    throw new Error(`تعذر ضغط الصورة: ${e.message}`);
  }
}

/**
 * إرسال ملف إلى محادثة: كوسيط إن كان صغيراً، وكمستند تلقائياً إن تجاوز حد الوسائط.
 * هذا هو الحل الجذري لحد ١٦ ميجابايت.
 */
export async function sendMediaFile(sock, jid, { file, kind = 'document', mime = '', caption = '', fileName = '', asDocument = false } = {}) {
  if (!file) throw new Error('لا يوجد ملف مؤقت للإرسال — أعد المحاولة بأمر .حفظ');
  const st = await fsp.stat(file).catch(() => null);
  if (!st || !st.size) throw new Error('الملف المؤقت غير موجود أو فارغ — أعد المحاولة بأمر .حفظ');
  const size = st.size;
  const useDoc = asDocument || size > WA_MEDIA_CAP;
  const name = fileName || path.basename(file);
  const type = mime || 'application/octet-stream';
  if (useDoc) {
    const sent = await sock.sendMessage(jid, {
      document: mediaStream(file),
      mimetype: type,
      fileName: name,
      caption: `${caption ? caption + '\n' : ''}📄 ${fmtSize(size)} — أُرسل كمستند (بلا حد ١٦ ميجابايت)`,
    });
    return { sent, asDocument: true, size };
  }
  const payload = { caption };
  if (kind === 'image') Object.assign(payload, { image: mediaStream(file), mimetype: type || 'image/jpeg' });
  else if (kind === 'video') Object.assign(payload, { video: mediaStream(file), mimetype: type || 'video/mp4' });
  else if (kind === 'audio') Object.assign(payload, { audio: mediaStream(file), mimetype: type || 'audio/mpeg', ptt: false });
  else if (kind === 'sticker') Object.assign(payload, { sticker: mediaStream(file) });
  else Object.assign(payload, { document: mediaStream(file), mimetype: type, fileName: name });
  const sent = await sock.sendMessage(jid, payload);
  return { sent, asDocument: kind === 'document', size };
}

export async function cleanup(...files) {
  for (const f of files.flat()) if (f) await fsp.rm(String(f), { force: true }).catch(() => {});
}

export { pct };
export default { downloadToFile, probeMedia, transcodeVideo, extractAudio, compressImage, sendMediaFile, cleanup, fmtSize, WA_MEDIA_CAP, DOC_CAP };
