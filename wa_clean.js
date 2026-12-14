// clean.js — تنقية المنشورات قبل النشر التلقائي
// ─────────────────────────────────────────────────────────────────────────────
// الهدف: نشر المنشور «صافي» بدون حقوق وبدون روابط دعائية أو منشنات القنوات.
// يُستخدم في مساري النشر:
//   ١) قنوات الواتساب  ←  قناتي على الواتساب   (panels.onWaMessage)
//   ٢) قنوات التليجرام  ←  قناتي على الواتساب   (panels: channel_post)
// لا يمسّ الوسائط إطلاقاً: الصور والفيديو والصوت تُنسخ كما هي، والتنقية على النص فقط.
// ─────────────────────────────────────────────────────────────────────────────

/** روابط بأي صيغة (http/https/www) */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'،؛]+/gi;
/** منشنات وحسابات بصيغة @name */
const HANDLE_RE = /@[A-Za-z0-9._\-]{3,}/g;
/** هاشتاقات دعائية */
const TAG_RE = /#[\p{L}\p{N}_]+/gu;
/** فواصل زخرفية فقط */
const DECOR_ONLY = /^[\s._\-—–=*•·|~^+]+$/u;
/** فواصل تُقسَّم عليها الأسطر لعزل عبارات الحقوق */
const SEG_SPLIT = /\s*[|•·©®™—–]+\s*/u;

/** عبارات الحقوق والدعوات — أي مقطع يحتويها يُحذف */
const RIGHTS = [
  /©|®|™/u,
  /حقوق/u,
  /جميع\s*الحقوق/u,
  /all\s*rights\s*reserved/iu,
  /copyright/iu,
  /\bcopy\s*(right)?\b/iu,
  /تابعونا/u, /تابعنا/u, /تابعوني/u,
  /اشترك/u, /اشتركوا/u, /الاشتراك/u,
  /انضم/u, /انضموا/u,
  /قناتنا/u, /قناتي/u, /قناة\s*البوت/u,
  /للتواصل/u, /للإعلان/u, /للإعلانات/u,
  /الراعي\s*الرسمي/u,
  /subscribe/iu,
  /join\s*(us|our|now)?\s*$/iu,
  /follow\s*(us|me)/iu,
  /t\.me\//iu, /telegram\.me\//iu, /telegram\.dog/iu,
  /whatsapp\.com\/channel/iu, /chat\.whatsapp\.com/iu, /wa\.me\//iu,
  /instagram\.com/iu, /tiktok\.com/iu, /facebook\.com/iu, /youtube\.com/iu,
  /^(المصدر|المصد|source)\s*[:：]/iu,
];

const isRights = (s) => RIGHTS.some((re) => re.test(s));

/**
 * تنقية نص/تعليق منشور: حذف الروابط والحقوق والمنشنات والزخرفة الزائدة
 * دون المساس بالنص الحقيقي.
 * @param {string} text
 * @returns {string}
 */
export function cleanPost(text = '') {
  const raw = String(text || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const out = [];
  for (const original of raw.split(/\r?\n/)) {
    let line = String(original || '').trim();
    if (!line) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    // ١) إزالة الروابط والمنشنات والهاشتاقات أولاً
    line = line
      .replace(URL_RE, ' ')
      .replace(HANDLE_RE, ' ')
      .replace(TAG_RE, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    if (!line) continue;

    // ٢) عزل عبارات الحقوق داخل السطر (مثال: «صورة رائعة © حقوق»)
    const segments = line.split(SEG_SPLIT).map((s) => s.trim()).filter(Boolean);
    const keptSeg = segments.filter((s) => !isRights(s));
    line = keptSeg.join(' ').replace(/[ \t]{2,}/g, ' ').trim();
    // ٣) سطر حقوق كامل بدون أي نص حقيقي → يُحذف
    if (!line || isRights(line)) continue;

    // ٤) تنظيف الفواصل الزائدة في الطرفين
    line = line.replace(/^[\s\-—_=*•·|~:]+/u, '').replace(/[\s\-—_=*•·|~:]+$/u, '').trim();
    if (!line || DECOR_ONLY.test(line)) continue;
    out.push(line);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
    .trim();
}

/** تنقية تعليق وسيط بحد أقصى chars حرفاً */
export function cleanCaption(text = '', chars = 1000) {
  return cleanPost(text).slice(0, chars);
}

export default { cleanPost, cleanCaption };
