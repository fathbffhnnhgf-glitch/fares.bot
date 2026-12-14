// media-once.js — أمرا «.تفعيل_الوسائط» و«.ايقاف_الوسائط»
// ─────────────────────────────────────────────────────────────────────────────
// الهدف: عندما يُفعّل المالك الأمر، كل صورة أو فيديو يُرسَل «لعرض مرة واحدة»
// (View Once) في الخاص إلى الرقم المربوط، تُنسخ نسخة كاملة إلى محادثة الرقم
// المربوط نفسه (خاصي) مع اسم المُرسل ورقمه الفعلي في واتساب ووقت الوصول.
//
// ملاحظات حقيقية (بلا وعود زائفة):
//  • يعمل فقط على الوسائط التي وصلت للجلسة فعلاً أثناء الاتصال؛ ما لا يصل لا يمكن استرجاعه.
//  • الخاص فقط (@s.whatsapp.net / @lid / @hosted.lid) — لا يعمل في المجموعات.
//  • الصور والفيديو فقط، بينما الرسائل الصوتية لمرة واحدة يغطيها «حفظ العرض مرة واحدة».
//  • لا تكرار: لكل رسالة تسليم واحد فقط حتى لو كان «حفظ العرض مرة واحدة» مفعّلاً أيضاً.
import logger from './utils_logger.js';
import * as db from './db_store.js';
import { f } from './wa_features.js';
import {
  unwrap, mediaNode, textOf, downloadBuffer, mediaPayload, senderInfo, headerBlock, sendToSelf,
} from './wa_media.js';

/* ═══════════════ المفاتيح الحقيقية في كتالوج الميزات ═══════════════ */
export const ON_KEY = 'media_once_enabled';
export const INFO_KEY = 'media_once_include_info';
export const IMAGE_KEY = 'media_once_image';
export const VIDEO_KEY = 'media_once_video';
export const MEDIA_ONCE_KEYS = Object.freeze([ON_KEY, INFO_KEY, IMAGE_KEY, VIDEO_KEY]);

/** حد أقصى آمن للذاكرة عند إعادة إرسال الوسيط (16 ميجابايت مثل باقي المسارات) */
export const ONCE_LIMIT = 16 * 1024 * 1024;
/** محاولات تنزيل الوسيط قبل التوقف (تفادي إغراق المحادثة بتنبيهات متكررة) */
export const MAX_ATTEMPTS = 2;

const KIND_LABEL = { image: 'صورة 🖼️', video: 'فيديو 🎬' };

/** مفتاح فريد للرسالة داخل الكاش (محادثة + معرّف) */
export const onceKey = (msg) => `${msg?.key?.remoteJid || ''}:${msg?.key?.id || ''}`;

/** هل الأمر مفعّل لهذا الرقم؟ */
export function mediaOnceEnabled(rec) {
  return f(rec, ON_KEY, false);
}

function deliveredSet(rt) {
  rt.mediaOnceSeen ||= new Set();
  while (rt.mediaOnceSeen.size > 800) rt.mediaOnceSeen.delete(rt.mediaOnceSeen.values().next().value);
  return rt.mediaOnceSeen;
}

/** هل سبق تسليم هذه الرسالة (من أي مسار: الوسائط أو حفظ العرض مرة واحدة)؟ */
export function alreadyDeliveredOnce(rt, msg) {
  const key = onceKey(msg);
  if (!rt || key === ':') return false;
  return deliveredSet(rt).has(key);
}

/** تعليم الرسالة كمُسلَّمة لمنع التكرار */
export function markDeliveredOnce(rt, msg) {
  const key = onceKey(msg);
  if (key !== ':') deliveredSet(rt).add(key);
}

export function forgetDeliveredOnce(rt, msg) {
  const key = onceKey(msg);
  if (rt && key !== ':') deliveredSet(rt).delete(key);
}

/**
 * يستخرج وسيط «العرض لمرة واحدة» من الرسالة.
 * @returns {{node:{kind:string,node:object,cap:string}, inner:object, wrapper:boolean}|null}
 */
export function viewOnceParts(msg) {
  const raw = msg?.message || {};
  const wrapper = raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension;
  const inner = unwrap(raw);
  const node = mediaNode(inner);
  if (!node) return null;
  const isOnce = !!wrapper || !!node.node?.viewOnce;
  if (!isOnce) return null;
  return { node, inner, wrapper: !!wrapper };
}

/** هل الرسالة واردة في محادثة خاصة؟ (LID مدعوم) */
export const isPrivateChat = (jid) => /@(?:s\.whatsapp\.net|lid|hosted\.lid)$/.test(String(jid || ''));

function buildHeader({ info, node, inner, withInfo }) {
  if (!withInfo) {
    // الاسم والرقم الفعلي يظهران دائماً — هذا جوهر المطلوب.
    return headerBlock({ icon: '🔎', title: 'وسائط عرض مرة واحدة', info: { name: info.name, phone: info.phone } });
  }
  const caption = String(textOf(inner) || node.cap || '').trim();
  return headerBlock({
    icon: '🔎',
    title: 'وسائط عرض مرة واحدة',
    info: { ...info, when: new Date().toLocaleString('ar-EG'), chatLabel: 'محادثة خاصة 💬' },
    extra: [
      `🎞️ النوع: ${KIND_LABEL[node.kind] || node.kind}`,
      caption ? `📝 النص: ${caption.slice(0, 400)}` : '',
    ],
  });
}

/**
 * يعالج رسالة واردة: إن كانت صورة/فيديو لعرض مرة واحدة والأمر مفعّل،
 * يُرسل نسخة كاملة إلى محادثة الرقم المربوط مع بيانات المُرسل.
 * @returns {Promise<boolean>} true إذا اعتُبرت الرسالة معالَجة (سُلّمت أو كانت مكررة)
 */
export async function handleMediaOnce(manager, rt, msg) {
  const s = rt?.rec;
  if (!s || !msg?.key?.id || msg.key.fromMe) return false;
  const chat = String(msg.key.remoteJid || '');
  if (!isPrivateChat(chat)) return false;
  if (!mediaOnceEnabled(s)) return false;

  const parts = viewOnceParts(msg);
  if (!parts) return false;
  const { node, inner } = parts;
  if (node.kind !== 'image' && node.kind !== 'video') return false;
  if (node.kind === 'image' && !f(s, IMAGE_KEY, true)) return false;
  if (node.kind === 'video' && !f(s, VIDEO_KEY, true)) return false;

  // تسليم واحد لكل رسالة (يمنع التكرار مع «حفظ العرض مرة واحدة» ومع إعادة المحاولة)
  if (alreadyDeliveredOnce(rt, msg)) return true;
  // الحفظ التلقائي للخاص يُرسل النسخة نفسها مع بيانات المُرسل — لا نُكرّرها
  if (s.autoSavePrivate && rt.autoSaveSeen?.has(onceKey(msg))) {
    markDeliveredOnce(rt, msg);
    return true;
  }

  // نعلّمها قبل الانتظار حتى لا تتكرر من مسار آخر يعمل بالتوازي
  markDeliveredOnce(rt, msg);

  const info = await senderInfo(rt, msg, { pushName: msg.pushName });
  const head = buildHeader({ info, node, inner, withInfo: f(s, INFO_KEY, true) });
  const buffer = await downloadBuffer(rt, msg, ONCE_LIMIT);

  let ok = false;
  if (buffer) {
    rt.mediaOnceFails?.delete(onceKey(msg));
    const payload = mediaPayload(node.kind, buffer, node.node, head);
    ok = await sendToSelf(rt, payload);
    if (!ok) ok = await sendToSelf(rt, { text: `${head}\n⚠️ تعذّر إرسال الوسيط نفسه إلى محادثتك.` });
  } else {
    // لم يُنزَّل الملف: نُبلّغ بالبيانات الحقيقية بدل الادعاء بحفظ الوسيط،
    // ونسمح بمحاولة تنزيل أخرى إن أعاد واتساب تسليم الرسالة (حتى MAX_ATTEMPTS).
    rt.mediaOnceFails ||= new Map();
    const fails = Number(rt.mediaOnceFails.get(onceKey(msg)) || 0) + 1;
    rt.mediaOnceFails.set(onceKey(msg), fails);
    while (rt.mediaOnceFails.size > 400) rt.mediaOnceFails.delete(rt.mediaOnceFails.values().next().value);
    if (fails < MAX_ATTEMPTS) forgetDeliveredOnce(rt, msg);
    ok = await sendToSelf(rt, {
      text: `${head}\n⚠️ لم يتوفر ملف الوسيط: تعذّر تنزيله أو تجاوز حد ${Math.round(ONCE_LIMIT / 1048576)} ميجابايت.`,
    });
  }

  if (!ok) {
    forgetDeliveredOnce(rt, msg);
    logger.warn('media-once', `delivery failed for ${chat}`);
    return true;
  }

  db.get().stats.mediaOnce = (db.get().stats.mediaOnce || 0) + 1;
  db.save(1200);
  return true;
}

export default {
  ON_KEY, INFO_KEY, IMAGE_KEY, VIDEO_KEY, MEDIA_ONCE_KEYS, ONCE_LIMIT, MAX_ATTEMPTS,
  mediaOnceEnabled, handleMediaOnce, viewOnceParts, alreadyDeliveredOnce, markDeliveredOnce,
};
