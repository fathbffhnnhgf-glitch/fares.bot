// ★ حالاتي المنشورة — تتبّع دائم + حذف تفاعلي حقيقي + التفاعل الحقيقي على الحالات
// ─────────────────────────────────────────────────────────────────────────────
// لماذا هذا الملف:
//  1) كان `.ارسال_حاله` ينشر الحالة لكن لا يحفظ مفتاحها بشكل دائم، فتضيع القائمة
//     بعد إعادة التشغيل أو قطع الاتصال، ولا تظهر الحالة في «حالاتي» لحذفها.
//  2) كان `.حذف-حالتي` يطبع «تم حذف الحالة» بدون التحقق من نجاح الحذف أصلاً.
//  3) `.التفعيل_الحقيقي`: مشاهدة الحالة ← تفاعل الإيموجي ← ضغط القلب الأخضر 💚
//     (كل الخطوات حقيقية عبر واتساب: readMessages ثم reactionMessage).
// ─────────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';
import { f } from './wa_features.js';
import logger from './utils_logger.js';
import { parseEmojiList } from './utils_emojis.js';
import { sendStatusReaction, readStatusViewed } from './wa_status-reactions.js';
import {
  STATUS_TTL, selfJid, choose, clearFlow, statusEntries,
} from './wa_status-center.js';

export const REAL_KEY = 'status_real_interaction';
const MAX_OWN = 40;
const STATUS_JID = 'status@broadcast';
const labelOf = (kind) => ({ image: '🖼️ صورة', video: '🎬 فيديو', text: '📝 نص', audio: '🎤 صوت' }[kind] || '📄 حالة');
const normalizeJid = (j) => String(j || '').replace(/:\d+(?=@)/, '');
const newId = () => `3EB0${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

/* ═══════════ ١) حالة التفعيل الحقيقي (محفوظة في قاعدة البيانات) ═══════════ */
export const realInteractionEnabled = (rec) => f(rec, REAL_KEY, false);
export function setRealInteraction(rec, value) {
  rec.features ||= {};
  rec.features[REAL_KEY] = !!value;
  rec.statusRealInteraction = !!value; // حقل قديم للمزامنة مع لوحة الموقع
  return !!value;
}

export function realInteractionText(rec) {
  const on = realInteractionEnabled(rec);
  const last = rec.realLast;
  const emojis = parseEmojiList(rec.emoji, ['❤️']).join(' ') || '❤️';
  return (
    `*╮━━━〔 💚 التفاعل الحقيقي على الحالات 〕━━━╭*\n\n` +
    `*‏⚙️ الحالة:* ${on ? 'مفعّل ✅' : 'متوقف ⛔'}\n` +
    `*‏1️⃣ المشاهدة الحقيقية:* ${on ? 'تعليم الحالة كمقروءة (readMessages)' : 'لا شيء'}\n` +
    `*‏2️⃣ إيموجي التفاعل:* ${emojis}\n` +
    `*‏3️⃣ القلب الأخضر:* ${emojis === '❤️' ? '💚 (للقلب الافتراضي فقط)' : 'لا يستبدل الإيموجي المخصص'}\n\n` +
    `*‏📌 للتحكم:*\n` +
    `‏   .التفعيل_الحقيقي تشغيل\n` +
    `‏   .التفعيل_الحقيقي ايقاف\n` +
    `‏   .التفعيل_الحقيقي (بدون كلمة = تبديل)\n\n` +
    (last ? `*‏🕒 آخر تنفيذ:* ${new Date(last.at).toLocaleString('ar-EG')}\n` +
      `‏   مشاهدة: ${last.viewed ? 'تمت ✅' : 'فشلت ⚠️'} — إيموجي: ${last.emoji || '—'} — قلب: ${last.heart || '—'}\n` +
      `‏   النتيجة: ${last.ok ? 'نجح ✅' : `فشل ⚠️ ${String(last.error || '').slice(0, 120)}`}\n\n` : '') +
    `*‏ℹ️ ملاحظة دقيقة:* واتساب يسمح بتفاعل واحد لكل رقم على الحالة، لذلك آخر خطوة\n` +
    `‏(القلب الأخضر) هي التي تبقى ظاهرة عند صاحب الحالة.\n\n` +
    `*╯━━━━━━━━━━━━━━━━╰*\n> fares omar`
  );
}

/* ═══════════ ٢) تنفيذ التفاعل الحقيقي (مشاهدة ← إيموجي ← قلب أخضر) ═══════════ */
export async function realInteract(rt, msg, { emoji = '❤️', heart = '💚', delay = null } = {}) {
  const key = msg?.key;
  const result = { ok: false, viewed: false, emoji: '', heart: '', at: Date.now(), error: '' };
  if (!rt?.sock || key?.remoteJid !== STATUS_JID || !key?.id) {
    result.error = 'الرسالة ليست حالة صالحة';
    return result;
  }
  // رقمك المربوط — يلزم في قائمة مستلمي التفاعل ليظهر عند صاحب الحالة
  const ownJid = rt.rec?.jid || (rt.rec?.phone ? `${rt.rec.phone}@s.whatsapp.net` : '');
  const extraRecipients = ownJid ? [ownJid] : [];
  const rand = (min, max) => min + Math.floor(Math.random() * Math.max(1, max - min));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* 1) مشاهدة حقيقية — فتح الحالة يعني readMessages على مفتاحها الحقيقي */
  await wait(delay ?? rand(900, 2600));           // تأخير بشري قبل الفتح
  try {
    /* ★ v7.3: مشاهدة بصيغتي المفتاح (LID + PN) — إيصال LID وحده كان يُرفض بصمت */
    result.viewed = await readStatusViewed(rt.sock, msg);
    if (!result.viewed) result.error = result.error || 'لم يقبل الخادم إيصال المشاهدة (سmax-invalid؟)';
  } catch (e) {
    logger.warn('real-view', e.message);
    result.error = e.message;
  }

  /* 2) إيموجي التفاعل الحقيقي */
  if (emoji) {
    await wait(rand(1200, 3200));                 // كأنه يقرأ ثم يتفاعل
    try {
      const r1 = await sendStatusReaction(rt.sock, msg, emoji, { extraRecipients });
      if (r1.ok) { result.emoji = emoji; result.ok = true; } else result.error = r1.error || result.error;
    } catch (e) { result.error = e.message; }
  }

  /* 3) القلب الأخضر 💚 — لا ترسله فوق إيموجي مخصص؛ واتساب يحتفظ بتفاعل واحد
     لكل رقم، وإرسال القلب بعد 🔥 أو أي إيموجي مخصص سيستبدل تفاعل المستخدم. */
  if (heart && emoji === '❤️') {
    if (heart === emoji) {
      result.heart = heart;                        // نفس الإيموجي: تفاعل واحد أخضر
      result.ok = result.ok || result.emoji === heart;
    } else {
      await wait(rand(800, 1800));
      try {
        const r2 = await sendStatusReaction(rt.sock, msg, heart, { extraRecipients });
        if (r2.ok) { result.heart = heart; result.ok = true; } else result.error = r2.error || result.error;
      } catch (e) { result.error = e.message; }
    }
  }
  rt.rec.realLast = result;
  return result;
}

/* ═══════════ ٣) سجل حالاتي المنشورة (دائم في قاعدة البيانات) ═══════════ */
export function ownStatuses(rt, now = Date.now()) {
  const stored = Array.isArray(rt?.rec?.ownStatuses) ? rt.rec.ownStatuses : [];
  const live = rt
    ? statusEntries(rt, { own: true }).map((e) => ({
      id: e.message.key.id,
      key: { remoteJid: STATUS_JID, fromMe: true, id: e.message.key.id, participant: e.message.key.participant || selfJid(rt) },
      kind: e.kind,
      text: e.text || '',
      at: e.at,
      recipients: rt.rec?.ownStatuses?.find((x) => x?.id === e.message.key.id)?.recipients || [],
    }))
    : [];
  const map = new Map();
  for (const x of stored) if (x?.id && now - Number(x.at || 0) < STATUS_TTL) map.set(x.id, x);
  for (const x of live) map.set(x.id, { ...(map.get(x.id) || {}), ...x });
  return [...map.values()].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

export function rememberOwnStatus(rt, key, meta = {}) {
  if (!key?.id) return null;
  rt.rec.ownStatuses = (rt.rec.ownStatuses || []).filter((x) => x?.id !== key.id);
  const entry = {
    id: key.id,
    key: { remoteJid: STATUS_JID, fromMe: true, id: key.id, participant: key.participant || selfJid(rt) },
    kind: meta.kind || 'text',
    text: String(meta.text || '').slice(0, 200),
    at: Date.now(),
    recipients: Array.isArray(meta.recipients) ? meta.recipients.slice(0, 300) : [],
  };
  rt.rec.ownStatuses.push(entry);
  const cutoff = Date.now() - STATUS_TTL;
  rt.rec.ownStatuses = rt.rec.ownStatuses.filter((x) => Number(x.at) >= cutoff).slice(-MAX_OWN);
  db.save();
  return entry;
}

export function forgetOwnStatus(rt, id) {
  rt.rec.ownStatuses = (rt.rec.ownStatuses || []).filter((x) => x?.id !== id);
  rt.statusInbox?.delete(`${normalizeJid(selfJid(rt))}:${id}`);
  db.save();
}

/* ═══════════ ٤) حذف حقيقي — لا رسالة نجاح قبل تأكيد واتساب ═══════════ */
async function deleteStatusKey(rt, key, audience) {
  const errors = [];
  const list = [...new Set((audience || []).concat([selfJid(rt)]).filter(Boolean))];
  /* المحاولة 1: الحذف المتوافق مع الحالات (broadcast + statusJidList) */
  try {
    await rt.sock.sendMessage(STATUS_JID, { delete: key }, { broadcast: true, statusJidList: list });
    return { ok: true, via: 'sendMessage+broadcast' };
  } catch (e) { errors.push(e?.message || String(e)); }
  /* المحاولة 2: حذف عادي */
  try {
    await rt.sock.sendMessage(STATUS_JID, { delete: key });
    return { ok: true, via: 'sendMessage' };
  } catch (e) { errors.push(e?.message || String(e)); }
  /* المحاولة 3: REVOKE خام عبر relayMessage */
  if (typeof rt.sock.relayMessage === 'function') {
    try {
      await rt.sock.relayMessage(STATUS_JID, { protocolMessage: { key, type: 0 } }, { messageId: newId(), statusJidList: list });
      return { ok: true, via: 'relayMessage-revoke' };
    } catch (e) { errors.push(e?.message || String(e)); }
  }
  logger.warn('own-status', `delete failed: ${errors.join(' | ').slice(0, 300)}`);
  throw new Error(`تعذر حذف الحالة من واتساب: ${String(errors.at(-1) || 'سبب غير معروف').slice(0, 200)}`);
}

export async function deleteOwnStatus(rt, chat, id) {
  const entry = ownStatuses(rt).find((x) => x.id === String(id));
  if (!entry) throw new Error('الحالة غير موجودة في قائمتك أو انتهت مدتها (24 ساعة)');
  const result = await deleteStatusKey(rt, entry.key, entry.recipients);
  forgetOwnStatus(rt, entry.id);
  await rt.sock.sendMessage(chat, {
    text: `🗑️ حُذفت الحالة من رقمك المربوط فعلياً (${labelOf(entry.kind)} — ${new Date(entry.at).toLocaleTimeString('ar-EG')})\n✅ أكّد واتساب عملية الحذف (${result.via})`,
  });
  return result;
}

/* ═══════════ ٥) قائمة تفاعلية بحالاتي القابلة للحذف ═══════════ */
export async function showMyStatuses(rt, chat) {
  const list = ownStatuses(rt);
  if (!list.length) {
    clearFlow(rt, chat);
    await rt.sock.sendMessage(chat, {
      text:
        '📭 لا توجد حالة محفوظة في قائمتك الآن.\n' +
        'انشر حالة بالأمر *.ارسال_حاله* أولاً، وستظهر هنا مباشرة مع زر حذف لكل حالة.\n' +
        'الحالات تُحفظ 24 ساعة (مدة الحالة في واتساب).',
    });
    return null;
  }
  return choose(rt, chat, {
    title: '🗑️ حذف حالتي',
    body: `حالاتك المنشورة والمحفوظة (${list.length}). اختر الحالة المراد حذفها نهائياً من رقمك المربوط — أو أرسل رقمها.`,
    kind: 'delete-status',
    extra: { name: 'حذف-حالتي' },
    items: list.map((x) => ({
      title: `${labelOf(x.kind)} — ${new Date(x.at).toLocaleTimeString('ar-EG')}`,
      description: (x.text || 'بدون نص').slice(0, 70),
      value: x.id,
    })),
  });
}

export default {
  REAL_KEY, realInteractionEnabled, setRealInteraction, realInteractionText, realInteract,
  ownStatuses, rememberOwnStatus, forgetOwnStatus, deleteOwnStatus, showMyStatuses,
};
