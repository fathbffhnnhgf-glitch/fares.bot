// ═══════════════════════════════════════════════════════════════════════════
// dl-ai.js — طبقة الذكاء الاصطناعي لمحرك التحميل (v6.1)
// ───────────────────────────────────────────────────────────────────────────
// ما تضيفه:
//  • تحليل الرابط قبل التنزيل: المنصة، نوع المحتوى، أفضل دقة موصى بها لحجم
//    واتساب، وتحذير إن كان المقطع أطول من حد الإرسال.
//  • وصف/تعليق ذكي عربي قصير يُرسل مع الفيديو (اختياري، بلا مبالغة).
//  • اختيار الدقة تلقائياً عند عدم اختيار المستخدم (يلتزم بحد الحجم).
// لا تُضاف أي علامة مائية ولا يُزال أي محتوى محمي — التحسين نصّي/تخطيطي فقط،
// والتنزيل يتم عبر yt-dlp بنفس سياسة المنصة.
import { chat as aiChat } from './ai_index.js';

const clean = (t = '') => String(t || '').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim();

/** أفضل دقة ممكنة تحت حدّ الحجم المطلوب */
export function bestFitHeight(options = [], maxBytes = 0) {
  const list = [...options].filter((o) => Number(o.height) > 0);
  if (!list.length) return 0;
  const fits = maxBytes > 0 ? list.filter((o) => !o.sizeBytes || Number(o.sizeBytes) <= maxBytes) : list;
  const pool = fits.length ? fits : list;
  return Number(pool[0].height) || 0;
}

/**
 * تحليل خفيف للرابط — يُستدعى مرة واحدة عند عرض قائمة الدقات.
 * @returns {Promise<{ok:boolean,line?:string,height?:number,kind?:string}>}
 */
export async function aiPlan({ url, platform, info, phone = '', maxMb = 64 }) {
  try {
    const heights = [...new Set((info?.options || []).map((o) => Number(o.height)).filter(Boolean))].sort((a, b) => b - a);
    const fit = bestFitHeight(info?.options || [], maxMb * 1024 * 1024 - 1);
    const facts = [
      `المنصة: ${platform?.label || platform?.id || 'غير معروفة'}`,
      `العنوان: ${String(info?.title || '').slice(0, 120) || 'غير متاح'}`,
      `المدة: ${Math.round(Number(info?.duration || 0))} ثانية`,
      `الدقات المتاحة: ${heights.join(', ') || 'غير معروفة'}`,
      `حد الإرسال: ${maxMb}MB`,
      `الدقة المقترحة آلياً: ${fit || 'غير محددة'}`,
    ].join(' | ');
    const r = await aiChat([
      { role: 'user', content: `حلّل بيانات هذا الفيديو واكتب سطراً عربياً واحداً (٢٥ كلمة كحد أقصى) يوضح نوع المحتوى وأفضل دقة مناسبة لإرساله على واتساب دون تجاوز الحجم. بدون مقدمات أو علامات تنصيص.\n${facts}` },
    ], { system: 'أنت مساعد تقني عربي موجز يختار أفضل جودة تحميل عملية.', maxTokens: 90, temperature: 0.4, phone });
    const line = clean(r?.ok ? r.text : '');
    return { ok: !!line, line: line.slice(0, 160), height: fit, kind: 'plan' };
  } catch {
    return { ok: false, line: '', height: bestFitHeight(info?.options || [], maxMb * 1024 * 1024 - 1) };
  }
}

/**
 * تعليق ذكي قصير يُرفق بالفيديو المُرسل.
 * @returns {Promise<string>} نص جاهز أو '' عند التعذّر
 */
export async function aiCaption({ title = '', platform = '', url = '', phone = '' }) {
  try {
    const r = await aiChat([
      { role: 'user', content: `اكتب تعليقاً عربياً قصيراً (سطر واحد، ٢٠ كلمة كحد أقصى) لفيديو تم تحميله وإرساله.\nالعنوان: ${String(title || '').slice(0, 140)}\nالمنصة: ${platform}\nالرابط: ${String(url).slice(0, 120)}\nبدون مقدمات وبدون حقوق نشر.` },
    ], { system: 'أنت كاتب تعليقات عربية موجزة وواضحة.', maxTokens: 80, temperature: 0.5, phone });
    return clean(r?.ok ? r.text : '').slice(0, 180);
  } catch { return ''; }
}

export default { aiPlan, aiCaption, bestFitHeight };
