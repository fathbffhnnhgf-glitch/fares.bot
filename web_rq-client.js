// rq-client.js — 🌐 عميل موقع Red Queen (خدمة التفاعلات)
// ─────────────────────────────────────────────────────────────────────────────
// 4.0 — استبدال كامل لتكامل asitha.top:
//   • الموقع الجديد: https://new14.redqueen.online/service/whatsApp
//   • المصادقة بكوكيز جلسة الحساب (RQ_COOKIES في .env) — بلا مفتاح API.
//   • ⚠️ ملاحظة صريحة: الموقع محمي بـ Cloudflare (403 لكل طلب غير متصفح)،
//     لذلك لم يمكن تأكيد مسار الطلب الحقيقي من هنا. مسار الطلب معزول بالكامل
//     في الدالة placeOrder() أدناه، ويُقرأ من RQ_ORDER_PATHS في .env.
//     بمجرد تأكيد المسار الحقيقي (من تبويب Network بالمتصفح) ضعه في .env
//     ويعمل كل شيء دون تعديل أي كود آخر.
// ─────────────────────────────────────────────────────────────────────────────
import { config } from './config.js';
import logger from './utils_logger.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const timeoutMs = () => Math.max(6000, Number(config.rqTimeoutMs) || 20000);

/** هل الكوكيز مضبوطة؟ */
export function rqConfigured() {
  return Boolean(String(config.rqCookies || '').trim());
}

function baseHeaders(extra = {}) {
  return {
    cookie: config.rqCookies,
    'user-agent': UA,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'ar,en;q=0.8',
    referer: `${config.rqApiBase}${config.rqServicePath}`,
    'x-requested-with': 'XMLHttpRequest',
    ...extra,
  };
}

async function call(path, { method = 'GET', body = null, query = {} } = {}) {
  const url = new URL(String(config.rqApiBase).replace(/\/$/, '') + path);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs());
  try {
    const res = await fetch(url, {
      method,
      headers: baseHeaders(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* رد غير JSON (صفحة تحدي Cloudflare غالباً) */ }
    return { ok: res.ok, status: res.status, json, text: String(text || '').slice(0, 300) };
  } catch (e) {
    const code = e?.cause?.code || e?.code || '';
    if (e?.name === 'AbortError') return { ok: false, status: 0, code: 'TIMEOUT', error: 'انتهت مهلة الاتصال بالموقع' };
    if (/ENOTFOUND|EAI_AGAIN/i.test(String(code))) return { ok: false, status: 0, code: 'DNS', error: 'تعذّر العثور على نطاق الموقع' };
    return { ok: false, status: 0, code: 'NETWORK', error: String(e?.message || e).slice(0, 180) };
  } finally {
    clearTimeout(timer);
  }
}

/** قراءة رصيد العملات من الموقع (بأفضل جهد — المسار يُكتشف من RQ_BALANCE_PATHS) */
export async function fetchBalance() {
  if (!rqConfigured()) return { ok: false, code: 'NO_COOKIES', error: 'كوكيز الموقع غير مضبوطة في .env (RQ_COOKIES).' };
  const paths = String(config.rqBalancePaths || '/api/user,/api/me,/api/balance')
    .split(',').map((s) => s.trim()).filter(Boolean);
  for (const p of paths) {
    const r = await call(p);
    if (!r.status || r.status === 403 || r.status === 404) continue; /* تحدي Cloudflare أو مسار خاطئ — جرّب التالي */
    if (r.status === 401) return { ok: false, code: 'SESSION_EXPIRED', error: 'جلسة الموقع منتهية — حدّث RQ_COOKIES في .env.' };
    const j = r.json || {};
    const data = j.data && typeof j.data === 'object' ? j.data : {};
    const coins = Number(j.coins ?? j.balance ?? data.coins ?? data.balance ?? 0);
    if (Number.isFinite(coins) && (j.coins !== undefined || j.balance !== undefined || data.coins !== undefined || data.balance !== undefined)) {
      return { ok: true, coins, username: String(j.username || data.username || '') };
    }
  }
  return { ok: false, code: 'UNKNOWN', error: 'تعذّر قراءة الرصيد من الموقع (Cloudflare أو مسار غير معروف).' };
}

/* ═══════════════════════════════════════════════════════════════════════════
   ⚠️ placeOrder — الوحيدة التي تنفّذ الطلب عند الموقع.
   المسار الحقيقي غير مؤكَّد (الموقع خلف Cloudflare) — اضبطه من .env:
       RQ_ORDER_PATHS=/api/order
   الشكل المتوقع للرد: JSON يحوي order/orderId/id وبدون error.
   ═══════════════════════════════════════════════════════════════════════════ */
export async function placeOrder({ link, emoji, quantity = 1 }) {
  if (!rqConfigured()) {
    return { ok: false, code: 'NO_COOKIES', error: 'كوكيز الموقع غير مضبوطة — أضف RQ_COOKIES في .env.' };
  }
  if (!link) return { ok: false, code: 'NO_LINK', error: 'لا يوجد رابط منشور القناة.' };

  const paths = String(config.rqOrderPaths || '/api/order')
    .split(',').map((s) => s.trim()).filter((s) => s.startsWith('/'));
  const payload = {
    /* صيغ شائعة — الموقع يقرأ ما يناسبه من الحقول */
    link, url: link, post: link, postUrl: link,
    service: 'whatsApp',
    emoji, reaction: emoji, emojis: emoji,
    quantity: Number(quantity) || 1, count: Number(quantity) || 1,
  };

  let last = { ok: false, code: 'NO_ENDPOINT', error: 'لم يُقبل الطلب على أي مسار — تأكد من RQ_ORDER_PATHS.' };
  for (const p of paths) {
    let r = await call(p, { method: 'POST', body: payload });
    if (r.status === 405 || r.status === 404) {
      const g = await call(p, { method: 'GET', query: payload });
      if (g.status && g.status !== 404 && g.status !== 405) r = g;
    }
    if (!r.status) { last = { ok: false, code: r.code || 'NETWORK', error: r.error }; continue; }
    if (r.status === 403 && !r.json) {
      last = { ok: false, code: 'CLOUDFLARE', error: 'الموقع أعاد تحدي Cloudflare — يحتاج كوكيز محدّثة (بما فيها cf_clearance) أو مسار API غير محمي.' };
      continue;
    }
    if (r.status === 401) {
      return { ok: false, code: 'SESSION_EXPIRED', error: 'جلسة الموقع منتهية — حدّث RQ_COOKIES في .env.' };
    }
    if (r.status === 404 || r.status === 405) {
      last = { ok: false, code: 'NO_ENDPOINT', error: `المسار ${p} غير مدعوم (HTTP ${r.status}) — اضبط RQ_ORDER_PATHS.` };
      continue;
    }
    const j = r.json || {};
    if (!r.ok || j.error || j.success === false || j.ok === false) {
      const msg = typeof j.error === 'string' ? j.error : (j.message || r.text || `HTTP ${r.status}`);
      last = { ok: false, code: 'REJECTED', error: String(msg).slice(0, 200) };
      continue;
    }
    const orderId = String(j.order || j.orderId || j.order_id || j.id || '');
    logger.info('rq-client', `order ok path=${p} id=${orderId || '—'}`);
    return { ok: true, path: p, orderId, raw: j };
  }
  return last;
}

export default { rqConfigured, fetchBalance, placeOrder };
