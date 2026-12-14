// ═══════════════════════════════════════════════════════════════════════════
// support-menu.js — أمر .الدعم: قائمة تفاعلية متكاملة بحقوق المطور
// ───────────────────────────────────────────────────────────────────────────
// • متاح لأي شخص يرسل .الدعم في محادثة الرقم المربوط (خاص)
// • قناة المطور على واتساب · رقم المطور · قناة المطور على تليجرام · بوت الربط
// • قائمة native flow (sendListMenu) مع تراجع نصي مرقّم
// ═══════════════════════════════════════════════════════════════════════════
import { randomBytes } from 'node:crypto';
import * as db from './db_store.js';
import { unwrap, textOf } from './wa_media.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { normalizeDigits } from './wa_status-center.js';
import { parseCommand } from './wa_command-parser.js';

export const DEV_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb8AkYM2v1IuuBl6cy0W';
export const DEV_PHONE = '967773987296';
export const DEV_TG_CHANNEL = 'https://t.me/fz_z_Z';
export const LINK_BOT_URL = 'https://t.me/Faresw_bot';

const FLOW_TTL = 30 * 24 * 60 * 60 * 1000;

export function supportMenuText() {
  return (
    `*╮━━━〔 🆘 قائمة الدعم والدعم الفني 〕━━━╭*\n\n` +
    `أهلاً بك في قسم الدعم الرسمي — اختر مما يلي:\n\n` +
    `*〔 1 〕* 📢 قناة المطور على واتساب\n` +
    `*〔 2 〕* 📱 رقم المطور على واتساب\n` +
    `*〔 3 〕* ✈️ قناة المطور على التليجرام\n` +
    `*〔 4 〕* 🤖 بوت ربط الأرقام الرسمي\n\n` +
    `╯━━━━━━━━━━━━━━━━╰\n` +
    `> أرسل رقم الخيار أو افتح القائمة التفاعلية\n` +
    `> أرسل .الغاء لإغلاق القائمة\n` +
    `> fares omar`
  );
}

export async function openSupportMenu(rt, chat) {
  rt.supportFlows ||= new Map();
  for (const [key, value] of rt.supportFlows) if (Date.now() - value.at > FLOW_TTL) rt.supportFlows.delete(key);
  const flow = { at: Date.now(), token: randomBytes(6).toString('hex') };
  const sent = await rt.sock.sendMessage(chat, { text: supportMenuText() });
  flow.menuId = sent?.key?.id;
  rt.supportFlows.set(chat, flow);
  while (rt.supportFlows.size > 100) rt.supportFlows.delete(rt.supportFlows.keys().next().value);
  await sendListMenu(rt.sock, chat, {
    title: '🆘 الدعم',
    body: 'اختر من القائمة أو أرسل رقم الخيار',
    footer: 'fares omar',
    buttonText: 'الدعم',
    rows: [
      { title: '📢 قناة المطور واتساب', description: 'رابط قناة المطور', id: `support_${flow.token}_1` },
      { title: '📱 رقم المطور', description: `+${DEV_PHONE}`, id: `support_${flow.token}_2` },
      { title: '✈️ قناة المطور تليجرام', description: DEV_TG_CHANNEL, id: `support_${flow.token}_3` },
      { title: '🤖 بوت ربط الأرقام', description: 'البوت الرسمي للربط', id: `support_${flow.token}_4` },
    ],
  });
}

async function deliver(rt, chat, n) {
  if (n === 1) await rt.sock.sendMessage(chat, { text: `📢 *قناة المطور على واتساب*\n\n${DEV_CHANNEL_URL}\n\n>_ تابع القناة لكل الجديد والتحديثات_` });
  else if (n === 2) await rt.sock.sendMessage(chat, { text: `📱 *رقم المطور على واتساب*\n\nwa.me/${DEV_PHONE}\n\n>_(اضغط الرابط للتواصل المباشر)_` });
  else if (n === 3) await rt.sock.sendMessage(chat, { text: `✈️ *قناة المطور على التليجرام*\n\n${DEV_TG_CHANNEL}` });
  else if (n === 4) await rt.sock.sendMessage(chat, { text: `🤖 *بوت ربط الأرقام الرسمي*\n\n${LINK_BOT_URL}\n\n>_ اربط رقمك من البوت الرسمي_` });
}

/** معالجة أزرار/أرقام قائمة الدعم. يعيد true إذا التُقطت الرسالة. */
export async function handleSupportFlow(rt, msg) {
  const chat = msg.key.remoteJid || '';
  if (!chat.endsWith('@s.whatsapp.net') && !chat.endsWith('@lid')) return false;
  if (db.get().users[rt.rec.owner]?.banned) return false;
  const flow = rt.supportFlows?.get(chat);
  const inner = unwrap(msg.message);
  const id = selectedRowId(inner) || '';
  const text = normalizeDigits(textOf(inner)).trim();
  if (!flow) return false;
  const match = /^support_([a-f0-9]+)_([1-4])$/.exec(id);
  // زر قائمة قديمة — تجاهل صامت دون إسقاط المعالجة
  if (id.startsWith('support_') && !match) return true;
  const quoted = inner.extendedTextMessage?.contextInfo?.stanzaId;
  const n = match ? Number(match[2]) : (/^[1-4]$/.test(text) ? Number(text) : 0);
  if (!n) {
    // التقط فقط التفاعل المتعلق بهذه القائمة (رد على رسالة القائمة)
    if (quoted && quoted === flow.menuId) { rt.supportFlows.delete(chat); return true; }
    return false;
  }
  if (match && match[1] !== flow.token) { await rt.sock.sendMessage(chat, { text: 'قائمة قديمة؛ أرسل .الدعم مجدداً' }); return true; }
  if (parseCommand(text, rt.rec.prefix || '.')) { rt.supportFlows.delete(chat); return false; }
  rt.supportFlows.delete(chat);
  try { await deliver(rt, chat, n); } catch { /* معزول */ }
  return true;
}

export default { openSupportMenu, handleSupportFlow, supportMenuText, DEV_CHANNEL_URL, DEV_PHONE, DEV_TG_CHANNEL, LINK_BOT_URL };
