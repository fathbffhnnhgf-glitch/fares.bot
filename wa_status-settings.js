import { randomBytes } from 'node:crypto';
import * as db from './db_store.js';
import { f } from './wa_features.js';
import { parseEmojiList } from './utils_emojis.js';
import { unwrap, textOf, mediaNode } from './wa_media.js';
import { ownMessage, normalizeDigits, FLOW_TTL } from './wa_status-center.js';
import { parseCommand } from './wa_command-parser.js';
import { selectedRowId, sendListMenu } from './wa_menu-engine.js';

function strictEmojis(value) {
  const list = [...new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(String(value || ''))].map((x) => x.segment).filter((x) => !/^[\s,،;؛|]+$/u.test(x));
  if (!list.length || list.some((x) => !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(x))) throw new Error('أرسل إيموجيات فقط، دون حروف أو أرقام عادية');
  const unique = [...new Set(list)];
  if (unique.length > 10) throw new Error('الحد الأقصى 10 إيموجيات');
  return unique;
}
const RANDOM = ['❤️', '🔥', '😍', '🎉', '👏', '💯', '🌹', '🤍'];
export const statusSystemEnabled = (rec) => f(rec, 'status_system_enabled', true);
export function statusSettings(rec) {
  return { enabled: statusSystemEnabled(rec), view: f(rec, 'status_auto_view', true), react: f(rec, 'status_auto_react', true),
    mode: rec.statusReactionMode || rec.emojiMode || 'joined', text: rec.statusReactionText || 'الحمدلله', emojis: parseEmojiList(rec.emoji, ['❤️']) };
}
export function statusMenuText(rec) {
  const s = statusSettings(rec);
  const mode = { text: '📝 نص مخصص', rotate: '🎲 عشوائي', single: '📌 إيموجي واحد', joined: '🎭 عدة إيموجيات' }[s.mode] || '🎭 عدة إيموجيات';
  const current = s.mode === 'text' ? `"${s.text}"` : s.emojis.join('');
  return `‏╮━━━ *📲 إعدادات الـحـالات 📲*━━━╭\n\n*‏⚙️ النظام:* ${s.enabled ? 'يعمل✅' : 'متوقف⛔'}\n*‏👁️ مشاهدة الحالات:* ${s.view ? 'مفعّلة✅' : 'متوقفة⛔'}\n*‏😍 التفاعل على الحالات:* ${s.react ? 'مفعّل✅' : 'متوقف⛔'}\n*‏🎭 نمط التفاعل:* ${mode}\n*‏✨ التفاعل الحالي:* ${current}\n\n‏_النص يُرسل كتفاعل (بدون رسالة)، وطريقة ظهوره تعتمد على نسخة واتساب عند صاحب الحالة._\n\n*‏🔢 للتحكم رد برقم:*\n‏1 ⚙️ تشغيل/إيقاف النظام\n‏2 👁️ تشغيل/إيقاف المشاهدة\n‏3 😍 تشغيل/إيقاف التفاعل\n‏4 🎲 تفاعل عشوائي\n‏5 📌 إيموجي واحد\n‏6 🎭 عدة إيموجيات\n‏7 📝 نص مخصص\n\n*‏📌 الأوامر:*\n‏   \`!حالات تشغيل\` / \`إيقاف\`\n‏   \`!حالات مشاهدة تشغيل\` / \`إيقاف\`\n‏   \`!حالات تفاعل تشغيل\` / \`إيقاف\`\n‏   \`!حالات عشوائي\`\n‏   \`!حالات ايموجي 🔥\`\n‏   \`!حالات ايموجيات 🔥❤️😍\`\n‏   \`!حالات اضف 🎉\` / \`احذف 🎉\`\n‏   \`!حالات نص كلمتي\`\n\n‏╯━━━━━━━━━━━━━━━━━╰\n\n‏_للتحكم من القائمة، رد برقم الخيار على رسالة القائمة._\n\n*ــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــ*\n> *بوت مدفوع احترافي*`;
}
function setFlag(rec, key, value) {
  rec.features ||= {}; rec.features[key] = value;
  if (key === 'status_auto_view') rec.autoView = value;
  if (key === 'status_auto_react') rec.autoReact = value;
}
function onOff(text) {
  if (['تشغيل', 'تفعيل', 'on'].includes(text)) return true;
  if (['ايقاف', 'إيقاف', 'تعطيل', 'off'].includes(text)) return false;
  throw new Error('استخدم تشغيل أو إيقاف');
}
export function applyStatusArgs(rec, args) {
  const [action, ...rest] = args; const value = rest.join(' ').trim();
  if (!action) return;
  if (['تشغيل', 'تفعيل', 'ايقاف', 'إيقاف', 'تعطيل', 'on', 'off'].includes(action)) setFlag(rec, 'status_system_enabled', onOff(action));
  else if (['مشاهدة', 'مشاهده', 'تفاعل'].includes(action)) setFlag(rec, action === 'تفاعل' ? 'status_auto_react' : 'status_auto_view', onOff(value));
  else if (action === 'عشوائي') { rec.statusReactionMode = rec.emojiMode = 'rotate'; rec.emoji = RANDOM.join(''); }
  else if (action === 'نص') {
    if (!value || value.length > 200) throw new Error('أرسل نص التفاعل من 1 إلى 200 حرف');
    rec.statusReactionText = value; rec.statusReactionMode = 'text';
    // لا نحول النص إلى رسالة خاصة أو رد نصي مقتبس.
  } else if (['ايموجي', 'إيموجي', 'ايموجيات', 'إيموجيات', 'اضف', 'أضف', 'احذف'].includes(action)) {
    const list = strictEmojis(value);
    if (!list.length) throw new Error('أرسل إيموجي صالحاً بعد الأمر');
    const old = parseEmojiList(rec.emoji, ['❤️']);
    let next = list;
    if (['اضف', 'أضف'].includes(action)) next = [...new Set([...old, ...list])];
    if (action === 'احذف') next = old.filter((e) => !list.includes(e));
    if (!next.length || next.length > 10) throw new Error('يجب أن تضم القائمة من 1 إلى 10 إيموجيات');
    const mode = ['ايموجي', 'إيموجي'].includes(action) ? 'single' : 'joined';
    if (mode === 'single' && list.length !== 1) throw new Error('هذا الخيار يحتاج إيموجياً واحداً؛ لعدة إيموجيات استخدم ايموجيات');
    rec.emoji = next.join(''); rec.statusReactionMode = rec.emojiMode = mode;
  } else throw new Error('خيار غير معروف؛ أرسل .حالات لعرض القائمة');
}
function blocked(rt) { return rt.rec.paused || (rt.rec.disabledCmds || []).includes('الحالات') || rt.rec.commandAccess?.الحالات === 'blocked'; }
export async function showStatusMenu(rt, chat) {
  rt.ownerFlows?.delete(chat); rt.settingsFlows?.delete(chat); rt.referenceFlows?.delete(chat);
  rt.statusSettingsFlows ||= new Map();
  for (const [key, value] of rt.statusSettingsFlows) if (Date.now() - value.at > FLOW_TTL) rt.statusSettingsFlows.delete(key);
  const flow = { at: Date.now(), token: randomBytes(6).toString('hex'), input: null };
  const sent = await rt.sock.sendMessage(chat, { text: statusMenuText(rt.rec) });
  flow.menuId = sent?.key?.id;
  rt.statusSettingsFlows.set(chat, flow);
  while (rt.statusSettingsFlows.size > 100) rt.statusSettingsFlows.delete(rt.statusSettingsFlows.keys().next().value);
  await sendListMenu(rt.sock, chat, { title: '📲 إعدادات الحالات', body: 'اختر من القائمة أو رد برقم على رسالة الإعدادات', footer: 'بوت مدفوع احترافي', buttonText: 'إعدادات الحالات', rows: ['⚙️ تشغيل/إيقاف النظام', '👁️ تشغيل/إيقاف المشاهدة', '😍 تشغيل/إيقاف التفاعل', '🎲 تفاعل عشوائي', '📌 إيموجي واحد', '🎭 عدة إيموجيات', '📝 نص مخصص'].map((title, i) => ({ title, id: `statuscfg_${flow.token}_${i + 1}` })) });
}
export async function statusCommand(c) {
  const rt = c.manager.get(c.session.id);
  if (!rt || rt.stopped) throw new Error('الجلسة غير متصلة');
  applyStatusArgs(c.session, c.args);
  if (c.args.length) await db.flush({ strict: true });
  return showStatusMenu(rt, c.chat);
}
export async function handleStatusSettingsFlow(rt, msg) {
  if (!ownMessage(rt, msg) || db.get().users[rt.rec.owner]?.banned) return false;
  const chat = msg.key.remoteJid, flow = rt.statusSettingsFlows?.get(chat);
  const inner = unwrap(msg.message), id = selectedRowId(inner);
  const text = normalizeDigits(textOf(inner)).trim();
  if (!flow || Date.now() - flow.at > FLOW_TTL) {
    rt.statusSettingsFlows?.delete(chat);
    if (id?.startsWith('statuscfg_')) { await rt.sock.sendMessage(chat, { text: 'انتهت القائمة؛ أرسل .حالات مجدداً' }); return true; }
    return false;
  }
  if (parseCommand(text, rt.rec.prefix || '.')) { rt.statusSettingsFlows.delete(chat); return false; }
  const quote = inner.extendedTextMessage?.contextInfo?.stanzaId;
  if (!id && !flow.input && (!quote || quote !== flow.menuId)) return false;
  if (id && !id.startsWith('statuscfg_')) return false;
  try {
    if (blocked(rt)) throw new Error('أمر الحالات موقوف من إعدادات الرقم');
    if (flow.input) {
      if (id || mediaNode(inner)) throw new Error('أرسل نصاً أو إيموجياً وفق الخيار');
      applyStatusArgs(rt.rec, [flow.input, textOf(inner).trim()]);
    } else {
      const match = id && /^statuscfg_([a-f0-9]+)_([1-7])$/.exec(id);
      if (id && (!match || match[1] !== flow.token)) throw new Error('قائمة قديمة؛ استخدم أحدث قائمة');
      const n = match ? Number(match[2]) : Number(text);
      const s = statusSettings(rt.rec);
      if (n === 1) setFlag(rt.rec, 'status_system_enabled', !s.enabled);
      else if (n === 2) setFlag(rt.rec, 'status_auto_view', !s.view);
      else if (n === 3) setFlag(rt.rec, 'status_auto_react', !s.react);
      else if (n === 4) applyStatusArgs(rt.rec, ['عشوائي']);
      else if ([5, 6, 7].includes(n)) {
        flow.input = { 5: 'ايموجي', 6: 'ايموجيات', 7: 'نص' }[n]; flow.at = Date.now();
        await rt.sock.sendMessage(chat, { text: { 5: '📌 أرسل إيموجياً واحداً', 6: '🎭 أرسل من 1 إلى 10 إيموجيات', 7: '📝 أرسل نص التفاعل المخصص (حتى 200 حرف)' }[n] + '\n.الغاء للإلغاء' });
        return true;
      } else throw new Error('اختر رقماً من 1 إلى 7');
    }
    await db.flush({ strict: true }); await showStatusMenu(rt, chat);
  } catch (e) { await rt.sock.sendMessage(chat, { text: `⚠️ ${e.message}` }); }
  return true;
}
