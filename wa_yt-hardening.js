// yt-hardening.js — تقوية محرك يوتيوب (موحّد بين الواتساب وتليجرام)
// ─────────────────────────────────────────────────────────────────────────────
// سبب الأعطال الحقيقي المؤكَّد بالتجربة على هذا السيرفر:
//   ERROR: [youtube] Sign in to confirm you're not a bot
// أي أن يوتيوب يحجب عنوان IP لمراكز البيانات، لا أن الكود خاطئ.
// هذا الملف لا يدّعي تجاوز الحجب؛ بل يقلّل احتمال وقوعه ويوضّح الحل الحقيقي:
//   • تدوير أوسع لمجموعات player_client (tv / web_embedded / mweb / android_vr / ios …)
//   • دعم كوكيز حقيقية (ملف cookies.txt) ودعم PO Token / visitorData عند توفرهما
//   • كشف دقيق لنوع الخطأ ورسالة إرشادية واحدة صحيحة بدل «فشل التحميل»
//   • فحص صحة المحرك (doctor) لأمر المطور
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { resolveToolSync, envWithPath, commandFor, toolsReport } from './wa_tool-path.js';

const BIN = () => process.env.YTDLP_BIN || 'yt-dlp';
export const cookiesPath = () => process.env.YTDLP_COOKIES || path.join(config.dataDir, 'cookies.txt');
/** لا يلزم ملف كوكيز للروابط العامة؛ يُستخدم فقط إن رفعه المشغّل اختيارياً. */
export const hasCookies = () => { try { return fs.existsSync(cookiesPath()) && fs.statSync(cookiesPath()).size > 40; } catch { return false; } };

/** مجموعات تجاوز الكشف — تُجرَّب بالترتيب. لا تُستَخدم معها كوكيز إن لم توجد. */
export const YOUTUBE_CLIENT_SETS = [
  [],
  ['--extractor-args', 'youtube:player_client=tv'],
  ['--extractor-args', 'youtube:player_client=web_embedded'],
  ['--extractor-args', 'youtube:player_client=mweb'],
  ['--extractor-args', 'youtube:player_client=android_vr'],
  ['--extractor-args', 'youtube:player_client=ios'],
  ['--extractor-args', 'youtube:player_client=web_safari,mweb'],
  ['--extractor-args', 'youtube:player_client=tv,web_embedded'],
];

/** PO Token / visitorData اختيارية عبر متغيرات البيئة (تحلّ الحجب غالباً بلا حساب) */
export function poTokenArgs() {
  const token = String(process.env.YT_PO_TOKEN || '').trim();
  const visitor = String(process.env.YT_VISITOR_DATA || '').trim();
  const parts = [];
  if (token) parts.push(`po_token=web.gvs+${token}`);
  if (visitor) parts.push(`visitor_data=${visitor}`);
  return parts.length ? ['--extractor-args', `youtube:${parts.join(';')}`] : [];
}

/** تصنيف الخطأ — يعيد نوعاً ورسالة إرشادية دقيقة */
export function classifyError(raw = '') {
  const e = String(raw || '');
  if (/Sign in to confirm you.?re not a bot|not a bot|confirm you/i.test(e))
    return {
      kind: 'botwall',
      hint: 'يوتيوب يحجب عنوان IP لهذا السيرفر (حجب روبوتات). الحل الحقيقي: ارفع ملف cookies.txt من حسابك عبر لوحة «🍪 الكوكيز»، أو اضبط YT_PO_TOKEN و YT_VISITOR_DATA، أو استخدم سيرفر/بروكسي سكني. لا يمكن تجاوز هذا الحجب من الكود وحده.',
    };
  if (/Private video|Video unavailable|removed by the uploader|members-only/i.test(e))
    return { kind: 'unavailable', hint: 'الفيديو خاص أو محذوف أو مقيّد — لا يمكن تحميله بأي أداة.' };
  if (/age|age-restricted|confirm your age/i.test(e))
    return { kind: 'age', hint: 'الفيديو مقيّد بالعمر؛ يلزم cookies.txt لحساب موثّق.' };
  if (/Requested format is not available|No video formats found/i.test(e))
    return { kind: 'format', hint: 'الصيغة غير متاحة؛ جرّب دقة أقل أو حدّث الأدوات.' };
  if (/429|Too Many Requests|rate/i.test(e))
    return { kind: 'rate', hint: 'تجاوزت حدود الطلبات مؤقتاً؛ انتظر دقائق أو استخدم كوكيز.' };
  if (/Unable to extract|player|nsig|signature/i.test(e))
    return { kind: 'player', hint: 'تغيّر مشغّل يوتيوب؛ حدّث yt-dlp من زر «تحديث الأدوات».' };
  return { kind: 'other', hint: '' };
}

function runCmd(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let p;
    try {
      const { cmd, args: argv } = commandFor(BIN());
      p = spawn(cmd, [...argv, ...args], { timeout: timeoutMs, env: envWithPath() });
    } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    p.stdout?.on('data', (c) => { out += c; });
    p.stderr?.on('data', (c) => { err += c; });
    p.on('error', (e) => { if (!done) { done = true; resolve({ code: -1, out, err: e.message }); } });
    p.on('close', (code) => { if (!done) { done = true; resolve({ code, out, err }); } });
  });
}

/** فحص صحة محرك التحميل — لعرضه في لوحة المطور */
export async function youtubeDoctor() {
  const v = await runCmd(['--version'], 15000);
  const ffTool = resolveToolSync(process.env.FFMPEG_BIN || 'ffmpeg');
  const ff = await new Promise((resolve) => {
    if (!ffTool || ffTool.missing) return resolve(false);
    const p = spawn(ffTool.cmd, ['-version'], { timeout: 8000, env: envWithPath() });
    p.on('error', () => resolve(false));
    p.on('close', (c) => resolve(c === 0));
  });
  return {
    ytdlp: v.code === 0 ? String(v.out).trim() : '',
    ytdlpOk: v.code === 0,
    ffmpeg: ff,
    cookies: hasCookies(),
    cookiesPath: cookiesPath(),
    poToken: !!process.env.YT_PO_TOKEN,
    visitorData: !!process.env.YT_VISITOR_DATA,
    node: process.execPath,
    clients: YOUTUBE_CLIENT_SETS.length,
    /* ★ مسارات الأدوات الحقيقية — تُعرض في /dlfix */
    tools: toolsReport(),
  };
}

/** اختبار تحميل حقيقي قصير (5 ثوان) لكشف الحجب مبكراً */
export async function youtubeProbe(url = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ') {
  const args = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--skip-download',
    '--js-runtimes', `node:${process.execPath}`, ...poTokenArgs(),
    ...(hasCookies() ? ['--cookies', cookiesPath()] : []), '--', url];
  const r = await runCmd(args, 60000);
  if (r.code === 0) return { ok: true };
  const c = classifyError(r.err || r.out);
  return { ok: false, kind: c.kind, hint: c.hint, raw: String(r.err || '').split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 220) };
}

export default { YOUTUBE_CLIENT_SETS, poTokenArgs, classifyError, youtubeDoctor, youtubeProbe, hasCookies, cookiesPath };
