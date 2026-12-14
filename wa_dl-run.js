// dl-run.js — تنزيل دقيق بصيغة محددة: طابور + nice/ionice + نسخ بلا إعادة ترميز
// ─────────────────────────────────────────────────────────────────────────────
// لماذا هذا الملف؟
//  • نختار صيغة yt-dlp الحقيقية (format id) بدل سلّم جودات يجرّب عدة مرات ⇒ أسرع بكثير.
//  • لا إعادة ترميز للفيديو أبداً: دمج بـ ffmpeg -c copy فقط (remux)، فالسيرفر لا يتعب.
//  • كل تنزيل يمرّ في طابور dl-guard (تزامن محدود) وبأولوية منخفضة (nice/ionice).
//  • تنظيف الملفات المؤقتة في finally دائماً (لا تراكم على القرص).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { config } from './config.js';
import logger from './utils_logger.js';
import { enqueue, spawnTool, dedupe, probeCacheGet, probeCachePut, safePurge } from './wa_dl-guard.js';
import { hasCookies, cookiesPath, poTokenArgs, classifyError, YOUTUBE_CLIENT_SETS } from './wa_yt-hardening.js';
import { normalizeVideo } from './wa_video-normalize.js';
import { resolveToolSync } from './wa_tool-path.js';

export const DL_DIR = path.join(config.dataDir, 'downloads');
const BIN = () => process.env.YTDLP_BIN || 'yt-dlp';
const FFMPEG = () => process.env.FFMPEG_BIN || 'ffmpeg';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const boundedMs = (value, fallback, max) => Math.max(60_000, Math.min(max, Number(value) || fallback));
const DL_TIMEOUT_MS = boundedMs(process.env.DL_TIMEOUT_MS, 7_200_000, 14_400_000);
const DL_PROBE_TIMEOUT_MS = boundedMs(process.env.DL_PROBE_TIMEOUT_MS, 90_000, 600_000);
const DL_STALL_MS = boundedMs(process.env.DL_STALL_MS, 600_000, 3_600_000);
const timeoutForDuration = (duration = 0) => Math.min(14_400_000,
  Math.max(DL_TIMEOUT_MS, Math.ceil(Number(duration) * 6_000 + 300_000)));

let ffmpegOk = null;
export async function ffmpegAvailable() {
  if (ffmpegOk !== null) return ffmpegOk;
  try { await spawnTool(FFMPEG(), ['-version'], 8000); ffmpegOk = true; }
  catch { ffmpegOk = false; }
  return ffmpegOk;
}

const baseArgs = (url) => {
  /* ★ --no-check-formats: يمنع «Requested format is not available» الناتج عن فحص
     الصيغ مسبقاً؛ نترك yt-dlp يختار أفضل صيغة متاحة فعلياً. */
  const a = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--no-mtime',
    '--no-check-formats', '--no-cache-dir',
    '--socket-timeout', '20', '--retries', '2', '--fragment-retries', '2',
    /* ★ v4.7: تحميل متوازٍ أسرع (٤ أجزاء + مخزن أكبر) — يقلّل زمن التنزيل بوضوح */
    '--concurrent-fragments', String(Math.max(2, Math.min(8, Number(process.env.DL_FRAGMENTS || 8)))),
    '--buffer-size', '1M',
    '--http-chunk-size', '10M',
    '--user-agent', UA];
  if (/youtu/i.test(url)) { a.push('--js-runtimes', `node:${process.execPath}`); a.push(...poTokenArgs()); }
  if (hasCookies()) a.push('--cookies', cookiesPath());
  /* ★ المسار المطلق لـ ffmpeg — يمنع فشل الدمج عند اختلاف PATH */
  const ff = resolveToolSync(process.env.FFMPEG_BIN || 'ffmpeg');
  if (ff && !ff.missing) a.push('--ffmpeg-location', ff.cmd);
  return a;
};

/* ═══════════ ١) فحص الرابط: صيغ حقيقية + أحجام تقديرية ═══════════ */
const fmtSize = (f) => Number(f?.filesize || f?.filesize_approx || 0);

/**
 * يقرأ صيغ الرابط الحقيقية ويجمعها إلى خيارات (دقة + حجم تقديري + معرف صيغة).
 * يُخزَّن في كاش ٣٠ دقيقة (أغلى خطوة على الشبكة).
 */
export async function probeFormats(url) {
  const cached = probeCacheGet(url);
  if (cached) return cached;
  const args = [...baseArgs(url), '--skip-download', '-J', '--', url];
  let out;
  try {
    out = await enqueue(() => spawnTool(BIN(), args, DL_PROBE_TIMEOUT_MS));
  } catch (e) {
    const cls = classifyError(e?.raw || e?.message || '');
    return probeCachePut(url, { ok: false, error: String(e?.message || e).slice(0, 200), kind: cls.kind, hint: cls.hint });
  }
  let j = null;
  try { j = JSON.parse(out.slice(out.indexOf('{'))); }
  catch { return probeCachePut(url, { ok: false, error: 'تعذّر قراءة بيانات الرابط' }); }

  const formats = Array.isArray(j.formats) ? j.formats : [];
  const audioOnly = formats
    .filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => fmtSize(b) - fmtSize(a));
  const bestAudio = audioOnly[0] || null;
  const audioSize = bestAudio ? fmtSize(bestAudio) : 0;

  /* فيديو: نفضّل ما هو مدموج أصلاً (progressive) لأنه أسرع ولا يحتاج ffmpeg */
  const progressive = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none');
  const videoOnly = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none'));

  const heights = [...new Set(formats.map((f) => Number(f.height)).filter((h) => Number.isFinite(h) && h > 0))].sort((a, b) => b - a);
  const picked = [];

  for (const h of heights) {
    /* أعلى جودة عند هذه الدقة: مدموج إن وُجد، وإلا فيديو فقط + أفضل صوت */
    const merged = progressive.filter((f) => Number(f.height) === h).sort((a, b) => fmtSize(b) - fmtSize(a))[0];
    const vo = videoOnly.filter((f) => Number(f.height) === h).sort((a, b) => fmtSize(b) - fmtSize(a))[0];
    const base = merged || vo;
    if (!base) continue;
    const size = merged ? fmtSize(merged) : fmtSize(vo) + audioSize;
    const id = merged ? String(merged.format_id) : `${vo.format_id}+${bestAudio ? bestAudio.format_id : 'bestaudio'}`;
    const ext = merged ? String(merged.ext || 'mp4') : 'mp4';
    picked.push({
      height: h,
      label: `${h}p`,
      formatId: id,
      ext,
      merged: !!merged,
      sizeBytes: size || 0,
      vcodec: String(base.vcodec || ''),
      sizeLabel: size ? `${(size / 1048576).toFixed(1)}MB` : 'حجم غير معروف',
    });
  }

  /* ★ v5.2: نعرض كل الدقات الحقيقية المتاحة (من 4K حتى 144p) — حتى 12 خياراً
     بدل حصر القائمة في 4 دقات فقط. الواتساب يعرضها كلها في القائمة التفاعلية والنصية. */
  const wanted = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144];
  const options = [];
  for (const w of wanted) {
    const hit = picked.find((p) => p.height === w);
    if (hit && !options.some((o) => o.height === hit.height)) options.push(hit);
    if (options.length >= 12) break;
  }
  /* إن وُجدت دقات غير قياسية (مثل 600p) أضفها أيضاً — من الأعلى للأدنى */
  for (const p of picked) {
    if (options.length >= 12) break;
    if (!options.some((o) => o.height === p.height)) options.push(p);
  }
  options.sort((a, b) => b.height - a.height);
  if (!options.length && picked.length) options.push(picked[0]);

  const data = {
    ok: true,
    url,
    title: String(j.title || '').slice(0, 160),
    duration: Number(j.duration || 0),
    uploader: String(j.uploader || j.channel || '').slice(0, 80),
    thumbnail: j.thumbnail || '',
    options: options.sort((a, b) => b.height - a.height),
    audio: { formatId: bestAudio ? String(bestAudio.format_id) : 'bestaudio', sizeBytes: audioSize, ext: 'm4a' },
    heights,
  };
  return probeCachePut(url, data);
}

/* ═══════════ ٢) تنزيل دقيق (بلا إعادة ترميز) ═══════════ */
async function collect(stamp) {
  let files = [];
  try {
    files = (await fs.promises.readdir(DL_DIR)).filter((x) => x.startsWith(stamp) && !x.endsWith('.part') && !x.endsWith('.ytdl'));
  } catch { return []; }
  return files.map((f) => path.join(DL_DIR, f));
}

/**
 * ينزّل صيغة محددة.
 * @param {{formatId?:string, audioOnly?:boolean, maxMb?:number, title?:string}} opts
 */
export async function downloadExact(url, { formatId = '', audioOnly = false, maxMb = 64, title = '', duration = 0 } = {}) {
  await fs.promises.mkdir(DL_DIR, { recursive: true });
  const stamp = `dx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const tmpl = path.join(DL_DIR, `${stamp}.%(ext)s`);
  const ff = await ffmpegAvailable();
  const key = `dl:${url}:${audioOnly ? 'audio' : formatId || 'best'}:${maxMb}`;

  return dedupe(key, async () => enqueue(async () => {
    const args = [...baseArgs(url), '--no-embed-metadata', '--no-embed-thumbnail',
      '-o', tmpl, '--max-filesize', `${Math.ceil(maxMb * 1.6)}m`];
    if (ff) {
      if (process.env.FFMPEG_BIN) args.push('--ffmpeg-location', process.env.FFMPEG_BIN);
      /* ★ v4.9: أُزيل --postprocessor-args 'MergeMkvWithMp4:-c copy' — ليس نوع معالج
         صالحاً لدى yt-dlp وقد يُفشل التشغيل كله. العلم '--merge-output-format mp4'
         وحده يقوم بالدمج/remux بـ -c copy تلقائياً. */
      args.push('--merge-output-format', 'mp4');
    }
    if (audioOnly) {
      /* m4a بالنسخ إن أمكن (AAC كما هو)، وإلا mp3 */
      args.push('-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a', '--audio-quality', '0');
    } else {
      /* ★ سلسلة احتياطية: إن اختفت الصيغة المطلوبة يختار yt-dlp أفضل بديل
         بدل الفشل برسالة «Requested format is not available» */
      args.push('-f', formatId ? `${formatId}/bv*+ba/b/b` : 'bv*+ba/b/b');
    }
    /* ★★★ إصلاح «ERROR: [generic] 'mp4' is not a valid URL» (v4.9):
       الكود القديم كان يحذف العلم '--merge-output-format' فقط ويُبقي قيمته 'mp4'
       في المصفوفة، فتصبح 'mp4' وسيطاً موضعياً (رابطاً!) أمام yt-dlp.
       الآن: نحذف العلم وقيمته معاً (splice بمقدار 2) ونضيفها مرة واحدة فقط. */
    const mIdx = args.indexOf('--merge-output-format');
    if (mIdx !== -1) args.splice(mIdx, 2);
    args.push('--merge-output-format', 'mp4');
    args.push('--', url);

    let lastErr = '';
    const clients = /youtu/i.test(url) ? YOUTUBE_CLIENT_SETS.slice(0, 3) : [[]];
    try {
      /* ★ مراقبة حجم الملف على القرص: إيقاف فوري عند تجاوز الحد
         (لم يعد يُجمَع الفيديو في ذاكرة Node ⇒ لا انهيار للسيرفر) */
      const limitBytes = Math.ceil(maxMb * 1.6) * 1024 * 1024 + 4 * 1024 * 1024;
      const watch = () => {
        try {
          return fs.readdirSync(DL_DIR).filter((f) => f.startsWith(stamp)).map((f) => path.join(DL_DIR, f));
        } catch { return []; }
      };
      for (const extra of clients) {
        try {
          const timeoutMs = timeoutForDuration(duration);
          await spawnTool(BIN(), [...args, ...extra], timeoutMs, {
            maxBytes: limitBytes, watchFiles: watch, stallMs: DL_STALL_MS,
          });
          lastErr = '';
          break;
        } catch (e) {
          if (e?.tooBig) { await safePurge(await collect(stamp)); return { ok: false, tooBig: true, error: 'TOO_BIG:' + maxMb + 'MB' }; }
          lastErr = String(e?.message || e);
          const cls = classifyError(e?.raw || lastErr);
          if (cls.kind === 'unavailable') throw e;
        }
      }
      if (lastErr) {
        const cls = classifyError(lastErr);
        return { ok: false, error: lastErr.slice(0, 240), kind: cls.kind, hint: cls.hint };
      }
      const files = await collect(stamp);
      if (!files.length) return { ok: false, error: 'لم يُنتج المحمّل ملفاً' };
      const withSize = await Promise.all(files.map(async (f) => ({ f, size: (await fs.promises.stat(f)).size })));
      withSize.sort((a, b) => b.size - a.size);
      const best = withSize[0];
      /* احذف البقايا الأصغر (صوت/فيديو منفصلَين) — نبقي الناتج النهائي فقط */
      await safePurge(withSize.slice(1).map((x) => x.f));
      /* ★★★ إصلاح «هذا الفيديو غير متوفر لوجود خلل في الملف المرئي» (v4.9):
         فيديو إنستقرام (وغيره) يصل غالباً VP9/AV1 أو بترميز لا يقبلها واتساب،
         أو بلا moov atom في المقدمة (faststart). هذا المسار (قائمة الجودات)
         كان يُرسل الملف الخام بلا تطبيع — الآن: remux سريع إن كان الملف مطابقاً،
         وإلا إعادة ترميز H.264/yuv420p/AAC + faststart (نفس منطق downloader.js). */
      let normalized = !!audioOnly;
      if (!audioOnly) {
        try {
          const norm = await normalizeVideo(best.f, { timeoutMs: timeoutForDuration(duration) });
          if (norm.normalized) {
            best.f = norm.file;
            normalized = true;
            logger.info?.('dl-run', `normalize: ${norm.note || norm.method}`);
          } else {
            await safePurge([best.f]);
            return { ok: false, error: `تعذّر إصلاح/فحص الفيديو؛ لم تُرسل النسخة الخام. ${String(norm.error || norm.note || '').slice(0, 180)}` };
          }
        } catch (e) {
          logger.warn('dl-run', `normalize: ${e?.message || e}`);
          await safePurge([best.f]);
          return { ok: false, error: `فشل فحص الفيديو؛ لم تُرسل النسخة الخام. ${String(e?.message || e).slice(0, 180)}` };
        }
      }
      best.size = await fs.promises.stat(best.f).then((s) => s.size).catch(() => best.size);
      if (best.size > maxMb * 1024 * 1024) {
        await safePurge([best.f]);
        return { ok: false, error: `TOO_BIG:${(best.size / 1048576).toFixed(1)}MB`, tooBig: true };
      }
      return {
        ok: true,
        file: best.f,
        size: best.size,
        ext: (path.extname(best.f).slice(1) || (audioOnly ? 'm4a' : 'mp4')),
        kind: audioOnly ? 'audio' : 'video',
        normalized,
        title: title || '',
      };
    } catch (e) {
      const cls = classifyError(e?.raw || e?.message || '');
      logger.warn('dl-run', `${String(e?.message).slice(0, 120)}`);
      return { ok: false, error: String(e?.message || e).slice(0, 240), kind: cls.kind, hint: cls.hint };
    } finally {
      /* تنظيف كل بقايا هذا التنزيل (.part/.ytdl/.temp) — لا تراكم على القرص */
      const leftovers = await collect(stamp);
      await safePurge(leftovers.filter((f) => /\.(part|ytdl|temp)$/i.test(f)));
    }
  }));
}

export async function cleanup(file) {
  if (!file) return;
  await safePurge([file]);
}

export default { probeFormats, downloadExact, cleanup, ffmpegAvailable, DL_DIR };
