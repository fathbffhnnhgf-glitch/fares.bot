// ═══════════════════════════════════════════════════════════════════════════
// forward-engine.js — محرك النشر التلقائي الموحّد (v6.1)
// ───────────────────────────────────────────────────────────────────────────
// المسارَان:
//   ١) قناة واتساب (مصدر)  →  قناتك على واتساب   [نسخ كامل للوسائط بلا حقوق]
//   ٢) قناة تليجرام (مصدر) →  قناتك على واتساب
//
// أسباب توقّف النشر في النسخ السابقة (كلها مُصلَحة هنا):
//  A. حد وسائط ثابت 64MB ⇒ فيديو القنوات يُرفض بصمت. صار الحد NEWSLETTER_MAX_MB (200).
//  B. ``downloadMediaMessage`` بمرجع غير مربوط ⇒ فشل عند انتهاء صلاحية الرابط.
//  C. فشل الإرسال كان يُحسب «نجح» أو يُهمَل بلا سبب ظاهر. صار لكل منشور نتيجة مفصّلة
//     وتُخزَّن في stats.lastError لتظهر في لوحة النشر.
//  D. لا تعافٍ للمنشورات الفائتة (إذا كان الرقم غير متصل/السيرفر مُعاد تشغيله).
//     صار هناك «مراقب قنوات» يقرأ آخر المنشورات من السيرفر كل دقيقتين.
//  E. تليجرام: كان يستخدم getFile فقط (حد 20MB). صار يدعم سيرفر Bot API محلي عبر
//     TG_API_BASE لتنزيل فيديوهات حتى 2GB، مع رسالة خطأ واضحة بدل فشل صامت.
//  F. المنشور الذي يحتوي أكثر من وسيط/ألبوم كان يُنشر ناقصاً. صار لكل عنصر نسخ مستقل.
// ═══════════════════════════════════════════════════════════════════════════
import * as db from './db_store.js';
import logger from './utils_logger.js';
import { cleanCaption } from './wa_clean.js';
import { unwrap, mediaNode } from './wa_media.js';
import {
  isNewsletterJid, sameNewsletter, sendNewsletter, downloadNewsletterMediaEx,
  fetchNewsletterPosts, MAX_NEWSLETTER_BYTES,
} from './wa_newsletter.js';

/** سيرفر Bot API محلي (اختياري) يرفع حد التنزيل من 20MB إلى 2GB */
const TG_API_BASE = String(process.env.TG_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const TG_LOCAL_API = !/api\.telegram\.org/i.test(TG_API_BASE);
const TG_MAX_DOWNLOAD = (TG_LOCAL_API ? Number(process.env.TG_MAX_DOWNLOAD_MB || 1900) : 20) * 1024 * 1024;
const FORWARD_GAP_MS = Math.max(300, Number(process.env.FORWARD_GAP_MS || 900));
const HISTORY_WINDOW_MS = Math.max(10 * 60_000, Number(process.env.FORWARD_HISTORY_MIN || 240) * 60_000);

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

/* ═══════════════ التخزين ═══════════════ */
function bucket(key) {
  const d = db.get();
  d.web ||= {};
  d.web[key] ||= {};
  return { b: d.web[key], d };
}

function state(key, uid, blank = {}) {
  const { b, d } = bucket(key);
  const id = String(uid);
  if (!b[id]) b[id] = { enabled: false, links: [], seen: [], stats: { posts: 0, sent: 0, failed: 0 }, ...blank };
  const st = b[id];
  st.links = Array.isArray(st.links) ? st.links : [];
  st.seen = Array.isArray(st.seen) ? st.seen : [];
  st.stats = { posts: 0, sent: 0, failed: 0, ...(st.stats || {}) };
  return { st, d };
}

function markSeen(st, key, d) {
  st.seen.push(key);
  if (st.seen.length > 800) st.seen.splice(0, st.seen.length - 800);
  if (d) db.save(1500);
}

const humanMb = (n) => `${(Number(n || 0) / 1048576).toFixed(1)}MB`;

function captionOf(inner = {}) {
  return inner.imageMessage?.caption || inner.videoMessage?.caption
    || inner.documentMessage?.caption || inner.audioMessage?.caption
    || inner.conversation || inner.extendedTextMessage?.text || '';
}

/** بناء حمولة واتساب صحيحة لكل نوع وسيط (mimetype/اسم الملف مطلوبان وإلا يرفض واتساب) */
export function payloadOf(kind, buf, node = {}, caption = '') {
  const cap = String(caption || '').slice(0, 3000);
  if (kind === 'sticker') return { sticker: buf };
  if (kind === 'document') {
    return {
      document: buf,
      fileName: node?.fileName || 'file',
      mimetype: node?.mimetype || 'application/octet-stream',
      caption: cap || undefined,
    };
  }
  if (kind === 'audio') {
    return { audio: buf, mimetype: node?.mimetype || 'audio/mpeg', ptt: false, caption: cap || undefined };
  }
  if (kind === 'video') {
    return {
      video: buf, mimetype: node?.mimetype || 'video/mp4', caption: cap || undefined,
      gifPlayback: !!node?.gifPlayback,
    };
  }
  return { image: buf, mimetype: node?.mimetype || 'image/jpeg', caption: cap || undefined };
}

/* ═══════════════ ١) واتساب → واتساب ═══════════════ */
/**
 * ينشر منشور قناة واتساب واحدة إلى كل قنوات الهدف المرتبطة بها.
 * @returns {Promise<{ok:boolean,reason?:string,results?:Array}>}
 */
export async function forwardWaChannelPost(rt, msg, innerIn = null) {
  try {
    const chat = String(msg?.key?.remoteJid || '');
    if (!isNewsletterJid(chat)) return { ok: false, reason: 'not-channel' };
    const owner = String(rt?.rec?.owner || '');
    if (!owner) return { ok: false, reason: 'no-owner' };
    const { st, d } = state('forwardUsers', owner);
    if (!st.enabled || !st.links.length) return { ok: false, reason: 'disabled' };
    const links = st.links.filter((l) => sameNewsletter(l.srcId, chat));
    if (!links.length) return { ok: false, reason: 'no-link' };

    const seenKey = `${rt.id}:${msg.key.id}`;
    if (!msg?.key?.id || st.seen.includes(seenKey)) return { ok: false, reason: 'seen' };
    markSeen(st, seenKey, d);

    const inner = innerIn || unwrap(msg?.message || {});
    const node = mediaNode(inner);
    const caption = cleanCaption(captionOf(inner), 3000);

    let buf = null;
    let mediaError = '';
    if (node) {
      const dl = await downloadNewsletterMediaEx(rt, msg, MAX_NEWSLETTER_BYTES);
      if (dl.ok) buf = dl.buffer;
      else mediaError = dl.tooBig
        ? `الوسيط ${humanMb(dl.size)} أكبر من حد ${Math.round(MAX_NEWSLETTER_BYTES / 1048576)}MB`
        : (dl.error || 'تعذّر تنزيل الوسيط');
      if (mediaError) logger.warn('forward', `${chat}: ${mediaError}`);
    }

    st.stats.posts = (st.stats.posts || 0) + 1;
    const results = [];
    for (const link of links) {
      const target = String(link.dstId || '');
      if (!isNewsletterJid(target)) {
        results.push({ target, ok: false, error: 'معرّف قناة الهدف غير صالح — أعد إضافة الربط' });
        st.stats.failed++;
        st.stats.lastError = 'معرّف قناة الهدف غير صالح — أعد إضافة الربط';
        continue;
      }
      let payload = node && buf ? payloadOf(node.kind, buf, node.node, caption) : null;
      if (!payload && caption) payload = { text: caption.slice(0, 4000) };
      if (!payload) {
        const err = mediaError || 'منشور غير مدعوم (استفتاء/حدث/ملصق بلا وسيط)';
        results.push({ target, ok: false, error: err });
        st.stats.failed++;
        st.stats.lastError = err;
        continue;
      }
      const r = await sendNewsletter(rt, target, payload);
      if (r.ok) {
        st.stats.sent++;
        st.stats.lastAt = Date.now();
        st.stats.lastError = '';
      } else {
        st.stats.failed++;
        st.stats.lastError = r.error;
        logger.warn('forward', `→ ${target}: ${r.error}`);
      }
      results.push({ target, ok: !!r.ok, error: r.error || '', fallback: !!r.fallback });
      if (links.length > 1) await sleep(FORWARD_GAP_MS);
    }
    db.save(1500);
    return { ok: results.some((r) => r.ok), results };
  } catch (e) {
    logger.warn('forward', e?.message || e);
    return { ok: false, reason: 'exception', error: String(e?.message || e) };
  }
}

/* ═══════════════ ٢) تليجرام → واتساب ═══════════════ */
/** وصف وسيط منشور تليجرام */
export function tgMediaRef(post = {}) {
  if (post.photo?.length) return { kind: 'image', fileId: post.photo[post.photo.length - 1].file_id, mime: 'image/jpeg', fileName: 'photo.jpg' };
  if (post.video) return { kind: 'video', fileId: post.video.file_id, mime: post.video.mime_type || 'video/mp4', fileName: post.video.file_name || 'video.mp4' };
  if (post.animation) return { kind: 'video', fileId: post.animation.file_id, mime: post.animation.mime_type || 'video/mp4', fileName: post.animation.file_name || 'animation.mp4' };
  if (post.video_note) return { kind: 'video', fileId: post.video_note.file_id, mime: 'video/mp4', fileName: 'video-note.mp4' };
  if (post.document) return { kind: 'document', fileId: post.document.file_id, mime: post.document.mime_type || '', fileName: post.document.file_name || 'file' };
  if (post.audio) return { kind: 'audio', fileId: post.audio.file_id, mime: post.audio.mime_type || 'audio/mpeg', fileName: post.audio.file_name || 'audio.mp3' };
  if (post.voice) return { kind: 'audio', fileId: post.voice.file_id, mime: post.voice.mime_type || 'audio/ogg', fileName: 'voice.ogg' };
  if (post.sticker) return { kind: 'sticker', fileId: post.sticker.file_id, mime: 'image/webp', fileName: 'sticker.webp' };
  return null;
}

/** تنزيل ملف من تليجرام (يدعم سيرفر Bot API محلي للفيديوهات الكبيرة) */
export async function downloadTelegramFile(api, ref, botToken) {
  const fi = await api.getFile(ref.fileId);
  const size = Number(fi?.file_size || 0);
  if (size && size > TG_MAX_DOWNLOAD) {
    throw new Error(
      `حجم الملف ${(size / 1048576).toFixed(1)}MB يتجاوز حد Bot API (${Math.round(TG_MAX_DOWNLOAD / 1048576)}MB). ` +
      'لتشغيل فيديوهات أكبر: شغّل سيرفر Telegram Bot API محلياً واضبط TG_API_BASE=http://127.0.0.1:8081',
    );
  }
  if (!fi?.file_path) throw new Error('تليجرام لم يُرجع مسار الملف');
  const url = `${TG_API_BASE}/file/bot${botToken || process.env.BOT_TOKEN || ''}/${fi.file_path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`تعذّر تنزيل ملف تليجرام (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('ملف تليجرام فارغ');
  return { buffer: buf, size: buf.length, mimetype: fi.mime_type || ref.mime || '', fileName: ref.fileName || '' };
}

/**
 * ينشر منشور تليجرام على قنوات الواتساب الهدف.
 * @returns {Promise<Array<{target:string,ok:boolean,error?:string}>>}
 */
export async function forwardTelegramPostToWa({ rt, api, post, links = [], botToken }) {
  const caption = cleanCaption(post?.caption || post?.text || '', 3000);
  const ref = tgMediaRef(post || {});
  let downloaded = null;
  let mediaError = '';
  if (ref) {
    try { downloaded = await downloadTelegramFile(api, ref, botToken); }
    catch (e) { mediaError = String(e?.message || e).slice(0, 240); logger.warn('forward-tg', mediaError); }
  }
  const results = [];
  for (const link of links) {
    const target = String(link.waId || '');
    if (!isNewsletterJid(target)) { results.push({ target, ok: false, error: 'معرّف قناة الهدف غير صالح' }); continue; }
    let payload = null;
    if (ref && downloaded) {
      payload = payloadOf(ref.kind, downloaded.buffer, { fileName: downloaded.fileName || ref.fileName, mimetype: downloaded.mimetype || ref.mime }, caption);
    }
    if (!payload && caption) payload = { text: caption.slice(0, 4000) };
    if (!payload) { results.push({ target, ok: false, error: mediaError || 'منشور غير مدعوم' }); continue; }
    const r = await sendNewsletter(rt, target, payload);
    results.push({ target, ok: !!r.ok, error: r.error || '', fallback: !!r.fallback });
    if (links.length > 1) await sleep(FORWARD_GAP_MS);
  }
  return results;
}

/* ═══════════════ ٣) مراقب القنوات (تعافٍ للمنشورات الفائتة) ═══════════════ */
let watcherTimer = null;
let watchBusy = false;

export function startForwardWatcher(manager, { intervalMs = Number(process.env.FORWARD_WATCH_MS || 120000) } = {}) {
  if (watcherTimer) return watcherTimer;
  const tick = () => { runForwardWatch(manager).catch(() => {}); };
  watcherTimer = setInterval(tick, Math.max(60_000, intervalMs));
  watcherTimer.unref?.();
  setTimeout(tick, 25_000).unref?.();
  return watcherTimer;
}

export function stopForwardWatcher() {
  if (watcherTimer) clearInterval(watcherTimer);
  watcherTimer = null;
}

/** يقرأ آخر منشورات كل قناة مصدر وينسخ ما لم يُنسخ بعد */
export async function runForwardWatch(manager) {
  if (watchBusy) return { skipped: true };
  watchBusy = true;
  const out = { links: 0, forwarded: 0, errors: 0 };
  try {
    const { b } = bucket('forwardUsers');
    for (const [owner, st] of Object.entries(b)) {
      if (!st?.enabled || !Array.isArray(st.links) || !st.links.length) continue;
      const sessions = db.sessionsOf(owner);
      const rec = sessions.find((s) => s.status === 'connected') || sessions[0];
      if (!rec) continue;
      const rt = manager?.get?.(rec.id);
      if (!rt || rt.status !== 'connected' || !rt.sock) continue;
      for (const link of st.links) {
        if (!isNewsletterJid(link.srcId)) continue;
        out.links++;
        const r = await fetchNewsletterPosts(rt, link.srcId, 10);
        if (!r.ok) { out.errors++; continue; }
        const posts = [...r.posts].sort((a, b2) => (a.ts || 0) - (b2.ts || 0));
        for (const p of posts) {
          const seenKey = `${rt.id}:${p.id}`;
          if (st.seen.includes(seenKey)) continue;
          const tsMs = p.ts > 1e12 ? p.ts : Number(p.ts || 0) * 1000;
          if (!tsMs || Date.now() - tsMs > HISTORY_WINDOW_MS) { markSeen(st, seenKey); continue; }
          const res = await forwardWaChannelPost(rt, { key: { id: p.id, remoteJid: link.srcId }, message: p.message });
          if (res?.ok) out.forwarded++;
        }
      }
      db.save(2000);
    }
  } catch (e) {
    logger.warn('forward-watch', e?.message || e);
  } finally { watchBusy = false; }
  return out;
}

/** ملخّص حالة النشر لكل مستخدم — يُستخدم في بطاقة اللوحة */
export function forwardStatus(owner) {
  const { st } = state('forwardUsers', owner);
  const s = st.stats || {};
  return {
    enabled: !!st.enabled,
    links: st.links.length,
    posts: s.posts || 0, sent: s.sent || 0, failed: s.failed || 0,
    lastAt: s.lastAt || 0, lastError: s.lastError || '',
  };
}

export default {
  forwardWaChannelPost, forwardTelegramPostToWa, payloadOf, tgMediaRef,
  downloadTelegramFile, startForwardWatcher, stopForwardWatcher, runForwardWatch, forwardStatus,
};
