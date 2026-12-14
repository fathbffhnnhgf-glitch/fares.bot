// admin-check.js — تحقّق موحّد من إشراف الرقم المربوط (وأي مرسل) داخل المجموعات
// ─────────────────────────────────────────────────────────────────────────────
// سبب العطل الذي كان يمنع «أوامر حماية المجموعة»:
// المقارنة القديمة كانت `wa.areJidsSameUser(x.id, sock.user.id)` فقط.
// في واتساب الحديث:
//   • معرّف الرقم المربوط يأتي غالباً بصيغة PN مع لاحقة جهاز: 9665xxx:12@s.whatsapp.net
//   • وقائمة مشاركي المجموعة صارت تُعيد LID: 123456789012345@lid
//   • وأحياناً العكس تماماً.
// و`areJidsSameUser` يقارن بعد `jidNormalizedUser` الذي يحذف الجهاز لكن **لا يسوّي
// بين نطاقي @lid و @s.whatsapp.net** ⇒ تفشل المطابقة دائماً، فيُحسب الرقم «ليس مشرفاً»
// وهو مشرف، وتظهر رسالة: «يجب أن يكون الرقم المربوط مشرفاً في المجموعة».
//
// الحل: مطابقة على ثلاثة مستويات + عدم المنع عندما تستحيل معرفة الهوية أصلاً.
import logger from './utils_logger.js';

/** الجزء المحلي من المعرّف بلا نطاق ولا لاحقة جهاز */
export const bare = (j = '') => String(j || '').split('@')[0].split(':')[0];

/** هل قيمة حقل admin تعني إشرافاً؟ */
export const isAdminFlag = (v) => v === 'admin' || v === 'superadmin';

const push = (set, v) => {
  const b = bare(v);
  if (b && b.length >= 4 && b.length <= 24) set.add(b);
  // نضيف أيضاً النص الكامل (بلا لاحقة الجهاز) لمطابقة النطاق نفسه
  const full = String(v || '').trim().toLowerCase();
  if (full.includes('@')) set.add(full.replace(/:\d+@/, '@'));
};

/** كل أشكال هوية الرقم المربوط */
export function botIdentities(sock, session = {}) {
  const set = new Set();
  const creds = sock?.authState?.creds || {};
  const sources = [
    sock?.user, creds.me, session,
    sock?.user?.me, creds.me?.me,
  ].filter(Boolean);
  for (const u of sources) {
    for (const k of ['id', 'lid', 'jid', 'phone', 'phoneNumber', 'pn', 'userJid']) push(set, u?.[k]);
  }
  return set;
}

/** كل أشكال هوية مشارك في المجموعة */
export function participantIdentities(p = {}) {
  const set = new Set();
  for (const k of ['id', 'jid', 'lid', 'phoneNumber', 'participant', 'userJid', 'pn', 'senderPn']) push(set, p?.[k]);
  return set;
}

/** أول مشارك تطابق هويته أي عنصر من المجموعة */
export function matchParticipant(participants = [], identities = new Set()) {
  for (const p of participants) {
    for (const id of participantIdentities(p)) {
      if (identities.has(id)) return p;
    }
  }
  return null;
}

/** توسيع الهوية عبر خريطة LID ↔ PN الخاصة بـ Baileys (بأفضل جهد) */
async function expandIdentities(sock, set) {
  const map = sock?.signalRepository?.lidMapping;
  if (!map) return set;
  const seeds = [...set].filter((x) => /^\d{5,20}$/.test(x));
  for (const id of seeds.slice(0, 6)) {
    for (const suffix of ['@s.whatsapp.net', '@lid', '@hosted.lid']) {
      const jid = `${id}${suffix}`;
      try { push(set, await map.getPNForLID?.(jid)); } catch { /* لا تحويل */ }
      try { push(set, await map.getLIDForPN?.(jid)); } catch { /* لا تحويل */ }
    }
  }
  return set;
}

/**
 * حالة إشراف الرقم المربوط في مجموعة.
 * @returns {{known:boolean, admin:boolean, me?:object, meta?:object,
 *            participants?:Array, ident?:Set, error?:string}}
 *  known=false يعني: تعذّر التعرّف على هوية الرقم داخل قائمة المشاركين (ليست بالضرورة «ليس مشرفاً»).
 */
export async function botAdminStatus(sock, session, chat, { transport } = {}) {
  if (!chat || !String(chat).endsWith('@g.us')) {
    return { known: false, admin: false, error: 'ليست مجموعة', participants: [], ident: new Set() };
  }
  const ident = botIdentities(sock, session);
  await expandIdentities(sock, ident);

  let meta = null;
  try { meta = await sock.groupMetadata(chat); }
  catch (e) { return { known: false, admin: false, error: String(e?.message || e), participants: [], ident }; }

  const participants = Array.isArray(meta?.participants) ? meta.participants : [];

  /* ١) مطابقة مباشرة على كل حقول الهوية */
  let me = matchParticipant(participants, ident);

  /* ٢) مطابقة عبر areJidsSameUser (تنجح عندما تتفق النطاقات) */
  if (!me) {
    try {
      const wa = transport ? await transport() : null;
      const selfIds = [sock?.user?.id, sock?.user?.lid].filter(Boolean);
      if (wa?.areJidsSameUser && selfIds.length) {
        outer: for (const p of participants) {
          for (const sid of selfIds) {
            try { if (wa.areJidsSameUser(p.id, sid)) { me = p; break outer; } } catch { /* تجاهل */ }
          }
        }
      }
    } catch { /* تجاهل */ }
  }

  /* ٣) مطابقة بالرقم: أي معرّف ينتهي برقم الرقم المربوط أو العكس */
  if (!me) {
    const phone = bare(session?.phone || sock?.user?.id || '');
    if (phone.length >= 8) {
      me = participants.find((p) => {
        for (const id of participantIdentities(p)) {
          if (id.endsWith(phone) || phone.endsWith(id)) return true;
        }
        return false;
      }) || null;
    }
  }

  return { known: !!me, admin: isAdminFlag(me?.admin), me, meta, participants, ident };
}

/** حالة إشراف مرسل الرسالة داخل المجموعة (نفس مشكلة LID/PN) */
export async function senderAdminStatus(sock, msg, chat, { transport } = {}) {
  const k = msg?.key || {};
  const ident = new Set();
  for (const v of [k.participant, k.participantPn, k.participantAlt, k.senderPn, k.remoteJidAlt]) push(ident, v);

  let meta = null;
  try { meta = await sock.groupMetadata(chat); }
  catch (e) { return { known: false, admin: false, error: String(e?.message || e) }; }

  const participants = Array.isArray(meta?.participants) ? meta.participants : [];
  let me = matchParticipant(participants, ident);

  if (!me) {
    try {
      const wa = transport ? await transport() : null;
      const sender = k.participant || '';
      if (wa?.areJidsSameUser && sender) {
        me = participants.find((p) => { try { return wa.areJidsSameUser(p.id, sender); } catch { return false; } }) || null;
      }
    } catch { /* تجاهل */ }
  }
  return { known: !!me, admin: isAdminFlag(me?.admin), me, meta, participants };
}

/** نص رسالة الرفض مع بيانات تشخيصية واضحة */
export function adminDenyText(st = {}, sock) {
  const self = bare(sock?.user?.id || '');
  const lines = [
    '🚫 *هذا الأمر يحتاج إشراف الرقم المربوط*',
    '─────────────────────',
    'الرقم المربوط عضو في المجموعة لكن *ليس مشرفاً* حسب بيانات واتساب.',
    `🆔 معرّفي: \`${self || '—'}\``,
    `👥 عدد المشاركين: ${(st.participants || []).length}`,
    '👑 اجعل الرقم مشرفاً ثم أعد المحاولة.',
  ];
  return lines.join('\n');
}

export default {
  bare, isAdminFlag, botIdentities, participantIdentities,
  matchParticipant, botAdminStatus, senderAdminStatus, adminDenyText,
};
