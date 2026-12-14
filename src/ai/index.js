// محرك الذكاء الاصطناعي الموحّد — مفتاح واحد لكل الملفات (Groq / OpenAI-compatible)
// • مفتاح افتراضي مضمّن + إمكانية تجاوزه من التليجرام أو من موقع الإعدادات
// • سلسلة تبديل تلقائي للنماذج عند فشل النموذج الأول
// • أخبار اليمن من مصادر RSS حقيقية ثم تلخيصها بالذكاء
import logger from '../utils/logger.js';
import * as db from '../db/store.js';

/** المفتاح الافتراضي (يمكن تغييره من لوحة الذكاء أو من .env بـ GROQ_API_KEY) */
export const DEFAULT_AI_KEY =
  process.env.GROQ_API_KEY ||
  process.env.AI_API_KEY ||
  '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';

export const AI_BASE = String(process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
const MODEL_CHAIN = [
  process.env.AI_MODEL || 'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'allam-2-7b',
];
/**
 * ═══ مزوّدو الطوارئ ═══
 * «Access denied. Please check your network settings.» يعني أن الطلب لم يصل
 * للمزوّد أو أن المفتاح مرفوض (حجب شبكة، IP محجوب، مفتاح منتهٍ/مسحوب).
 * لذلك: لكل مزوّد عنوان ومفتاح مستقل، وإن فشل الأول ننتقل للتالي تلقائياً.
 */
export function providers(phone = '') {
  const own = aiKeyFor(phone);
  const list = [];
  const push = (id, base, key, models, extra = {}) => {
    if (!base) return;
    list.push({ id, base: String(base).replace(/\/$/, ''), key: String(key || ''), models, ...extra });
  };
  push('primary', AI_BASE, own, MODEL_CHAIN);
  if (process.env.OPENROUTER_API_KEY) {
    push('openrouter', process.env.OPENROUTER_API_BASE || 'https://openrouter.ai/api/v1', process.env.OPENROUTER_API_KEY,
      [process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-2-9b-it:free']);
  }
  if (process.env.AI_FALLBACK_URL) {
    push('fallback', process.env.AI_FALLBACK_URL, process.env.AI_FALLBACK_KEY || 'anon', [process.env.AI_FALLBACK_MODEL || 'openai']);
  }
  /* ★ v10.1: أُزيل مزوّد Pollinations المجاني من السلاسل: يفرض «رد واحد كل ٤٥ ثانية
     لكل IP» ويرجع HTTP 402 في الرسائل والشات. مكانه محرّك ترجمة مستقل (translate.js).
     يمكن إعادته اختيارياً بـ POLLINATIONS_ENABLE=1 إن كان لديك مفتاح. */
  if (String(process.env.POLLINATIONS_ENABLE || '0') === '1') {
    push('pollinations', 'https://text.pollinations.ai/openai', process.env.POLLINATIONS_TOKEN || 'anon', ['openai']);
  }
  return list;
}

/** رسالة خطأ مفهومة بدل نص المزوّد الخام */
export function explainAiError(status, msg = '') {
  const t = String(msg || '');
  if (/access denied|forbidden|unauthori[sz]ed|invalid api key|401|403/i.test(`${status || ''} ${t}`)) {
    return 'المفتاح أو عنوان المزوّد مرفوض (Access denied). ضع مفتاحاً صالحاً في .env باسم GROQ_API_KEY أو AI_API_KEY، وتأكد أن السيرفر يستطيع الوصول إلى api.groq.com (بعض الاستضافات تحجب HTTPS الصادر).';
  }
  if (/429|rate limit|quota/i.test(`${status || ''} ${t}`)) return 'تجاوز حد الطلبات لدى مزوّد الذكاء. انتظر قليلاً أو استخدم مفتاحاً آخر.';
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed|network/i.test(t)) return 'تعذّر الاتصال بالإنترنت من السيرفر (DNS/حجب). تحقّق من الشبكة أو اضبط AI_BASE_URL على مزوّد يعمل.';
  if (/model.*(not|decommissioned|does not exist)|404/i.test(t)) return 'اسم النموذج غير متاح لدى المزوّد. اضبط AI_MODEL أو استخدم النموذج الافتراضي.';
  return t || 'خطأ غير معروف من مزوّد الذكاء';
}
const WHISPER_MODEL = process.env.AI_STT_MODEL || 'whisper-large-v3-turbo';

export const maskKey = (k) => (k ? String(k).slice(0, 4) + '••••••' + String(k).slice(-4) : '—');

/** المفتاح العام للسيرفر (يُحفظ في db ليبقى بعد إعادة التشغيل) */
export function globalAiKey() {
  const d = db.get();
  d.dev ||= {};
  if (!d.dev.aiKey) { d.dev.aiKey = DEFAULT_AI_KEY; db.save(400); }
  return d.dev.aiKey;
}
export function setGlobalAiKey(key) {
  const d = db.get(); d.dev ||= {};
  d.dev.aiKey = String(key || '').trim() || DEFAULT_AI_KEY;
  db.save(200);
  return d.dev.aiKey;
}
/** مفتاح خاص لرقم (اختياري) وإلا المفتاح العام */
export function aiKeyFor(phone = '') {
  const d = db.get();
  const p = String(phone || '').replace(/\D/g, '');
  const own = p && d.web?.aiKeys?.[p];
  return String(own || globalAiKey() || DEFAULT_AI_KEY).trim();
}
export function setPhoneAiKey(phone, key) {
  const d = db.get(); d.web ||= {}; d.web.aiKeys ||= {};
  const p = String(phone || '').replace(/\D/g, '');
  if (!p) return globalAiKey();
  if (String(key || '').trim()) d.web.aiKeys[p] = String(key).trim();
  else delete d.web.aiKeys[p];
  db.save(200);
  return aiKeyFor(p);
}

async function callJson(pathname, body, key, { timeoutMs = 60000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${AI_BASE}/${pathname}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      throw new Error(`${explainAiError(res.status, msg)} [HTTP ${res.status}]`);
    }
    return data;
  } finally { clearTimeout(timer); }
}

/**
 * محادثة نصية مع تبديل تلقائي للنماذج.
 * @returns {Promise<{ok:boolean,text?:string,model?:string,error?:string}>}
 */
export async function chat(messages, { model, phone = '', maxTokens = 1200, temperature = 0.6, system, timeoutMs } = {}) {
  const msgs = system ? [{ role: 'system', content: String(system) }, ...messages] : messages;
  const list = providers(phone);
  let lastErr = '';
  for (const p of list) {
    const chain = model ? [model, ...p.models.filter((m) => m !== model)] : p.models;
    for (const m of chain) {
      try {
        const j = await callJsonTo(p, 'chat/completions', {
          model: m, messages: msgs, max_tokens: maxTokens, temperature,
        }, { timeoutMs: timeoutMs || 60000 });
        const text = j?.choices?.[0]?.message?.content?.trim() || j?.choices?.[0]?.text?.trim();
        if (text) return { ok: true, text, model: m, provider: p.id };
        lastErr = 'رد فارغ من المزوّد';
      } catch (e) {
        lastErr = e?.message || String(e);
        logger.warn('ai', `${p.id}/${m}: ${lastErr}`);
      }
    }
  }
  return { ok: false, error: lastErr || 'تعذّر الوصول إلى مزوّد الذكاء الاصطناعي' };
}

/** نداء لمزوّد محدد (بدل العنوان الثابت) */
async function callJsonTo(provider, pathname, body, { timeoutMs = 60000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { 'content-type': 'application/json' };
    if (provider.key && provider.key !== 'anon') headers.authorization = `Bearer ${provider.key}`;
    if (provider.id === 'openrouter') { headers['HTTP-Referer'] = 'https://github.com/wa-linker'; headers['X-Title'] = 'WA Linker'; }
    const res = await fetch(`${provider.base}/${pathname}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal,
    });
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { data = null; }
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || String(raw || '').slice(0, 160);
      throw new Error(`${explainAiError(res.status, msg)} [HTTP ${res.status}]`);
    }
    if (!data) throw new Error('استجابة غير صالحة من المزوّد (ليست JSON)');
    return data;
  } finally { clearTimeout(timer); }
}

export const ask = (question, opts = {}) => chat([{ role: 'user', content: String(question || '') }], opts);

/** تحويل صوت/فويس إلى نص (Whisper على نفس المفتاح) */
export async function transcribe(buffer, { filename = 'voice.ogg', mimetype = 'audio/ogg', language = 'ar', phone = '' } = {}) {
  const key = aiKeyFor(phone);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimetype }), filename);
    form.append('model', WHISPER_MODEL);
    if (language) form.append('language', language);
    const res = await fetch(`${AI_BASE}/audio/transcriptions`, {
      method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: ctrl.signal,
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
    const text = String(j?.text || '').trim();
    if (!text) throw new Error('لم يُستخرج نص من الصوت');
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  } finally { clearTimeout(timer); }
}

/* ═════════════ الأوامر الجاهزة ═════════════ */
export const SYSTEM_AR = 'أنت مساعد عربي ذكي ودقيق. أجب بالعربية الفصحى المبسطة، باختصار ووضوح، بلا مقدمات ولا اعتذارات.';

/* ── أخبار: قراءة RSS حقيقية ثم تلخيص اختياري ── */
const RSS_SOURCES = [
  { id: 'google-ye', name: 'أخبار اليمن — Google News', url: 'https://news.google.com/rss/search?q=%D8%A7%D9%84%D9%8A%D9%85%D9%86&hl=ar&gl=YE&ceid=YE:ar' },
  { id: 'google-ye-now', name: 'اليمن عاجل — Google News', url: 'https://news.google.com/rss/search?q=%D8%A7%D9%84%D9%8A%D9%85%D9%86+%D8%B9%D8%A7%D8%AC%D9%84&hl=ar&gl=YE&ceid=YE:ar' },
  { id: 'google-world', name: 'أخبار العالم — Google News', url: 'https://news.google.com/rss/search?q=%D8%A7%D9%84%D8%B9%D8%A7%D9%84%D9%85&hl=ar&gl=EG&ceid=EG:ar' },
];

function decodeEntities(s = '') {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRss(xml = '', limit = 10) {
  const out = [];
  const items = String(xml).split(/<item[\s>]/i).slice(1);
  for (const chunk of items) {
    const title = decodeEntities((chunk.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = decodeEntities((chunk.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pub = decodeEntities((chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const src = decodeEntities((chunk.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '');
    if (!title) continue;
    out.push({ title, link, publishedAt: pub, source: src });
    if (out.length >= limit) break;
  }
  return out;
}

export async function fetchNews({ sourceId = 'google-ye', limit = 8 } = {}) {
  const src = RSS_SOURCES.find((s) => s.id === sourceId) || RSS_SOURCES[0];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(src.url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; WaLinker/2.1)', accept: 'application/rss+xml,application/xml,text/xml' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = parseRss(xml, limit);
    if (!items.length) throw new Error('لم تُرجع المصادر عناصر');
    return { ok: true, source: src.name, items };
  } catch (e) {
    return { ok: false, error: e?.message || String(e), source: src.name, items: [] };
  } finally { clearTimeout(timer); }
}

/** أخبار اليمن: عناوين حقيقية + صياغة/تلخيص بالذكاء (ويعمل بلا ذكاء إن فشل) */
export async function yemenNews({ limit = 8, phone = '', summarize = true } = {}) {
  const [main, urgent] = await Promise.all([
    fetchNews({ sourceId: 'google-ye', limit }),
    fetchNews({ sourceId: 'google-ye-now', limit: 4 }),
  ]);
  const seen = new Set();
  const items = [...(main.items || []), ...(urgent.items || [])].filter((x) => {
    const k = x.title.replace(/\s+/g, ' ').trim();
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, limit);
  if (!items.length) return { ok: false, error: main.error || 'لا توجد أخبار متاحة الآن', items: [] };

  let digest = '';
  if (summarize) {
    const list = items.map((x, i) => `${i + 1}) ${x.title}${x.source ? ` — ${x.source}` : ''}`).join('\n');
    const r = await chat([
      { role: 'user', content: `هذه عناوين أخبار اليمن اليوم:\n${list}\n\nاكتب ملخصاً عربياً موجزاً في 5 أسطر يوضح أهم ما يجري في اليمن اليوم، بلا حشو.` },
    ], { phone, system: SYSTEM_AR, maxTokens: 500, temperature: 0.3 });
    if (r.ok) digest = r.text;
  }
  return { ok: true, items, digest, sources: [main.source, urgent.source].filter(Boolean) };
}

export const newsSources = RSS_SOURCES.map((s) => ({ id: s.id, name: s.name }));
export default { chat, ask, transcribe, yemenNews, fetchNews, aiKeyFor, globalAiKey, setGlobalAiKey, setPhoneAiKey, maskKey, DEFAULT_AI_KEY };
