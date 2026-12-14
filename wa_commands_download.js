// أوامر التحميل من المنصات — yt-dlp الحديث + مُحلّل سناب مباشر
// إصلاحات: سلّم جودات كامل، نزول تلقائي عند تجاوز الحجم، إرسال كملف عند ضخامة الفيديو،
// رسائل خطأ حقيقية بدل "فشل التحميل" المبهم، وتنظيف الملف المؤقت في كل المسارات.
import fs from 'node:fs';
import { reg } from './wa_commands_registry.js';
import { f } from './wa_features.js';
import {
  PLATFORMS, QUALITIES, detectPlatform, ytdlpAvailable, ytdlpVersion, ffmpegAvailable,
  download as dlDownload, info as dlInfo, updateYtdlp, MAX_TG_MB, MAX_WA_MB,
  sentCacheGet, sentCachePut, sentCacheDrop, resendCacheTtl,
} from './wa_downloader.js';
import { offerQuality } from './wa_dl-picker.js';

const on = (c) => f(c.session, 'dl_enabled', true);
const plateOn = (c, p) => f(c.session, p.key, true);
const human = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.ceil(b / 1024) + ' KB');
const WA_INLINE_LIMIT = 15 * 1024 * 1024;   // فوقه يُرسل كملف لتفادي فشل الإرسال

/** ينزّل ويرسل في المحادثة نفسها (رقمك المربوط) */
async function grab(c, url, quality = '720') {
  if (!on(c)) return c.reply('⬇️ التحميل موقوف لهذا الرقم — فعّله من الموقع ← التحميل.');
  const p = detectPlatform(url);
  if (!p) return c.reply('⚠️ منصة غير مدعومة.\n' + PLATFORMS.map((x) => '• ' + x.label).join('\n'));
  if (!plateOn(c, p)) return c.reply(`⛔ تحميل ${p.label} موقوف لهذا الرقم.`);

  /* ⚡ إقرار فوري: ريأكشن خلال أجزاء من الثانية قبل أي فحص أو تحميل */
  c.sock.sendMessage(c.chat, { react: { text: '⏳', key: c.message.key } }).catch(() => {});

  /* ⚡ إعادة إرسال فورية: نفس الرابط ضمن مدة الكاش يُرسل من الملف المحفوظ بلا إعادة تحميل */
  const hit = sentCacheGet(url);
  if (hit && fs.existsSync(hit.file)) {
    try {
      const st = await fs.promises.stat(hit.file);
      const name = String(hit.title || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
      const cap = `⚡ *${(hit.title || 'تم التحميل').slice(0, 200)}*\n│ من الكاش — أُرسل فوراً بلا إعادة تحميل\n│ الحجم: ${human(st.size)}`;
      if (hit.kind === 'audio') {
        await c.sock.sendMessage(c.chat, { audio: { url: hit.file }, mimetype: 'audio/mpeg', fileName: `${name}.mp3`, ptt: false, caption: cap }, { quoted: c.message });
      } else if (hit.normalized === true && st.size <= WA_INLINE_LIMIT && /^mp4$/i.test(hit.ext || 'mp4')) {
        await c.sock.sendMessage(c.chat, { video: { url: hit.file }, mimetype: 'video/mp4', fileName: `${name}.mp4`, caption: cap, gifPlayback: false, seconds: Math.max(1, Math.round(Number(hit.duration || 1))) }, { quoted: c.message });
      } else {
        await c.sock.sendMessage(c.chat, { document: { url: hit.file }, mimetype: 'video/mp4', fileName: `${name}.${hit.ext || 'mp4'}`, caption: cap }, { quoted: c.message });
      }
      c.sock.sendMessage(c.chat, { react: { text: '⚡', key: c.message.key } }).catch(() => {});
      if (resendCacheTtl() > 0) sentCachePut(url, hit, resendCacheTtl()); else await fs.promises.rm(hit.file, { force: true }).catch(() => {});
      return;
    } catch { sentCacheDrop(url); }
  }
  let sent = false;

  const hasTool = await ytdlpAvailable();
  const hasFfmpeg = await ffmpegAvailable();
  if (!hasTool && p.id !== 'snapchat') {
    return c.reply('⚠️ yt-dlp غير مثبت على السيرفر. ثبّت Python 3.11+ ثم شغّل:\n`python3 -m pip install --user --upgrade --break-system-packages "yt-dlp[default]==2026.10.26"`\nأو من الموقع ← التحميل ← تحديث الأدوات.');
  }

  const status = await c.reply(`⏳ أُنزّل من ${p.label} بدقة ${quality === 'audio' ? 'MP3' : quality + 'p'}…\n${String(url).slice(0, 90)}`);
  const edit = async (t) => { if (status?.key) await c.edit(status, t).catch(() => {}); else await c.reply(t).catch(() => {}); };

  let r = await dlDownload(url, { quality, maxMb: MAX_WA_MB });
  // الرقم يفضّل 1080 تلقائياً إن كان مفعّلاً وطلب المستخدم غير محدد
  if (!r.ok && quality === '720' && f(c.session, 'dl_quality_1080', false)) {
    r = await dlDownload(url, { quality: '1080', maxMb: MAX_WA_MB });
  }
  if (!r.ok) {
    await edit(`⚠️ فشل التحميل من ${p.label}:\n${String(r.error).slice(0, 320)}`);
    return;
  }

  if (r.kind === 'video' && r.normalized !== true) {
    await fs.promises.rm(r.file, { force: true }).catch(() => {});
    await edit('⚠️ أوقفت الإرسال لأن فحص الفيديو لم ينجح. لم أرسل ملفاً مضروباً؛ قد تكون المنصة حجبت الرابط أو فشل التحويل على السيرفر.');
    return;
  }

  let stat;
  try { stat = await fs.promises.stat(r.file); r.size = stat.size; r.ext = r.file.split('.').pop().toLowerCase(); }
  catch (e) {
    await fs.promises.rm(r.file, { force: true }).catch(() => {});
    await edit('⚠️ تعذّر قراءة الملف بعد التحميل: ' + e.message);
    return;
  }
  const caption = [
    `✅ *${(r.title || 'تم التحميل').slice(0, 200)}*`,
    `│ المنصة: ${p.label}`,
    `│ الحجم: ${human(r.size)}`,
    `│ الجودة: ${r.kind === 'audio' ? 'MP3' : (r.quality || quality) + 'p'}`,
    !hasFfmpeg && r.kind === 'video' ? '│ ⚠️ ffmpeg غير مثبت — قد تكون بعض الجودات اندمجت تلقائياً' : '',
    p.id === 'snapchat' && r.watermark ? `│ 🚫 العلامة: ${r.watermark}` : '',
    r.normalized ? `│ ✅ الصيغة: مطابقة لواتساب` : '',
  ].filter(Boolean).join('\n');

  let sentAsVideo = false;
  const sentAsAudio = r.kind === 'audio';
  try {
    const name = String(r.title || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    if (r.kind === 'audio') {
      await c.sock.sendMessage(c.chat, {
        audio: { url: r.file }, mimetype: 'audio/mpeg', fileName: `${name}.mp3`, ptt: false, caption,
      }, { quoted: c.message });
    } else if (r.normalized === true && stat.size <= WA_INLINE_LIMIT && /^mp4$/i.test(r.ext)) {
      // لا يُرسل كرسالة فيديو إلا بعد تطبيع H.264/MP4 وفحص فك الترميز.
      await c.sock.sendMessage(c.chat, {
        video: { url: r.file }, mimetype: 'video/mp4', fileName: `${name}.mp4`, caption, gifPlayback: false,
        seconds: Math.max(1, Math.round(Number(r.duration || 1))),
      }, { quoted: c.message });
      sentAsVideo = true;
    } else {
      // ملف غير متحقق من قابلية تشغيله كفيديو يُرسل مرفقاً بدلاً من عرض رسالة فيديو معطوبة.
      await c.sock.sendMessage(c.chat, {
        document: { url: r.file }, mimetype: ({ mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }[r.ext] || 'application/octet-stream'), fileName: `${name}.${r.ext || 'mp4'}`, caption,
      }, { quoted: c.message });
    }
    sent = true;
    c.sock.sendMessage(c.chat, { react: { text: '✅', key: c.message.key } }).catch(() => {});
    await edit(sentAsVideo ? '✅ تم التحميل والإرسال كفيديو.' : sentAsAudio ? '✅ تم التحميل والإرسال كصوت.' : '✅ تم الإرسال كمرفق آمن بدلاً من رسالة فيديو غير مضمونة التشغيل.');
  } catch (e) {
    await edit(`⚠️ نُزّل الملف (${human(r.size)}) لكن تعذّر إرساله: ${String(e.message).slice(0, 200)}`);
  } finally {
    /* ★ حذف تلقائي مضمون: الملف يُنزَل من السيرفر بعد الإرسال في النجاح والفشل.
     * الكاش يعمل فقط إذا فعّلت DL_RESEND_CACHE_MS — افتراضياً حذف فوري. */
    const ttl = resendCacheTtl();
    if (sent && r?.file && fs.existsSync(r.file) && ttl > 0) {
      sentCachePut(url, { file: r.file, title: r.title, kind: r.kind, size: r.size, ext: r.ext, normalized: r.normalized, duration: r.duration }, ttl);
    } else if (r?.file) {
      await fs.promises.rm(r.file, { force: true }).catch(() => {});
    }
  }
}

/* يعثر على الرابط في الأمر أو في الرسالة المقتبسة */
function linkOf(c) {
  const direct = String(c.text || '').match(/https?:\/\/[^\s]+/);
  if (direct) return direct[0];
  const q = c.quoted;
  if (q?.message) {
    const raw = JSON.stringify(q.message);
    const m = raw.match(/https?:\\?\/\\?\/[^"\\]+/);
    if (m) return m[0].replace(/\\\//g, '/');
    const txt = q.message.conversation || q.message.extendedTextMessage?.text || '';
    const m2 = String(txt).match(/https?:\/\/[^\s]+/);
    if (m2) return m2[0];
  }
  return '';
}

const qOf = (t, fallback = '720') => { const q = String(t || '').match(/\b(2160|1440|1080|720|480|360|240|mp3|audio)\b/)?.[1] || fallback; return q === 'mp3' ? 'audio' : q; };

reg({
  name: 'تحميل', alias: ['download', 'dl', 'نزل'], cat: 'تحميل', desc: 'تحميل فيديو/صوت من أي منصة مدعومة',
  async run(c) {
    const url = linkOf(c);
    if (!url) return c.reply('🔗 أرسل رابطاً بعد الأمر، أو ردّ على رسالة تحتوي رابطاً.\nمثال: .تحميل https://youtu.be/xxxx');
    /* بلا دقة محددة ⇒ نعرض قائمة الجودات الحقيقية بدل التخمين */
    const explicit = /\b(2160|1440|1080|720|480|360|240|mp3|audio)\b/i.test(String(c.text || ''));
    if (!explicit) {
      const p = detectPlatform(url);
      if (p) {
        const r = await offerQuality({ id: c.session.id, sock: c.sock, rec: c.session, outgoing: new Set() }, c.message, url, p, { chat: c.chat });
        if (r.shown) return;
      }
    }
    await grab(c, url, qOf(c.text));
  },
});
reg({
  name: 'يوتيوب', alias: ['يوتوب', 'yt'], cat: 'تحميل', desc: 'تحميل من يوتيوب (فيديو أو MP3)',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط يوتيوب.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'تيكتوك', alias: ['تكتوك', 'tiktok'], cat: 'تحميل', desc: 'تحميل فيديو تيك توك بدون علامة مائية',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط تيك توك.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'انستقرام', alias: ['انستا', 'انستغرام', 'ig'], cat: 'تحميل', desc: 'تحميل ريلز/صور إنستقرام',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط إنستقرام.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'فيس بوك', alias: ['فيس', 'fb'], cat: 'تحميل', desc: 'تحميل فيديو فيسبوك',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط فيسبوك.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'تويتر', alias: ['اكس', 'x', 'twitter'], cat: 'تحميل', desc: 'تحميل فيديو من X (تويتر)',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط X.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'سناب', alias: ['سنابشات', 'snap', 'snapchat'], cat: 'تحميل', desc: 'تحميل من سناب شات بكل الدقات (بلا كوكيز)',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط سناب (Spotlight أو مقطع عام).');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'ساوند', alias: ['صوت', 'soundcloud'], cat: 'تحميل', desc: 'تحميل صوت من SoundCloud',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط ساوند كلاود.');
    await grab(c, url, 'audio');
  },
});
reg({
  name: 'رديت', alias: ['reddit'], cat: 'تحميل', desc: 'تحميل فيديو/صور من رديت',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط رديت.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'ثيردز', alias: ['threads'], cat: 'تحميل', desc: 'تحميل من Threads',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط Threads.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'بينترست', alias: ['pinterest'], cat: 'تحميل', desc: 'تحميل صور/فيديو بينترست',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل رابط بينترست.');
    await grab(c, url, qOf(c.text, '1080'));
  },
});
reg({
  name: 'موسيقى', alias: ['mp3', 'اغنية'], cat: 'تحميل', desc: 'استخراج الصوت MP3 من أي رابط',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل الرابط لاستخراج الصوت.');
    await grab(c, url, 'audio');
  },
});

/* ═══════════ معلومات الرابط قبل التحميل ═══════════ */
reg({
  name: 'رابط-معلومات', alias: ['معلومات-رابط', 'linkinfo'], cat: 'تحميل', desc: 'عرض معلومات رابط قبل التحميل',
  async run(c) {
    const url = linkOf(c); if (!url) return c.reply('🔗 أرسل الرابط.');
    const p = detectPlatform(url);
    if (!p) return c.reply('⚠️ منصة غير مدعومة.');
    await c.reply('🔎 أقرأ معلومات الرابط…');
    const inf = await dlInfo(url);
    if (!inf.ok) return c.reply('⚠️ ' + inf.error);
    const dur = inf.duration ? `${Math.floor(inf.duration / 60)}:${String(Math.floor(inf.duration % 60)).padStart(2, '0')}` : '—';
    const hs = (inf.heights || []).slice(0, 8).join(' / ') || '—';
    await c.reply([
      '🔗 *معلومات الرابط*',
      `│ المنصة: ${p.label}`,
      `│ العنوان: ${(inf.title || '').slice(0, 180)}`,
      `│ المدة: ${dur}`,
      `│ الدقات المتاحة: ${hs}`,
      '',
      `للتحميل: .تحميل ${url}`,
    ].join('\n'));
  },
});

/* ═══════════ حالة الأدوات + تحديث ═══════════ */
reg({
  name: 'ادوات-التحميل', alias: ['حالة-التحميل', 'dl-status'], cat: 'تحميل', owner: true,
  desc: 'حالة yt-dlp و ffmpeg والمنصات المدعومة',
  async run(c) {
    const ok = await ytdlpAvailable();
    const ver = ok ? await ytdlpVersion() : 'غير مثبت';
    const ff = await ffmpegAvailable();
    await c.reply([
      '🧰 *أدوات التحميل*',
      `│ yt-dlp: ${ok ? '✅ يعمل — ' + ver : '❌ غير مثبت'}`,
      `│ ffmpeg: ${ff ? '✅ يعمل (دمج صوت+فيديو)' : '⚠️ غير مثبت (apt install -y ffmpeg)'}`,
      `│ حد واتساب: ${MAX_WA_MB} MB • حد تليجرام: ${MAX_TG_MB} MB`,
      `│ الدقات: ${QUALITIES.map((q) => q.id).join(' / ')}`,
      '│ المنصات:',
      ...PLATFORMS.map((p) => `│  • ${p.label} ${plateOn(c, p) ? '✅' : '⛔'}`),
      '',
      ok ? 'أرسل: .تحميل <الرابط>' : 'ثبّت Python 3.11+ وyt-dlp 2026.10.26 أو استخدم زر تحديث الأدوات.',
    ].join('\n'));
  },
});

reg({
  name: 'تحديث-التحميل', alias: ['dl-update'], cat: 'تحميل', owner: true, desc: 'تحديث yt-dlp لمحرك التحميل',
  async run(c) {
    await c.reply('⏳ أُحدّث yt-dlp…');
    const r = await updateYtdlp();
    await c.reply(r.ok ? `✅ حُدّث yt-dlp (${r.mode}).\nجرّب التحميل الآن.` : `⚠️ فشل التحديث: ${r.error}`);
  },
});
