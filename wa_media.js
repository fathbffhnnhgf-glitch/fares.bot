// مساعدات الوسائط والهوية — الهدف: إرسال الرقم الفعلي والاسم الحقيقي مع الوسائط

// يعالج مشكلة معرّفات LID في واتساب الحديث (لا نرسل LID أبداً كأنه رقم هاتف).

import * as baileys from '@whiskeysockets/baileys';

import logger from './utils_logger.js';

/* ★ إصلاح جذري: rt.sock.downloadMediaMessage غير موجودة في Baileys 7.

   الدالة الحقيقية هي downloadMediaMessage المصدَّرة من المكتبة نفسها. */

const dlMedia = baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage || null;

export const digits = (v = '') => String(v || '').replace(/\D/g, '');

/** يستخرج الرقم الفعلي من أي حقل متاح في الرسالة (لا يرجع LID) */

export function phoneFromJid(jid = '') {

  const raw = String(jid || '');

  if (!raw) return '';

  const user = raw.split('@')[0].split(':')[0];

  const isLid = /@lid$/i.test(raw) || /@hosted\.lid$/i.test(raw);

  if (isLid) return '';

  const d = digits(user);

  return d.length >= 7 && d.length <= 15 ? d : '';

}

/** يسرد كل الاحتمالات لرقم المُرسل بترتيب الثقة */

function phoneCandidates(msg) {

  const k = msg?.key || {};

  const list = [];

  const add = (v) => { const p = phoneFromJid(v); if (p && !list.includes(p)) list.push(p); };

  add(k.senderPn); add(k.participantPn); add(k.participantAlt); add(k.remoteJidAlt);

  add(k.participant); add(k.remoteJid);

  return list;

}

/** الرقم الفعلي لصاحب الرسالة/الحالة — يحاول تحويل LID عبر واتساب إن لزم */

export async function realPhone(rt, msg) {

  const direct = phoneCandidates(msg);

  if (direct.length) return direct[0];

  const raw = String(msg?.key?.participant || msg?.key?.remoteJid || '');

  if (!raw.includes('@')) return '';

  const contact = rt?.sock?.store?.contacts?.[raw];

  for (const value of [contact?.phoneNumber, contact?.pn, contact?.jid]) {

    const p = phoneFromJid(value); if (p) return p;

  }

  try {

    const pn = await rt?.sock?.signalRepository?.lidMapping?.getPNForLID?.(raw);

    const p = phoneFromJid(pn); if (p) return p;

  } catch { /* unresolved LID is not a phone number */ }

  return '';

}

/** الاسم المسجّل: من الرسالة، ثم كاش الأسماء، ثم جهات الاتصال */

export function knownName(rt, jid, pushName) {

  const name = String(pushName || '').trim();

  if (name) {

    rt.nameCache ||= new Map();

    rt.nameCache.set(String(jid || ''), name);

    return name;

  }

  const cached = rt.nameCache?.get(String(jid || ''));

  if (cached) return cached;

  const contact = rt.sock?.store?.contacts?.[jid] || rt.contactCache?.get?.(String(jid || ''));

  return contact?.name || contact?.notify || '';

}

export function rememberName(rt, jid, pushName) {

  const n = String(pushName || '').trim();

  if (!n || !jid) return;

  rt.nameCache ||= new Map();

  rt.nameCache.set(String(jid), n);

  if (rt.nameCache.size > 3000) rt.nameCache.delete(rt.nameCache.keys().next().value);

}

/** وصف كامل لصاحب الرسالة: الرقم الفعلي + الاسم + المحادثة */

export async function senderInfo(rt, msg, { pushName } = {}) {

  const jid = String(msg?.key?.participant || msg?.key?.remoteJid || '');

  const phone = await realPhone(rt, msg);

  const name = knownName(rt, jid, pushName) || (phone ? `+${phone}` : 'غير معروف');

  const chat = String(msg?.key?.remoteJid || '');

  return {

    phone, name, jid, chat,

    chatLabel: chat === 'status@broadcast' ? 'حالة (ستوري)' : chat.endsWith('@g.us') ? 'مجموعة' : 'محادثة خاصة',

  };

}

/** تنزيل وسائط رسالة إلى Buffer مع حد أقصى للحجم */

export async function downloadBuffer(rt, msg, maxBytes = 16 * 1024 * 1024) {

  if (!dlMedia) { logger.warn('media', 'downloadMediaMessage غير متاح في هذا الإصدار'); return null; }

  const inner = unwrap(msg?.message || {});

  const media = inner.imageMessage || inner.videoMessage || inner.audioMessage || inner.documentMessage || inner.stickerMessage || inner.ptvMessage;

  if (!media) return null;

  if (Number(media.fileLength || 0) > maxBytes) return null;

  for (let attempt = 0; attempt < 3; attempt++) {

    try {

      const buf = await dlMedia(msg, 'buffer', {}, {

        logger,

        reuploadRequest: rt?.sock?.updateMediaMessage?.bind(rt.sock),

      });

      if (!buf || !buf.length) throw new Error('ملف فارغ');

      if (buf.length > maxBytes) {

        /* ★ لا نحجب الملف: caller يستطيع إرساله كمستند كبير عبر media-file.js */

        logger.warn('media', `download: ${buf.length} بايت أكبر من ${maxBytes}`);

        return null;

      }

      return buf;

    } catch (e) {

      logger.warn('media', `download (${attempt + 1}): ${e.message}`);

      await new Promise((r) => { const t = setTimeout(r, 700 * (attempt + 1)); t.unref?.(); });

    }

  }

  return null;

}

/** يفكّ أغلفة الرسائل الشائعة (عرض لمرة واحدة، مؤقت، موثّق…) */

export function unwrap(message = {}) {

  let inner = message;

  for (let i = 0; i < 8; i++) {

    const next =

      inner?.ephemeralMessage?.message ||

      inner?.viewOnceMessage?.message ||

      inner?.viewOnceMessageV2?.message ||

      inner?.viewOnceMessageV2Extension?.message ||

      inner?.documentWithCaptionMessage?.message ||

      inner?.associatedChildMessage?.message ||

      inner?.editedMessage?.message ||

      inner?.deviceSentMessage?.message ||

      null;

    if (!next) break;

    inner = next;

  }

  return inner || {};

}

export function mediaNode(inner) {

  const m = inner || {};

  if (m.imageMessage) return { kind: 'image', node: m.imageMessage, cap: m.imageMessage.caption || '' };

  if (m.videoMessage) return { kind: 'video', node: m.videoMessage, cap: m.videoMessage.caption || '' };

  if (m.audioMessage) return { kind: 'audio', node: m.audioMessage, cap: '' };

  if (m.ptvMessage) return { kind: 'video', node: m.ptvMessage, cap: '' };

  if (m.stickerMessage) return { kind: 'sticker', node: m.stickerMessage, cap: '' };

  if (m.documentMessage) return { kind: 'document', node: m.documentMessage, cap: m.documentMessage.caption || '' };

  return null;

}

export function textOf(inner) {

  const m = inner || {};

  return (

    m.conversation ||

    m.extendedTextMessage?.text ||

    m.imageMessage?.caption ||

    m.videoMessage?.caption ||

    m.documentMessage?.caption ||

    m.buttonsResponseMessage?.selectedDisplayText ||

    m.listResponseMessage?.title ||

    m.templateButtonReplyMessage?.selectedDisplayText ||

    m.templateMessage?.hydratedTemplate?.hydratedContentText ||

    m.interactiveResponseMessage?.body?.text ||

    m.pollCreationMessage?.name ||

    ''

  );

}

/** يبني حمولة واتساب من وصف الوسيط */

export function mediaPayload(kind, buffer, node, caption = '') {

  const payload = { caption: caption || undefined };

  if (kind === 'sticker') { payload.sticker = buffer; return payload; }

  payload[kind] = buffer;

  if (kind === 'document') {

    payload.fileName = node?.fileName || 'file';

    payload.mimetype = node?.mimetype || 'application/octet-stream';

  }

  if (kind === 'audio') { payload.mimetype = node?.mimetype || 'audio/ogg'; payload.ptt = !!node?.ptt; }

  if (kind === 'video') payload.gifPlayback = !!node?.gifPlayback;

  return payload;

}

/** إرسال إلى محادثة الرقم المربوط نفسه (الأرشيف الشخصي) */

export async function sendToSelf(rt, payload, opts = {}) {

  const jid = rt?.rec?.jid || (rt?.rec?.phone ? `${rt.rec.phone}@s.whatsapp.net` : '');

  if (!jid || !rt?.sock) return false;

  try {

    const sent = await rt.sock.sendMessage(jid, payload, opts);

    if (sent?.key?.id) rt.outgoing?.add(sent.key.id);

    return true;

  } catch (e) {

    logger.warn('media', `sendToSelf: ${e.message}`);

    return false;

  }

}

/** رأس معلومات صاحب الرسالة — يُستخدم في كل تقارير الحذف والكشف */

export function headerBlock({ icon, title, info, extra = [] }) {

  const lines = [

    `${icon} *${title}*`,

    '┌──────────────────',

    `│ 👤 الاسم: ${info.name || 'غير معروف'}`,

    `│ 📱 الرقم الفعلي: ${info.phone ? `+${info.phone}` : 'غير متاح'}`,

    info.when ? `│ 🕒 الوقت: ${info.when}` : '',

    `│ 💬 النوع: ${info.chatLabel || 'محادثة'}`,

    ...extra.filter(Boolean).map((x) => `│ ${x}`),

    '└──────────────────',

  ];

  return lines.filter(Boolean).join('\n');

}

export default { realPhone, senderInfo, downloadBuffer, sendToSelf, unwrap, mediaNode, textOf, mediaPayload, headerBlock, knownName, rememberName, phoneFromJid, digits };

