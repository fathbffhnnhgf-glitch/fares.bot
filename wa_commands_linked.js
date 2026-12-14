// linked.js — أوامر جديدة: اختصار الروابط · .ايدي · .الرابط
// ─────────────────────────────────────────────────────────────────────────────
// كل الأوامر هنا حقيقية وتعمل داخل واتساب على الرقم المربوط:
//  • اختصار_الروابط : يختصر أي رابط عبر واجهات مجانية (is.gd ثم v.gd ثم TinyURL)
//  • .ايدي          : بطاقة هوية فخمة لصاحب الرسالة داخل المجموعة (صورة، رقم، اسم،
//                     عدد رسائله، عدد رسائل المجموعة، عدد الأعضاء، تفاعله، رتبته)
//  • .الرابط        : رابط دعوة المجموعة — يعمل فقط إذا كان الرقم المربوط مشرفاً/مالكاً
// ─────────────────────────────────────────────────────────────────────────────
import { reg } from './wa_commands_registry.js';
import { prettyPhone } from './utils_format.js';
import { realPhone, knownName, digits, phoneFromJid } from './wa_media.js';

const LINE = '─────────────────────';

/* ═══════════════ أدوات مساعدة ═══════════════ */

/** يستخرج أول رابط من نص (مع دعم الروابط بلا بروتوكول) */
function firstUrl(text = '') {
  const raw = String(text || '');
  const withProto = raw.match(/https?:\/\/[^\s<>"'،؛]+/i);
  if (withProto) return withProto[0].replace(/[)\]}"'.,،؛]+$/g, '');
  const bare = raw.match(/\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|me|ly|link|site|xyz|info|dev|app|co|so|to|cc|tv|online|store|shop|news|pro|edu|gov)(?:\/[^\s<>"'،؛]*)?)/i);
  if (bare) return `https://${bare[1].replace(/[)\]}"'.,،؛]+$/g, '')}`;
  return '';
}

/** اختصار رابط عبر واجهات مجانية بدون مفتاح — مع تسلسل احتياطي */
export async function shortenUrl(longUrl) {
  const target = String(longUrl || '').trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: 'الرابط غير صالح' };
  const apis = [
    { name: 'is.gd', url: `https://is.gd/create.php?format=simple&url=${encodeURIComponent(target)}` },
    { name: 'v.gd', url: `https://v.gd/create.php?format=simple&url=${encodeURIComponent(target)}` },
    { name: 'TinyURL', url: `https://tinyurl.com/api-create.php?url=${encodeURIComponent(target)}` },
  ];
  let last = '';
  for (const api of apis) {
    let timer = null;
    try {
      const ctl = new AbortController();
      timer = setTimeout(() => ctl.abort(), 9000);
      const res = await fetch(api.url, {
        signal: ctl.signal,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; WA-Linker/2.1)', accept: 'text/plain' },
      });
      const txt = String(await res.text()).trim();
      if (/^https?:\/\/\S+$/i.test(txt) && !/error/i.test(txt)) {
        return { ok: true, url: txt, via: api.name };
      }
      last = txt.slice(0, 120) || `HTTP ${res.status}`;
    } catch (e) {
      last = String(e?.message || e).slice(0, 120);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return { ok: false, error: last || 'تعذّر الوصول إلى خدمة الاختصار' };
}

/** رقم عشوائي مزخرف لفاصل البطاقة */
const bar = (n = 8, ch = '▰') => ch.repeat(Math.max(0, Math.min(12, n)));

/* ═══════════════ ١) اختصار الروابط ═══════════════ */
reg({
  name: 'اختصار_الروابط',
  alias: ['اختصار-الروابط', 'اختصار', 'short', 'shorten'],
  cat: 'الأدوات',
  desc: 'اختصار أي رابط — مثال: .اختصار_الروابط https://example.com/path',
  usage: '.اختصار_الروابط https://example.com/very/long/link',
  run: async (c) => {
    // الرابط قد يكون في نص الأمر أو مرسلاً كرسالة يردّ عليها المستخدم
    const sources = [c.text, c.quoted ? textOfQuoted(c) : ''].filter(Boolean);
    let url = '';
    for (const s of sources) {
      url = firstUrl(s);
      if (url) break;
    }
    if (!url) {
      return c.reply(
        `🔗 *اختصار الروابط*\n${LINE}\n` +
        `✳️ الاستخدام:\n${c.prefix}اختصار_الروابط https://example.com/long-link\n\n` +
        `💡 أو اعمل «رد» على رسالة فيها رابط ثم أرسل الأمر.`
      );
    }
    await c.reply('⏳ جارٍ اختصار الرابط...');
    const r = await shortenUrl(url);
    if (!r.ok) {
      return c.reply(
        `⚠️ *تعذّر اختصار الرابط*\n${LINE}\n` +
        `🔗 الرابط: ${url.slice(0, 120)}\n` +
        `❌ السبب: ${r.error}\n\nجرّب بعد قليل أو تأكد أن الرابط يعمل.`
      );
    }
    return c.reply(
      `╭─「 *اختصار الروابط* 」\n` +
      `│ 🧷 الأصل:\n│ ${url.slice(0, 100)}${url.length > 100 ? '…' : ''}\n` +
      `├${LINE}\n` +
      `│ ✨ المختصر:\n│ ${r.url}\n` +
      `╰─ صُنع بواسطة *${r.via}*`
    );
  },
});

/** نص الرسالة المقتبسة (للأوامر التي تُرسل كردّ) */
function textOfQuoted(c) {
  const q = c.quoted?.message || {};
  return (
    q.conversation ||
    q.extendedTextMessage?.text ||
    q.imageMessage?.caption ||
    q.videoMessage?.caption ||
    q.documentMessage?.caption ||
    ''
  );
}

/* ═══════════════ ٢) .ايدي — بطاقة هوية فخمة ═══════════════ */
reg({
  name: 'ايدي',
  alias: ['ايدى', 'بطاقتي', 'identity'],
  cat: 'المجموعات',
  desc: 'بطاقة هويتك الكاملة في المجموعة (صورة، رقم، اسم، رسائل، تفاعل، رتبة)',
  usage: '.ايدي',
  run: async (c) => {
    const s = c.session || {};
    const chat = c.chat;
    const isGroup = String(chat || '').endsWith('@g.us');
    const senderJid = isGroup ? (c.message?.key?.participant || '') : (c.message?.key?.remoteJid || '');
    const selfJid = c.sock?.user?.id || '';

    /* ── بيانات المجموعة ── */
    let meta = null;
    try { if (isGroup) meta = await c.sock.groupMetadata(chat); } catch { /* مجموعة بلا ميتاداتا */ }
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    const memberCount = participants.length || 0;

    /* ── الرتبة في المجموعة ── */
    const norm = (j = '') => String(j || '').split('@')[0].split(':')[0];
    const mine = participants.find((p) => norm(p.id) === norm(senderJid) || norm(p.phoneNumber || '') === norm(senderJid));
    const roleOf = (p) => (p?.admin === 'superadmin' ? '👑 مالك المجموعة' : p?.admin === 'admin' ? '🛡️ مشرف' : '👤 عضو');
    const role = isGroup ? roleOf(mine) : '👤 محادثة خاصة';
    const roleShort = isGroup ? (mine?.admin === 'superadmin' ? 'مالك' : mine?.admin === 'admin' ? 'مشرف' : 'عضو') : 'خاص';

    /* ── الاسم والرقم الفعلي ── */
    const phone = (await realPhone(c, c.message).catch(() => '')) ||
      digits(senderJid) ||
      phoneFromJid(senderJid) ||
      (senderJid && norm(senderJid) === norm(selfJid) ? s.phone : '');
    const name = knownName(c, senderJid, c.pushName) || (phone ? `+${phone}` : 'غير معروف');

    /* ── عدّادات الرسائل (تُحفظ على الجلسة) ── */
    const counts = s.counts || {};
    const myMsgs = Number(counts.users?.[senderJid] || 0);
    const groupMsgs = isGroup ? Number(counts.groups?.[chat] || 0) : Number(counts.total || 0);
    const totalMsgs = Number(counts.total || 0);

    /* ── ترتيب التفاعل داخل المجموعة ── */
    let rankLine = '—';
    if (isGroup) {
      const entries = Object.entries(counts.users || {})
        .filter(([jid]) => participants.some((p) => norm(p.id) === norm(jid)))
        .sort((a, b) => b[1] - a[1]);
      const idx = entries.findIndex(([jid]) => norm(jid) === norm(senderJid));
      if (idx >= 0) rankLine = `#${idx + 1} من ${entries.length}`;
    }

    /* ── حساب التفاعل (درجة من ١٠٠) ── */
    const share = groupMsgs > 0 ? myMsgs / groupMsgs : 0;
    const score = Math.max(0, Math.min(100, Math.round(share * 240 + Math.min(myMsgs, 60) / 3)));
    const level = score >= 80 ? '🔥 متفاعل أسطوري' : score >= 55 ? '⚡ متفاعل قوي' : score >= 30 ? '✨ متفاعل' : score >= 10 ? '🌱 نشِط' : '💤 هادئ';
    const filled = Math.round(score / 10);

    /* ── الصورة الشخصية ── */
    let pic = '';
    try { pic = (await c.sock.profilePictureUrl(senderJid || chat, 'image')) || ''; } catch { pic = ''; }

    const joined = mine?.id ? '' : '';
    const lines = [
      '╔═══════「 *𝕀𝔻 • 𝔹𝕐 𝕋𝕆𝕁𝔼ℝ* 」═══════╗',
      '',
      `╭─「 👤 *الهوية* 」`,
      `│ 🏷️ الاسم: *${name}*`,
      `│ 📱 الرقم الفعلي: *${phone ? `+${phone}` : 'غير متاح'}*`,
      `│ 🆔 المعرف: \`${norm(senderJid) || norm(selfJid) || '—'}\``,
      `│ 🖼️ الصورة: ${pic ? '✅ متاحة (أُرسلت أعلاه)' : '🚫 لا توجد صورة'} `,
      joined,
      `╰${LINE}`,
      '',
      `╭─「 📊 *التفاعل* 」`,
      `│ ✉️ رسائلك: *${myMsgs}*`,
      `│ 💬 رسائل المجموعة: *${groupMsgs}*`,
      `│ 🌐 إجمالي رسائل الرقم: *${totalMsgs}*`,
      `│ 🏆 رتبتك في التفاعل: *${rankLine}*`,
      `│ ⚡ درجة تفاعلك: *${score}/100* — ${level}`,
      `│ ${bar(filled)}${bar(10 - filled, '▱')}`,
      `╰${LINE}`,
      '',
      `╭─「 👥 *المجموعة* 」`,
      `│ 📛 الاسم: *${meta?.subject || (isGroup ? 'مجموعة' : 'محادثة خاصة')}*`,
      `│ 👥 عدد الأعضاء: *${isGroup ? memberCount : '—'}*`,
      `│ 🎖️ رتبتك: *${role}*\n`.replace('\n', ''),
      `│ 🔖 دورك: *${roleShort}*`,
      `╰${LINE}`,
      '',
      `╭─「 ⚙️ *الحساب* 」`,
      `│ 🟢 حالة الاتصال: *${s.status === 'connected' ? 'متصل الآن' : (s.status || 'غير معروف')}*`,
      `│ 🛰️ السيرفر: *${s.nodeId || 'master'}*`,
      `│ 🕒 وقت البطاقة: *${new Date().toLocaleString('ar-EG')}*`,
      `╰${LINE}`,
      '',
      '╚══════ 👑 ══════╝',
    ].filter((x) => x !== null && x !== undefined && x !== '');

    const caption = lines.join('\n');

    // إرسال الصورة كبطاقة هوية إن وُجدت، وإلا نص فخم
    if (pic) {
      try {
        await c.sock.sendMessage(chat, { image: { url: pic }, caption }, { quoted: c.message });
        return null;
      } catch { /* نسقط إلى النص */ }
    }
    return c.reply(caption);
  },
});

/* ═══════════════ ٣) .الرابط — رابط دعوة المجموعة ═══════════════ */
reg({
  name: 'الرابط',
  alias: ['رابط', 'grouplink', 'link'],
  cat: 'المجموعات',
  desc: 'رابط دعوة المجموعة — يعمل فقط إذا كان الرقم المربوط مشرفاً أو مالكاً',
  usage: '.الرابط',
  group: true,
  run: async (c) => {
    const chat = c.chat;
    if (!String(chat || '').endsWith('@g.us')) {
      return c.reply('👥 هذا الأمر يعمل داخل المجموعات فقط.');
    }

    /* ١) التحقق من أن الرقم المربوط مشرف/مالك
       إصلاح: مطابقة الهوية كانت تفشل عندما يكون معرّف الرقم في المجموعة صيغة LID
       بينما sock.user.id بصيغة PN (أو العكس)، فيُحسب الرقم «ليس مشرفاً» وهو مشرف.
       الآن نطابق: PN ↔ LID ↔ phoneNumber عبر عدة حقول + خريطة LID محلياً. */
    let meta = null;
    try { meta = await c.sock.groupMetadata(chat); }
    catch (e) {
      return c.reply(`⚠️ تعذّر قراءة بيانات المجموعة؛ تأكد أن الرقم ما زال عضواً فيها.\n❌ ${String(e?.message || e).slice(0, 140)}`);
    }

    const norm = (j = '') => String(j || '').split('@')[0].split(':')[0];
    const selfId = c.sock?.user?.id || '';
    const selfLid = c.sock?.user?.lid || '';
    const selfPhone = String(c.session?.phone || norm(selfId) || '');
    const participants = Array.isArray(meta.participants) ? meta.participants : [];

    /** كل أشكال هوية المشارك */
    const idsOf = (p) => [
      p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.participant,
      p?.id ? `${norm(p.id)}@s.whatsapp.net` : '',
    ].map(norm).filter(Boolean);

    const selfSet = new Set([norm(selfId), norm(selfLid), norm(selfPhone)].filter(Boolean));
    /* خرائط LID من رسائل المجموعة (إن توفّرت في مخزن الجلسة) */
    try {
      const map = c.sock?.signalRepository?.lidMapping;
      const pnForLid = await map?.getPNForLID?.(selfId);
      if (pnForLid) selfSet.add(norm(pnForLid));
    } catch { /* لا يوجد تحويل */ }

    let me = participants.find((p) => idsOf(p).some((x) => selfSet.has(x)));
    /* احتياطي أخير: الذي يطابق رقم الرقم المربوط */
    if (!me && selfPhone) me = participants.find((p) => idsOf(p).some((x) => x.endsWith(selfPhone)));
    /* احتياطي أخير ٢: عبر areJidsSameUser من Baileys */
    if (!me && selfId) {
      try {
        const wa = await c.manager?.transport?.();
        if (wa?.areJidsSameUser) {
          me = participants.find((p) => {
            try { return wa.areJidsSameUser(p.id, selfId); } catch { return false; }
          });
        }
      } catch { /* تجاهل */ }
    }

    const isAdmin = me?.admin === 'admin' || me?.admin === 'superadmin';

    /* ٢) محاولة جلب الرابط فعلياً — النتيجة الحقيقية أهم من قراءة الحقل */
    let code = '';
    let fetchError = '';
    try { code = await c.sock.groupInviteCode(chat); }
    catch (e) { fetchError = String(e?.message || e).slice(0, 160); }

    /* إن نجح جلب الرابط فالرقم مشرف فعلاً حتى لو فشلت قراءة الحقل */
    if (!code && !isAdmin) {
      return c.reply(
        `🚫 *لا أستطيع إرسال رابط المجموعة*\n${LINE}\n` +
        `الرقم المربوط *ليس مشرفاً* في هذه المجموعة حسب بيانات واتساب.\n` +
        `👑 اجعل الرقم مشرفاً ثم أعد المحاولة — واتساب يمنع جلب الرابط بدون صلاحية إشراف.\n\n` +
        `🆔 معرّف الرقم المربوط: \`${norm(selfId) || '—'}\`\n` +
        `👥 عدد المشاركين: *${participants.length}*`
      );
    }

    if (!code) {
      return c.reply(
        `⚠️ *تعذّر جلب رابط الدعوة*\n${LINE}\n` +
        `❌ السبب: ${fetchError || 'لم تُرجع واتساب رابطاً'}\n` +
        `💡 تأكد أن إعداد «من يمكنه الانضمام عبر الرابط» غير مغلق، وأن الرقم مشرف.`
      );
    }

    const link = `https://chat.whatsapp.com/${code}`;
    const role = me?.admin === 'superadmin' ? '👑 مالك' : isAdmin ? '🛡️ مشرف' : '👤 عضو';
    return c.reply(
      `╭─「 🔗 *رابط المجموعة* 」\n` +
      `│ 📛 الاسم: *${meta.subject || 'المجموعة'}*\n` +
      `│ 👥 الأعضاء: *${(meta.participants || []).length}*\n` +
      `│ 🎖️ صلاحيتي: *${role}*\n` +
      `├${LINE}\n` +
      `│ ${link}\n` +
      `╰─ انسخ الرابط وشاركه 🤝`
    );
  },
});

export default { shortenUrl };
