// ❤️⟶💚 محوّل لون القلب لتفاعل الحالات — «قلب أخضر» تلقائي عند مطابقة الرقم
// ─────────────────────────────────────────────────────────────────────────────
// الفكرة: البوت يتفاعل تلقائياً مع حالات واتساب. حين يكون صاحب الحالة (الرقم)
// ضمن «قائمة الحالات المطابقة»، يُستبدل القلب الأحمر ❤️ بقلب أخضر 💚 تلقائياً
// — بلا تدخّل يدوي، وبتحديث فوري في لوحة الموقع.
//
// يُضبط كلياً من متغيّرات البيئة (Environment) أو من لوحة الموقع:
//   HEART_GREEN_ENABLED = true | false            (افتراضي true)
//   HEART_GREEN_CASES   = 966501234567, 2010*, *999, all
//   HEART_GREEN_MATCH   = auto | exact | prefix | suffix | contains  (auto افتراضي)
//   HEART_GREEN_MODE    = replace | append | off   (replace افتراضي)
//   HEART_GREEN_EMOJI   = 💚   (إيموجي القلب الأخضر)
//   HEART_RED_EMOJI     = ❤️   (إيموجي القلب الأحمر/الافتراضي)
//
// ملاحظات دقة (أخطاء شائعة في الأمثلة المنتشرة):
//   • `cases.includes(value)` مقارنة صارمة (===)، فالقيمة النصية «7» لا تطابق 7
//     الرقمية. هنا نُطبّع كل شيء إلى أرقام قبل المقارنة.
//   • أرقام واتساب تأتي على أشكال متعددة: 966501234567 / +966501234567 /
//     00966501234567 / 966501234567@s.whatsapp.net / ٩٦٦٥٠١٢٣٤٥٦٧ (أرقام عربية).
//     كلها تُطبّع إلى نفس السلسلة الرقمية.
// ─────────────────────────────────────────────────────────────────────────────
import { config } from './config.js';

/** تحويل أي أرقام هندية/فارسية إلى لاتينية وحذف كل ما ليس رقماً. */
export function digitsOf(value) {
  let s = String(value ?? '');
  s = s.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)); // ٠-٩
  s = s.replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0)); // ۰-۹
  s = s.replace(/\D/g, '');
  return s;
}

/** مطبِّع الرقم: يحذف JID، ويوحّد بادئات + و00، ويحذف الأصفار البادئة الزائدة. */
export function normalizeNumber(value) {
  const raw = String(value ?? '');
  let d = digitsOf(raw.split('@')[0]);
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  // 00966… / 00201… ← بعد حذف 00 يصبح صحيحاً
  d = d.replace(/^0+/, '');
  return d;
}

/** يحوّل نص القوائم «a, b ,c» إلى مصفوفة حالات منظّفة. */
export function parseCases(input) {
  const list = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;|]+/);
  return list.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 500);
}

/** هل هذه الحالة «تطابق الكل»؟ */
const isAll = (c) => ['all', '*', 'any', 'كل', 'الكل'].includes(String(c).toLowerCase());

/** يفكّ حالة واحدة إلى {kind, value} */
export function parseCase(raw) {
  let c = String(raw ?? '').trim();
  if (!c) return null;
  const lower = c.toLowerCase();
  if (isAll(c)) return { kind: 'all', value: '*' };

  let explicit = '';
  const m = /^(exact|prefix|suffix|contains|starts|ends)\s*[:=]\s*(.+)$/i.exec(c);
  if (m) { explicit = m[1].toLowerCase(); c = m[2].trim(); }

  const lead = c.startsWith('*');
  const tail = c.endsWith('*') && c.length > 1;
  const body = c.replace(/^\*+/, '').replace(/\*+$/, '');
  const value = digitsOf(body);
  if (!value) return null;

  if (explicit === 'exact') return { kind: 'exact', value };
  if (explicit === 'prefix' || explicit === 'starts') return { kind: 'prefix', value };
  if (explicit === 'suffix' || explicit === 'ends') return { kind: 'suffix', value };
  if (explicit === 'contains') return { kind: 'contains', value };
  if (lead && tail) return { kind: 'contains', value };
  if (lead) return { kind: 'suffix', value };
  if (tail) return { kind: 'prefix', value };
  return { kind: 'auto', value };
}

/**
 * هل يطابق هذا الرقم أي حالة في القائمة؟
 * @returns {{matched:boolean, by:string, color:'green'|'red'}}
 */
export function matchHeart(identifier, cases, { mode = 'auto' } = {}) {
  const id = normalizeNumber(identifier);
  const list = parseCases(cases).map(parseCase).filter(Boolean);
  if (!id || !list.length) return { matched: false, by: '', color: 'red' };

  const forced = String(mode || 'auto').toLowerCase();

  for (const c of list) {
    if (c.kind === 'all') return { matched: true, by: '*', color: 'green' };
    const kind = forced === 'auto' ? c.kind : forced;
    const resolve = (k) => {
      if (k === 'exact' || k === 'auto') return id === c.value || id.endsWith(c.value);
      if (k === 'prefix') return id.startsWith(c.value);
      if (k === 'suffix') return id.endsWith(c.value);
      if (k === 'contains') return id.includes(c.value);
      return false;
    };
    if (resolve(kind)) return { matched: true, by: `${kind === 'auto' ? 'exact' : kind}:${c.value}`, color: 'green' };
    // في الوضع auto: حالة بلا نجوم تُطابق أيضاً كـ«بادئة دولة + رقم»
    if (forced === 'auto' && c.kind === 'auto' && c.value.length >= 7 && id.startsWith(c.value)) {
      return { matched: true, by: `prefix:${c.value}`, color: 'green' };
    }
  }
  return { matched: false, by: '', color: 'red' };
}

/** الإعدادات الفعّالة (بيئة + تعديلات لوحة الموقع). */
export function heartConfig(rec = null) {
  const f = rec?.features || {};
  const enabled = rec && f.heart_green_enabled !== undefined
    ? f.heart_green_enabled !== false
    : config.heartGreenEnabled;
  const cases = rec && Array.isArray(rec.heartCases) && rec.heartCases.length
    ? rec.heartCases
    : config.heartGreenCases;
  const mode = (rec && rec.heartGreenMode) || config.heartGreenMode;
  const greenEmoji = (rec && rec.heartGreenEmoji) || config.heartGreenEmoji;
  const redEmoji = (rec && rec.heartRedEmoji) || config.heartRedEmoji;
  return { enabled: !!enabled, cases: parseCases(cases), matchMode: config.heartGreenMatch, mode, greenEmoji, redEmoji };
}

/**
 * القرار النهائي لإيموجي التفاعل على حالة صاحبها `identifier`.
 * @returns {{emojis:string[], color:'green'|'red', matched:boolean, by:string, replaced:boolean}}
 */
export function resolveHeartEmoji(identifier, userEmojis = [], rec = null) {
  const cfg = heartConfig(rec);
  const base = (Array.isArray(userEmojis) ? userEmojis : [userEmojis])
    .map((e) => String(e ?? '').trim()).filter(Boolean);
  const fallback = base.length ? base : [cfg.redEmoji];

  if (!cfg.enabled || cfg.mode === 'off') {
    return { emojis: fallback, color: 'red', matched: false, by: '', replaced: false };
  }

  // لون القلب يخص القلب الأحمر فقط؛ لا تستبدل الإيموجيات المخصصة مثل 🔥 أو 😍.
  if (!fallback.includes(cfg.redEmoji)) {
    return { emojis: fallback, color: 'red', matched: false, by: '', replaced: false };
  }

  const verdict = matchHeart(identifier, cfg.cases, { mode: cfg.matchMode });
  if (!verdict.matched) {
    return { emojis: fallback, color: 'red', matched: false, by: '', replaced: false };
  }

  if (cfg.mode === 'append') {
    const withoutGreen = fallback.filter((e) => e !== cfg.greenEmoji);
    return { emojis: [cfg.greenEmoji, ...withoutGreen], color: 'green', matched: true, by: verdict.by, replaced: false };
  }

  // replace: استبدل القلب الأحمر فقط، وأبقِ بقية الإيموجيات المختارة معاً.
  return {
    emojis: fallback.map((emoji) => emoji === cfg.redEmoji ? cfg.greenEmoji : emoji),
    color: 'green', matched: true, by: verdict.by, replaced: true,
  };
}

export default { normalizeNumber, parseCases, parseCase, matchHeart, heartConfig, resolveHeartEmoji, digitsOf };
