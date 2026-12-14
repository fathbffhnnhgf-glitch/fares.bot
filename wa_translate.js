// translate.js — ترجمة حقيقية بلا مزوّد ذكاء اصطناعي وبلا حدّ ٤٥ ثانية
// ─────────────────────────────────────────────────────────────────────────────
// سبب الخطأ القديم: كان .ترجم يمرّ على مزوّد الحلّ الأخير (Pollinations) الذي يفرض
// «رد واحد كل ٤٥ ثانية لكل IP» فيرجع 402 Free limit reached.
// الحل: محرّكان مجانيان بلا مفتاح: Google (gtx) ثم MyMemory كبديل، مع مهلة زمنية
// وإعادة محاولة وتقسيم النصوص الطويلة، ورسائل خطأ عربية مفهومة.
import logger from './utils_logger.js';

const GOOGLE = 'https://translate.googleapis.com/translate_a/single';
const MYMEMORY = 'https://api.mymemory.translated.net/get';
const CHUNK = 1800;

const AR_RE = /[\u0600-\u06FF]/;

/** هل النص عربي؟ (نسبة الحروف العربية) */
export function looksArabic(text = '') {
  const t = String(text);
  const ar = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const letters = (t.match(/[A-Za-z\u0600-\u06FF]/g) || []).length || 1;
  return ar / letters > 0.3;
}

/** اختيار اتجاه الترجمة: عربي → إنجليزي، وغير ذلك → عربي */
export function pickLanguages(text = '') {
  return looksArabic(text) ? { source: 'ar', target: 'en' } : { source: 'auto', target: 'ar' };
}

const LANG_AR = {
  ar: 'العربية', en: 'الإنجليزية', fr: 'الفرنسية', es: 'الإسبانية', de: 'الألمانية',
  tr: 'التركية', ru: 'الروسية', it: 'الإيطالية', hi: 'الهندية', ur: 'الأردية',
  fa: 'الفارسية', id: 'الإندونيسية', zh: 'الصينية', ja: 'اليابانية', ko: 'الكورية',
};
export const langLabel = (code) => LANG_AR[String(code || '').toLowerCase()] || code || '—';

/** تقسيم طويل إلى قطع عند حدود الجمل */
export function chunkText(text = '', size = CHUNK) {
  const t = String(text);
  if (t.length <= size) return [t];
  const parts = [];
  let rest = t;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf('. ', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    parts.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) parts.push(rest);
  return parts;
}

async function get(url, { timeoutMs = 12000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        accept: 'application/json,text/plain,*/*',
      },
      signal: ctrl.signal,
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  } finally { clearTimeout(timer); }
}

/** محرّك جوجل (بلا مفتاح) — يعيد النص المترجم واللغة المكتشفة */
async function googleChunk(text, sl, tl) {
  const url = `${GOOGLE}?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
  const r = await get(url);
  if (!r.ok) throw new Error(`Google HTTP ${r.status}`);
  let data;
  try { data = JSON.parse(r.body); } catch { throw new Error('Google: استجابة غير صالحة'); }
  const segs = Array.isArray(data?.[0]) ? data[0] : [];
  const out = segs.map((s) => (Array.isArray(s) ? s[0] : '')).filter(Boolean).join('');
  if (!out.trim()) throw new Error('Google: ترجمة فارغة');
  return { text: out, detected: data?.[2] || sl };
}

/** محرّك MyMemory (بلا مفتاح) — بديل عند فشل جوجل */
async function myMemoryChunk(text, sl, tl) {
  const from = sl === 'auto' ? (looksArabic(text) ? 'ar' : 'en') : sl;
  const url = `${MYMEMORY}?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(from)}|${encodeURIComponent(tl)}`;
  const r = await get(url);
  if (!r.ok) throw new Error(`MyMemory HTTP ${r.status}`);
  let data;
  try { data = JSON.parse(r.body); } catch { throw new Error('MyMemory: استجابة غير صالحة'); }
  const out = data?.responseData?.translatedText;
  if (!out || !String(out).trim()) throw new Error('MyMemory: ترجمة فارغة');
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(String(out))) throw new Error('MyMemory: تجاوز الحد');
  return { text: String(out), detected: from };
}

/**
 * ترجمة نص كامل مع سلسلة محرّكات.
 * @returns {Promise<{ok:boolean,text?:string,engine?:string,from?:string,to?:string,error?:string}>}
 */
export async function translateText(input, { to, from } = {}) {
  const text = String(input || '').trim();
  if (!text) return { ok: false, error: 'لا يوجد نص للترجمة' };
  const dir = pickLanguages(text);
  const sl = from || dir.source;
  const tl = to || dir.target;
  const engines = [
    { id: 'google', run: googleChunk },
    { id: 'mymemory', run: myMemoryChunk },
  ];
  let lastErr = '';
  for (const engine of engines) {
    try {
      const parts = chunkText(text);
      const outs = [];
      let detected = sl;
      for (const part of parts) {
        let r = null;
        let err = null;
        for (let attempt = 0; attempt < 2 && !r; attempt++) {
          try { r = await engine.run(part, sl, tl); }
          catch (e) { err = e; await new Promise((res) => { const t = setTimeout(res, 500 * (attempt + 1)); t.unref?.(); }); }
        }
        if (!r) throw err || new Error('فشل غير معروف');
        if (r.detected && r.detected !== 'auto') detected = r.detected;
        outs.push(r.text);
      }
      const joined = outs.join('');
      if (!joined.trim()) throw new Error('الناتج فارغ');
      return { ok: true, text: joined, engine: engine.id, from: detected, to: tl };
    } catch (e) {
      lastErr = e?.message || String(e);
      logger.warn('translate', `${engine.id}: ${lastErr}`);
    }
  }
  return { ok: false, error: `كل محرّكات الترجمة فشلت: ${lastErr}` };
}

export default { translateText, looksArabic, pickLanguages, chunkText, langLabel };
