// channel-emoji-watch.js — 💚 تفاعل حقيقي تلقائي على كل منشور في قناة المستخدم
// ─────────────────────────────────────────────────────────────────────────────
// إصلاح جذري لأسباب توقّف «التفاعل التلقائي» بعد إضافة القناة وحفظ الإيموجيات:
//
//  1) منشورات القناة التي ينشرها صاحب الرقم نفسه كانت تُرفض بشرط
//     `if (msg.key.fromMe) return false` ⇒ لا يُرسل تفاعل أبداً على منشوراتك.
//     ← الآن: تُقبل منشوراتك، ويُستثنى فقط ما هو «تفاعل» أصلاً (reactionMessage).
//
//  2) معرّف القناة الحقيقي (JID) لم يكن يُقرأ من رابط الدعوة، فيبقى JID وهمياً
//     `${code}@newsletter` ⇒ لا مطابقة مع المنشورات الواردة ⇒ صامت تماماً.
//     ← الآن: مطابقة مرنة + «التقاط» المعرّف الحقيقي من أول منشور وارد وتثبيته،
//       ثم تصبح المطابقة صارمة على المعرّف المكتوب.
//
//  3) لا حماية من التكرار ⇒ قد يُرسل تفاعلان لنفس المنشور عند إعادة الاتصال.
//     ← الآن: سجل `reacted` لكل منشور.
//
//  4) التفعيل كان يُلغى إذا حفظ المستخدم إيموجيات/قناة جديدة بترتيب مختلف.
//     ← الآن: `saveAutomation` يعيد التفعيل تلقائياً إذا كانت القناة والإيموجيات موجودة
//       وسبق أن فعّل المستخدم الخدمة (`wantActive`).
// ─────────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';
import logger from './utils_logger.js';
import { parseEmojiList } from './utils_emojis.js';
import { resolveNewsletterInput, sameNewsletter, isNewsletterJid, codeOf } from './wa_newsletter.js';
import { siteAccount } from './web_rq-store.js';

export const AUTOMATION_DEFAULTS = () => ({
  channel: '', channelCode: '', channelJid: '', channelName: '',
  emojis: [], mode_react: 'rotate', cursor: 0,
  active: false, wantActive: false, jidVerified: false,
  verifiedAt: 0, sent: 0, lastAt: 0, lastEmoji: '', lastKey: null,
  errors: 0, lastError: '', reacted: {},
});

/** سجل الأتمتة للمستخدم (نفس سجل الحساب الموحّد). */
export function getAutomation(uid) {
  const rec = siteAccount(uid);
  const def = AUTOMATION_DEFAULTS();
  for (const k of Object.keys(def)) if (rec[k] === undefined) rec[k] = def[k];
  if (!Array.isArray(rec.emojis)) rec.emojis = [];
  if (rec.mode_react !== 'random' && rec.mode_react !== 'all') rec.mode_react = 'rotate';
  if (!rec.reacted || typeof rec.reacted !== 'object') rec.reacted = {};
  return rec;
}

/** حفظ أي تعديل — وإعادة التفعيل تلقائياً إن كان المستخدم قد فعّل الخدمة سابقاً */
export function saveAutomation(uid, patch = {}) {
  const rec = getAutomation(uid);
  Object.assign(rec, patch);
  if (rec.wantActive && rec.channel && rec.emojis.length) rec.active = true;
  if (!rec.channel || !rec.emojis.length) rec.active = false;
  db.save(80);
  return rec;
}

/** تفعيل/إيقاف الخدمة — يُثبّت النية (wantActive) ولا يعتمد على ترتيب الحفظ */
export function setActive(uid, v) {
  const rec = getAutomation(uid);
  const want = Boolean(v);
  rec.wantActive = want;
  rec.active = want && Boolean(rec.channel) && rec.emojis.length > 0;
  db.save(80);
  return rec.active;
}

/** إيموجي واحد فعلي (واتساب يقبل تفاعلاً واحداً لكل رقم على المنشور) */
function firstEmoji(value) {
  const list = parseEmojiList(value, ['❤️']);
  return list[0] || '❤️';
}

/** إيموجي المنشور التالي حسب النمط — rotate | random | all(= الأول) */
export function pickEmoji(rec) {
  const list = Array.isArray(rec?.emojis) ? rec.emojis.filter(Boolean) : [];
  if (!list.length) return '';
  const mode = rec.mode_react || 'rotate';
  if (mode === 'random') return list[Math.floor(Math.random() * list.length)];
  if (mode === 'all') return firstEmoji(list[0]);
  const i = Math.abs(Number(rec.cursor) || 0) % list.length;
  rec.cursor = (i + 1) % list.length;
  return list[i];
}

const knownKeys = (rec) => [rec.channelJid, rec.channelCode, rec.channel].filter(Boolean).map(String);

/** هل هذه القناة هي قناة المستخدم المفعّلة؟ (مطابقة مرنة + التقاط أول مرة) */
export function matchesChannel(rec, jid = '') {
  if (!rec || !rec.active) return false;
  if (!Array.isArray(rec.emojis) || !rec.emojis.length) return false;
  const post = String(jid || '').toLowerCase();
  if (!post.endsWith('@newsletter')) return false;
  const keys = knownKeys(rec);
  if (!keys.length) return false;
  for (const k of keys) if (sameNewsletter(post, k)) return true;
  /* لم يُقرأ المعرّف الحقيقي بعد (JID وهمي أو فارغ) ⇒ نعتبر أول منشور هو قناتك ثم نثبّته.
     هذا هو الإصلاح الأساسي لحالة: أضفت قناتك وضغطت تشغيل ولم يصل أي تفاعل. */
  const unresolved = !isNewsletterJid(rec.channelJid) || rec.jidVerified === false || rec.jidGuess === true;
  return unresolved;
}

/** تثبيت معرّف القناة الحقيقي من منشور وارد — مرة واحدة ثم مطابقة صارمة */
export function learnChannelFromPost(uid, jid, name = '') {
  const rec = getAutomation(uid);
  const post = String(jid || '');
  if (!post.endsWith('@newsletter')) return false;
  const changed = rec.channelJid !== post || rec.jidVerified !== true;
  rec.channelJid = post;
  rec.jidVerified = true;
  rec.jidGuess = false;
  rec.channelCode = rec.channelCode || codeOf(post) || post.split('@')[0];
  if (name && !rec.channelName) rec.channelName = String(name);
  /* بعد التثبيت: لو كانت القناة والإيموجيات موجودة والنية مفعّلة ⇒ أعِد التفعيل */
  if (rec.wantActive && rec.channel && rec.emojis.length) rec.active = true;
  if (changed) {
    db.save(50);
    logger.info('channel-watch', `jid learnt uid=${uid} jid=${post}`);
  }
  return changed;
}

/** يستخرج/يحدّث JID الحقيقي للقناة من رابط الدعوة (بأفضل جهد) */
export async function ensureChannelJid(manager, uid) {
  const rec = getAutomation(uid);
  if (!rec.channel) return { ok: false, error: 'لا توجد قناة محفوظة.' };
  if (isNewsletterJid(rec.channelJid) && rec.jidVerified) {
    return { ok: true, jid: rec.channelJid, name: rec.channelName, verified: true };
  }
  const rt = await anyRuntime(manager, uid);
  if (!rt) return { ok: false, error: 'لا يوجد رقم واتساب متصل لقراءة بيانات القناة.' };
  const info = await resolveNewsletterInput(rt, rec.channel).catch(() => null);
  if (!info?.ok) return { ok: false, error: info?.error || 'تعذّر قراءة بيانات القناة.' };
  rec.channelJid = String(info.id || '');
  rec.jidVerified = !info.unverified;
  rec.jidGuess = Boolean(info.unverified);
  rec.channelName = String(info.name || rec.channelName || '');
  rec.channelCode = rec.channelCode || codeOf(rec.channel);
  if (rec.wantActive && rec.channel && rec.emojis.length) rec.active = true;
  db.save(80);
  return { ok: true, jid: rec.channelJid, name: rec.channelName, unverified: Boolean(info.unverified) };
}

/** أول جلسة متصلة للمستخدم (محليّة أو عبر الكلاستر). */
export async function anyRuntime(manager, uid) {
  if (!manager) return null;
  const own = db.sessionsOf(uid).filter((s) => s.status === 'connected');
  for (const s of own) {
    const rt = manager.get(s.id);
    if (rt?.sock) return rt;
  }
  const all = typeof manager.all === 'function' ? manager.all() : [];
  return all.find((rt) => rt?.sock && String(rt.owner) === String(uid)) || null;
}

/** إرسال تفاعل حقيقي على رسالة قناة (يُرجع دائماً نتيجة صريحة). */
export async function reactToMessage(rt, key, emoji) {
  if (!rt?.sock) return { ok: false, error: 'جلسة الواتساب غير متصلة.' };
  if (!key?.remoteJid || !key?.id) return { ok: false, error: 'مفتاح المنشور غير صالح.' };
  const text = firstEmoji(emoji);
  if (!text) return { ok: false, error: 'لا يوجد إيموجي محفوظ لهذا المستخدم.' };
  const outKey = { remoteJid: key.remoteJid, id: key.id, fromMe: Boolean(key.fromMe) };
  try {
    const res = await rt.sock.sendMessage(key.remoteJid, { react: { text, key: outKey } });
    if (!res?.key?.id) return { ok: false, error: 'لم يؤكّد واتساب إرسال التفاعل.' };
    return { ok: true, id: res.key.id, emoji: text };
  } catch (e) {
    const msg = String(e?.message || e);
    const hint = /not-authorized|forbidden|403/i.test(msg) ? ' — رقمك ليس مشتركاً في القناة أو لا يملك صلاحية التفاعل' : '';
    return { ok: false, error: msg.slice(0, 180) + hint };
  }
}

/** تنظيف سجل المنشورات المتفاعل معها (منع تكرار لا نهائي في القاعدة) */
function trimReacted(rec) {
  const ids = Object.keys(rec.reacted || {});
  if (ids.length <= 300) return;
  for (const id of ids.slice(0, ids.length - 300)) delete rec.reacted[id];
}

/**
 * يُستدعى من runtime عند كل منشور قناة وارد ⇒ تفاعل تلقائي بإيموجي المستخدم.
 * @returns {Promise<boolean>} true إذا أُرسل تفاعل
 */
export async function handleChannelPostReaction(rt, msg) {
  try {
    const jid = String(msg?.key?.remoteJid || '');
    if (!jid.endsWith('@newsletter')) return false;
    if (!msg?.key?.id) return false;

    /* لا تتفاعل مع التفاعلات نفسها (تجنّب الحلقة) */
    const inner = msg.message || {};
    if (inner.reaction || inner.reactionMessage || inner.encReactionMessage) return false;

    const uid = String(rt?.rec?.owner || '');
    if (!uid) return false;

    const rec = getAutomation(uid);
    if (!rec.active || !rec.emojis.length) return false;
    if (!matchesChannel(rec, jid)) return false;
    if (rec.reacted && rec.reacted[msg.key.id]) return false;

    /* ثبّت المعرّف الحقيقي من المنشور نفسه (إصلاح: كان يبقى JID وهمياً) */
    if (!rec.jidVerified || !sameNewsletter(rec.channelJid || '', jid)) {
      learnChannelFromPost(uid, jid);
    }

    const emoji = pickEmoji(rec);
    const key = { remoteJid: jid, id: msg.key.id, fromMe: Boolean(msg.key.fromMe) };
    const r = await reactToMessage(rt, key, emoji);

    rec.reacted ||= {};
    rec.reacted[msg.key.id] = Date.now();
    trimReacted(rec);

    if (!r.ok) {
      rec.errors = (Number(rec.errors) || 0) + 1;
      rec.lastError = r.error;
      db.save(120);
      logger.warn('channel-watch', `react failed uid=${uid}: ${r.error}`);
      return false;
    }

    rec.sent = (Number(rec.sent) || 0) + 1;
    rec.lastAt = Date.now();
    rec.lastEmoji = r.emoji;
    rec.lastError = '';
    rec.lastKey = key;
    rec.active = true;
    db.save(80);
    logger.info('channel-watch', `react ok uid=${uid} emoji=${r.emoji} sent=${rec.sent}`);
    return true;
  } catch (e) {
    logger.warn('channel-watch', `hook: ${e?.message || e}`);
    return false;
  }
}

/** آخر منشور محفوظ في كاش الجلسة لتلك القناة (للتفاعل الفوري). */
export function lastCachedChannelPost(rt, rec) {
  if (!rt?.msgCache?.size) return null;
  let best = null;
  for (const [id, entry] of rt.msgCache) {
    const chat = String(entry?.chat || '');
    if (!chat.endsWith('@newsletter')) continue;
    if (!sameNewsletter(chat, rec.channelJid || rec.channel || rec.channelCode)) continue;
    if (!best || (entry.at || 0) > (best.entry?.at || 0)) best = { id, entry };
  }
  if (!best) return null;
  return { remoteJid: String(best.entry.chat), id: String(best.id), fromMe: false };
}

/**
 * زر «تفاعل الآن»: تفاعل حقيقي على آخر منشور معروف من قناتك.
 * يرجع {ok, emoji, sent, error, code}
 */
export async function reactNow(manager, uid) {
  const rec = getAutomation(uid);
  if (!rec.channel) return { ok: false, code: 'NO_CHANNEL', error: 'لم تُحفظ قناة بعد — أضف رابط قناتك أولاً.' };
  if (!rec.emojis.length) return { ok: false, code: 'NO_EMOJIS', error: 'لم تُحفظ إيموجيات — أضفها أولاً.' };
  const rt = await anyRuntime(manager, uid);
  if (!rt) return { ok: false, code: 'NO_SESSION', error: 'لا يوجد رقم واتساب متصل الآن — اربط رقماً أو أعد الاتصال ثم جرّب.' };

  /* حدّث المعرّف الحقيقي إن أمكن (يُصلح الحالة التي كان فيها JID وهمياً) */
  try { await ensureChannelJid(manager, uid); } catch { /* معزول */ }

  let key = rec.lastKey && rec.lastKey.remoteJid ? rec.lastKey : null;
  if (!key) key = lastCachedChannelPost(rt, rec);
  if (!key) {
    return {
      ok: false, code: 'NO_POST',
      error: 'لم يصل أي منشور من قناتك إلى البوت بعد. التفاعل التلقائي جاهز — انشر منشوراً الآن وسيُتفاعل معه تلقائياً.',
    };
  }
  const emoji = pickEmoji(rec);
  const r = await reactToMessage(rt, key, emoji);
  rec.reacted ||= {};
  rec.reacted[key.id] = Date.now();
  if (!r.ok) {
    rec.errors = (Number(rec.errors) || 0) + 1;
    rec.lastError = r.error;
    db.save(80);
    return { ok: false, code: 'REACT_FAILED', error: r.error };
  }
  rec.sent = (Number(rec.sent) || 0) + 1;
  rec.lastAt = Date.now();
  rec.lastEmoji = r.emoji;
  rec.lastError = '';
  rec.lastKey = key;
  db.save(80);
  return { ok: true, emoji: r.emoji, sent: rec.sent, channel: key.remoteJid };
}

/**
 * 🛡️ شبكة أمان: تفاعل مع أي منشور قناة موجود في كاش الجلسات ولم يُتفاعل معه بعد.
 * تُستدعى دورياً من index.js (كل 45 ثانية) لتعالج:
 *   • المنشورات التي وصلت أثناء انقطاع/إعادة اتصال الرقم.
 *   • المنشورات التي وصلت قبل تفعيل الخدمة.
 *   • أي حدث فات معالجَ الأحداث المباشر.
 * @returns {Promise<number>} عدد التفاعلات التي أُرسلت
 */
export async function sweepAutomations(manager) {
  if (!manager) return 0;
  const owners = new Map();
  for (const uid of Object.keys(db.get().web?.siteAccounts || {})) {
    const rec = getAutomation(uid);
    if (!rec.active || !rec.channel || !rec.emojis.length) continue;
    owners.set(String(uid), rec);
  }
  if (!owners.size) return 0;

  let reacted = 0;
  const runtimes = typeof manager.all === 'function' ? manager.all() : [];
  for (const rt of runtimes) {
    if (!rt?.sock || !rt.msgCache?.size) continue;
    const uid = String(rt.rec?.owner || '');
    const rec = owners.get(uid);
    if (!rec) continue;

    /* أحدث منشور في كل قناة معروفة بالكاش */
    const latest = new Map();
    for (const [id, entry] of rt.msgCache) {
      const chat = String(entry?.chat || '');
      if (!chat.endsWith('@newsletter')) continue;
      if (!matchesChannel(rec, chat)) continue;
      const prev = latest.get(chat);
      if (!prev || (entry.at || 0) > (prev.at || 0)) {
        latest.set(chat, { id, at: entry.at || 0, chat, fromMe: Boolean(entry.fromMe) });
      }
    }

    for (const post of latest.values()) {
      if (rec.reacted && rec.reacted[post.id]) continue;
      /* لا نتفاعل مع أرشيف قديم بالخطأ — ساعة واحدة فقط */
      if (post.at && Date.now() - post.at > 3600 * 1000) continue;
      const key = { remoteJid: post.chat, id: post.id, fromMe: post.fromMe };
      const emoji = pickEmoji(rec);
      const r = await reactToMessage(rt, key, emoji);
      rec.reacted ||= {};
      rec.reacted[post.id] = Date.now();
      trimReacted(rec);
      if (r.ok) {
        rec.sent = (Number(rec.sent) || 0) + 1;
        rec.lastAt = Date.now();
        rec.lastEmoji = r.emoji;
        rec.lastKey = key;
        rec.lastError = '';
        reacted++;
        logger.info('channel-watch', `sweep react uid=${uid} emoji=${r.emoji}`);
      } else {
        rec.errors = (Number(rec.errors) || 0) + 1;
        rec.lastError = r.error;
      }
      db.save(80);
    }
  }
  return reacted;
}

export function automationSummary(uid) {
  const rec = getAutomation(uid);
  return {
    channel: rec.channel,
    channelJid: rec.channelJid,
    jidVerified: Boolean(rec.jidVerified),
    channelName: rec.channelName,
    emojis: rec.emojis,
    mode: rec.mode_react,
    active: Boolean(rec.active),
    wantActive: Boolean(rec.wantActive),
    sent: Number(rec.sent) || 0,
    lastAt: Number(rec.lastAt) || 0,
    lastEmoji: rec.lastEmoji || '',
    errors: Number(rec.errors) || 0,
    lastError: rec.lastError || '',
  };
}

export default {
  getAutomation, saveAutomation, setActive, pickEmoji, matchesChannel, learnChannelFromPost,
  ensureChannelJid, reactToMessage, handleChannelPostReaction, reactNow, automationSummary,
  anyRuntime, sweepAutomations,
};
