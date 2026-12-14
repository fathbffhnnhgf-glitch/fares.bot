// Live per-number WhatsApp settings; values are shared with Telegram/Web.
import * as db from './db_store.js';
import { config } from './config.js';
import { f, applyFeature } from './wa_features.js';
import { ownMessage, normalizeDigits, selfJid, getFlow, clearFlow } from './wa_status-center.js';
import { unwrap, textOf } from './wa_media.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { randomBytes } from 'node:crypto';
import { parseCommand } from './wa_command-parser.js';
import { resolve } from './wa_commands_registry.js';

export const SETTINGS_TTL = 30 * 24 * 60 * 60 * 1000; // ★ ٣٠ يوماً
const SIGN = '\n\n*ــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــ*\n> *بوت مدفوع احترافي*';
const status = (on) => on ? '🟢 ON' : '🔴 OFF';
export function preferences(rec) { return rec.ntechSettings || {}; }
function mutable(rec) { return rec.ntechSettings ||= {}; }
export function globalOwnerJid() {
  const configured = String(process.env.OWNER_WA_NUMBER || '').replace(/\D/g, '');
  if (/^[1-9]\d{7,14}$/.test(configured)) return `${configured}@s.whatsapp.net`;
  return null;
}
export function destinationJid(rt, kind, chat) {
  const s = preferences(rt.rec);
  const destination = s[`${kind}Destination`] || (kind === 'anti' && !f(rt.rec, 'antidelete_forward_self', true) ? 'chat' : 'self');
  if (destination === 'chat') return chat;
  if (destination === 'owner') {
    const owner = globalOwnerJid();
    if (!owner) throw new Error('رقم المالك العام غير مضبوط. أضف OWNER_WA_NUMBER في إعدادات السيرفر');
    return owner;
  }
  if (destination === 'custom') {
    const phone = s[`${kind}Phone`];
    if (!/^[1-9]\d{7,14}$/.test(String(phone || ''))) throw new Error('عيّن الرقم المخصص أولاً');
    return `${phone}@s.whatsapp.net`;
  }
  return selfJid(rt);
}
function destinationLabel(rec, kind) {
  const s = preferences(rec);
  const dest = s[`${kind}Destination`] || (kind === 'anti' && !f(rec, 'antidelete_forward_self', true) ? 'chat' : 'self');
  return ({ chat: 'نفس الدردشة 💬', self: 'خاصي (محادثتي) 👤', owner: 'المالك العام 👑', custom: `رقم مخصص ☎️ ${s[`${kind}Phone`] ? '+' + s[`${kind}Phone`] : '(غير معين)'}` })[dest] || 'خاصي (محادثتي) 👤';
}
export function renderSettings(rec, chat) {
  const s = preferences(rec), P = rec.prefix || config.prefix || '.';
  const priv = f(rec, 'antidelete_private', true), group = f(rec, 'antidelete_groups', true);
  const scope = priv && group ? 'الكل 🌐' : priv ? 'الخاص 📥' : group ? 'القروبات 👥' : 'لا شيء';
  const override = s.disappearChats?.[chat];
  return `彡★ *إعدادات نظام N-TECH* ★彡\n╔═══❈═══════៚\n☬ 🤖 *رقم البوت* ⌁ +${rec.phone || String(rec.jid || '').split('@')[0]}\n☬ 🔣 *البادئة* ⌁ [ ${P} ]\n╚═══❈══════៚\n\n` +
    `◇ 1. *مانع الحذف* ⌁ [ ${status(f(rec, 'antidelete_messages', false))} ]\n   ├─ 1.1 تفعيل ✅\n   └─ 1.2 إلغاء ❌\n\n` +
    `◇ 2. *نطاق مانع الحذف* ⌁ [ ${scope} ]\n   ├─ 2.1 الخاص 📥\n   ├─ 2.2 القروبات 👥\n   └─ 2.3 الكل 🌐\n\n` +
    `◇ 3. *إرسال المحذوف إلى* ⌁ [ ${destinationLabel(rec, 'anti')} ]\n   ├─ 3.1 نفس الدردشة 💬\n   ├─ 3.2 خاصي (محادثتي) 👤\n   ├─ 3.3 المالك العام 👑\n   ├─ 3.4 رقم مخصص ☎️\n   └─ 3.5 تعيين الرقم ✏️\n\n` +
    `◇ 4. *حفظ العرض مرة واحدة* ⌁ [ ${status(f(rec, 'viewonce_reveal', false))} ]\n   ├─ 4.1 تفعيل ✅\n   └─ 4.2 إلغاء ❌\n\n` +
    `◇ 5. *إرسال العرض مرة واحدة إلى* ⌁ [ ${destinationLabel(rec, 'view')} ]\n   ├─ 5.1 نفس الدردشة 💬\n   ├─ 5.2 خاصي (محادثتي) 👤\n   ├─ 5.3 المالك العام 👑\n   ├─ 5.4 رقم مخصص ☎️\n   └─ 5.5 تعيين الرقم ✏️\n\n` +
    `◇ 6. *منع المكالمات* ⌁ [ ${status(f(rec, 'calls_reject', false))} ]\n   ├─ 6.1 تفعيل ✅\n   └─ 6.2 إلغاء ❌\n\n` +
    `◇ 7. *تغيير البادئة* ⌁ [ ${P} ]\n   └─ 7.1 تغيير البادئة 🔣\n\n` +
    `◇ 8. *اختفاء رسائلي بعد القراءة (للكل)* ⌁ [ ${status(!!rec.deleteAfterRead)} ]\n   ├─ 8.1 تفعيل للكل ✅\n   ├─ 8.2 إلغاء للكل ❌\n   ├─ 8.3 المدة بعد القراءة ⌁ [ ${s.readDelaySeconds ?? 5}ث ] ⏱️\n   ├─ 8.4 الاحتياطي لو ما انقرأت ⌁ [ ${s.fallbackSeconds ?? 60}ث ] ⏳\n   ├─ 8.5 تفعيل لهذه الدردشة فقط 💬 ⌁ [ ${status(override ?? !!rec.deleteAfterRead)} ]\n   ├─ 8.6 إلغاء لهذه الدردشة فقط ⛔\n   ├─ 8.7 إرجاع هذه الدردشة لإعداد الكل 🔄\n   ├─ 8.8 وضع المؤقت الصامت ⏳ ⌁ غير مدعوم بهذه المكتبة\n   └─ 8.9 وضع الحذف للجميع 🗑️ ⌁ ✔️\n\n` +
    '*قم بالرد بالرقم (مثال: 1.1، 3.2) لتغيير الإعدادات فورًا!*\n' +
    '0 أو .الغاء لإغلاق اللوحة. الإعدادات تخص هذا الرقم فقط.\n' +
    'ℹ️ الحفظ يستلزم وصول المحتوى أثناء الاتصال؛ لا يسترجع ملفات لم تصل. الحذف يعتمد على إيصالات القراءة وصلاحيات واتساب.' + SIGN;
}
export const SETTING_ROWS = Object.freeze([
  ['1.1', 'تفعيل مانع الحذف'], ['1.2', 'إلغاء مانع الحذف'],
  ['2.1', 'مراقبة الخاص'], ['2.2', 'مراقبة القروبات'], ['2.3', 'مراقبة الكل'],
  ['3.1', 'المحذوف: نفس الدردشة'], ['3.2', 'المحذوف: محادثتي'], ['3.3', 'المحذوف: المالك العام'], ['3.4', 'المحذوف: رقم مخصص'], ['3.5', 'تعيين رقم المحذوف'],
  ['4.1', 'تفعيل حفظ العرض مرة'], ['4.2', 'إلغاء حفظ العرض مرة'],
  ['5.1', 'العرض مرة: نفس الدردشة'], ['5.2', 'العرض مرة: محادثتي'], ['5.3', 'العرض مرة: المالك العام'], ['5.4', 'العرض مرة: رقم مخصص'], ['5.5', 'تعيين رقم العرض مرة'],
  ['6.1', 'منع المكالمات'], ['6.2', 'السماح بالمكالمات'], ['7.1', 'تغيير البادئة'],
  ['8.1', 'اختفاء رسائلي للكل'], ['8.2', 'إيقاف الاختفاء للكل'], ['8.3', 'المدة بعد القراءة'], ['8.4', 'مدة الاحتياطي'],
  ['8.5', 'الاختفاء لهذه الدردشة'], ['8.6', 'إيقافه لهذه الدردشة'], ['8.7', 'إعداد الكل لهذه الدردشة'], ['8.8', 'حدود المؤقت الصامت'], ['8.9', 'الحذف للجميع'],
]);
function state(rt, chat, extra = {}) {
  rt.settingsFlows ||= new Map();
  for (const [key, value] of rt.settingsFlows) if (Date.now() - value.at > SETTINGS_TTL) rt.settingsFlows.delete(key);
  const flow = { at: Date.now(), token: randomBytes(6).toString('hex'), ...extra };
  rt.settingsFlows.set(chat, flow);
  while (rt.settingsFlows.size > 100) rt.settingsFlows.delete(rt.settingsFlows.keys().next().value);
  return flow;
}
export function clearSettings(rt, chat) { rt.settingsFlows?.delete(chat); }
export async function openSettings(rt, chat) {
  clearFlow(rt, chat);
  rt.referenceFlows?.delete(chat);
  const flow = state(rt, chat);
  await rt.sock.sendMessage(chat, { text: renderSettings(rt.rec, chat) });
  await sendListMenu(rt.sock, chat, {
    title: '⚙️ إعدادات N-TECH', body: 'اختيارات حية لرقمك المربوط. يمكنك أيضاً الرد بالأرقام المذكورة في اللوحة.',
    footer: 'بوت مدفوع احترافي', buttonText: 'فتح الإعدادات',
    rows: SETTING_ROWS.map(([id, title]) => ({ id: `ntset_${flow.token}_${id}`, title: `${id} ${title}`, description: title })),
  });
}
export function disappearEnabled(rec, chat) {
  const override = preferences(rec).disappearChats?.[chat];
  return typeof override === 'boolean' ? override : !!rec.deleteAfterRead;
}
export function clearReadEntries(rt, chat) {
  for (const [id, e] of rt.readDeleteKeys || []) {
    if (chat && e.key.remoteJid !== chat) continue;
    clearTimeout(e.fallbackTimer); clearTimeout(e.readTimer);
    rt.readDeleteKeys.delete(id);
  }
}
async function saveSettings() {
  try { await db.flush({ strict: true }); }
  catch { throw new Error('تعذر حفظ الإعداد على القرص. قد يكون التغيير طُبق في الجلسة الحالية فقط؛ تحقق من مساحة القرص وصلاحيات DATA_DIR قبل إعادة التشغيل'); }
}
async function askInput(rt, chat, field, prompt) {
  state(rt, chat, { input: field });
  return rt.sock.sendMessage(chat, { text: `${prompt}\nللإلغاء: .الغاء — المهلة 10 دقائق.` });
}
export async function applySetting(rt, chat, choice) {
  const rec = rt.rec, s = mutable(rec);
  const feature = (key, value) => applyFeature(rec, key, value, rt);
  if (choice === '1.1' || choice === '1.2') await feature('antidelete_messages', choice === '1.1');
  else if (/^2\.[123]$/.test(choice)) {
    await feature('antidelete_private', choice !== '2.2');
    await feature('antidelete_groups', choice !== '2.1');
  } else if (/^[35]\.[1-5]$/.test(choice)) {
    const kind = choice.startsWith('3.') ? 'anti' : 'view', opt = Number(choice.at(-1));
    if (opt === 5) return askInput(rt, chat, `${kind}Phone`, 'أرسل رقم الوجهة بمفتاح الدولة، مثال: +967713913645');
    if (opt === 3 && !globalOwnerJid()) throw new Error('رقم المالك العام غير مضبوط. أضف OWNER_WA_NUMBER إلى .env ثم أعد التشغيل');
    if (opt === 4 && !s[`${kind}Phone`]) throw new Error('عيّن الرقم أولاً من ' + (kind === 'anti' ? '3.5' : '5.5'));
    s[`${kind}Destination`] = ['chat', 'self', 'owner', 'custom'][opt - 1];
    if (kind === 'anti') await feature('antidelete_forward_self', opt === 2);
  } else if (choice === '4.1' || choice === '4.2') await feature('viewonce_reveal', choice === '4.1');
  else if (choice === '6.1' || choice === '6.2') await feature('calls_reject', choice === '6.1');
  else if (choice === '7.1') return askInput(rt, chat, 'prefix', 'أرسل رمز البادئة الجديد: من 1 إلى 3 رموز، دون حروف أو أرقام أو مسافات');
  else if (choice === '8.1' || choice === '8.2') {
    rec.deleteAfterRead = choice === '8.1'; s.readDelaySeconds ??= 5; s.fallbackSeconds ??= 60;
    if (!rec.deleteAfterRead) clearReadEntries(rt);
  } else if (choice === '8.3') return askInput(rt, chat, 'readDelaySeconds', 'أرسل المدة بعد القراءة بالثواني: من 0 إلى 86400');
  else if (choice === '8.4') return askInput(rt, chat, 'fallbackSeconds', 'أرسل مدة الحذف الاحتياطية بالثواني: من 0 إلى 86400 (0 لإيقاف الاحتياطي)');
  else if (['8.5', '8.6', '8.7'].includes(choice)) {
    s.disappearChats ||= {};
    if (choice === '8.7') delete s.disappearChats[chat];
    else s.disappearChats[chat] = choice === '8.5';
    s.readDelaySeconds ??= 5; s.fallbackSeconds ??= 60;
    clearReadEntries(rt, chat);
  } else if (choice === '8.8') {
    return rt.sock.sendMessage(chat, { text: 'ℹ️ المكتبة لا تدعم مؤقتاً صامتاً لمدة 5 ثوانٍ لرسالة نصية منفردة. المتاح: الحذف للجميع بعد إيصال القراءة أو انتهاء مدة الاحتياطي. لم يُفعّل وضع وهمي ولم تُغيّر مؤقتات محادثاتك.' });
  } else if (choice === '8.9') s.disappearMode = 'delete';
  else throw new Error('اختيار غير صحيح. استخدم أرقام أحدث لوحة');
  rec.dirty = true;
  await saveSettings();
  await rt.sock.sendMessage(chat, { text: '✅ حُفظ الإعداد على رقمك المربوط.' });
  return openSettings(rt, chat);
}
export async function handleSettingsFlow(rt, msg) {
  const chat = msg.key?.remoteJid;
  if (!chat || !ownMessage(rt, msg) || db.get().users[rt.rec.owner]?.banned) return false;
  const inner = unwrap(msg.message), picked = selectedRowId(inner);
  const flow = rt.settingsFlows?.get(chat);
  const text = normalizeDigits(textOf(inner)).trim().replace(/[٫،]/g, '.');
  const tell = (value) => rt.sock.sendMessage(chat, { text: value });
  if (!flow || Date.now() - flow.at > SETTINGS_TTL) {
    clearSettings(rt, chat);
    if (picked?.startsWith('ntset_')) { await tell('استخدم أحدث لوحة: .الاعدادات'); return true; }
    return false;
  }
  if (getFlow(rt, chat)) { clearSettings(rt, chat); return false; }
  if ((text === '0' && !flow.input) || /^[.!/#](?:الغاء|إلغاء|cancel)$/iu.test(text)) { clearSettings(rt, chat); await tell('✅ أُغلقت الإعدادات'); return true; }
  const P = rt.rec.prefix || config.prefix || '.';
  const nextCommand = !picked && parseCommand(text, P);
  if (flow.input && nextCommand && resolve(nextCommand.name)) { clearSettings(rt, chat); return false; }
  // A prefix such as ! or . must be accepted as an input, not mistaken for a new command.
  if (!flow.input && !picked && [P, '.', '!', '#', '/', '..'].some((p) => text.startsWith(p))) { clearSettings(rt, chat); return false; }
  const access = rt.rec.commandAccess?.['الاعدادات'];
  if ((rt.rec.disabledCmds || []).includes('الاعدادات') || access === 'blocked') {
    clearSettings(rt, chat); await tell('⛔ لوحة الإعدادات موقوفة. أعد تفعيلها من التليجرام/الموقع'); return true;
  }
  if (rt.rec.paused) { clearSettings(rt, chat); await tell('⏸️ الأوامر موقوفة. أرسل .تشغيل أولاً'); return true; }
  try {
    if (picked) {
      const match = /^ntset_([a-f0-9]+)_([1-8]\.[1-9])$/.exec(picked);
      if (!match || match[1] !== flow.token || flow.input) throw new Error('زر من لوحة قديمة؛ افتح .الاعدادات مجدداً');
      await applySetting(rt, chat, match[2]); return true;
    }
    if (flow.input) {
      const field = flow.input, s = mutable(rt.rec);
      if (field.endsWith('Phone')) {
        const phone = text.replace(/[+\s()-]/g, '');
        if (!/^[1-9]\d{7,14}$/.test(phone)) throw new Error('أرسل رقم هاتف صحيحاً بمفتاح الدولة، من 8 إلى 15 رقماً');
        s[field] = phone;
      } else if (field === 'prefix') {
        if (!text || [...text].length > 3 || /[\p{L}\p{N}\s]/u.test(text)) throw new Error('البادئة من 1 إلى 3 رموز فقط، مثال ! أو .');
        rt.rec.prefix = text;
      } else {
        if (!/^\d+$/.test(text) || Number(text) > 86400) throw new Error('أرسل عدداً صحيحاً من 0 إلى 86400');
        s[field] = Number(text);
      }
      await saveSettings(); await tell('✅ حُفظت القيمة'); await openSettings(rt, chat); return true;
    }
    if (!/^\d+\.\d+$/.test(text)) { clearSettings(rt, chat); return false; }
    await applySetting(rt, chat, text); return true;
  } catch (e) { await tell(`⚠️ ${String(e.message).slice(0, 350)}`); return true; }
}
