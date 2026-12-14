// إزالة علامة سناب شات المائية (Watermark) من فيديو التحميل — أفضل جهد ممكن
// ─────────────────────────────────────────────────────────────────────────────
// الحقيقة: بعض فيديوهات سناب (Spotlight) تأتي بعلامة "Snapchat" مطبوعة داخل الفيديو
// نفسه على الشريط الأعلى. لا توجد واجهة رسمية تُرجع نسخة بلا علامة، لذلك نعمل
// على مرحلتين:
//   1) نفضّل دائماً رابط الوسيط الخام (mediaUrl/contentUrl) — وهو غالباً بلا طبقة العلامة.
//   2) إن كانت العلامة مطبوعة، نعالجها محلياً بـ ffmpeg:
//        • الوضع blur (افتراضي): delogo على شريط العلامة الأعلى — لا يقتطع من الصورة.
//        • الوضع crop: قص الشريط الأعلى بالكامل (إن كانت العلامة شريطاً معتماً).
//   3) أي فشل يُعيد الفيديو الأصلي كما هو — لا نُتلف الملف أبداً.
// التحكم: SNAP_WM_MODE=blur|crop|off   SNAP_WM_BOX=x:y:w:h   SNAP_WM_KEEP=1 (حفظ الأصل)
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import logger from './utils_logger.js';

const FFMPEG = () => process.env.FFMPEG_BIN || 'ffmpeg';
const MODE = () => String(process.env.SNAP_WM_MODE || 'blur').toLowerCase();
/** مستطيل العلامة الافتراضي: أعلى يسار الفيديو (شعار Snapchat) */
const BOX = () => String(process.env.SNAP_WM_BOX || '').trim();

function runFfmpeg(args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG(), args, { timeout: timeoutMs });
    let err = '';
    p.stderr.on('data', (c) => { err += c; if (err.length > 12000) err = err.slice(-6000); });
    p.on('error', (e) => reject(e));
    p.on('close', (code) => (code === 0 ? resolve(true) : reject(new Error(String(err).split('\n').filter(Boolean).at(-1) || `ffmpeg exit ${code}`))));
  });
}

/**
 * محاولة إزالة العلامة من ملف فيديو.
 * @returns {Promise<{file:string, cleaned:boolean, mode:string, note:string}>}
 */
export async function stripSnapWatermark(file, { mode = MODE() } = {}) {
  if (!file || mode === 'off' || mode === 'none') return { file, cleaned: false, mode: 'off', note: 'معالجة العلامة متوقفة' };
  if (!fs.existsSync(file)) return { file, cleaned: false, mode, note: 'الملف غير موجود' };
  const out = file.replace(/\.mp4$/i, '') + '.clean.mp4';
  // delogo: يمسح الشريط العلوي دون اقتطاع أي جزء من الإطار.
  // القيم تُقبل كتعبيرات في ffmpeg الحديث (iw/ih)، ونقع على قصّ الشريط إن رفضها.
  const box = BOX();
  const delogoArg = box
    ? `delogo=x=${box.split(':')[0]}:y=${box.split(':')[1]}:w=${box.split(':')[2]}:h=${box.split(':')[3]}:show=0`
    : 'delogo=x=6:y=6:w=iw*0.42:h=ih*0.11:show=0';
  const attempts = mode === 'crop'
    ? [['-vf', 'crop=iw:ih*0.90:0:ih*0.10', '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-c:a', 'copy']]
    : [
      ['-vf', delogoArg, '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-c:a', 'copy'],
      ['-vf', 'crop=iw:ih*0.90:0:ih*0.10', '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-c:a', 'copy'],
    ];
  for (const extra of attempts) {
    try {
      await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-i', file, ...extra, '-movflags', '+faststart', out]);
      const st = await fs.promises.stat(out).catch(() => null);
      const src = await fs.promises.stat(file).catch(() => null);
      if (!st || st.size < 1024) throw new Error('ناتج فارغ');
      // نرفض الناتج إن كان أصغر بكثير (فشل ترميز جزئي)
      if (src && st.size < src.size * 0.2) throw new Error('ناتج أصغر من المتوقع');
      if (!process.env.SNAP_WM_KEEP) await fs.promises.rm(file, { force: true });
      else await fs.promises.rename(file, file.replace(/\.mp4$/i, '.orig.mp4')).catch(() => {});
      return { file: out, cleaned: true, mode, note: mode === 'crop' ? 'قُصّ شريط العلامة العلوي' : 'أُزيلت العلامة بـ delogo' };
    } catch (e) {
      logger.warn('snap-wm', `${mode}: ${e.message}`);
      await fs.promises.rm(out, { force: true }).catch(() => {});
    }
  }
  return { file, cleaned: false, mode, note: 'تعذّرت المعالجة — أُرسل الفيديو الأصلي' };
}

export default stripSnapWatermark;
