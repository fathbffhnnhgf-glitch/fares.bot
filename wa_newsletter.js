// ═══════════════════════════════════════════════════════════════════════════
// newsletter.js — محرّك قنوات واتساب (Newsletter) — v6.1
// ───────────────────────────────────────────────────────────────────────────
// أعطال النسخة السابقة التي أُصلحت هنا:
// 1) حد الوسائط كان 64MB ثابتاً ⇒ فيديوهات القنوات (غالباً 80–150MB) تُرفض
//    بصمت ويُحسب المنشور «غير مدعوم». الآن الحد من NEWSLETTER_MAX_MB (200 افتراضياً)
//    مع رفض فوري مبني على fileLength قبل التنزيل (بلا استهلاك ذاكرة/شبكة).
// 2) downloadMediaMessage كان يُمرَّر له `reuploadRequest: rt.sock.updateMediaMessage`
//    كمرجع غير مربوط (unbound) ⇒ فشل عند انتهاء صلاحية directPath. الآن يُمرَّر
//    كدالة مربوطة + محاولة إعادة ثانية + طلب reupload صريح عند فشل التحميل.
// 3) الإرسال كان يُرجِع ok:true إن رجعت key.id فقط، وكان يفشل بلا سبب واضح
//    (قيود الحجم/الترميز/الصلاحيات). الآن: تطبيع الحمولة + إعادة محاولة متدرّجة
//    + سقوط تلقائي إلى «ملف مستند» عند تجاوز حدود الفيديو/الصورة + رسالة خطأ دقيقة.
// 4) تحويل المدخلات: يدعم الآن رابط دعوة، رابط قناة عامة، كود، JID، ورقم قناة،
//    ويُرجع سبباً واضحاً بدل معرّف وهمي.
import logger from './utils_logger.js';

export const MAX_NEWSLETTER_MB = Math.max(16, Number(process.env.NEWSLETTER_MAX_MB || process.env.MAX_WA_MB || 200));
export const MAX_NEWSLETTER_BYTES = MAX_NEWSLETTER_MB * 1024 * 1024;
/** حد واتساب للفيديو المضمّن داخل القنوات — فوقه يُرسل كملف مستند (حد المستند أعلى بكثير) */
export const WA_VIDEO_INLINE_LIMIT = Number(process.env.WA_VIDEO_INLINE_MB || 64) * 1024 * 1024;
export const WA_IMAGE_INLINE_LIMIT = Number(process.env.WA_IMAGE_INLINE_MB || 16) * 1024 * 1024;
const CAPTION_MAX = 3000;

export const codeOf = (input = '') => {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/@newsletter$/i.test(raw)) return raw;
  const m = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]{8,})/i);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{8,64}$/.test(raw)) return raw;
  return '';
};

export const isNewsletterJid = (v = '') => /@newsletter$/i.test(String(v || ''));

/** مقارنة قناتين بأي صيغة (JID أو كود أو رابط) */
export function sameNewsletter(a = '', b = '') {
  const norm = (v) => String(v || '').trim().toLowerCase()
    .replace(/^https?:\/\/whatsapp\.com\/channel\//, '')
    .replace(/@newsletter$/, '');
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  return x === y || x.endsWith(y) || y.endsWith(x);
}

async function meta(rt, type, key) {
  if (typeof rt?.sock?.newsletterMetadata !== 'function') return null;
  try { return await rt.sock.newsletterMetadata(type, key); } catch { return null; }
}

export const nameOf = (m) => m?.thread_metadata?.name?.text || m?.thread_metadata?.name || m?.name || '';

/**
 * يحوّل أي مُدخل (رابط / كود / JID) إلى معرّف قناة صحيح.
 * @returns {Promise<{ok:boolean,id?:string,name?:string,invite?:string,error?:string,unverified?:boolean}>}
 */
export async function resolveNewsletterInput(rt, input) {
  const raw = String(input || '').trim();
  const code = codeOf(raw);
  if (!code) {
    return { ok: false, error: 'رابط قناة غير مفهوم. انسخه من: القناة ← مشاركة ← نسخ الرابط.' };
  }
  if (isNewsletterJid(code)) {
    const m = await meta(rt, 'jid', code);
    return { ok: true, id: code, name: nameOf(m) || code.split('@')[0], invite: '', unverified: !m };
  }
  // 1) الكود قد يكون معرّف قناة كامل (روابط القنوات العامة كثيراً ما تكون كذلك)
  let m = await meta(rt, 'jid', `${code}@newsletter`);
  if (m?.id) return { ok: true, id: m.id, name: nameOf(m) || code, invite: '' };
  // 2) الكود ككود دعوة — المسار الصحيح لروابط المشاركة
  m = await meta(rt, 'invite', code);
  if (m?.id) return { ok: true, id: m.id, name: nameOf(m) || code, invite: code };
  // 3) لا ميتاداتا (جلسة غير متصلة/قناة خاصة): نُبقي الكود ونوسمه غير مؤكد
  return {
    ok: true, id: `${code}@newsletter`, name: code, invite: code, unverified: true,
    warning: 'لم أتحقق من القناة (الجلسة غير متصلة أو القناة خاصة) — سأتحقق لحظة النشر.',
  };
}

/**
 * تحقّق حقيقي من قناة هدف: موجودة؟ رقمك مشرف/مالك؟
 * @returns {Promise<{ok:boolean,name?:string,error?:string}>}
 */
export async function verifyNewsletterTarget(rt, jid) {
  if (!isNewsletterJid(jid)) return { ok: false, error: 'معرّف القناة غير صالح (يجب أن ينتهي بـ @newsletter)' };
  if (!rt?.sock) return { ok: false, error: 'جلسة الواتساب غير متصلة' };
  const m = await meta(rt, 'jid', jid);
  if (!m) return { ok: false, error: 'لا أستطيع قراءة بيانات القناة الهدف — تأكد أن رقمك مشرف/مالك فيها وأن الجلسة متصلة' };
  const isAdmin = m?.viewer_metadata?.is_admin ?? m?.viewer_metadata?.is_owner ?? null;
  const name = nameOf(m) || jid.split('@')[0];
  if (isAdmin === false) {
    return { ok: false, name, error: `رقمك ليس مشرفاً/مالكاً في «${name}» — لا يمكن النشر فيها` };
  }
  return { ok: true, name };
}

/** توحيد حمولة الإرسال: mimetype/اسم الملف/حد الوصف + تحويل الحجم الكبير إلى مستند */
export function normalizeNewsletterPayload(payload = {}) {
  const out = { ...payload };
  if (out.caption) out.caption = String(out.caption).slice(0, CAPTION_MAX);
  if (out.video) {
    const size = Buffer.isBuffer(out.video) ? out.video.length : 0;
    if (size > WA_VIDEO_INLINE_LIMIT) {
      return {
        document: out.video,
        fileName: out.fileName || 'video.mp4',
        mimetype: out.mimetype || 'video/mp4',
        caption: out.caption,
      };
    }
    out.mimetype = out.mimetype || 'video/mp4';
    if (out.gifPlayback === undefined) out.gifPlayback = false;
  }
  if (out.image) {
    const size = Buffer.isBuffer(out.image) ? out.image.length : 0;
    if (size > WA_IMAGE_INLINE_LIMIT) {
      return {
        document: out.image,
        fileName: out.fileName || 'image.jpg',
        mimetype: out.mimetype || 'image/jpeg',
        caption: out.caption,
      };
    }
    out.mimetype = out.mimetype || 'image/jpeg';
  }
  if (out.audio) out.mimetype = out.mimetype || 'audio/mpeg';
  if (out.document) {
    out.fileName = out.fileName || 'file';
    out.mimetype = out.mimetype || 'application/octet-stream';
  }
  return out;
}

const errHint = (msg = '') => {
  const m = String(msg || '');
  if (/not-authorized|not authorized|forbidden|403|401/i.test(m)) return ' — رقمك ليس مشرفاً/مالكاً في هذه القناة';
  if (/not found|404/i.test(m)) return ' — القناة غير موجودة أو المعرّف خاطئ';
  if (/too large|media_too_large|413|file is too big/i.test(m)) return ' — الملف أكبر من حد واتساب لهذا النوع (أُرسل كملف مستند عند الإمكان)';
  if (/rate|429|too many/i.test(m)) return ' — تجاوز حد الإرسال المؤقت لدى واتساب؛ ستُعاد المحاولة';
  if (/timeout|timed out|ETIMEDOUT|socket/i.test(m)) return ' — انتهت مهلة الاتصال بواتساب';
  return '';
};

/**
 * إرسال حقيقي إلى قناة: تطبيع + إعادة محاولة + سقوط إلى مستند عند الحجم.
 * @returns {Promise<{ok:boolean,id?:string,error?:string,fallback?:boolean}>}
 */
export async function sendNewsletter(rt, jid, payload, { retries = 2, retryDelayMs = 900 } = {}) {
  if (!rt?.sock) return { ok: false, error: 'جلسة الواتساب غير متصلة' };
  if (!isNewsletterJid(jid)) return { ok: false, error: 'معرّف القناة غير صالح (يجب أن ينتهي بـ @newsletter)' };
  let body = normalizeNewsletterPayload(payload || {});
  const isFallback = !!(payload?.video || payload?.image) && !!body.document;
  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await rt.sock.sendMessage(jid, body);
      if (res?.key?.id) return { ok: true, id: res.key.id, fallback: isFallback || undefined };
      lastError = 'لم تُرجِع القناة تأكيد إرسال — تأكد أن رقمك مالك/مشرف في القناة';
    } catch (e) {
      lastError = String(e?.message || e);
      // حجم مرفوض: جرّب فوراً كملف مستند
      if (!body.document && /too large|media_too_large|413|file is too big/i.test(lastError) && (body.video || body.image)) {
        const buf = body.video || body.image;
        body = {
          document: buf,
          fileName: body.video ? 'video.mp4' : 'image.jpg',
          mimetype: body.video ? 'video/mp4' : 'image/jpeg',
          caption: body.caption,
        };
        try {
          const res = await rt.sock.sendMessage(jid, body);
          if (res?.key?.id) return { ok: true, id: res.key.id, fallback: true };
        } catch (e2) { lastError = String(e2?.message || e2); }
        break;
      }
      logger.warn('newsletter', `send attempt ${attempt + 1}: ${lastError}`);
    }
    if (attempt < retries) await new Promise((r) => { const t = setTimeout(r, retryDelayMs * (attempt + 1)); t.unref?.(); });
  }
  return { ok: false, error: String(lastError).slice(0, 240) + errHint(lastError) };
}

/** تنزيل وسائط قناة — بنسخة تفصيلية تُرجع سبب الفشل، وبلا حد 16MB المخصّص للرسائل العادية */
export async function downloadNewsletterMediaEx(rt, msg, maxBytes = MAX_NEWSLETTER_BYTES) {
  if (!rt?.sock) return { ok: false, error: 'جلسة الواتساب غير متصلة' };
  const { downloadMediaMessage } = await import('@whiskeysockets/baileys');
  const node = msg?.message?.imageMessage || msg?.message?.videoMessage || msg?.message?.audioMessage
    || msg?.message?.documentMessage || msg?.message?.stickerMessage || msg?.message?.ptvMessage
    || msg?.message?.ephemeralMessage?.message?.imageMessage || msg?.message?.ephemeralMessage?.message?.videoMessage;
  const declared = Number(node?.fileLength || 0);
  if (declared && declared > maxBytes) {
    return { ok: false, tooBig: true, size: declared, error: `الحجم ${(declared / 1048576).toFixed(1)}MB يتجاوز الحد ${Math.round(maxBytes / 1048576)}MB` };
  }
  const opts = {
    logger: logger.baileys,
    reuploadRequest: (m) => rt.sock.updateMediaMessage(m),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const buf = await downloadMediaMessage(msg, 'buffer', {}, opts);
      if (!buf?.length) throw new Error('ملف فارغ');
      if (buf.length > maxBytes) return { ok: false, tooBig: true, size: buf.length, error: 'الملف أكبر من الحد' };
      return { ok: true, buffer: buf, size: buf.length, mimetype: node?.mimetype || '', fileName: node?.fileName || '' };
    } catch (e) {
      const m = String(e?.message || e);
      logger.warn('newsletter', `download attempt ${attempt + 1}: ${m}`);
      if (attempt === 0) {
        // أعِد طلب رابط الوسيط من السيرفر ثم حاول مرة أخرى
        try { await rt.sock.updateMediaMessage(msg); } catch { /* تجاهل */ }
        await new Promise((r) => { const t = setTimeout(r, 700); t.unref?.(); });
        continue;
      }
      return { ok: false, error: m.slice(0, 200) };
    }
  }
  return { ok: false, error: 'تعذّر تنزيل الوسيط' };
}

/** نسخة متوافقة مع الاستدعاءات القديمة: تُرجع Buffer أو null */
export async function downloadNewsletterMedia(rt, msg, maxBytes = MAX_NEWSLETTER_BYTES) {
  const r = await downloadNewsletterMediaEx(rt, msg, maxBytes);
  return r.ok ? r.buffer : null;
}

/**
 * قراءة منشورات قناة (للتعافي من المنشورات الفائتة) — تُرجع [{id, message, ts}]
 * تعتمد على newsletterFetchMessages مع تنقية متسامحة لاختلاف صيغ الاستجابة.
 */
export async function fetchNewsletterPosts(rt, jid, limit = 15) {
  if (!rt?.sock || typeof rt.sock.newsletterFetchMessages !== 'function') {
    return { ok: false, posts: [], error: 'إصدار Baileys لا يدعم قراءة منشورات القنوات' };
  }
  if (!isNewsletterJid(jid)) return { ok: false, posts: [], error: 'معرّف قناة غير صالح' };
  const tries = [
    () => rt.sock.newsletterFetchMessages(jid, Math.max(1, limit), 0),
    () => rt.sock.newsletterFetchMessages(jid, Math.max(1, limit)),
  ];
  for (const call of tries) {
    try {
      const res = await call();
      const list = Array.isArray(res?.messages) ? res.messages
        : Array.isArray(res) ? res
        : Array.isArray(res?.result?.messages) ? res.result.messages : [];
      const posts = list.map((x) => {
        const id = String(x?.id || x?.key?.id || x?.server_id || x?.serverId || '');
        const message = x?.message || x?.msg || null;
        const ts = Number(x?.messageTimestamp || x?.ts || x?.t || 0) || 0;
        return { id, message, ts };
      }).filter((p) => p.id && p.message);
      if (posts.length) return { ok: true, posts };
    } catch (e) { /* جرّب الصيغة التالية */ }
  }
  return { ok: false, posts: [], error: 'لم يُرجع السيرفر منشورات قابلة للقراءة' };
}

export default {
  resolveNewsletterInput, verifyNewsletterTarget, sendNewsletter, downloadNewsletterMedia,
  downloadNewsletterMediaEx, fetchNewsletterPosts, normalizeNewsletterPayload,
  sameNewsletter, codeOf, isNewsletterJid, nameOf,
  MAX_NEWSLETTER_MB, MAX_NEWSLETTER_BYTES, WA_VIDEO_INLINE_LIMIT,
};
