// dl-picker.js — قائمة واتساب التفاعلية للدقة/الصوت (محرك التنزيل مشترك مع Telegram)
// ─────────────────────────────────────────────────────────────────────────────
// السلوك: يرسل المستخدم رابطاً → تظهر الدقات الحقيقية والحجم التقديري + خيار الصوت.
// الاختيار والتنزيل المسبق يستعملان download() من downloader.js نفسه الذي يستعمله Telegram.
//
// ★ جديد 4.7 (إصلاح التحميل من المنصات + الاستئناف بعد إعادة التشغيل):
//  1) كل طلب تحميل يُكتب في jobs.json (data/jobs.json) بـ 4 حالات:
//        awaiting_quality → chosen → downloading → sending → done
//     فإذا أُعيد تشغيل السيرفر قبل وصول الفيديو، يُستأنف الطلب تلقائياً بعد
//     رجوع الاتصال ويُكمل التنزيل ثم يُرسل الفيديو — لا يضيع أي طلب.
//  2) كاش قرصي (dl-cache): نفس الرابط بنفس الجودة يُرسل فوراً بلا تنزيل.
//  3) الإرسال يتم بعد التنزيل مباشرة؛ الحالة لا تُعلَّم done إلا بعد نجاح الإرسال.
import fs from 'node:fs';
import { InlineKeyboard } from 'grammy';
import * as db from './db_store.js';
import * as jobs from './db_jobs.js';
import logger from './utils_logger.js';
import { f, applyFeature } from './wa_features.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { probeFormats, ffmpegAvailable } from './wa_dl-run.js';
import { cooldownLeft, markCooldown, queueDepth, queueStats, setQueueLimit } from './wa_dl-guard.js';
import { detectPlatform, download as downloadShared } from './wa_downloader.js';
import { probe as ffprobeFile } from './wa_video-normalize.js';
import { cacheGet, cachePut, cacheStats, cacheClear } from './wa_dl-cache.js';

export const PICK_TTL = 30 * 24 * 60 * 60 * 1000;
export const MAX_WA = Number(process.env.MAX_WA_MB || 64);
const WA_INLINE_LIMIT = 15 * 1024 * 1024;

/* ═══════════════ الاكتشاف ═══════════════ */
const VIDEO_RE = /https?:\/\/[^\s<>"'،؛]+/gi;

/** يستخرج أول رابط فيديو مدعوم من نص (يتجاهل الروابط القصيرة غير المدعومة) */
export function findVideoUrl(text = '') {
  const raw = String(text || '');
  const hits = raw.match(VIDEO_RE) || [];
  for (const h of hits) {
    const clean = h.replace(/[)\]}'.,،؛"']+$/g, '');
    const p = detectPlatform(clean);
    if (p && p.id !== 'other') return { url: clean, platform: p };
  }
  /* رابط بلا بروتوكول مثل youtu.be/xxx */
  const bare = raw.match(/\b((?:youtu\.be|(?:www\.)?(?:youtube|tiktok|instagram|facebook|twitter|x|soundcloud|reddit|threads|pinterest|snapchat)\.[a-z.]+)\/[^\s<>"'،؛]+)/i);
  if (bare) {
    const u = `https://${bare[1]}`.replace(/[)\]}'.,،؛"']+$/g, '');
    const p = detectPlatform(u);
    if (p && p.id !== 'other') return { url: u, platform: p };
  }
  return null;
}

/* ═══════════════ جلسات الاختيار (ذاكرة + قرص) ═══════════════ */
const picks = new Map(); // `${sid}:${chat}` → { url, platform, info, rows, at, token, msgId }
const keyOf = (sid, chat) => `${sid}:${chat}`;
const cleanPicks = () => {
  const now = Date.now();
  for (const [k, v] of picks) if (now - v.at > PICK_TTL) picks.delete(k);
  if (picks.size > 300) picks.delete(picks.keys().next().value);
};

const humanMb = (b) => (b ? `${(b / 1048576).toFixed(1)}MB` : '—');
const durLabel = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '—');
// نسخة مفتاح جديدة تُبطل ملفات الفيديو المحفوظة قبل فحص قابلية التشغيل.
const tagOf = (pick) => (pick.audio ? 'audio' : `wa-playable-v3:${pick.height || 0}p`);

/**
 * ★ v4.8 إصلاح «Cannot read properties of undefined (reading 'undefined')»:
 * Baileys ينهار داخل generateWAMessageFromContent عندما يُمرَّر quoted بلا جسم
 * رسالة (message) — كما في استئناف التحميل بعد إعادة التشغيل حيث يُبنى quoted
 * من { key } فقط. القاعدة: لا يُمرَّر quoted إلا إن كان فيه key.id وجسم رسالة.
 */
const safeQuoted = (q) => (q && q.key && q.key.id && q.message ? q : null);

/** ★ فكّ جميع أشكال الرسائل الملفوفة (viewOnce/ephemeral/documentWithCaption...) — v10.5 */
const innerOf = (m) => {
  let inner = m?.message || {};
  for (let i = 0; i < 6; i++) {
    const next = inner?.ephemeralMessage?.message || inner?.viewOnceMessage?.message
      || inner?.viewOnceMessageV2?.message || inner?.viewOnceMessageV2Extension?.message
      || inner?.documentWithCaptionMessage?.message || inner?.associatedChildMessage?.message
      || inner?.editedMessage?.message || inner?.deviceSentMessage?.message || null;
    if (!next) break;
    inner = next;
  }
  return inner || {};
};

/** يبني خيارات القائمة: كل الدقات (من الأكبر للأصغر) + خيار الصوت */
export function buildOptions(info) {
  const rows = [];
  for (const o of (info.options || []).slice(0, 12)) {
    rows.push({
      id: `dlq|${o.height}`,
      title: `🎬 ${o.label} · ${o.sizeLabel}`.slice(0, 24),
      description: `${o.merged ? 'جاهز بلا دمج' : 'فيديو+صوت'} · ${o.ext}`.slice(0, 72),
      height: o.height,
      formatId: o.formatId,
      estBytes: o.sizeBytes,
      audio: false,
    });
  }
  const asize = info.audio?.sizeBytes ? humanMb(info.audio.sizeBytes) : '';
  rows.push({
    id: 'dlq|audio',
    title: `🎧 صوت فقط MP3${asize ? ` · ${asize}` : ''}`.slice(0, 24),
    description: 'استخراج الصوت بدون فيديو (أسرع وأصغر)'.slice(0, 72),
    formatId: info.audio?.formatId || 'bestaudio',
    estBytes: info.audio?.sizeBytes || 0,
    audio: true,
  });
  return rows;
}

function menuText({ platform, info, rows }) {
  const lines = [
    `🎬 *${(info.title || 'رابط فيديو').slice(0, 90)}*`,
    `│ ${platform.label}${info.uploader ? ` · ${info.uploader}` : ''}`,
    `│ ⏱️ المدة: ${durLabel(info.duration)}`,
    `│ 📦 حد واتساب: ${MAX_WA}MB`,
    ...(info.synthetic ? ['│ ℹ️ تعذّر قراءة الأحجام مسبقاً — سيظهر الحجم بعد الاختيار مباشرة'] : []),
    '',
    '*اختر الجودة (من الأعلى إلى الأقل):*',
    ...rows.map((r, i) => `*${i + 1}.* ${r.title}`),
    '',
    '↩️ أو ردّ برقم الاختيار (مثال: `1`) — أو `0` للإلغاء.',
    `⏳ تنتهي القائمة بعد ١٠ دقائق — ولو أُعيد تشغيل السيرفر يُستأنف الطلب تلقائياً.`,
  ];
  return lines.join('\n');
}

/**
 * ★ v4.8: قائمة بديلة بكل الدقات عندما يفشل فحص الرابط (حجب يوتيوب/بطء/نسخة أداة قديمة)
 * — بدل رسالة خطأ فقط. الاختيار يستخدم سلّم yt-dlp فينزل أفضل ما هو متاح عند تلك الدقة.
 */
const SYNTH_HEIGHTS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144];
function syntheticInfo(url) {
  const options = SYNTH_HEIGHTS.map((h) => ({
    height: h,
    label: h >= 2160 ? `${h}p (4K+)` : `${h}p`,
    formatId: `bv*[height=${h}]+ba/b[height<=${h}]`,
    ext: 'mp4',
    merged: false,
    sizeBytes: 0,
    sizeLabel: 'الحجم بعد الاختيار',
  }));
  return {
    ok: true, url, title: '', duration: 0, uploader: '', thumbnail: '',
    options, audio: { formatId: 'bestaudio', sizeBytes: 0, ext: 'm4a' },
    heights: SYNTH_HEIGHTS, synthetic: true,
  };
}

/** ينشئ سجل مهمة دائم (disk) لطلب التحميل */
function saveJob(rt, chat, job) {
  const sid = rt.id;
  const id = job.id || `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  jobs.putDownload(id, {
    ...job,
    id,
    sid,
    chat,
    at: Date.now(),
  });
  return id;
}

/**
 * ★ تسريع: تنزيل مسبق صامت لأعلى جودة في الخلفية، حتى يكون الإرسال فورياً
 * عند اختيار المستخدم (يُتخطّى إن كان الطابور مشغولاً أو الحجم أكبر من الحد).
 */
function prefetchTop(rt, url, info) {
  try {
    if (String(process.env.DL_PREFETCH || '1') === '0') return;
    const top = (info?.options || [])[0];
    if (!top) return;
    if (top.sizeBytes && top.sizeBytes > MAX_WA * 1024 * 1024) return;
    const prefetchTag = `wa-playable-v3:${top.height || 0}p`;
    if (cacheGet(url, prefetchTag)) return;
    if (queueDepth() > 0) return;
    const t = setTimeout(() => {
      try {
        if (queueDepth() > 0 || cacheGet(url, prefetchTag)) return;
        downloadShared(url, { quality: String(top.height || 720), maxMb: MAX_WA })
          .then((r) => {
            if (r?.ok && (r.kind === 'audio' || r.normalized === true)) {
              const actualHeight = Number(r.quality) || Number(top.height) || 720;
              cachePut(url, `wa-playable-v3:${actualHeight}p`, r.file, { ext: r.ext || 'mp4', title: info.title || r.title || '', normalized: r.normalized === true });
            } else if (r?.file) fs.promises.rm(r.file, { force: true }).catch(() => {});
          })
          .catch(() => {});
      } catch { /* معزول */ }
    }, 1200);
    t.unref?.();
  } catch { /* معزول */ }
}

/**
 * يعرض قائمة الجودة لرابط. يعيد { shown:true } أو { shown:false, reason }.
 */
export async function offerQuality(rt, msg, url, platform, { chat = null, quoted = null } = {}) {
  cleanPicks();
  const target = chat || msg?.key?.remoteJid;
  if (!target) return { shown: false, reason: 'no-chat' };
  /* ★ v10.4 — ردّ فوري لحظة استلام الرابط: إشعار سريع يُرسل قبل أي فحص شبكة
     (probeFormats قد يستغرق ثوانٍ) فيشعر المستخدم أن المعالجة بدأت فوراً،
   ويُحذف تلقائياً بعد ظهور القائمة. */
  /* ★ v10.5 — إشعار فوري محذوف لاحقاً (يُبقي الإحساس بالاستجابة الفورية) */
  const instantAck = await rt.sock.sendMessage(target, { text: `⚡ تم استلام الرابط (${platform?.label || 'رابط'}) — جارٍ تحليل الجودات…` }, safeQuoted(quoted) ? { quoted } : {}).catch(() => null);
  let info = await probeFormats(url);
  if (!info.ok) {
    /* ★ v4.8: للمنصات المعروفة (يوتيوب/تيك توك…) نعرض قائمة الدقات الكاملة بدل الفشل —
       لأن فشل الفحص المسبق لا يعني فشل التنزيل نفسه */
    if (platform?.id && platform.id !== 'other') {
      info = syntheticInfo(url);
    } else {
      const body = info.hint
        ? `⚠️ تعذّر قراءة الرابط: ${String(info.error).slice(0, 160)}\n💡 ${info.hint}`
        : `⚠️ تعذّر قراءة الرابط: ${String(info.error || 'سبب غير معروف').slice(0, 180)}`;
      await rt.sock.sendMessage(target, { text: body }, safeQuoted(quoted) ? { quoted } : {}).catch(() => {});
      return { shown: false, reason: 'probe-failed', info };
    }
  }
  if (!info.options?.length) {
    await rt.sock.sendMessage(target, { text: '⚠️ لا توجد دقات فيديو متاحة لهذا الرابط. جرّب رابطاً آخر.' }).catch(() => {});
    return { shown: false, reason: 'no-formats' };
  }

  const rows = buildOptions(info);
  const token = Math.random().toString(36).slice(2, 8);
  picks.set(keyOf(rt.id, target), { url, platform, info, rows, at: Date.now(), token, msgId: msg?.key?.id || '' });

  /* ★ الحفظ الدائم: يبقى الطلب «بانتظار اختيار الجودة» حتى لو أُعيد التشغيل */
  saveJob(rt, target, {
    state: 'awaiting_quality',
    url,
    platformId: platform?.id || '',
    title: info.title || '',
    duration: info.duration || 0,
    uploader: info.uploader || '',
    options: (info.options || []).map((o) => ({ height: o.height, label: o.label, formatId: o.formatId, ext: o.ext, merged: !!o.merged, sizeLabel: o.sizeLabel, sizeBytes: o.sizeBytes })),
    audio: info.audio || null,
    token,
    msgId: msg?.key?.id || '',
    quotedId: msg?.key?.id || '',
    quotedFromMe: !!msg?.key?.fromMe,
    quotedParticipant: msg?.key?.participant || '',
  });

  /* ★ تسريع: نبدأ تنزيل أعلى جودة في الخلفية ليصل الفيديو فوراً عند الاختيار */
  prefetchTop(rt, url, info);

  /* ★ v10.5 — تحليل الذكي انتقل للخلفية: كان ينتظر حتى ٦ ثوانٍ قبل ظهور القائمة.
     الآن القائمة تُرسل فوراً، وسطر الذكاء يصل بعدها برسالة منفصلة إن نجح. */
  const sent = await rt.sock.sendMessage(target, { text: menuText({ platform, info, rows }) }, safeQuoted(quoted) ? { quoted } : {}).catch(() => null);
  if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
  void (async () => {
    try {
      const { aiPlan } = await import('./wa_dl-ai.js');
      const plan = await Promise.race([
        aiPlan({ url, platform, info, phone: rt.rec?.phone, maxMb: MAX_WA }),
        new Promise((res) => { const t = setTimeout(() => res({ line: '' }), 6000); t.unref?.(); }),
      ]);
      if (plan?.line) await rt.sock.sendMessage(target, { text: `🤖 ${plan.line}` }).catch(() => {});
    } catch { /* معزول */ }
  })();
  /* قائمة تفاعلية فوق النص — إن رفضها العميل يبقى النص المرقّم صالحاً */
  await sendListMenu(rt.sock, target, {
    title: '⚡ اختر الجودة',
    body: `${(info.title || '').slice(0, 70)}\nاختر الجودة أو الصوت فقط:`,
    footer: `⏳ صالحة ١٠ دقائق · ${MAX_WA}MB`,
    buttonText: '🎬 الجودات',
    rows: rows.map((r) => ({ id: r.id, title: r.title, description: r.description })),
    sectionPrefix: '🎬 اختر',
  }).catch(() => 'failed');
  /* حذف إشعار «جارٍ التحليل» بعد ظهور القائمة — محادثة نظيفة */
  if (instantAck?.key) { try { await rt.sock.sendMessage(target, { delete: instantAck.key }); } catch { /* غير حاسم */ } }

  return { shown: true, info, rows, token };
}

/* ═══════════════ إرسال الملف ═══════════════ */
export function canSendInlineVideo(res, size, limit = WA_INLINE_LIMIT) {
  return res?.kind === 'video' && res.normalized === true
    && Number(size) <= Number(limit) && /\.mp4$/i.test(String(res.file || ''));
}

async function sendFile(rt, chat, res, { quoted = null } = {}) {
  /* ★ v4.8: quoted آمن فقط — هذا كان سبب «تعذّر إرساله: Cannot read properties of undefined» */
  const opt = safeQuoted(quoted) ? { quoted } : {};
  const name = String(res.title || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 70) || 'file';
  const stat = await fs.promises.stat(res.file);
  if (res.kind === 'video' && res.normalized !== true) {
    throw new Error('رُفض إرسال الفيديو لأن فحص التشغيل/التطبيع لم ينجح؛ لم يُرسل ملف غير موثوق.');
  }
  const ext = String(res.ext || String(res.file).split('.').pop() || 'mp4').toLowerCase();
  const mime = ({ mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' })[ext] || 'application/octet-stream';
  const media = { url: res.file };
  const caption = `✅ ${name}\n📦 ${humanMb(stat.size)}${res.kind === 'audio' ? ' · 🎧 MP3' : ''}`;

  if (res.kind === 'audio') {
    await rt.sock.sendMessage(chat, {
      audio: media, mimetype: 'audio/mpeg', fileName: `${name}.mp3`, ptt: false,
    }, opt);
    await rt.sock.sendMessage(chat, { text: caption }, opt).catch(() => {});
    return;
  }
  try {
    if (canSendInlineVideo(res, stat.size)) {
      /* ffprobe يقرأ الملف من القرص؛ لا نحمّل الفيديو كاملاً إلى ذاكرة Node. */
      let dims = {};
      try {
        const pr = await ffprobeFile(res.file);
          if (pr.ok) dims = { width: pr.width || undefined, height: pr.height || undefined, seconds: Math.max(1, Math.round(pr.duration || 0)) };
      } catch { /* اختياري */ }
      const sent = await rt.sock.sendMessage(chat, {
        video: media, mimetype: 'video/mp4', fileName: `${name}.mp4`, caption,
        gifPlayback: false, jpegThumbnail: undefined, supportsStreaming: true,
        ...dims,
      }, opt);
      if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
      return { sentAs: 'video' };
    }
  } catch (e) {
    logger.warn('dl-picker', `video-send: ${e.message} — سيتحوّل إلى ملف`);
  }
  const sent = await rt.sock.sendMessage(chat, {
    document: media, mimetype: mime, fileName: `${name}.${ext}`, caption,
  }, opt);
  if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
  return { sentAs: 'document' };
}

/* ═══════════════ تنفيذ الاختيار ═══════════════ */
/**
 * ينفّذ اختيار المستخدم: يتحقق من الكاش → ينزّل → يرسل → يعلّم المهمة done.
 * @param {{height?:number,formatId?:string,audio?:boolean}} pick
 * @param {{quoted?:object, jobId?:string, resumed?:boolean, silentCooldown?:boolean}} opts
 * @returns {Promise<boolean>}
 */
export async function runPick(rt, chat, pick, { quoted = null, jobId = '', resumed = false } = {}) {
  /* ★ v10.5 — أصل أسرع: جرّب الكاش قبل كل شيء (حتى قبل التهدئة) */
  const audioOnly = !!pick.audio;
  const sid = rt.id;

  /* ★ كاش: نفس الرابط ونفس الجودة ⇒ إرسال فوري بلا تنزيل */
  const cached = pick.url ? cacheGet(pick.url, tagOf(pick)) : null;
  if (cached) {
    const t0 = Date.now();
    try {
      const delivery = await sendFile(rt, chat, { file: cached.file, size: cached.size, kind: audioOnly ? 'audio' : 'video', normalized: audioOnly || cached.normalized === true, title: cached.title || pick.title || '', ext: cached.ext }, { quoted });
      if (jobId) jobs.putDownload(jobId, { state: 'done', doneAt: Date.now(), cached: true });
      await rt.sock.sendMessage(chat, { text: `⚡ أُرسل فوراً من الكاش (${humanMb(cached.size)} · ${((Date.now() - t0) / 1000).toFixed(2)}ث)${delivery?.sentAs === 'document' ? ' · أُرسل كمرفق احتياطي' : ''}` }).catch(() => {});
      db.get().stats.downloads = (db.get().stats.downloads || 0) + 1;
      db.save(1500);
      return true;
    } catch (e) {
      logger.warn('dl-picker', `cache-send: ${e.message}`);
      /* الكاش تالف/فشل إرسال ⇒ نُنزّل من جديد */
    }
  }

  if (!resumed) {
    const cd = cooldownLeft(sid);
    if (cd > 0) {
      await rt.sock.sendMessage(chat, { text: `⏳ انتظر ${Math.ceil(cd / 1000)} ثانية قبل طلب تحميل آخر (حماية السيرفر).` }).catch(() => {});
      return true;
    }
    markCooldown(sid, 3000);
  }

  if (jobId) jobs.putDownload(jobId, { state: 'downloading', startedAt: Date.now(), attempts: (jobs.getDownload(jobId)?.attempts || 0) + 1 });

  /* ★ v10.5 — ردّ فوري لحظة اختيار الجودة: إشعار يُرسل قبل أي شيء آخر */
  if (!resumed) {
    await rt.sock.sendMessage(chat, { text: `⚡ تم اختيار ${audioOnly ? 'الصوت MP3' : `${pick.height}p`} — بدء التحميل الآن…` }).catch(() => {});
  }
  const status = resumed ? null : await rt.sock.sendMessage(chat, {
    text: `⏳ أُنزّل ${audioOnly ? 'الصوت MP3' : `${pick.height}p`}…\n${queueDepth() > 1 ? `🚦 في الطابور (${queueDepth()})` : '▶️ بدأ الآن'}`,
  }).catch(() => null);
  const edit = async (t) => {
    if (status?.key) await rt.sock.sendMessage(chat, { text: t, edit: status.key }).catch(() => {});
    else if (resumed) await rt.sock.sendMessage(chat, { text: t }).catch(() => {});
  };
  if (resumed) await rt.sock.sendMessage(chat, { text: `♻️ استئناف طلب تحميل بعد إعادة تشغيل السيرفر — ${audioOnly ? 'الصوت' : `${pick.height}p`}` }).catch(() => {});

  const t0 = Date.now();
  // نفس المحرك والسلّم المستخدمين من لوحة تيليجرام؛ لا تستخدم dl-run كمسار تنزيل ثانٍ.
  const requestedQuality = audioOnly ? 'audio' : String(pick.height || 720);
  const res = await downloadShared(pick.url, { quality: requestedQuality, maxMb: MAX_WA })
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));

  if (!res.ok) {
    /* تجاوز الحجم: انزل لأقرب دقة أفضل بدل الفشل */
    if (res.tooBig && Array.isArray(pick.options) && pick.options.length) {
      const lower = pick.options.filter((o) => Number(o.height) < Number(pick.height || 0)).sort((a, b) => Number(b.height) - Number(a.height))[0];
      if (lower) {
        await edit(`⚠️ الحجم أكبر من ${MAX_WA}MB — أُنزّل ${lower.label} بدلاً منها…`);
        const r2 = await downloadShared(pick.url, { quality: String(lower.height), maxMb: MAX_WA }).catch((e) => ({ ok: false, error: String(e.message) }));
        if (r2.ok) {
          const actualHeight2 = Number(r2.quality) || Number(lower.height);
          const put2 = (r2.kind === 'audio' || r2.normalized === true)
            ? cachePut(pick.url, `wa-playable-v3:${actualHeight2}p`, r2.file, { ext: r2.ext || 'mp4', title: pick.title || r2.title, normalized: r2.normalized === true })
            : null;
          const file2 = put2 || { file: r2.file, size: r2.size };
          try {
            const delivery = await sendFile(rt, chat, { ...r2, file: file2.file, size: file2.size }, { quoted });
            if (jobId) jobs.putDownload(jobId, { state: 'done', doneAt: Date.now(), height: lower.height });
            await edit(`✅ تم — ${actualHeight2}p · ${humanMb(file2.size)}${delivery?.sentAs === 'document' ? ' · أُرسل كمرفق احتياطي' : ''} · ${((Date.now() - t0) / 1000).toFixed(1)}ث`);
          } catch (e) {
            await edit(`⚠️ نُزّل الملف لكن تعذّر إرساله: ${String(e.message).slice(0, 160)}`);
          }
          if (!put2) await fs.promises.rm(r2.file, { force: true }).catch(() => {});
          return true;
        }
      }
    }
    if (jobId) jobs.putDownload(jobId, { state: 'failed', failedAt: Date.now(), error: String(res.error || '').slice(0, 200) });
    const hint = res.hint ? `\n💡 ${res.hint}` : '';
    await edit(`⚠️ تعذّر التحميل: ${String(res.error || 'سبب غير معروف').slice(0, 220)}${hint}`);
    return true;
  }

  if (!audioOnly && res.normalized !== true) {
    await fs.promises.rm(res.file, { force: true }).catch(() => {});
    if (jobId) jobs.putDownload(jobId, { state: 'failed', failedAt: Date.now(), error: 'video-normalization-failed' });
    await edit('⚠️ لم أرسل المقطع لأن تحويله إلى صيغة واتساب وفحصه فشلا؛ الملف الذي تم تنزيله غير موثوق وقد لا يعمل. تحقق من تثبيت ffmpeg على السيرفر أو جرّب جودة أقل.');
    return true;
  }

  /* ★ التنزيل نجح: احفظ في الكاش أولاً (يبقى الملف للإرسال) */
  const actualHeight = audioOnly ? 0 : (Number(res.quality) || Number(pick.height) || 720);
  const actualTag = audioOnly ? 'audio' : `wa-playable-v3:${actualHeight}p`;
  const put = (res.kind === 'audio' || res.normalized === true)
    ? cachePut(pick.url, actualTag, res.file, { ext: res.ext || 'mp4', title: pick.title || res.title, normalized: res.normalized === true })
    : null;
  const file = put || { file: res.file, size: res.size };

  if (jobId) jobs.putDownload(jobId, { state: 'sending', file: file.file, size: file.size, sendingAt: Date.now() });
  try {
    const delivery = await sendFile(rt, chat, { ...res, file: file.file, size: file.size, title: pick.title || res.title }, { quoted });
    /* ★ لا تُعلَّم done إلا بعد نجاح الإرسال */
    if (jobId) jobs.putDownload(jobId, { state: 'done', doneAt: Date.now() });
    await edit(`✅ تم التحميل — ${audioOnly ? 'MP3' : `${actualHeight}p`}${actualHeight && actualHeight < Number(pick.height || 0) ? ' (نزول تلقائي لتجاوز الحجم/عدم توفر الجودة)' : ''} · ${humanMb(file.size)}${delivery?.sentAs === 'document' ? ' · أُرسل كمرفق احتياطي' : ''} · ${((Date.now() - t0) / 1000).toFixed(1)}ث`);
    db.get().stats.downloads = (db.get().stats.downloads || 0) + 1;
    db.save(1500);
  } catch (e) {
    if (jobId) jobs.putDownload(jobId, { state: 'chosen', sendError: String(e.message).slice(0, 160) });
    await edit(`⚠️ نُزّل الملف (${humanMb(file.size)}) لكن تعذّر إرساله: ${String(e.message).slice(0, 160)}`);
  } finally {
    if (!put) await fs.promises.rm(res.file, { force: true }).catch(() => {});
  }
  return true;
}

/* ═══════════════ معالجة الردود (رقم أو زر) ═══════════════ */
/**
 * يلتقط رد المستخدم على قائمة الجودة (نص رقم / زر تفاعلي).
 * @returns {Promise<boolean>} true إذا كان الرد للقائمة
 */
export async function handlePickResponse(rt, msg) {
  const chat = msg?.key?.remoteJid;
  if (!chat) return false;
  cleanPicks();
  const pick = picks.get(keyOf(rt.id, chat));
  if (!pick) return false;
  if (Date.now() - pick.at > PICK_TTL) { picks.delete(keyOf(rt.id, chat)); return false; }

  const inner = innerOf(msg);
  const fromButton = selectedRowId(inner);
  const text = String(
    inner.conversation || inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption || inner.videoMessage?.caption || '',
  ).trim();

  const P = rt.rec.prefix || '.';
  let choice = null;
  let cancel = false;

  if (fromButton?.startsWith('dlq|')) {
    const v = fromButton.slice(4);
    choice = v === 'audio' ? pick.rows.find((r) => r.audio) : pick.rows.find((r) => String(r.height) === v);
  } else if (text) {
    if (text.startsWith(P) || text.startsWith('/')) return false; // أمر آخر — لا نعترضه
    if (/^(0|الغاء|إلغاء|cancel)$/i.test(text)) cancel = true;
    else if (/^\d+$/.test(text)) choice = pick.rows[Number(text) - 1] || null;
  }
  if (!choice && !cancel) return false;

  picks.delete(keyOf(rt.id, chat));
  if (cancel) {
    const pending = jobs.downloadsOf(rt.id, ['awaiting_quality']).filter((j) => j.chat === chat);
    for (const j of pending) jobs.putDownload(j.id, { state: 'cancelled' });
    await rt.sock.sendMessage(chat, { text: '✅ أُلغيت القائمة. أرسل الرابط من جديد عند الحاجة.' }).catch(() => {});
    return true;
  }

  /* ★ اربط الحالة الدائمة بالمهمة المحفوظة (awaiting_quality لنفس الدردشة) */
  const job = jobs.downloadsOf(rt.id, ['awaiting_quality']).filter((j) => j.chat === chat && j.url === pick.url).pop();
  const jobId = job?.id || saveJob(rt, chat, {
    state: 'chosen',
    url: pick.url,
    platformId: pick.platform?.id || '',
    title: pick.info?.title || '',
    duration: pick.info?.duration || 0,
    options: (pick.info?.options || []),
    token: pick.token,
  });
  if (job) {
    jobs.putDownload(jobId, {
      state: 'chosen',
      chosenAt: Date.now(),
      height: choice.audio ? 0 : choice.height,
      formatId: choice.formatId,
      audioOnly: !!choice.audio,
      title: pick.info?.title || '',
      duration: pick.info?.duration || 0,
      options: (pick.info?.options || []).map((o) => ({ height: o.height, label: o.label, formatId: o.formatId, ext: o.ext, merged: !!o.merged, sizeLabel: o.sizeLabel, sizeBytes: o.sizeBytes })),
      quotedId: msg?.key?.id || '',
      quotedFromMe: !!msg?.key?.fromMe,
      quotedParticipant: msg?.key?.participant || '',
      msgId: msg?.key?.id || '',
    });
  }

  await runPick(rt, chat, {
    ...choice,
    url: pick.url,
    title: pick.info?.title || '',
    duration: pick.info?.duration || 0,
    options: pick.info?.options || [],
  }, { quoted: msg, jobId });
  return true;
}

/* ═══════════════ الاستئناف بعد إعادة التشغيل ═══════════════ */
/**
 * يستأنف كل طلبات التحميل غير المكتملة لهذه الجلسة.
 *  • chosen / downloading / sending → يُكمل التنزيل ثم يُرسل الفيديو.
 *  • awaiting_quality → يُعيد عرض قائمة الجودة (لأن الاختيار لم يصل بعد).
 */
export async function resumeDownloads(rt, { limit = 8 } = {}) {
  const out = { resumed: 0, menus: 0, failed: 0 };
  if (!rt?.rec || rt.stopped || !rt.sock) return out;
  const open = jobs.downloadsOf(rt.id, ['chosen', 'downloading', 'sending']).slice(-limit);
  for (const job of open) {
    if (rt.stopped || !rt.sock) break;
    try {
      const quoted = job.quotedId
        ? { key: { remoteJid: job.chat, id: job.quotedId, fromMe: !!job.quotedFromMe, participant: job.quotedParticipant || undefined } }
        : null;
      await runPick(rt, job.chat, {
        height: Number(job.height || 0),
        formatId: job.formatId || '',
        audio: !!job.audioOnly,
        url: job.url,
        title: job.title || '',
        duration: Number(job.duration || 0),
        options: job.options || [],
      }, { quoted, jobId: job.id, resumed: true });
      out.resumed++;
    } catch (e) {
      out.failed++;
      logger.warn('dl-picker', `resume ${job.id}: ${e.message}`);
      jobs.putDownload(job.id, { state: 'failed', error: String(e.message).slice(0, 160) });
    }
    await new Promise((r) => { const t = setTimeout(r, 800); t.unref?.(); });
  }

  /* قوائم الجودة التي لم يختر صاحبها بعد */
  for (const job of jobs.downloadsOf(rt.id, ['awaiting_quality']).slice(-3)) {
    if (rt.stopped || !rt.sock) break;
    if (Date.now() - Number(job.at || 0) > PICK_TTL) { jobs.putDownload(job.id, { state: 'expired' }); continue; }
    const platform = detectPlatform(job.url);
    if (!platform) continue;
    try {
      await offerQuality(rt, { key: { remoteJid: job.chat, id: job.msgId || '' } }, job.url, platform, { chat: job.chat });
      out.menus++;
    } catch (e) { logger.warn('dl-picker', `resume-menu: ${e.message}`); }
  }
  void jobs.flush();
  return out;
}

/* ═══════════════ نقطة الدخول من runtime ═══════════════ */
/**
 * يُستدعى على كل رسالة واردة: إن كان فيها رابط فيديو والميزة مفعّلة، يعرض القائمة.
 * @returns {Promise<boolean>} true إذا عُرضت القائمة (لا تُنفَّذ الأوامر بعدها)
 */
export async function autoOffer(rt, msg) {
  const s = rt?.rec;
  if (!s || !msg?.key?.id) return false;
  if (!f(s, 'dl_picker_enabled', true)) return false;
  if (!f(s, 'dl_enabled', true)) return false;
  if (rt.outgoing?.has(msg.key.id)) return false;

  const chat = String(msg.key.remoteJid || '');
  if (chat === 'status@broadcast' || chat.endsWith('@newsletter')) return false;

  const inner = innerOf(msg);
  const text = String(
    inner.conversation || inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption || inner.videoMessage?.caption ||
    inner.documentMessage?.caption || '',
  );
  if (!text) return false;
  const found = findVideoUrl(text);
  if (!found) return false;

  /* منصة موقوفة لهذا الرقم؟ نحترم الإعداد */
  if (!f(s, found.platform.key, true)) return false;
  /* في الوضع الخاص لا نخدم إلا رسائل المالك */
  const publicMode = (s.mode || 'private') === 'public';
  if (!msg.key.fromMe && !publicMode) return false;

  const r = await offerQuality(rt, msg, found.url, found.platform, { quoted: msg });
  return !!r.shown;
}

/* ═══════════════ لوحة المطور: تشغيل/إيقاف + إحصاء ═══════════════ */
export function installDlPickerDev(bot, manager, ctl) {
  const dev = (ctx) => db.isDev(ctx.from.id);
  bot.command(['dlpanel', 'لوحة_التحميل'], async (ctx) => {
    if (!dev(ctx)) return ctx.reply(`👑 للمطور فقط. معرفك: ${ctx.from.id}`);
    const on = (v) => (v ? '✅' : '❌');
    const q = queueStats();
    const cs = cacheStats();
    const rec = db.allSessions()[0];
    const enabled = rec ? f(rec, 'dl_picker_enabled', true) : true;
    const pend = rec ? jobs.downloadsOf(rec.id, ['chosen', 'downloading', 'sending', 'awaiting_quality']).length : 0;
    const kb = new InlineKeyboard()
      .text(`${on(enabled)} قائمة الجودة التلقائية (كل الجلسات)`, 'dlset:toggle').row()
      .text('🧹 تفريغ الكاش', 'dlset:cache').row()
      .text('🔁 تحديث', 'dlset:refresh');
    await ctx.reply(
      `⬇️ *لوحة التحميل للمطور*\\n▬▬▬▬▬▬▬\\n` +
      `│ قائمة الجودة: ${on(enabled)}\\n` +
      `│ حد التزامن: ${q.limit} · بالانتظار: ${q.waiting} · نشط: ${q.active}\\n` +
      `│ نُفّذ: ${q.served} · فشل: ${q.failed} · رُفض: ${q.rejected}\\n` +
      `│ آخر تنزيل: ${q.lastMs ? (q.lastMs / 1000).toFixed(1) + 'ث' : '—'}\\n` +
      `│ كاش: ${cs.entries} ملف · ${cs.mb}/${cs.maxMb}MB\\n` +
      `│ طلبات غير مكتملة (تُستأنف): ${pend}\\n` +
      `│ حد واتساب: ${MAX_WA}MB · ffmpeg: ${(await ffmpegAvailable()) ? '✅' : '❌'}`,
      { parse_mode: 'Markdown', reply_markup: kb },
    );
  });
  bot.callbackQuery('dlset:refresh', async (ctx) => { await ctx.answerCallbackQuery({ text: 'محدّث' }); return ctx.deleteMessage?.().catch(() => {}); });
  bot.callbackQuery('dlset:cache', async (ctx) => {
    if (!dev(ctx)) return ctx.answerCallbackQuery({ text: 'للمطور فقط', show_alert: true });
    cacheClear();
    return ctx.answerCallbackQuery({ text: '🧹 فُرّغ الكاش', show_alert: true });
  });
  bot.callbackQuery('dlset:toggle', async (ctx) => {
    if (!dev(ctx)) return ctx.answerCallbackQuery({ text: 'للمطور فقط', show_alert: true });
    const sessions = db.allSessions();
    const cur = sessions.length ? f(sessions[0], 'dl_picker_enabled', true) : true;
    for (const s of sessions) await applyFeature(s, 'dl_picker_enabled', !cur, manager?.get?.(s.id));
    db.save(200);
    await ctx.answerCallbackQuery({ text: !cur ? `✅ فُعّلت على ${sessions.length} جلسة` : `⛔ أُوقفت على ${sessions.length} جلسة`, show_alert: true });
    return ctx.reply(`✅ قائمة الجودة الآن: ${!cur ? 'مفعّلة' : 'موقوفة'} على ${sessions.length} جلسة.`);
  });
  ctl.dlPicker = { picks, autoOffer, handlePickResponse, resumeDownloads };
}

export default {
  findVideoUrl, offerQuality, handlePickResponse, autoOffer, resumeDownloads,
  buildOptions, installDlPickerDev, runPick, PICK_TTL,
};
