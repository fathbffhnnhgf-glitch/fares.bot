// تحليل قائمة إيموجيات التفاعل — يحافظ على الرموز المركبة (عائلة/أعلام) ويدعم أكثر من إيموجي
// مثال: «🔥 ❤️» ⇒ ['🔥','❤️'] — حد أقصى 10 إيموجيات وبلا تكرار.
const DISABLED = new Set(['', '0', 'false', 'off', 'none', 'no', 'null', 'undefined', 'متوقف', 'ايقاف', 'إيقاف']);
export const MAX_EMOJIS = 10;

function graphemes(value) {
  const text = String(value ?? '').trim();
  if (typeof Intl?.Segmenter === 'function') {
    try {
      return [...new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(text)].map((x) => x.segment);
    } catch { /* fallback below */ }
  }
  return Array.from(text);
}

const isDisabled = (v) => DISABLED.has(String(v ?? '').trim().toLowerCase());

/** يقبل إيموجياً واحداً أو قائمة مفصولة بمسافة/فاصلة/سطر جديد ويرجع مصفوفة إيموجي نظيفة. */
export function parseEmojiList(value, fallback = []) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\s,،;؛|]+/u);
  const out = [];
  for (const item of raw) {
    if (item === null || item === undefined || isDisabled(item)) continue;
    for (const emoji of graphemes(item)) {
      const v = emoji.trim();
      if (!v || isDisabled(v) || out.includes(v)) continue;
      out.push(v);
      if (out.length >= MAX_EMOJIS) break;
    }
    if (out.length >= MAX_EMOJIS) break;
  }
  if (out.length) return out;
  if (!fallback || (Array.isArray(fallback) && fallback.length === 0)) return [];
  return parseEmojiList(fallback, []);
}

/** الإيموجي الأول فقط (للعرض المختصر). */
export function primaryEmoji(value, fallback = '❤️') {
  return parseEmojiList(value, [fallback])[0] || fallback;
}

/** نص الأزرار في تيليجرام/الواتساب: الإيموجيات مفصولة بمسافة. */
export function emojiText(value, fallback = '❤️') {
  return parseEmojiList(value, [fallback]).join(' ');
}

export default parseEmojiList;
