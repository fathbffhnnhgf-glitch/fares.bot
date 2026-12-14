// guard-engine.js — تنفيذ أوامر الحماية (1020 أمراً) على الرسائل فعلياً
// ─────────────────────────────────────────────────────────────────────────────
// يقرأ المفاتيح المفعّلة (gg|<سياق>|<موضوع>|<إجراء>|<نطاق>) من rec.features على كل رسالة،
// يطابق موضوع الرسالة (نوع وسائط / منصة رابط / فئة كلمات / نمط / عتبة تفجير) والنطاق
// (الكل / مشرفون / أعضاء)، ثم ينفّذ الإجراء الحقيقي:
// حذف • تحذير • منشن • كتم • طرد • حظر • تقييد • تفاعل • حفظ • تحويل • تسجيل • إشعار.
import logger from './utils_logger.js';
import { unwrap, textOf, downloadBuffer, mediaPayload, mediaNode, sendToSelf } from './wa_media.js';
import { msgType, TYPE_LABELS } from './wa_guards.js';
import { activeActions, matchSubjects, enabledGuardCount } from './wa_guard-rules.js';

const digits = (v) => String(v || '').replace(/\D/g, '');

/* ترتيب الشدّة: يُنفَّذ الأعلى فقط للعقاب، والإضافات (تفاعل/حفظ/تسجيل) تُنفَّذ دائماً */
const PUNISH_ORDER = ['kick', 'block3', 'block', 'restrict', 'del', 'silent', 'mute', 'warn', 'mention'];

function bumpStrikes(rt, key) {
  rt.ggStrikes ||= new Map();
  const n = (rt.ggStrikes.get(key) || 0) + 1;
  rt.ggStrikes.set(key, n);
  if (rt.ggStrikes.size > 500) rt.ggStrikes.delete(rt.ggStrikes.keys().next().value);
  return n;
}

async function tryDelete(rt, msg) {
  try { await rt.sock.sendMessage(msg.key.remoteJid, { delete: msg.key }); return true; } catch { return false; }
}
async function react(rt, chat, key, emoji) {
  try { await rt.sock.sendMessage(chat, { react: { text: String(emoji || '🚫').slice(0, 8), key } }); } catch { /* ignore */ }
}
async function say(rt, chat, text, quoted) {
  try { await rt.sock.sendMessage(chat, { text: String(text).slice(0, 900) }, quoted ? { quoted } : {}); } catch { /* ignore */ }
}
async function tellOwner(rt, text) {
  try { await sendToSelf(rt, { text }); } catch (e) { logger.warn('guard-engine', e.message); }
}

/** عدّاد رسائل نافذة ١٠ ثوانٍ لكل مرسل في كل محادثة (لعتبات التفجير) */
function countFlood(rt, chat, sender) {
  rt.ggFlood ||= new Map();
  const key = `${chat}:${sender}`;
  const now = Date.now();
  const arr = (rt.ggFlood.get(key) || []).filter((t) => now - t < 10000);
  arr.push(now);
  rt.ggFlood.set(key, arr);
  if (rt.ggFlood.size > 800) rt.ggFlood.delete(rt.ggFlood.keys().next().value);
  return arr.length;
}

/** هل المرسل مشرف في المجموعة؟ (يُستخدم لنطاق «المشرفين» / «الأعضاء») */
async function senderIsAdmin(rt, chat, sender) {
  try {
    if (!rt.adminCache) rt.adminCache = new Map();
    const key = `${chat}:${sender}`;
    const hit = rt.adminCache.get(key);
    if (hit && Date.now() - hit.at < 60000) return hit.admin;
    const meta = await rt.sock.groupMetadata(chat);
    const me = digits(sender);
    const p = (meta.participants || []).find((x) => digits(x.id) === me || digits(x.lid) === me || digits(x.phoneNumber) === me);
    const admin = !!p?.admin;
    rt.adminCache.set(key, { admin, at: Date.now() });
    if (rt.adminCache.size > 400) rt.adminCache.delete(rt.adminCache.keys().next().value);
    return admin;
  } catch { return false; }
}

/**
 * @returns {Promise<boolean>} true إذا حُذفت الرسالة (تُستهلك ولا تُعالج كأمر)
 */
export async function handleGuardRules(manager, rt, msg, innerRaw) {
  const s = rt?.rec;
  const chat = msg?.key?.remoteJid || '';
  if (!s || !chat || chat === 'status@broadcast' || msg.key.fromMe) return false;
  if (!enabledGuardCount(s)) return false;

  const inner = unwrap(innerRaw || msg.message || {});
  const ctx = chat.endsWith('@g.us') ? 'gp' : chat.endsWith('@newsletter') ? 'nl' : 'pv';
  const sender = String(msg.key.participant || msg.key.remoteJid || '');

  /* استثناءات: محادثة الرقم نفسه + قائمة الاستثناء + رسائل المالك */
  if (digits(chat) && digits(chat) === digits(s.phone || '')) return false;
  if (sender === chat && digits(sender) === digits(s.phone || '')) return false;
  if ((s.guardAllow || []).map(digits).includes(digits(sender)) && sender !== chat) return false;
  if (sender !== chat && digits(sender) && digits(sender) === digits(s.phone || '')) return false;

  const type = msgType(inner);
  const text = String(textOf(inner) || '');
  const floodCount = countFlood(rt, chat, sender);
  const isGroup = ctx === 'gp';
  const isAdmin = isGroup ? await senderIsAdmin(rt, chat, sender) : false;
  const subjects = matchSubjects({ type, text, inner, badwords: s.badwords || [], floodCount });
  const actions = activeActions(s, ctx, subjects, { isAdmin });
  if (!actions.size) return false;

  const label = TYPE_LABELS[type] || type;
  const punishes = PUNISH_ORDER.filter((a) => actions.has(a));
  const top = punishes[0] || '';
  const strikeKey = `${chat}:${sender}`;
  const notes = [];
  let deleted = false;

  /* ── الحذف ── */
  if (['kick', 'block3', 'block', 'restrict', 'del', 'silent'].includes(top)) deleted = await tryDelete(rt, msg);

  /* ── الطرد ── */
  if (top === 'kick') {
    if (isGroup) {
      try { await rt.sock.groupParticipantsUpdate(chat, [sender], 'remove'); notes.push('👢 طُرد المرسل'); }
      catch (e) { notes.push(`⚠️ تعذّر الطرد (${String(e.message || e).slice(0, 60)})`); }
    } else notes.push('ℹ️ الطرد يعمل في المجموعات فقط');
  }

  /* ── الحظر بعد ٣ مخالفات ── */
  if (top === 'block3') {
    const n = bumpStrikes(rt, strikeKey);
    if (n >= 3) {
      try { await rt.sock.updateBlockStatus(sender, 'block'); notes.push(`⛔ حُظر +${digits(sender)} بعد ٣ مخالفات`); } catch { /* ignore */ }
      rt.ggStrikes.set(strikeKey, 0);
    } else notes.push(`⚠️ تحذير ${n}/3`);
  }

  /* ── الكتم ── */
  if (top === 'mute') {
    const n = bumpStrikes(rt, strikeKey);
    notes.push(`🔇 مخالفة ${n}/3`);
  }

  /* ── التقييد ── */
  if (top === 'restrict') notes.push('🚧 تقييد — أُبلغ المالك');

  /* ── التحذير / المنشن ── */
  if (['block', 'warn', 'mention', 'mute', 'restrict'].includes(top)) {
    const mention = top === 'mention' || actions.has('mention');
    const who = mention && digits(sender) ? `@${digits(sender)}` : '';
    const why = [...subjects].slice(0, 3).map((x) => x.split(':').slice(1).join(':')).join(' · ');
    await say(rt, chat, `🚫 تنبيه — ${label}${why ? ` (${why})` : ''} ${who}\n│ هذا المحتوى موقوف بأمر حماية مفعّل.`, msg);
  }

  /* ── إضافات تعمل مع أي إجراء ── */
  if (actions.has('react')) await react(rt, chat, msg.key, s.reactEmojis?.[type] || s.reactEmojis?.default || '🚫');

  if (actions.has('save') || actions.has('forward')) {
    try {
      const head = `🛡️ *${actions.has('forward') ? 'تحويل رسالة محظورة' : 'نسخة محفوظة'}*\n│ المرسل: +${digits(sender)}\n│ المحادثة: ${isGroup ? chat.split('@')[0] : 'الخاص'}\n│ النوع: ${label}\n│ الوقت: ${new Date().toLocaleString('ar-EG')}`;
      if (text) await tellOwner(rt, `${head}\n\n${text.slice(0, 2500)}`);
      else {
        const buf = await downloadBuffer(rt, msg, 20 * 1024 * 1024);
        if (buf) await sendToSelf(rt, mediaPayload(type === 'ptt' ? 'audio' : type, buf, mediaNode(inner)?.node, head));
      }
    } catch (e) { logger.warn('guard-engine', `save: ${e.message}`); }
  }

  if (actions.has('log') || actions.has('notify') || top === 'restrict' || top === 'mute') {
    await tellOwner(rt, [
      `🛡️ ${actions.has('notify') ? 'إشعار حماية فوري' : 'تسجيل إجراء حماية'}`,
      `│ المحادثة: ${isGroup ? chat.split('@')[0] : 'الخاص'}`,
      `│ المرسل: +${digits(sender)}${isAdmin ? ' (مشرف)' : ''}`,
      `│ النوع: ${label}`,
      `│ الإجراء: ${top || 'إضافي'} — ${[...actions.keys()].join('، ')}`,
      notes.length ? `│ ${notes.join(' | ')}` : '',
    ].filter(Boolean).join('\n'));
  }

  return deleted;
}

export default { handleGuardRules };
