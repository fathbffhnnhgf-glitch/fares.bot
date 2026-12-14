// محرك الحماية الذكي لكل رقم مربوط — كل مفتاح هنا من كتالوج features.js (group: guard/media/antilink/…)
// يُنفَّذ فوراً على الرسائل الواردة قبل أي معالجة أخرى، والتغيير من تليجرام/الموقع يسري لحظياً
// لأنه يقرأ rec.features مباشرة في كل رسالة.
import logger from './utils_logger.js';
import { f } from './wa_features.js';
import { unwrap, mediaNode, textOf, sendToSelf, downloadBuffer, mediaPayload, headerBlock, senderInfo } from './wa_media.js';

export const GUARD_TYPES = ['text', 'image', 'video', 'audio', 'ptt', 'sticker', 'gif', 'document', 'contact', 'location', 'poll'];
export const TYPE_LABELS = {
  text: 'النصوص', image: 'الصور', video: 'الفيديوهات', audio: 'الملفات الصوتية', ptt: 'الرسائل الصوتية',
  sticker: 'الملصقات', gif: 'المتحركة GIF', document: 'الملفات', contact: 'جهات الاتصال', location: 'المواقع', poll: 'الاستفتاءات',
};

const LINK_RE = /(https?:\/\/|www\.)[^\s]+|(?:wa\.me|t\.me|chat\.whatsapp\.com|bit\.ly|tinyurl\.com|snapchat\.com|youtube\.com|youtu\.be)\/\S*/i;

/** نوع الرسالة الفعلي (نص/صورة/فيديو/…) */
export function msgType(inner) {
  const m = unwrap(inner || {});
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return m.videoMessage.gifPlayback ? 'gif' : 'video';
  if (m.ptvMessage) return 'video';
  if (m.audioMessage) return m.audioMessage.ptt ? 'ptt' : 'audio';
  if (m.stickerMessage) return 'sticker';
  if (m.documentMessage) return 'document';
  if (m.contactMessage || m.contactsArrayMessage) return 'contact';
  if (m.locationMessage || m.liveLocationMessage) return 'location';
  if (m.pollCreationMessage || m.pollUpdateMessage) return 'poll';
  return 'text';
}

function strikes(rt, jid) {
  rt.guardStrikes ||= new Map();
  const k = String(jid || '');
  if (!rt.guardStrikes.has(k)) rt.guardStrikes.set(k, { link: 0, priv: 0, flood: 0, at: 0 });
  return rt.guardStrikes.get(k);
}

const digits = (v) => String(v || '').replace(/\D/g, '');

async function tryDelete(rt, msg) {
  try { await rt.sock.sendMessage(msg.key.remoteJid, { delete: msg.key }); return true; }
  catch { return false; }
}

async function react(rt, chat, msg, emoji) {
  try { await rt.sock.sendMessage(chat, { react: { text: String(emoji || '❤️').slice(0, 8), key: msg.key } }); } catch { /* ignore */ }
}

function contextOf(chat = '') {
  if (chat.endsWith('@g.us')) return 'group';
  if (chat.endsWith('@newsletter')) return 'newsletter';
  return 'private';
}

async function warn(rt, chat, text, quoted) {
  try { await rt.sock.sendMessage(chat, { text }, quoted ? { quoted } : {}); } catch { /* ignore */ }
}

/** أحداث المكالمات: رفض تلقائي + تنبيه */
export async function handleCallEvent(manager, rt, call) {
  const s = rt.rec;
  if (!call || call.isOutgoing || !['offer', 'ringing'].includes(String(call.status || 'offer'))) return;
  const who = call.from || '';
  if (f(s, 'calls_reject', false)) {
    try { await rt.sock.rejectCall(call.id, who); } catch { /* ignore */ }
  }
  if (f(s, 'calls_notify', false)) {
    try {
      const info = await senderInfo(rt, { key: { remoteJid: who } });
      await sendToSelf(rt, { text: `📞 *مكالمة فائتة*\n│ من: ${info.name} (+${info.phone || 'غير معروف'})\n│ الوقت: ${new Date().toLocaleString('ar-EG')}` });
    } catch { /* ignore */ }
  }
}

/**
 * يُستدعى من runtime.handleMessage لكل رسالة واردة (غير fromMe).
 * @returns {boolean} true إذا الاستهلكت الرسالة (حُذفت/حُظر المرسل) فلا تُعالج كأمر.
 */
export async function enforceGuards(manager, rt, msg, innerRaw) {
  const s = rt.rec;
  const chat = msg.key.remoteJid || '';
  if (!chat || chat === 'status@broadcast' || msg.key.fromMe) return false;
  if (!f(s, 'guard_enabled', false)) return false;

  const inner = unwrap(innerRaw || msg.message || {});
  const type = msgType(inner);
  const text = String(textOf(inner) || '');
  const ctx = contextOf(chat);
  const sender = msg.key.participant || msg.key.remoteJid || '';

  // استثناء محادثة الرقم نفسه + قائمة الاستثناءات
  if (digits(chat) && digits(chat) === digits(s.phone || '')) return false;
  if (f(s, 'guard_allow_bot_self', true) && sender === chat) return false;
  if ((s.guardAllow || []).map(digits).includes(digits(sender)) && sender !== chat) return false;

  /* ───── قراءة تلقائية حسب السياق ───── */
  const readKey = { private: 'autoread_private', group: 'autoread_group', newsletter: 'autoread_newsletter' }[ctx];
  if (!f(s, 'privacy_ghost_mode', false) && readKey && f(s, readKey, false)) rt.sock.readMessages([msg.key]).catch(() => {});

  /* ───── القنوات (newsletter): تفاعل/حفظ ───── */
  if (ctx === 'newsletter') {
    if (f(s, `autoreact_nl_${type}`, false)) react(rt, chat, msg, s.reactEmojis?.[type] || s.reactEmojis?.default || '❤️');
    if (type === 'text' && f(s, 'newsletter_save_text', false)) {
      await sendToSelf(rt, { text: `📢 *منشور قناة*\n│ القناة: ${chat.split('@')[0]}\n\n${text.slice(0, 3000)}` });
    } else if (type !== 'text' && f(s, 'newsletter_save_media', false)) {
      const buf = await downloadBuffer(rt, msg, 16 * 1024 * 1024);
      if (buf) {
        const node = mediaNode(inner)?.node;
        await sendToSelf(rt, mediaPayload(type, buf, node, `📢 منشور قناة (${TYPE_LABELS[type] || type})`));
      }
    }
    return false;
  }

  const isGroup = ctx === 'group';

  /* ───── الحماية من الروابط ───── */
  if (text && LINK_RE.test(text)) {
    const linkOn = f(s, isGroup ? 'antilink_group' : 'antilink_private', false);
    const ownerMsg = f(s, 'antilink_allow_owner', true) && digits(sender) === digits(s.phone || '');
    if (linkOn && !ownerMsg) {
      const st = strikes(rt, sender);
      st.link++;
      await tryDelete(rt, msg);
      if (f(s, 'antilink_warn', true)) {
        const left = Math.max(0, 3 - st.link);
        await warn(rt, chat, isGroup
          ? `🚫 ممنوع إرسال الروابط هنا @${digits(sender) || 'عضو'}\n│ تحذير ${st.link}/3${left ? `\n│ بعد ٣ روابط سيتم حظرك تلقائياً` : '\n│ ⛔ تم حظرك'}`
          : `🚫 ممنوع إرسال الروابط هنا.\n│ تحذير ${st.link}/3`, msg);
      }
      const blockKey = isGroup ? 'antilink_block_3_group' : 'antilink_block_3_private';
      if (st.link >= 3 && f(s, blockKey, false)) {
        try { await rt.sock.updateBlockStatus(sender.endsWith('@') ? sender : `${digits(sender)}@s.whatsapp.net`, 'block'); } catch { /* ignore */ }
        await warn(rt, chat, `⛔ تم حظر الرقم +${digits(sender)} لإرساله روابط متكررة.`);
        st.link = 0;
      }
      return true;
    }
  }

  /* ───── منع الوسائط حسب النوع والسياق ───── */
  const blockKey = isGroup ? `guard_grp_${type}` : `guard_priv_${type}`;
  if (f(s, blockKey, false)) {
    await tryDelete(rt, msg);
    if (f(s, 'antilink_warn', true)) await warn(rt, chat, `🚫 ممنوع إرسال ${TYPE_LABELS[type] || type} هنا${isGroup ? ` @${digits(sender) || ''}` : ''}.`, msg);
    return true;
  }

  /* ───── الحماية من الرسائل الخاصة ───── */
  if (!isGroup && ctx === 'private') {
    const anyGuard = f(s, 'guard_private_delete', false) || f(s, 'guard_private_warn', false) || f(s, 'guard_private_block_3', false);
    if (anyGuard) {
      const st = strikes(rt, chat);
      st.priv++;
      if (f(s, 'guard_private_delete', false)) await tryDelete(rt, msg);
      if (f(s, 'guard_private_warn', false)) {
        await warn(rt, chat, '🤖 هذا الرقم لا يستقبل الرسائل الخاصة — لن تُقرأ رسالتك.');
      }
      if (st.priv >= 3 && f(s, 'guard_private_block_3', false)) {
        try { await rt.sock.updateBlockStatus(chat, 'block'); } catch { /* ignore */ }
        st.priv = 0;
      }
      return true; // ملاحظة: واتساب لا يسمح بحذف رسالة المرسل من جهازه للجميع؛
      // الحذف يعمل فعلياً في المجموعات عندما يكون الرقم مشرفاً، وفي الخاص يبقى التحذير/الحظر بديلاً عنه.
    }
  }

  /* ───── مضاد التفجير ───── */
  if (f(s, isGroup ? 'antiflood_group' : 'antiflood_private', false)) {
    rt.floodMap ||= new Map();
    const k = `${chat}:${sender}`;
    const now = Date.now();
    const arr = (rt.floodMap.get(k) || []).filter((t) => now - t < 10000);
    arr.push(now);
    rt.floodMap.set(k, arr);
    if (arr.length >= 8) {
      rt.floodMap.set(k, []);
      if (f(s, 'antiflood_delete', true)) await tryDelete(rt, msg);
      if (f(s, 'antiflood_warn', false)) await warn(rt, chat, `⚡ تمهّل قليلاً — رسائل كثيرة جداً.`, msg);
      return true;
    }
  }

  /* ───── فلتر الكلمات الممنوعة ───── */
  const words = Array.isArray(s.badwords) ? s.badwords : [];
  if (words.length && text) {
    const badKey = isGroup ? 'badwords_group' : 'badwords_private';
    if (f(s, badKey, false)) {
      const low = text.toLowerCase();
      if (words.some((w) => w && low.includes(String(w).toLowerCase()))) {
        if (f(s, 'badwords_delete', true)) await tryDelete(rt, msg);
        await warn(rt, chat, `🤬 كلمة ممنوعة هنا${isGroup ? ` @${digits(sender) || ''}` : ''}.`, msg);
        return true;
      }
    }
  }

  /* ───── تفاعل تلقائي على الرسائل بإيموجي مختلفة حسب النوع ───── */
  const reactKey = isGroup ? `autoreact_grp_${type}` : `autoreact_priv_${type}`;
  if (f(s, reactKey, false)) {
    const emoji = s.reactEmojis?.[type] || s.reactEmojis?.default || '❤️';
    react(rt, chat, msg, emoji);
  }

  /* ───── حفظ الرسائل في محادثتي حسب النوع والسياق ───── */
  const saveKey = isGroup ? `save_grp_${type}` : `save_priv_${type}`;
  if (f(s, saveKey, false) && !(s.autoSavePrivate && !isGroup)) {
    try {
      const info = await senderInfo(rt, msg, { pushName: msg.pushName });
      const head = headerBlock({ icon: '📥', title: `حفظ ${TYPE_LABELS[type] || type}`, info: { ...info, when: new Date().toLocaleString('ar-EG') } });
      if (type === 'text') {
        await sendToSelf(rt, { text: `${head}\n\n${text.slice(0, 3000)}` });
      } else {
        const buf = await downloadBuffer(rt, msg, 16 * 1024 * 1024);
        if (buf) await sendToSelf(rt, mediaPayload(type === 'ptt' || type === 'audio' ? 'audio' : type, buf, mediaNode(inner)?.node, head));
      }
    } catch (e) { logger.warn('guards', `save: ${e.message}`); }
  }

  /* ───── تحميل تلقائي لأي رابط مدعوم ───── */
  if (text && f(s, 'dl_enabled', true)) {
    const url = text.match(/https?:\/\/[^\s]+/)?.[0];
    if (url) {
      try {
        const { detectPlatform } = await import('./wa_downloader.js');
        const plat = detectPlatform(url);
        if (plat && f(s, `dl_auto_${plat.id}_${isGroup ? 'grp' : 'priv'}`, false)) {
          const { resolve } = await import('./wa_commands_index.js');
          const def = resolve('تحميل');
          if (def) manager.execCommand(rt, msg, def, [url]).catch(() => {});
        }
      } catch { /* ignore */ }
    }
  }

  return false;
}

export default { enforceGuards, handleCallEvent, msgType, GUARD_TYPES, TYPE_LABELS };
