// contact-info.js — أمر «.جلب_معلوماته»
// ─────────────────────────────────────────────────────────────────────────────
// بالرد على رسالة الشخص (في الخاص أو المجموعة) يعيد بطاقة كاملة:
//  🖼️ صورته الشخصية · 📱 رقمه الفعلي · 👤 اسمه · 📝 حالته (حول)
//  💬 عدد رسائله في الخاص · 💗 نسبة الحب حسب الرسائل المتبادلة مع الرقم المربوط
//  📲 نسخة واتساب التي يستخدمها (أعمال / رسمي + مصدر آخر إرسال)
// ─────────────────────────────────────────────────────────────────────────────
import { reg } from './wa_commands_registry.js';
import { knownName, phoneFromJid, digits, unwrap } from './wa_media.js';
import { LINE, buildDmCard, detectClient, loveScore } from './wa_dm-info.js';

/* ═══════════════ أدوات مساعدة ═══════════════ */

/** يحوّل أي معرّف إلى شكله المجرّد (بلا @ أو :device) */
const bare = (v = '') => String(v || '').split('@')[0].split(':')[0];

/** الرقم الفعلي لمعرّف ما — يتجاهل معرّفات LID ويجرّب تحويلها */
async function phoneOf(sock, jid = '', rec = {}) {
  const raw = String(jid || '');
  if (!raw) return '';
  const direct = phoneFromJid(raw);
  if (direct) return direct;
  // LID ⇒ نحاول التحويل عبر واتساب
  try {
    const res = await sock?.signalRepository?.lidMapping?.getPNForLID?.(raw);
    const p = phoneFromJid(res || '');
    if (p) return p;
  } catch { /* تجاهل */ }
  try {
    const res = await sock?.onWhatsApp?.(raw);
    const p = phoneFromJid(res?.[0]?.jid || '');
    if (p) return p;
  } catch { /* تجاهل */ }
  // إن كان المعرّف هو رقم الرقم المربوط نفسه
  if (bare(raw) && bare(raw) === bare(rec?.jid || '') && rec?.phone) return String(rec.phone);
  return '';
}

/** الحالة «حول» عبر USync — مع تجاهل أخطاء الخصوصية */
async function fetchAbout(sock, jid = '') {
  try {
    const res = await sock.fetchStatus(String(jid).split(':')[0]);
    const row = Array.isArray(res) ? res[0] : res;
    const st = row?.status;
    const text = typeof st === 'string' ? st : (st?.status || '');
    const setAt = st && typeof st === 'object' && st.setAt ? new Date(st.setAt).getTime() : 0;
    return { text: String(text || '').trim(), setAt: Number.isFinite(setAt) ? setAt : 0 };
  } catch { return { text: '', setAt: 0 }; }
}

/** بروفايل الأعمال (يوجد فقط لحسابات WhatsApp Business) */
async function fetchBiz(sock, jid = '') {
  try { return (await sock.getBusinessProfile(String(jid).split(':')[0])) || null; } catch { return null; }
}

/** عدّاد الرسائل في الخاص — يبحث بصيغ المعرّف الثلاثة */
function dmCounts(session = {}, jids = []) {
  const dm = session?.counts?.dm || {};
  let inbound = 0;
  let outbound = 0;
  let firstAt = 0;
  let lastAt = 0;
  const seen = new Set();
  for (const j of jids) {
    const k = String(j || '');
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const c = dm[k];
    if (!c) continue;
    inbound += Number(c.in || 0);
    outbound += Number(c.out || 0);
    if (c.firstAt && (!firstAt || c.firstAt < firstAt)) firstAt = c.firstAt;
    if (c.lastAt && c.lastAt > lastAt) lastAt = c.lastAt;
  }
  let approx = false;
  if (!inbound && !outbound) {
    // احتياطي: العدّاد القديم (users) يحتسب الوارد + الصادر لنفس المعرّف
    const users = session?.counts?.users || {};
    for (const j of jids) {
      const v = Number(users[String(j || '')] || 0);
      if (v) { inbound += v; approx = true; break; }
    }
  }
  return { in: inbound, out: outbound, total: inbound + outbound, firstAt, lastAt, approx };
}

/* ═══════════════ الأمر ═══════════════ */
reg({
  name: 'جلب_معلوماته',
  alias: ['جلب-معلوماته', 'معلوماته', 'معلومات_الشخص', 'من_هو', 'منهو', 'whois'],
  cat: 'المجموعات',
  desc: 'بطاقة كاملة عن شخص: صورته، رقمه، حالته، عدد رسائله في الخاص، نسبة الحب، ونسخة واتساب — بالرد على رسالته',
  usage: '.جلب_معلوماته (بالرد على رسالة الشخص)',
  run: async (c) => {
    const sock = c.sock;
    const chat = String(c.chat || '');
    const isGroup = chat.endsWith('@g.us');

    /* ── ١) تحديد الشخص المستهدف ── */
    const quoted = c.quoted || null;
    const qParticipant = String(quoted?.sender || quoted?.key?.participant || '');
    let target = qParticipant;

    if (!target && !isGroup) target = chat; // في الخاص: الشخص هو المحادثة نفسها

    if (!target) {
      return c.reply(
        `🕵️‍♂️ *جلب معلوماته*\\n${LINE}\\n` +
        `✳️ الطريقة: اعمل «رد» على رسالة الشخص ثم أرسل:\\n*${c.prefix}جلب_معلوماته*\\n\\n` +
        `💡 في الخاص يمكنك إرسال الأمر مباشرة بدون رد.`
      );
    }

    // معرّفات بديلة (LID/PN) لضمان إيجاد الأرقام والعدّادات الصحيحة
    const altIds = [
      target,
      quoted?.key?.participant,
      quoted?.message ? '' : '',
    ].filter(Boolean);

    await c.reply('🕵️‍♂️ جارٍ جمع الملف الكامل… لحظات ⏳');

    /* ── ٢) الرقم الحقيقي والاسم ── */
    const phone = await phoneOf(sock, target, c.session);
    const pnJid = phone ? `${phone}@s.whatsapp.net` : '';
    if (pnJid && !altIds.includes(pnJid)) altIds.push(pnJid);

    const pushName = String(c.pushName || '');
    const nameFromQuoted = quoted?.pushName || quoted?.message?.pushName || '';
    const contact = sock?.authState?.store?.contacts?.[target] || sock?.store?.contacts?.[target] || {};
    const name = knownName(c, target, nameFromQuoted)
      || contact?.name || contact?.notify || contact?.verifiedName
      || pushName
      || (phone ? `+${phone}` : 'غير معروف');

    /* ── ٣) الصورة والحالة وبروفايل الأعمال — بالتوازي ── */
    const lookJid = (pnJid || target).split(':')[0];
    const [pic, about, biz] = await Promise.all([
      (async () => { try { return (await sock.profilePictureUrl(lookJid, 'image', 8000)) || ''; } catch { return ''; } })(),
      fetchAbout(sock, lookJid),
      fetchBiz(sock, lookJid),
    ]);

    /* ── ٤) عدّادات الرسائل في الخاص ── */
    const msgs = dmCounts(c.session, altIds);

    /* ── ٥) نسبة الحب ── */
    const love = loveScore({ in: msgs.in, out: msgs.out, total: msgs.total });

    /* ── ٦) نسخة واتساب المستخدمة ── */
    const qMsg = unwrap(quoted?.message || {});
    const deviceSent = !!(qMsg?.deviceSentMessage || qMsg?.message?.deviceSentMessage);
    const verifiedBizName = qMsg?.extendedTextMessage?.contextInfo?.verifiedBizName
      || qMsg?.imageMessage?.contextInfo?.verifiedBizName
      || qMsg?.contextInfo?.verifiedBizName
      || '';
    const client = detectClient({
      biz,
      contactBiz: !!(contact?.business || contact?.isBusiness),
      verifiedBizName,
      deviceSent,
    });

    /* ── ٧) بناء البطاقة وإرسالها ── */
    const caption = buildDmCard({
      name: name || (biz?.description ? String(biz.description).slice(0, 40) : 'غير معروف'),
      phone,
      jid: phone ? `${phone}@s.whatsapp.net` : target,
      about: about.text,
      aboutSetAt: about.setAt,
      hasPic: !!pic,
      msgs,
      love,
      client,
      chatLabel: isGroup ? 'مجموعة' : 'محادثة خاصة',
      approx: !!msgs.approx,
      isGroup,
      mention: isGroup && phone ? `@${phone}` : '',
    });

    if (pic) {
      try {
        const sent = await sock.sendMessage(chat, { image: { url: pic }, caption }, { quoted: c.message });
        if (sent?.key?.id) return sent;
      } catch { /* نسقط إلى النص */ }
    }
    // بلا صورة (أو فشل تحميلها): نص + تنبيه بسبب غياب الصورة
    const note = pic ? '' : `\\n\\n🖼️ *ملاحظة:* لا توجد صورة شخصية متاحة (مخفية من الخصوصية أو محذوفة).`;
    return c.reply(`${caption}${note}`);
  },
});

export default { };
