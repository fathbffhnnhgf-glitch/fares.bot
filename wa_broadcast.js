// ═══════════════════════════════════════════════════════════════════════════
// broadcast.js — أمر .تفعيل_الاذاعه: الإذاعة القرآنية التلقائية + مواقيت الصلاة
// ───────────────────────────────────────────────────────────────────────────
// • نشر متنوّع بالتناوب: سور قرآنية صوتية (mp3quran) + أحاديث نبوية + قصص مؤثرة
//   + مقاطع فيديو قرآنية حقيقية (روابط موثّقة من يوتيوب) + أذكار بالذكاء الاصطناعي.
// • مواقيت الصلاة بتوقيت اليمن — حضرموت (المكلا) عبر Aladhan API مع أوقات
//   إقامة تقديرية قابلة للضبط، وإشعار تلقائي قبل كل صلاة في محادثة الرقم المربوط.
// • الذكاء الاصطناعي: مفتاح قابل للضبط (BROADCAST_AI_KEY أو GROQ_API_KEY أو من
//   لوحة الذكاء) لصياغة تعليقات المنشورات وجُمل التنبيه للصلاة.
// • قائمة تفاعلية متعددة الخطوات داخل الرقم المربوط + جدولة setInterval لكل جلسة.
// ═══════════════════════════════════════════════════════════════════════════
import { randomBytes } from 'node:crypto';
import * as db from './db_store.js';
import { config } from './config.js';
import { unwrap, textOf, mediaNode } from './wa_media.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { normalizeDigits, selfJid } from './wa_status-center.js';
import { parseCommand } from './wa_command-parser.js';
import { sendQuran, SURAH_NAMES } from './wa_quran.js';
import { download as dlDownload, cleanup as dlCleanup } from './wa_downloader.js';
import { chat as aiChat } from './ai_index.js';
import logger from './utils_logger.js';

export const BROADCAST_AI_KEY = process.env.BROADCAST_AI_KEY ||
  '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';

const FLOW_TTL = 30 * 24 * 60 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;   // الحد الأدنى للفاصل: دقيقة واحدة
const HADITH_API = 'https://api.hadith.gading.dev/books/muslim?range=1-50';
const randomOf = (arr) => arr[Math.floor(Math.random() * arr.length)];

/* ═══════════ مواقيت الصلاة — اليمن / حضرموت (المكلا) ═══════════ */
export const PRAYER_CITY = process.env.PRAYER_CITY || 'Mukalla';
export const PRAYER_COUNTRY = process.env.PRAYER_COUNTRY || 'Yemen';
export const PRAYER_METHOD = process.env.PRAYER_METHOD || '5'; // جامع الإسلام بكازيمون — مناسب لليمن
export const PRAYER_TZ = process.env.PRAYER_TZ || 'Asia/Aden';
/** كم دقيقة قبل الأذان يُرسل الإشعار (قابل للضبط من .env) */
export const PRAYER_NOTICE_MIN = Math.max(1, Number(process.env.PRAYER_NOTICE_MIN || 10));
export const PRAYER_ORDER = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
export const PRAYER_AR = { Fajr: 'الفجر', Sunrise: 'الشروق', Dhuhr: 'الظهر', Asr: 'العصر', Maghrib: 'المغرب', Isha: 'العشاء' };
export const PRAYER_ICON = { Fajr: '🌅', Sunrise: '🌄', Dhuhr: '🕛', Asr: '🌤️', Maghrib: '🌆', Isha: '🌙' };
/** فارق الإقامة الافتراضي بالدقائق لكل صلاة (قابل للتعديل من .env: IQAMA_FAJR=20 مثلاً) */
export const IQAMA_DEFAULTS = {
  Fajr: Math.max(0, Number(process.env.IQAMA_FAJR || 20)),
  Dhuhr: Math.max(0, Number(process.env.IQAMA_DHUHR || 15)),
  Asr: Math.max(0, Number(process.env.IQAMA_ASR || 15)),
  Maghrib: Math.max(0, Number(process.env.IQAMA_MAGHRIB || 10)),
  Isha: Math.max(0, Number(process.env.IQAMA_ISHA || 15)),
};
/** بديل تقريبي عند فشل الاتصال بمزوّد المواقيت */
const PRAYER_FALLBACK = { Fajr: '04:35', Sunrise: '06:00', Dhuhr: '11:45', Asr: '15:05', Maghrib: '17:45', Isha: '19:10' };
let prayerCache = { day: '', data: null };

const cleanTime = (v) => {
  const m = String(v || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${String(m[1]).padStart(2, '0')}:${m[2]}`;
};
const plusMinutes = (hhmm, mins) => {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '';
  const total = (Number(m[1]) * 60 + Number(m[2]) + mins) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const nowHHMM = () => {
  // توقيت اليمن (UTC+3) — نحوّل من UTC
  const d = new Date(Date.now() + 3 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
const toMinutes = (hhmm) => {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** جلب مواقيت اليوم من Aladhan API مع تخزين مؤقت يومي وبديل تقريبي */
export async function fetchPrayerTimes() {
  const day = new Date().toISOString().slice(0, 10);
  if (prayerCache.day === day && prayerCache.data) return prayerCache.data;
  try {
    const url = `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(PRAYER_CITY)}&country=${encodeURIComponent(PRAYER_COUNTRY)}&method=${PRAYER_METHOD}&tz=${encodeURIComponent(PRAYER_TZ)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const j = await res.json().catch(() => null);
    const t = j?.data?.timings;
    if (t) {
      const out = {};
      for (const k of ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) out[k] = cleanTime(t[k]);
      if (out.Fajr && out.Maghrib) {
        prayerCache = { day, data: out };
        return out;
      }
    }
  } catch { /* نستخدم البديل التقريبي */ }
  return { ...PRAYER_FALLBACK };
}

/** إعدادات الإذاعة لكل رقم مربوط */
export function broadcastSettings(rec) {
  const b = rec.broadcast || {};
  return {
    enabled: !!b.enabled,
    target: b.target || 'self',            // self | contacts
    intervalMs: Number(b.intervalMs || 10 * 60 * 1000),
    aiEnabled: b.aiEnabled !== false,      // مفتاح الذكاء مربوط افتراضياً
    prayer: b.prayer !== false,            // إشعارات الصلاة مفعّلة افتراضياً
    iqama: { ...IQAMA_DEFAULTS, ...(b.iqama || {}) },
    lastAt: Number(b.lastAt || 0),
    posts: Number(b.posts || 0),
  };
}

export function setBroadcast(rec, patch = {}) {
  rec.broadcast = { ...(rec.broadcast || {}), ...patch };
  db.save(300);
  return broadcastSettings(rec);
}

export function broadcastMenuText(rec) {
  const b = broadcastSettings(rec);
  const mins = Math.round(b.intervalMs / 60000);
  const target = b.target === 'contacts' ? '👥 خاص جهات اتصالك' : '💬 محادثة رقمك';
  return (
    `*╮━━━〔 📖 الإذاعة القرآنية 〕━━━╭*\n\n` +
    `*📡 النشر التلقائي:* ${b.enabled ? 'مفعّل ✅' : 'متوقف ⛔'}\n` +
    `*🎯 الوجهة:* ${target}\n` +
    `*⏱️ كل:* ${mins >= 60 ? `${Math.round(mins / 60)} ساعة` : `${mins} دقيقة`}\n` +
    `*🤖 الذكاء الاصطناعي:* ${b.aiEnabled ? 'مربوط ✅' : 'غير مربوط ⛔'}\n` +
    `*🕌 إشعارات الصلاة:* ${b.prayer ? 'مفعّلة ✅' : 'متوقفة ⛔'}\n` +
    `*📍 المواقيت:* ${PRAYER_CITY} — ${PRAYER_COUNTRY} (حضرموت)\n\n` +
    `_يُنشر بالتناوب: سور قرآنية صوتية • أحاديث نبوية • قصص مؤثرة • فيديوهات قرآنية • أذكار بالذكاء الاصطناعي_\n` +
    `_ويصلك تنبيه قبل كل صلاة بوقتها ووقت الإقامة_\n\n` +
    `*🔢 للتحكم رد برقم:*\n` +
    `  *〔 1 〕* تفعيل النشر التلقائي\n` +
    `  *〔 2 〕* إيقاف النشر التلقائي\n` +
    `  *〔 3 〕* نشر فوري الآن (تجربة)\n` +
    `  *〔 4 〕* تشغيل/إيقاف إشعارات الصلاة\n` +
    `  *〔 0 〕* إغلاق القائمة\n\n` +
    `╯━━━━━━━━━━━━━━━━╰\n> fares omar`
  );
}

export async function openBroadcastMenu(rt, chat) {
  rt.broadcastFlows ||= new Map();
  for (const [key, value] of rt.broadcastFlows) if (Date.now() - value.at > FLOW_TTL) rt.broadcastFlows.delete(key);
  const flow = { at: Date.now(), token: randomBytes(6).toString('hex'), step: 'root' };
  const sent = await rt.sock.sendMessage(chat, { text: broadcastMenuText(rt.rec) });
  flow.menuId = sent?.key?.id;
  rt.broadcastFlows.set(chat, flow);
  while (rt.broadcastFlows.size > 100) rt.broadcastFlows.delete(rt.broadcastFlows.keys().next().value);
  await sendListMenu(rt.sock, chat, {
    title: '📖 الإذاعة القرآنية',
    body: 'تفعيل النشر التلقائي المتنوع + إشعارات مواقيت الصلاة (حضرموت)',
    footer: 'fares omar',
    buttonText: 'خيارات الإذاعة',
    rows: [
      { title: '✅ تفعيل النشر التلقائي', description: 'ابدأ الجدولة', id: `bcast_${flow.token}_enable` },
      { title: '⛔ إيقاف النشر التلقائي', description: 'إيقاف الجدولة', id: `bcast_${flow.token}_disable` },
      { title: '🎯 وجهة النشر', description: 'محادثتك أو جهات اتصالك', id: `bcast_${flow.token}_target` },
      { title: '⏱️ وقت النشر', description: 'كل 5/10/30 دقيقة أو مخصص', id: `bcast_${flow.token}_interval` },
      { title: '🤖 ربط مفتاح الذكاء', description: 'تفعيل النشر بذكاء اصطناعي', id: `bcast_${flow.token}_ai` },
      { title: '🕌 إشعارات الصلاة', description: 'تنبيه قبل كل صلاة مع وقت الإقامة', id: `bcast_${flow.token}_prayer` },
      { title: '🚀 نشر فوري الآن', description: 'تجربة نشر يدوية', id: `bcast_${flow.token}_now` },
    ],
  });
}

/* ─── خطوات القائمة الفرعية ─── */
async function askTarget(rt, chat) {
  await rt.sock.sendMessage(chat, {
    text: '*🎯 اختر وجهة النشر:*\n\n*〔 1 〕* 💬 محادثة رقمك\n*〔 2 〕* 👥 خاص جهات اتصالك\n\n> أرسل رقم الخيار',
  });
}
async function askInterval(rt, chat) {
  await rt.sock.sendMessage(chat, {
    text: '*⏱️ اختر وقت النشر:*\n\n*〔 1 〕* كل 5 دقائق\n*〔 2 〕* كل 10 دقائق\n*〔 3 〕* كل 30 دقيقة\n*〔 4 〕* وقت مخصص — أرسل عدد الدقائق (دقيقة أو أكثر)\n\n> أرسل رقم الخيار أو الرقم بالدقائق',
  });
}

/* ─── محتوى النشر: أحاديث ─── */
const FALLBACK_HADITHS = [
  '🕌 *حديث شريف*\n\n«خيركم من تعلم القرآن وعلمه»\n\n> رواه البخاري',
  '🕌 *حديث شريف*\n\n«من صلى البردين دخل الجنة»\n\n> متفق عليه',
  '🕌 *حديث شريف*\n\n«الكلمة الطيبة صدقة»\n\n> رواه البخاري',
  '🕌 *حديث شريف*\n\n«أحب الأعمال إلى الله أدومها وإن قل»\n\n> متفق عليه',
  '🕌 *حديث شريف*\n\n«الطهور شطر الإيمان»\n\n> رواه مسلم',
  '🕌 *حديث شريف*\n\n«من قال سبحان الله وبحمده في يوم مائة مرة حُطّت خطاياه»\n\n> متفق عليه',
];

async function fetchHadith() {
  try {
    const res = await fetch(HADITH_API, { signal: AbortSignal.timeout(12000) });
    const j = await res.json().catch(() => null);
    const items = j?.data?.hadiths || [];
    const h = items.length ? randomOf(items) : null;
    if (h?.arab) return `🕌 *حديث شريف*\n\n${String(h.arab).slice(0, 700)}\n\n> رواه مسلم`;
  } catch { /* تجاهل */ }
  return randomOf(FALLBACK_HADITHS);
}

/* ─── محتوى النشر: قصص مؤثرة قصيرة ─── */
const STORIES = [
  {
    title: '🌱 ملك الجن والمؤمن',
    text: 'قال النبي ﷺ: «إن من الجن ملكاً كان يستمع بالسماء فأخذوله النجوم… فأتوا نبيهم فقالوا: ما لكم؟ قالوا: إنه أُخذ علينا الاستماع فوجدنا الرجال يُصلّون والنساء يُصلّين» — فمنحكم الصلاة حِفظاً من الله لا تعلمونه.',
  },
  {
    title: '🕊️ الغراف الذي تاب',
    text: 'يُروى أن رجلاً قتل تسعاً وتسعين نفساً فسأل عن أعلم أهل الأرض فدلّوه على راهب فقال له: التائب من الذنب كمن لا ذنب له — فمشى في الطريق فقبضته الموت وهو مُقبل على التوبة، فكان بين قومين فورّثهم الله الجنة جميعاً. رحمة الله واسعة؛ لا تقنط من رحمة الله أبداً.',
  },
  {
    title: '💧 الكلب الذي سقى الكلب',
    text: 'قال النبي ﷺ: «بينما رجل يمشي بطريق اشتد عليه العطش فوجد بئراً… فنزل فيها فشرب ثم خرج فإذا كلب يلهث يأكل الثرى من العطش، فقال الرجل: لقد بلغ هذا الكلب من العطش مثلي — فملأ خُفّه ثم أمسكه فسقى الكلب، فشكر الله له فغفر له». قالوا: يا رسول الله وإن لنا في البهائم أجر؟ قال: «في كل ذي كبد رطبة أجر».',
  },
  {
    title: '🏚️ أصحاب الأخدود',
    text: 'من صبر على الدين حتى اللقاء: صبيّ قال لملك أمره بالكفر: «اللهم أكفهمهم أجمعين» فافتُتحت له أبواب السماء، وأُهلك الطاغية والقوم الذين ظلموا. الدنيا تنقضي والله أبقى؛ ثبّتك الله على الحق.',
  },
  {
    title: '🌙 رجل زار قبراً',
    text: 'قال النبي ﷺ: «كان رجل يعمل في أهل ملك، فوجد قبراً فدفنه وكفّره، فكفّر الله عنه وأجريه من النار» — ما أضعف العمل بقلب ناصٍ! لا تحتقر صالحةً صغيرة أبداً.',
  },
  {
    title: '🪴 ثلاثة حُبسوا في الغار',
    text: 'حُبس ثلاثة في غار بصخرة، فتوسل كلٌّ منهم بأصدق عمل فعله لله: برّ الوالدين، والعفّة في العمل، والوفاء بالأمانة بعد التقاعد — ففتح الله عليهم الصخرة. «وما توسّلوا إلى الله بعملٍ إلا فرّج الله عنهم».',
  },
];

/* ─── محتوى النشر: فيديوهات قرآنية (روابط يوتيوب موثّقة) ─── */
const VIDEOS = [
  { id: 'O9GzTNRFcBQ', title: 'تلاوة خاشعة يوقظ الإيمان — الشيخ علي جابر' },
  { id: 'Z39GoqcgeDE', title: 'تلاوة مهيبة — الشيخ منصور السالمي' },
  { id: 'BfwSLOHlPrw', title: 'تلاوة مؤثرة يرق لها القلب — الشيخ يونس اسويلص' },
  { id: '4390yadAltE', title: 'تلاوة خاشعة تهدئ العقل وتذهب الهم — الشيخ سعود الشريم' },
  { id: 'DAD2xhlolxg', title: 'تلاوة عجز اللسان عن وصفها — الشيخ منصور السالمي' },
  { id: 'bHHPxTdEgME', title: 'المقطع الذي أبكى الجميع — الشيخ عبدالعزيز سحيم' },
  { id: 'hmrnO3_E4UA', title: 'فجرٍ خاشع من الحرم المكي — الشيخ سعود الشريم' },
  { id: 'S7nq2qYvetQ', title: 'سورة الروم بأجمل تلاوة — القارئ عبدالله خلف' },
];
const videoUrl = (v) => `https://www.youtube.com/watch?v=${v.id}`;

/** إرسال فيديو إذاعي: محاولة تحميل وإرسال حقيقي، وبديل إرسال الرابط عند الفشل */
async function sendVideoPost(rt, chat, caption) {
  const pick = randomOf(VIDEOS);
  const cap = `${caption ? `${caption}\n\n` : ''}🎬 *${pick.title}*\n${videoUrl(pick)}`;
  try {
    const r = await dlDownload(videoUrl(pick), { quality: '480', maxMb: 48 });
    if (r?.ok && r.file) {
      try {
        const sent = await rt.sock.sendMessage(chat, {
          video: { url: r.file },
          mimetype: 'video/mp4',
          fileName: `${pick.title}.mp4`,
          caption: cap.slice(0, 900),
          gifPlayback: false,
          seconds: Math.max(1, Math.round(Number(r.duration || 1))),
        });
        if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
      } finally { dlCleanup(r.file).catch(() => {}); }
      return true;
    }
  } catch (e) { logger.warn('broadcast', `video: ${e.message}`); }
  await rt.sock.sendMessage(chat, { text: cap });
  return true;
}

/* ─── الذكاء الاصطناعي ─── */
async function aiCaption(kind) {
  try {
    const r = await aiChat([
      { role: 'user', content: `اكتب تعليقاً قصيراً مهيباً بالعربية (سطرين فقط) لمنشور إذاعة تلقائي على واتساب يحتوي ${kind}. بدون مقدمات أو علامات تنصيص.` },
    ], { system: 'أنت مساعد يكتب محتوى إسلامي مهيباً وموجزاً بالعربية.', maxTokens: 120, temperature: 0.6 });
    if (r.ok && r.text) return r.text;
  } catch { /* تجاهل */ }
  return '';
}

/* ─── دورة نشر واحدة متنوّعة (تدوير بين ٥ أنواع محتوى) ─── */
const CONTENT_TYPES = ['quran', 'hadith', 'story', 'video', 'dhikr'];

export function broadcastTargets(rec, b) {
  const self = rec?.jid || (rec?.phone ? `${rec.phone}@s.whatsapp.net` : '');
  if (!self) return [];
  if (b?.target !== 'contacts') return [self];
  const dm = Object.keys(rec?.counts?.dm || {})
    .filter((j) => /@s\.whatsapp\.net$/i.test(j) || /@lid$/i.test(j))
    .sort((a, c) => (rec.counts.dm[c]?.lastAt || 0) - (rec.counts.dm[a]?.lastAt || 0))
    .slice(0, Math.max(1, Number(process.env.BROADCAST_MAX_CONTACTS || 30)));
  return [...new Set([self, ...dm].filter(Boolean))];
}

/** إرسال فيديو حقيقي مع بديل مستند ثم نص — لا فشل صامت */
async function pushVideo(rt, target, file, caption, seconds = 1) {
  if (file) {
    try {
      const sent = await rt.sock.sendMessage(target, {
        video: { url: file }, mimetype: 'video/mp4', fileName: 'quran.mp4',
        caption: String(caption || '').slice(0, 900), gifPlayback: false,
        seconds: Math.max(1, Math.round(Number(seconds || 1))),
      });
      if (sent?.key?.id) { rt.outgoing?.add(sent.key.id); return true; }
    } catch (e) { logger.warn('broadcast', `video inline: ${e.message}`); }
    try {
      const sent = await rt.sock.sendMessage(target, {
        document: { url: file }, mimetype: 'video/mp4', fileName: 'quran.mp4',
        caption: String(caption || '').slice(0, 900),
      });
      if (sent?.key?.id) { rt.outgoing?.add(sent.key.id); return true; }
    } catch (e) { logger.warn('broadcast', `video doc: ${e.message}`); }
  }
  await rt.sock.sendMessage(target, { text: String(caption || '').slice(0, 4000) });
  return true;
}

/**
 * دورة نشر واحدة متنوّعة — تُرسل فعلياً إلى كل وجهة (محادثة الرقم أو جهات الاتصال).
 * ★ إصلاح: كان `target` يُحسب `b.target === 'contacts' ? chat : chat` ⇒ الوجهتان
 *   نفس الشيء، ولذلك كان النشر «لا يصل» عند اختيار جهات الاتصال. الآن:
 *   broadcastTargets تُرجع القائمة الصحيحة، ويُبنى المحتوى مرة واحدة ويُرسل لكل هدف.
 */
export async function broadcastOnce(rt) {
  const rec = rt.rec;
  const b = broadcastSettings(rec);
  if (!b.enabled || rt.stopped || rt.status !== 'connected') return { ok: false, error: 'معطل' };
  const targets = broadcastTargets(rec, b);
  if (!targets.length) return { ok: false, error: 'لا وجهة نشر متاحة' };
  const kind = CONTENT_TYPES[(b.posts || 0) % CONTENT_TYPES.length];
  logger.info('broadcast', `cycle kind=${kind} targets=${targets.length}`);
  let sentCount = 0;
  let lastError = '';

  if (kind === 'quran') {
    const caption = b.aiEnabled ? await aiCaption('سورة قرآنية صوتية') : '';
    const n = 1 + Math.floor(Math.random() * 114);
    for (const target of targets) {
      try {
        await sendQuran(rt, target, n);
        await rt.sock.sendMessage(target, { text: `${caption ? `${caption}\n\n` : ''}📖 سورة ${SURAH_NAMES[n - 1]} — إذاعة تلقائية` });
        sentCount++;
      } catch (e) { lastError = String(e?.message || e).slice(0, 160); logger.warn('broadcast', `quran: ${lastError}`); }
    }
  } else if (kind === 'video') {
    const pick = randomOf(VIDEOS);
    const caption = b.aiEnabled ? await aiCaption('مقطع فيديو لتلاوة قرآنية مؤثرة') : '';
    const cap = `${caption ? `${caption}\n\n` : ''}🎬 *${pick.title}*\n${videoUrl(pick)}`;
    let file = null;
    let seconds = 1;
    try {
      const r = await dlDownload(videoUrl(pick), { quality: '480', maxMb: 64 });
      if (r?.ok && r.file) { file = r.file; seconds = Number(r.duration || 1); }
      else lastError = String(r?.error || '').slice(0, 160);
    } catch (e) { lastError = String(e?.message || e).slice(0, 160); logger.warn('broadcast', `video dl: ${lastError}`); }
    for (const target of targets) {
      try { await pushVideo(rt, target, file, cap, seconds); sentCount++; }
      catch (e) { lastError = String(e?.message || e).slice(0, 160); logger.warn('broadcast', `video send: ${lastError}`); }
    }
    if (file) dlCleanup(file).catch(() => {});
  } else {
    let body = '';
    if (kind === 'hadith') {
      const caption = b.aiEnabled ? await aiCaption('حديث شريف') : '';
      const hadith = await fetchHadith();
      body = caption ? `${hadith}\n\n${caption}` : hadith;
    } else if (kind === 'story') {
      const st2 = randomOf(STORIES);
      const caption = b.aiEnabled ? await aiCaption('قصة مؤثرة دينية قصيرة') : '';
      body = `📜 *${st2.title}*\n\n${st2.text}${caption ? `\n\n${caption}` : ''}`;
    } else {
      let text = '';
      if (b.aiEnabled) {
        const r = await aiChat([
          { role: 'user', content: 'اكتب ذكراً أو دعاءً قصيراً نبوياً صحيحاً بالعربية (سطرين) مناسب لإذاعة واتساب، مع ذكر مصدره إن عرفته. بدون مقدمات.' },
        ], { system: 'أنت مساعد يكتب أذكاراً وأدعية صحيحة مهيبة بالعربية.', maxTokens: 120, temperature: 0.5 });
        if (r.ok && r.text) text = r.text;
      }
      if (!text) text = '🤲 «سبحان الله وبحمده، سبحان الله العظيم»\n\n> من قالها في يوم مائة مرة حُطّت خطاياه ولو كانت مثل زبد البحر';
      body = `🤲 *ذكر إذاعة*\n\n${text}`;
    }
    for (const target of targets) {
      try {
        const sent = await rt.sock.sendMessage(target, { text: String(body).slice(0, 4000) });
        if (sent?.key?.id) { rt.outgoing?.add(sent.key.id); sentCount++; }
      } catch (e) { lastError = String(e?.message || e).slice(0, 160); logger.warn('broadcast', `${kind}: ${lastError}`); }
    }
  }

  setBroadcast(rec, { lastAt: Date.now(), posts: (b.posts || 0) + 1 });
  return { ok: sentCount > 0, sent: sentCount, targets: targets.length, error: lastError };
}

/** جدولة النشر — مؤقت واحد لكل جلسة. */
export function ensureBroadcastTimer(rt) {
  if (rt.broadcastTimer) clearInterval(rt.broadcastTimer);
  rt.broadcastTimer = null;
  const b = broadcastSettings(rt.rec);
  if (!b.enabled) return;
  const ms = Math.max(MIN_INTERVAL_MS, b.intervalMs);
  rt.broadcastTimer = setInterval(() => {
    if (rt.stopped) { clearInterval(rt.broadcastTimer); rt.broadcastTimer = null; return; }
    broadcastOnce(rt).catch((e) => logger.warn('broadcast', e.message));
  }, ms);
  rt.broadcastTimer.unref?.();
}

/* ═══════════ إشعارات الصلاة — تنبيه قبل كل صلاة في محادثة الرقم المربوط ═══════════ */

/** نص إشعار الصلاة القادمة (وقت الأذان + الإقامة التقديري + المتبقي) */
export function prayerNoticeText(times, name, b) {
  const adhan = times[name] || '';
  const iqamaMin = Number((b.iqama || IQAMA_DEFAULTS)[name] ?? IQAMA_DEFAULTS[name]);
  const iqama = plusMinutes(adhan, iqamaMin);
  const diff = Math.max(0, toMinutes(adhan) - toMinutes(nowHHMM()));
  const aiLine = '';
  return {
    adhan, iqama, diff, iqamaMin, aiLine,
    text:
      `*╮━━━〔 ${PRAYER_ICON[name] || '🕌'} تنبيه الصلاة 〕━━━╭*\n\n` +
      `${PRAYER_ICON[name] || '🕌'} *صلاة ${PRAYER_AR[name]}*\n` +
      `🕒 *الأذان:* ${adhan}\n` +
      `🔔 *الإقامة:* ${iqama} (بعد ~${iqamaMin} دقيقة)\n` +
      `⏳ *المتبقي:* ${diff} دقيقة حتى الأذان\n` +
      `📍 المواقيت: ${PRAYER_CITY} — ${PRAYER_COUNTRY}\n\n` +
      `> «حافظوا على الصلوات وأتوا الصلاة خاشعين»\n` +
      `╯━━━━━━━━━━━━━━━━╰`,
  };
}

/** التحقق من الصلاة القادمة وإرسال الإشعار مرة واحدة لكل صلاة */
async function prayerTick(rt) {
  const b = broadcastSettings(rt.rec);
  if (!b.prayer || rt.stopped || rt.status !== 'connected') return;
  if (rt.prayerBusy) return;
  rt.prayerBusy = true;
  try {
    const times = await fetchPrayerTimes();
    const day = new Date().toISOString().slice(0, 10);
    for (const name of PRAYER_ORDER) {
      const diff = toMinutes(times[name]) - toMinutes(nowHHMM());
      if (diff > 0 && diff <= PRAYER_NOTICE_MIN) {
        const key = `${day}:${name}`;
        if (rt.prayerNotified === key) continue;
        rt.prayerNotified = key;
        const notice = prayerNoticeText(times, name, b);
        let extra = '';
        if (b.aiEnabled) {
          try {
            const r = await aiChat([
              { role: 'user', content: `اكتب جملة واحدة قصيرة مهيبة تحث على الاستعداد لصلاة ${PRAYER_AR[name]} بالعربية. بدون مقدمات أو علامات تنصيص.` },
            ], { system: 'أنت مساعد يكتب تذكيرات إسلامية قصيرة مهيبة.', maxTokens: 60, temperature: 0.6 });
            if (r.ok && r.text) extra = `\n🤖 ${r.text.trim()}`;
          } catch { /* تجاهل */ }
        }
        const chat = rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`;
        const sent = await rt.sock.sendMessage(chat, { text: notice.text + extra });
        if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
        db.get().stats.prayerNotices = (db.get().stats.prayerNotices || 0) + 1;
      }
    }
  } catch (e) { logger.warn('prayer', e.message); }
  finally { rt.prayerBusy = false; }
}

/** مُفحِّص المواقيت — كل 45 ثانية لكل جلسة مربوطة */
export function ensurePrayerTimer(rt) {
  if (rt.prayerTimer) clearInterval(rt.prayerTimer);
  rt.prayerTimer = null;
  const b = broadcastSettings(rt.rec);
  if (!b.prayer) return;
  rt.prayerTimer = setInterval(() => {
    if (rt.stopped) { clearInterval(rt.prayerTimer); rt.prayerTimer = null; return; }
    prayerTick(rt).catch(() => {});
  }, 45_000);
  rt.prayerTimer.unref?.();
}

/** نص مواقيت اليوم الكامل — يُستخدم في أمر .مواقيت_الصلاه */
export async function prayerTimesText() {
  const t = await fetchPrayerTimes();
  const approx = prayerCache.data ? '' : ' _(تقريبي — تعذر الاتصال بمزوّد المواقيت)_';
  const lines = PRAYER_ORDER.map((n) => `${PRAYER_ICON[n] || '🕌'} *${PRAYER_AR[n]}:* ${t[n] || '—'}  •  الإقامة ~${plusMinutes(t[n], IQAMA_DEFAULTS[n])}`);
  return (
    `*╮━━━〔 🕌 مواقيت الصلاة 〕━━━╭*\n` +
    `📍 ${PRAYER_CITY} — ${PRAYER_COUNTRY} (حضرموت)${approx}\n\n` +
    `${lines.join('\n')}\n\n` +
    `🕌 الإقامة تقديرية حسب الإعدادات الافتراضية\n` +
    `╯━━━━━━━━━━━━━━━━╰\n> fares omar`
  );
}

/* ─── معالجة تدفق القائمة ─── */
export async function handleBroadcastFlow(rt, msg) {
  const chat = msg.key.remoteJid || '';
  if (!chat.endsWith('@s.whatsapp.net') && !chat.endsWith('@lid')) return false;
  if (db.get().users[rt.rec.owner]?.banned) return false;
  const flow = rt.broadcastFlows?.get(chat);
  const inner = unwrap(msg.message);
  const id = selectedRowId(inner) || '';
  const text = normalizeDigits(textOf(inner)).trim();
  if (!flow) return false;
  const match = /^bcast_([a-f0-9]+)_(\w+)$/.exec(id);
  if (id.startsWith('bcast_') && !match) return true;
  if (parseCommand(text, rt.rec.prefix || '.')) { rt.broadcastFlows.delete(chat); return false; }
  const quoted = inner.extendedTextMessage?.contextInfo?.stanzaId;
  const hasInput = match || /^(?:[1-4]|\d{1,4})$/.test(text);
  if (!hasInput) {
    if (quoted && quoted === flow.menuId) return true; // رد على رسالة القائمة بلا رقم
    return false;
  }
  flow.at = Date.now();

  const reply = (t) => rt.sock.sendMessage(chat, { text: t });

  /* الخطوات الفرعية (انتظار إدخال) */
  if (flow.step === 'target') {
    if (text === '1' || text === '2') {
      const target = text === '2' ? 'contacts' : 'self';
      setBroadcast(rt.rec, { target });
      flow.step = 'interval'; // بعد الوجهة نكمل لاختيار الوقت (سلوك المستخدم المطلوب)
      await reply(`✅ الوجهة: ${target === 'contacts' ? 'خاص جهات اتصالك' : 'محادثة رقمك'}\nالآن اختر وقت النشر:`);
      await askInterval(rt, chat);
      return true;
    }
    await askTarget(rt, chat); return true;
  }
  if (flow.step === 'interval') {
    const map = { '1': 5, '2': 10, '3': 30 };
    let mins = map[text] || (/^\d{1,4}$/.test(text) ? Number(text) : 0);
    if (!mins) { await askInterval(rt, chat); return true; }
    if (mins < 1) mins = 1;
    setBroadcast(rt.rec, { intervalMs: mins * 60 * 1000 });
    flow.step = 'ai';
    await reply(`✅ وقت النشر: كل ${mins} دقيقة\nالآن ربط مفتاح الذكاء الاصطناعي:`);
    await reply('*🤖 تفعيل النشر بذكاء الاصطناعي:\n\n*〔 1 〕* تفعيل وربط المفتاح\n*〔 2 〕* تخطي (بدون ذكاء)\n\n> أرسل رقم الخيار');
    return true;
  }
  if (flow.step === 'ai') {
    if (text === '2') { setBroadcast(rt.rec, { aiEnabled: false }); }
    else { setBroadcast(rt.rec, { aiEnabled: true }); }
    setBroadcast(rt.rec, { enabled: true });
    ensureBroadcastTimer(rt);
    ensurePrayerTimer(rt);
    /* ★ v6.1: أول منشور يخرج فوراً بعد التفعيل (كان ينتظر أول فاصل زمني فيبدو كأنه لا يعمل) */
    setTimeout(() => { broadcastOnce(rt).catch((e) => logger.warn('broadcast', e.message)); }, 3000).unref?.();
    flow.step = 'root';
    const b = broadcastSettings(rt.rec);
    await reply(`✅ *تم تفعيل الإذاعة القرآنية بنجاح*\n\n⏱️ كل ${Math.round(b.intervalMs / 60000)} دقيقة\n🤖 الذكاء الاصطناعي: ${b.aiEnabled ? 'مربوط بالخدمة ✅' : 'غير مربوط'}\n📖 ينشر بالتناوب: سور قرآنية + أحاديث + قصص مؤثرة + فيديوهات + أذكار\n🕌 إشعارات الصلاة: ${b.prayer ? 'مفعّلة' : 'متوقفة'}`);
    await openBroadcastMenu(rt, chat);
    return true;
  }

  /* الخطوة الرئيسية */
  if (match) {
    if (match[1] !== flow.token) { await reply('قائمة قديمة؛ أرسل .تفعيل_الاذاعه مجدداً'); return true; }
    const action = match[2];
    if (action === 'enable') {
      flow.step = 'target';
      await reply('✅ ابدأ الإعداد — اختر وجهة النشر:');
      await askTarget(rt, chat);
      return true;
    }
    if (action === 'disable') {
      setBroadcast(rt.rec, { enabled: false });
      if (rt.broadcastTimer) { clearInterval(rt.broadcastTimer); rt.broadcastTimer = null; }
      await reply('⛔ *تم إيقاف الإذاعة القرآنية*\n> لإعادة التفعيل أرسل .تفعيل_الاذاعه');
      return true;
    }
    if (action === 'target') { flow.step = 'target'; await askTarget(rt, chat); return true; }
    if (action === 'interval') { flow.step = 'interval'; await askInterval(rt, chat); return true; }
    if (action === 'ai') {
      setBroadcast(rt.rec, { aiEnabled: true });
      await reply('✅ تم ربط مفتاح الذكاء الاصطناعي بالخدمة — سيُستخدم في صياغة منشورات الإذاعة وتنبيهات الصلاة.');
      await openBroadcastMenu(rt, chat);
      return true;
    }
    if (action === 'prayer') {
      const b = broadcastSettings(rt.rec);
      const v = !b.prayer;
      setBroadcast(rt.rec, { prayer: v });
      if (v) ensurePrayerTimer(rt);
      else if (rt.prayerTimer) { clearInterval(rt.prayerTimer); rt.prayerTimer = null; }
      await reply(`${v ? '🕌 *تم تفعيل إشعارات الصلاة* — سيصلك تنبيه قبل كل صلاة بوقت الأذان ووقت الإقامة في محادثة رقمك' : '🔕 *تم إيقاف إشعارات الصلاة*'}`);
      await openBroadcastMenu(rt, chat);
      return true;
    }
    if (action === 'now') {
      await reply('⏳ جاري النشر…');
      const r = await broadcastOnce(rt);
      await reply(r.ok ? '✅ تم النشر' : `⚠️ ${r.error || 'تعذر النشر'}`);
      return true;
    }
  }
  /* إدخال رقمي على القائمة الرئيسية */
  if (text === '1') { flow.step = 'target'; await reply('✅ ابدأ الإعداد — اختر وجهة النشر:'); await askTarget(rt, chat); return true; }
  if (text === '2') { setBroadcast(rt.rec, { enabled: false }); if (rt.broadcastTimer) { clearInterval(rt.broadcastTimer); rt.broadcastTimer = null; } await reply('⛔ تم الإيقاف'); return true; }
  if (text === '3') { const r = await broadcastOnce(rt); await reply(r.ok ? '✅ تم النشر' : `⚠️ ${r.error || 'تعذر'}`); return true; }
  if (text === '4') {
    const b = broadcastSettings(rt.rec);
    const v = !b.prayer;
    setBroadcast(rt.rec, { prayer: v });
    if (v) ensurePrayerTimer(rt);
    else if (rt.prayerTimer) { clearInterval(rt.prayerTimer); rt.prayerTimer = null; }
    await reply(v ? '🕌 تم تفعيل إشعارات الصلاة' : '🔕 تم إيقاف إشعارات الصلاة');
    return true;
  }
  if (text === '0') { rt.broadcastFlows.delete(chat); return true; }
  return true;
}

export default { openBroadcastMenu, handleBroadcastFlow, broadcastOnce, ensureBroadcastTimer, ensurePrayerTimer, broadcastSettings, setBroadcast, prayerTimesText, prayerNoticeText, fetchPrayerTimes, BROADCAST_AI_KEY };
