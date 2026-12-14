// تطبيع الفيديو لصيغة يقبلها واتساب — إصلاح «هذا الفيديو غير متوفر لوجود خطأ في الملف»
// ─────────────────────────────────────────────────────────────────────────────
// الأسباب الحقيقية للخطأ:
//   • فيديو DASH بلا مسار صوت أو بترميز VP9/AV1 داخل حاوية MP4 (واتساب لا يقبله).
//   • أبعاد فردية (odd width/height) ترفضها خطة ألوان yuv420p.
//   • غياب moov atom في مقدمة الملف (faststart) فيفشل التشغيل التدريجي.
//   • بكسلات 10-bit / full-range.
// الحل: فحص بـ ffprobe ثم إعادة ترميز إلى H.264 + yuv420p + AAC + faststart،
//        مع remux سريع وفحص عينة من البداية والنهاية. الملف غير المتحقق
//        منه لا يُرسل كرسالة فيديو؛ يُحوّل إلى مرفق بدلاً من إظهار خطأ التشغيل.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import logger from './utils_logger.js';

const FFMPEG = () => process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = () => process.env.FFPROBE_BIN || 'ffprobe';

function run(bin, args, timeout = 300000, { watchFile = '', maxBytes = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    let done = false, tooBig = false, timedOut = false, sizeTimer = null;
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { timedOut = true; try { p.kill('SIGKILL'); } catch { /* ignore */ } }, timeout);
    timer.unref?.();
    if (watchFile && maxBytes > 0) {
      sizeTimer = setInterval(() => {
        try {
          if (fs.statSync(watchFile).size > maxBytes) {
            tooBig = true;
            p.kill('SIGKILL');
          }
        } catch { /* الملف لم يُنشأ بعد */ }
      }, 1000);
      sizeTimer.unref?.();
    }
    const clearTimers = () => { clearTimeout(timer); if (sizeTimer) clearInterval(sizeTimer); };
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; if (err.length > 20000) err = err.slice(-8000); });
    p.on('error', (e) => { if (!done) { done = true; clearTimers(); reject(e); } });
    p.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimers();
      if (code === 0) resolve(out);
      else reject(new Error(tooBig ? 'تجاوز ملف ffmpeg الناتج الحد المسموح' : timedOut ? `ffmpeg timeout بعد ${Math.ceil(timeout / 1000)} ثانية` : String(err).split('\n').filter(Boolean).at(-1) || `${bin} exit ${code}${code === null ? ' (تم إنهاء العملية)' : ''}`));
    });
  });
}

export async function ffmpegReady() {
  try { await run(FFMPEG(), ['-version'], 10000); return true; } catch { return false; }
}

/** يقرأ مواصفات الملف الفعلية */
export async function probe(file) {
  try {
    const out = await run(FFPROBE(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60000);
    const j = JSON.parse(out);
    const v = (j.streams || []).find((s) => s.codec_type === 'video') || {};
    const a = (j.streams || []).find((s) => s.codec_type === 'audio') || {};
    const fmt = j.format || {};
    return {
      ok: true,
      container: String(fmt.format_name || '').split(',')[0],
      duration: Number(fmt.duration || v.duration || 0),
      vcodec: v.codec_name || '',
      acodec: a.codec_name || '',
      pixFmt: v.pix_fmt || '',
      width: Number(v.width || 0),
      height: Number(v.height || 0),
      fps: Number(String(v.avg_frame_rate || '0/1').split('/')[0]) || 0,
      hasAudio: !!a.codec_name,
      videoBytes: Number(v.duration ? 0 : 0),
      size: Number(fmt.size || 0),
      bitrate: Number(fmt.bit_rate || 0),
    };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** هل الملف مطابق لمواصفات واتساب؟ (H.264 + yuv420p + AAC + mp4) */
export function isWhatsAppReady(p) {
  if (!p?.ok) return false;
  if (!/^(h264|avc1)$/i.test(p.vcodec || '')) return false;
  if (p.pixFmt && !/^yuvj?420p$/i.test(p.pixFmt)) return false;
  if (!(p.width > 0 && p.height > 0)) return false;
  if (p.height && (p.height % 2 !== 0 || p.width % 2 !== 0)) return false;
  if (p.hasAudio && !/^(aac|mp3)$/i.test(p.acodec || '')) return false;
  if (!/mp4|mov/i.test(p.container || '')) return false;
  return true;
}

/** يتحقق من فك مقطع البداية والنهاية؛ لا يعيد فك فيديو طويل بالكامل بعد أن عالجه ffmpeg. */
async function verifyDecodable(file, duration = 0) {
  const sample = Math.min(8, Math.max(1, Number(duration) || 8));
  const common = ['-v', 'error', '-xerror', '-threads', '1'];
  const maps = ['-map', '0:v:0', '-map', '0:a:0?', '-f', 'null', '-'];
  await run(FFMPEG(), [...common, '-i', file, '-t', String(sample), ...maps], 90_000);
  if (Number(duration) > sample * 2) {
    await run(FFMPEG(), [...common, '-sseof', `-${sample}`, '-i', file, '-t', String(sample), ...maps], 90_000);
  }
  return true;
}

/**
 * يطبّع ملف فيديو ليصبح قابلاً للتشغيل في واتساب.
 * @returns {Promise<{file:string, normalized:boolean, method:string, note:string, probe:object}>}
 */
export async function normalizeVideo(file, { crf = 23, preset = 'veryfast', maxHeight = 0, forceEncode = false, timeoutMs = 480000 } = {}) {
  if (!file || !fs.existsSync(file)) return { file, normalized: false, method: 'none', note: 'الملف غير موجود', error: 'الملف غير موجود', probe: null };
  const p = await probe(file);
  if (!p.ok) return { file, normalized: false, method: 'none', note: `تعذّر فحص الملف: ${p.error}`, error: p.error, probe: p };
  timeoutMs = Math.max(timeoutMs, Math.min(14_400_000, Math.ceil(Number(p.duration || 0) * 6000 + 300_000)));
  const maxOutputBytes = Math.max(16, Number(process.env.MAX_WA_MB) || 64) * 1024 * 1024;
  const out = file.replace(/\.(mp4|mkv|webm|mov|m4v)$/i, '') + '.wa.mp4';

  // ① ملف مطابق: نضمن فقط faststart بلا إعادة ترميز (سريع جداً وجودة أصلية)
  if (isWhatsAppReady(p) && !forceEncode) {
    try {
      const remuxTimeout = Math.max(300_000, Math.min(14_400_000, Math.ceil(Number(p.duration || 0) * 2_000 + 180_000)));
      await run(FFMPEG(), ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-c', 'copy', '-movflags', '+faststart', out], remuxTimeout, { watchFile: out, maxBytes: maxOutputBytes });
      const st = await fs.promises.stat(out).catch(() => null);
      if (st && st.size > 1024) {
        const after = await probe(out);
        if (!isWhatsAppReady(after)) throw new Error('الناتج بعد إعادة التغليف لا يطابق ترميز واتساب');
        await verifyDecodable(out, after.duration);
        await fs.promises.rm(file, { force: true }).catch(() => {});
        return { file: out, normalized: true, method: 'remux-faststart', note: 'إعادة تغليف سريعة مع faststart وفحص فك الترميز', probe: after };
      }
    } catch (e) { logger.warn('normalize', `remux: ${e.message}`); }
    await fs.promises.rm(out, { force: true }).catch(() => {});
  }

  // ② إعادة ترميز كاملة إلى H.264/AAC — لا يُعتمد الناتج إلا بعد فحص الحاوية وفك الإطارات.
  const vf = ['scale=trunc(iw/2)*2:trunc(ih/2)*2', maxHeight ? `scale=-2:'min(${maxHeight},ih)'` : ''].filter(Boolean).join(',');
  const common = [
    '-y', '-hide_banner', '-loglevel', 'error', '-xerror', '-i', file,
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf),
    '-threads:v', '1',
    '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p',
    '-vf', vf, '-r', p.fps && p.fps <= 60 ? String(Math.round(p.fps)) : '30',
    '-max_muxing_queue_size', '1024',
    '-movflags', '+faststart',
  ];
  const withAudio = ['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100'];
  const noAudio = ['-an'];
  let lastError = '';
  for (const audioArgs of (p.hasAudio ? [withAudio] : [noAudio])) {
    try {
      await run(FFMPEG(), [...common, ...audioArgs, out], timeoutMs, { watchFile: out, maxBytes: maxOutputBytes });
      const st = await fs.promises.stat(out).catch(() => null);
      if (!st || st.size < 1024) throw new Error('ناتج فارغ');
      const after = await probe(out);
      if (!isWhatsAppReady(after)) throw new Error('الناتج بعد إعادة الترميز لا يطابق ترميز واتساب');
      await verifyDecodable(out, after.duration);
      await fs.promises.rm(file, { force: true }).catch(() => {});
      return {
        file: out, normalized: true, method: 'transcode-h264',
        note: `H.264/${after.pixFmt || 'yuv420p'}${after.hasAudio ? '+AAC' : ' (بلا صوت)'} — ${Math.round(after.duration || 0)}s`,
        probe: after,
      };
    } catch (e) {
      lastError = String(e?.message || e);
      logger.warn('normalize', `transcode: ${e.message}`);
      await fs.promises.rm(out, { force: true }).catch(() => {});
      // لا نعيد ترميز فيديو مدته طويلة مرة ثانية بلا صوت بعد انتهاء المهلة.
      // إعادة المحاولة بالصوت المحذوف مسموحة فقط لأخطاء صوت واضحة وليست timeout.
      if (p.hasAudio && audioArgs === withAudio && /audio|aac|sample rate|channel|stream 1/i.test(lastError) && !/timeout/i.test(lastError)) {
        try {
          await run(FFMPEG(), [...common, ...noAudio, out], timeoutMs, { watchFile: out, maxBytes: maxOutputBytes });
          const st = await fs.promises.stat(out).catch(() => null);
          if (!st || st.size < 1024) throw new Error('ناتج فارغ');
          const after = await probe(out);
          if (!isWhatsAppReady(after)) throw new Error('الناتج بعد إعادة الترميز لا يطابق ترميز واتساب');
          await verifyDecodable(out, after.duration);
          await fs.promises.rm(file, { force: true }).catch(() => {});
          return { file: out, normalized: true, method: 'transcode-h264-no-audio', note: `H.264/${after.pixFmt || 'yuv420p'} بلا صوت — ${Math.round(after.duration || 0)}s`, probe: after };
        } catch (fallbackError) {
          lastError = String(fallbackError?.message || fallbackError);
          logger.warn('normalize', `silent fallback: ${lastError}`);
          await fs.promises.rm(out, { force: true }).catch(() => {});
        }
      }
    }
  }
  return { file, normalized: false, method: 'failed', note: 'تعذّر التحقق من تشغيل الفيديو', error: lastError || 'لم ينجح فك/ترميز الفيديو', probe: p };
}

export default normalizeVideo;
