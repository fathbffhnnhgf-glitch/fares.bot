// status-reactions.js — ★ v8.3 مشاهدة وتفاعل الحالات (Baileys 7.0.0)
// ─────────────────────────────────────────────────────────────────────────────
// ما تغيّر في 8.3 (إصلاح جذري لـ «الرقم المربوط لا يشاهد ولا يتفاعل»):
//   المشكلة الجذرية (Baileys #2931 + #2794): عندما تصل الحالة بعنونة LID
//   (addressingMode='lid' — وهو الوضع الافتراضي لمعظم الحسابات المُرحَّلة الآن)
//   فالخادم يرفض إيصال المشاهدة والتفاعل بصيغة PN participant بخطأ
//   smax-invalid (479) بصمت — sendMessages/readMessages «ينجحان» محلياً
//   لكن واتساب لا يسجّل شيئاً.
//   الإصلاح:
//   1) مفتاح المشاهدة يُرسل أولاً «كما وصل حرفياً» من واتساب (بصيغته الأصلية
//      PN أو LID) — فهو الوحيد المطابق لطريقة عنونة الحالة — ثم صيغة LID ثم
//      صيغة PN كمحاولات احتياطية، كل صيغة في إيصال مستقل (الدمج يُسقط الكل).
//   2) مفتاح التفاعل يُبنى نظيفاً (remoteJid/id/fromMe/participant فقط) مع
//      participant كما وصل حرفياً — بلا حقول إضافية (participantAlt وغيرها)
//      قد يرفضها الخادم، وبلا إعادة بناء تغيّر صيغة العنونة.
//   3) قائمة statusJidList تُجرَّب بثلاث صيغ متتالية: PN فقط ← LID فقط ←
//      بلا قائمة — لأن القائمة المختلطة PN+LID تُرفض بأكملها (479)، والحسابات
//      المُرحَّلة إلى LID لا تُحلّ أجهزتها إلا عبر LID.
//   4) إضافة محاولات بمفاتيح PN وLID بديلة كخط أخير عند العنونة المعاكسة.
// ─────────────────────────────────────────────────────────────────────────────
import logger from './utils_logger.js';

export const STATUS_BROADCAST_JID = 'status@broadcast';

export function reactionMode(mode) {
  const raw = String(mode || 'joined').toLowerCase();
  return ['joined', 'single', 'rotate'].includes(raw) ? raw : 'joined';
}

const maxReactionEmojis = () => 10;

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

const normalizeJid = (value) => {
  const s = String(value || '').trim();
  if (!s) return '';
  if (/^\d{6,16}$/.test(s)) return `${s}@s.whatsapp.net`;
  if (s.includes('@')) return s.replace(/:\d+(?=@)/, '');
  return '';
};

const isPn = (jid) => /@s\.whatsapp\.net$/.test(String(jid || ''));
const isLid = (jid) => /@(lid|hosted\.lid)$/.test(String(jid || ''));

/** صاحب الحالة بصيغتيه: PN (رقم) و LID — من كل الحقول المحتملة. */
export function statusOwnerJids(message) {
  const key = message?.key || {};
  const raw = [
    key.participant, key.participantAlt, key.participantPn,
    key.remoteJidAlt, key.senderPn, key.senderLid,
    message?.participant, message?.participantAlt,
    message?.sender, message?.senderRemoteJidAlt,
  ].map(normalizeJid).filter(Boolean);
  const pn = raw.find(isPn) || '';
  const lid = raw.find(isLid) || '';
  return { pn, lid, all: [...new Set([pn, lid, ...raw].filter(Boolean))] };
}

/** رقمك المربوط بصيغتيه (PN + LID). */
export function selfJids(sock) {
  const user = sock?.user || {};
  const cands = [user.id, user.lid, user.jid, sock?.authState?.creds?.me?.id]
    .map((x) => normalizeJid(String(x || '').split(':')[0].includes('@') ? String(x) : x))
    .filter(Boolean);
  const pn = cands.find(isPn) || '';
  const lid = cands.find(isLid) || '';
  return { pn, lid, all: [...new Set([pn, lid, ...cands].filter(Boolean))] };
}

/* ═══════════ ١) مفاتيح إيصال المشاهدة — كل صيغة في طلب مستقل ═══════════ */
/* ★ v8.3: الترتيب الجديد — «كما وصل حرفياً» أولاً (LID عادةً)، ثم LID، ثم PN.
   الإرسال بصيغة PN لحالة وصلت LID = رفض صامت 479 (السبب الجذري لعدم المشاهدة). */
export function statusReadKeys(statusMessage, extraAltJid = '') {
  const key = statusMessage?.key;
  if (!key?.id) return [];
  const owners = statusOwnerJids(statusMessage);
  const alt = normalizeJid(extraAltJid);
  const pn = [owners.pn, isPn(alt) ? alt : ''].find(Boolean) || '';
  const lid = [owners.lid, isLid(alt) ? alt : ''].find(Boolean) || '';

  const clean = (participant) => {
    const k = { remoteJid: STATUS_BROADCAST_JID, fromMe: false, id: key.id };
    if (participant) k.participant = participant;
    return k;
  };

  // المفتاح كما وصل من واتساب حرفياً (بصيغته الأصلية PN أو LID، بلا حقول إضافية)
  const asArrived = key.participant ? normalizeJid(key.participant) : '';
  const keys = [];
  if (asArrived) keys.push(clean(asArrived));   // ★ أولاً: الصيغة المطابقة لعنونة الحالة
  if (lid && lid !== asArrived) keys.push(clean(lid));
  if (pn && pn !== asArrived) keys.push(clean(pn));
  if (!keys.length) keys.push(clean(''));
  return keys;
}

/** مشاهدة حقيقية للحالة — كل مفتاح في إيصال مستقل، بلا تأخير. */
export async function readStatusViewed(sock, statusMessage, { altJid = '', retries = 1, retryMs = 700 } = {}) {
  const keys = statusReadKeys(statusMessage, altJid);
  if (!keys.length) { logger.warn('status-view', 'لا يوجد مفتاح صالح لإيصال المشاهدة'); return false; }
  if (typeof sock?.readMessages !== 'function') { logger.warn('status-view', 'readMessages غير متاح في المقبس'); return false; }

  let ok = false;
  for (const k of keys) {
    if (ok) break; /* ★ v8.3: نجاح الصيغة المطابقة يكفي — لا إيصالات زائدة يرفضها الخادم */
    try {
      await sock.readMessages([k]);
      ok = true;
      logger.info('status-view', `👁️ إيصال مشاهدة أُرسل: ${k.id} — مشارك: ${k.participant || '(بدون)'}`);
    } catch (e) {
      logger.warn('status-view', `فشل الإيصال ${k.id} (${k.participant || '-'}): ${e?.message || e}`);
    }
  }

  /* مسار احتياطي: بعض النسخ تحتاج chatModify لإيصال القراءة على الحالات */
  if (!ok && typeof sock?.chatModify === 'function' && statusMessage?.key?.id) {
    try {
      await sock.chatModify({ markRead: true }, STATUS_BROADCAST_JID);
      ok = true;
      logger.info('status-view', '👁️ إيصال مشاهدة عبر chatModify');
    } catch (e) { logger.warn('status-view', `chatModify: ${e?.message || e}`); }
  }

  /* إعادة محاولة واحدة فقط عند الفشل — أسرع من انتظار إعادة الاتصال */
  if (!ok && retries > 0) {
    await sleep(retryMs);
    return readStatusViewed(sock, statusMessage, { altJid, retries: retries - 1, retryMs });
  }
  return ok;
}

/** يبني نص التفاعل الواحد الذي سيُرسل فعلاً. */
export function buildReactionText(emojis = [], mode = null) {
  const list = (Array.isArray(emojis) ? emojis : [emojis])
    .map((e) => String(e ?? '').trim())
    .filter(Boolean);
  if (!list.length) return { text: '', emojis: [], mode: 'none' };

  const wanted = reactionMode(mode);
  if (wanted === 'single') return { text: list[0], emojis: [list[0]], mode: 'single' };
  if (wanted === 'rotate') {
    const pick = list[Math.floor(Math.random() * list.length)];
    return { text: pick, emojis: [pick], mode: 'rotate' };
  }
  const group = list.slice(0, maxReactionEmojis());
  return { text: group.join(''), emojis: group, mode: 'joined' };
}

/* ═══════════ ٢) قوائم المستلمين — PN فقط و LID فقط (المزيج يُرفض 479) ═══════════ */
function statusRecipients(sock, statusMessage, extra = []) {
  const owners = statusOwnerJids(statusMessage);
  const self = selfJids(sock);
  const raw = [
    ...self.all, ...owners.all,
    ...(Array.isArray(extra) ? extra : []),
  ].map(normalizeJid).filter(Boolean);
  // ★ القائمة المختلطة PN+LID تُرفض بأكملها من الخادم — قائمتان منفصلتان
  const pn = [...new Set(raw.filter(isPn))];
  const lid = [...new Set(raw.filter(isLid))];
  return { pn, lid, any: pn.length ? pn : lid };
}

/** مفتاح الحالة نظيفاً وبصيغته كما وصلت — أساس كل تفاعل. */
function reactionKeyAsArrived(key) {
  const k = { remoteJid: STATUS_BROADCAST_JID, fromMe: !!key.fromMe, id: key.id };
  const arrived = key.participant || key.participantAlt || key.remoteJidAlt || '';
  if (arrived) k.participant = normalizeJid(arrived);
  return k;
}

/* ═══════════ ٣) إرسال التفاعل على حالة واردة ═══════════ */
export async function sendStatusReaction(sock, statusMessage, text, opts = {}) {
  const key = statusMessage?.key;
  const reactText = String(text ?? '').trim();
  if (!sock) return { ok: false, error: 'مقبس واتساب غير متوفر.' };
  if (key?.remoteJid !== STATUS_BROADCAST_JID || !key?.id) {
    return { ok: false, error: 'الرسالة ليست حالة صالحة.' };
  }
  if (!reactText) return { ok: false, error: 'نص التفاعل فارغ.' };

  const owners = statusOwnerJids(statusMessage);
  if (!owners.all.length) return { ok: false, error: 'مفتاح الحالة لا يحتوي معرّف صاحب الحالة.' };
  const self = selfJids(sock);
  if (!self.all.length) logger.warn('status-react', 'sock.user.id غير متاح — قد يُرفض التفاعل صامتاً');

  /* ★ v8.3: المفتاح نظيف + participant كما وصل حرفياً — أي إعادة بناء تغيّر
     صيغة العنونة تُنتج تفاعلاً غير مرتبط بالحالة فيُرفض بصمت. */
  const reactionKey = reactionKeyAsArrived(key);

  const rcpt = statusRecipients(sock, statusMessage, opts?.extraRecipients);
  const payload = { react: { key: reactionKey, text: reactText } };
  const attempts = [];
  const newId = () => `3EB0${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  /* ١) المفتاح كما وصل + قائمة PN (المسار الأسرع والأكثر قبولاً) */
  attempts.push(['sendMessage+statusJidList(PN)', () =>
    sock.sendMessage(STATUS_BROADCAST_JID, payload, { statusJidList: rcpt.pn })]);
  /* ٢) المفتاح كما وصل + قائمة LID فقط (للحسابات المُرحَّلة إلى LID) */
  if (rcpt.lid.length) {
    attempts.push(['sendMessage+statusJidList(LID)', () =>
      sock.sendMessage(STATUS_BROADCAST_JID, payload, { statusJidList: rcpt.lid })]);
  }
  /* ٣) المفتاح كما وصل + بلا قائمة (يوزعها الخادم حسب خصوصية الحالة) */
  attempts.push(['sendMessage', () => sock.sendMessage(STATUS_BROADCAST_JID, payload)]);
  /* ٤) relayMessage المباشر (يتجاوز بناء الرسالة ويعمل حين يفشل المسار الأول) */
  if (typeof sock.relayMessage === 'function') {
    attempts.push(['relayMessage', () => sock.relayMessage(
      STATUS_BROADCAST_JID,
      { reactionMessage: { key: reactionKey, text: reactText, senderTimestampMs: Date.now() } },
      { messageId: newId(), statusJidList: rcpt.any },
    )]);
  }
  /* ٥) صيغة PN بديلة للمفتاح عند العنونة LID */
  if (owners.pn && normalizeJid(reactionKey.participant) !== owners.pn) {
    attempts.push(['sendMessage+pnKey', () =>
      sock.sendMessage(STATUS_BROADCAST_JID, {
        react: { key: { remoteJid: STATUS_BROADCAST_JID, fromMe: false, id: key.id, participant: owners.pn }, text: reactText },
      }, { statusJidList: rcpt.pn })]);
  }
  /* ٦) صيغة LID بديلة للمفتاح عند العنونة PN */
  if (owners.lid && normalizeJid(reactionKey.participant) !== owners.lid) {
    attempts.push(['sendMessage+lidKey', () =>
      sock.sendMessage(STATUS_BROADCAST_JID, {
        react: { key: { remoteJid: STATUS_BROADCAST_JID, fromMe: false, id: key.id, participant: owners.lid }, text: reactText },
      }, { statusJidList: rcpt.lid.length ? rcpt.lid : rcpt.pn })]);
  }

  let lastError = null;
  for (const [via, run] of attempts) {
    try {
      await run();
      logger.info('status-react', `😍 تفاعل أُرسل (${via}): ${reactText} على ${key.id}`);
      return { ok: true, via, recipients: rcpt.any, text: reactText };
    } catch (err) {
      lastError = err?.message || String(err);
      logger.warn('status-react', `فشل ${via} على ${key.id}: ${lastError}`);
    }
  }
  return { ok: false, recipients: rcpt.any, text: reactText, error: lastError || 'لا توجد طريقة إرسال مدعومة.' };
}

/** إرسال تفاعل الحالة بكل الإيموجيات المطلوبة حسب النمط، مع تراجع آمن. */
export async function sendStatusReactionGroup(sock, statusMessage, emojis = [], { mode = null } = {}) {
  const plan = buildReactionText(emojis, mode);
  if (!plan.text) {
    return { ok: false, sent: [], failed: [], mode: plan.mode, text: '', recipients: [], error: 'لا يوجد إيموجي للتفاعل.' };
  }

  const result = await sendStatusReaction(sock, statusMessage, plan.text);

  if (!result.ok && plan.emojis.length > 1) {
    logger.warn(`رُفض التفاعل المجمع (${plan.text}) — تراجع إلى إيموجي واحد`);
    const single = await sendStatusReaction(sock, statusMessage, plan.emojis[0]);
    return {
      ...single,
      sent: single.ok ? [plan.emojis[0]] : [],
      failed: single.ok ? [] : plan.emojis,
      mode: 'fallback-single',
      text: plan.emojis[0],
      fallback: true,
    };
  }

  return {
    ...result,
    sent: result.ok ? plan.emojis : [],
    failed: result.ok ? [] : plan.emojis,
    mode: plan.mode,
    text: plan.text,
  };
}

/* ═══════════ ٤) التفاعل الفوري: مشاهدة ← تفاعل بلا فواصل ═══════════ */
export async function fastStatusInteract(sock, statusMessage, { emoji = '❤️', view = true, altJid = '' } = {}) {
  const t0 = Date.now();
  const out = { viewed: false, reacted: false, ms: 0, error: '' };
  if (!statusMessage?.key?.id) { out.error = 'مفتاح غير صالح'; return out; }
  if (view) {
    try { out.viewed = await readStatusViewed(sock, statusMessage, { altJid, retries: 0 }); }
    catch (e) { out.error = e?.message || String(e); }
  }
  if (emoji) {
    try {
      const res = await sendStatusReaction(sock, statusMessage, emoji);
      out.reacted = !!res?.ok;
      if (!res?.ok) out.error = out.error || res?.error || '';
    } catch (e) { out.error = out.error || e?.message || String(e); }
  }
  out.ms = Date.now() - t0;
  return out;
}

export default sendStatusReactionGroup;
