// Registry-backed guide. Never invent command counts or working features.
import { randomBytes } from 'node:crypto';
import * as db from './db_store.js';
import { config } from './config.js';
import { list, resolve, aliasesOf } from './wa_commands_registry.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { ownMessage, normalizeDigits, clearFlow } from './wa_status-center.js';
import { unwrap, textOf } from './wa_media.js';
import { clearSettings } from './wa_settings-panel.js';

const PAGE_SIZE = 12;
const TTL = 30 * 24 * 60 * 60 * 1000; // ★ بلا انتهاء فعلي: ٣٠ يوماً
const FOOT = '\n\n*ــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــ*\n> *بوت مدفوع احترافي*\n*ــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــ*';
const ICONS = { تحميل: '📥', 'ذكاء اصطناعي': '🤖', ملصقات: '🎨', الحالات: '📸', 'الرقم': '📱', 'حماية': '🛡️' };
const ORDER = ['اختفاء', 'الاعدادات', 'ترجم', 'تفاعل', 'حماية', 'خاص', 'دليل', 'ذكاء', 'ظهور', 'عشوائي', 'قائمه', 'لينك', 'مضاد', 'ملصق', 'منع', 'يوتيوب'];
export function catalog() {
  return list().slice().sort((a, b) => {
    if (!!a.hidden !== !!b.hidden) return a.hidden ? 1 : -1;
    const ai = ORDER.indexOf(a.name), bi = ORDER.indexOf(b.name);
    if (ai >= 0 || bi >= 0) return (ai < 0 ? 1e6 : ai) - (bi < 0 ? 1e6 : bi);
    return a.name.localeCompare(b.name, 'ar');
  });
}
export function permissionLabel(def) { return def.developer ? '🛡️ للمطور' : def.owner ? '🔐 للمالك' : '🌐 للجميع (في الوضع العام)'; }
export function renderEntry(def, index, P, full = false) {
  const alias = aliasesOf(def.name).filter((x) => full || /[\u0600-\u06ff]/u.test(x));
  return `*${index}.* ${ICONS[def.cat] || (def.developer ? '🛡️' : '🔹')} *${P}${def.name}* — ${def.desc}\n   ↳ ${permissionLabel(def)}${alias.length ? ` | مرادفات: ${alias.join('، ')}` : ''}`;
}
export function renderReference(rec, { page = 0, guide = false } = {}) {
  const all = catalog(), totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  page = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const P = rec.prefix || config.prefix || '.', slice = all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  let body = `${guide ? '📖 *دليل كل الأوامر*' : '📋 *كل الأوامر*'} (${all.length})\n⌨️ البادئة: [ ${P} ]   |   🛡️ بادئة المطور: [ .. ]\n`;
  body += `\n━━ ✅ *الظاهرة* (${all.filter((d) => !d.hidden).length}) | 🕶️ *المخفية* (${all.filter((d) => d.hidden).length}) ━━\n`;
  body += `📄 الصفحة ${page + 1}/${totalPages}\nالأعداد من السجل الحقيقي، وليست عدداً ثابتاً؛ الأوامر تشمل أدوات ومحتوى ثابتاً وليست كلها خصائص واتساب مستقلة.\n\n`;
  let lastHidden;
  for (const [i, def] of slice.entries()) {
    if (lastHidden !== !!def.hidden) { body += `━━ ${def.hidden ? '🕶️ *المخفية*' : '✅ *الظاهرة*'} ━━\n`; lastHidden = !!def.hidden; }
    body += renderEntry(def, page * PAGE_SIZE + i + 1, P, guide) + '\n';
  }
  body += `\n💡 لشرح أمر معين: *${P}دليل اسم_الأمر*\n`;
  if (page > 0) body += '⬅️ أرسل *السابق*\n';
  if (page < totalPages - 1) body += '➡️ أرسل *التالي*\n';
  body += `لفتح صفحة مباشرة: *${P}${guide ? 'دليل' : 'كل_الاوامر'} ${page + 1}*\n0 أو .الغاء لإغلاق القائمة.`;
  return { text: body + FOOT, page, totalPages, slice, P, total: all.length };
}
function makeState(rt, chat, props) {
  rt.referenceFlows ||= new Map();
  for (const [key, value] of rt.referenceFlows) if (Date.now() - value.at > TTL) rt.referenceFlows.delete(key);
  const flow = { ...props, at: Date.now(), token: randomBytes(6).toString('hex') };
  rt.referenceFlows.set(chat, flow);
  while (rt.referenceFlows.size > 100) rt.referenceFlows.delete(rt.referenceFlows.keys().next().value);
  return flow;
}
export async function showReference(rt, chat, { page = 0, guide = false } = {}) {
  clearSettings(rt, chat); clearFlow(rt, chat);
  const view = renderReference(rt.rec, { page, guide });
  const flow = makeState(rt, chat, { page: view.page, guide, names: view.slice.map((d) => d.name) });
  await rt.sock.sendMessage(chat, { text: view.text });
  const rows = view.slice.map((def, i) => ({ id: `ntref_${flow.token}_c${i}`, title: `${view.page * PAGE_SIZE + i + 1}. ${view.P}${def.name}`, description: `${permissionLabel(def)} | ${def.desc}` }));
  if (view.page > 0) rows.push({ id: `ntref_${flow.token}_prev`, title: '⬅️ السابق', description: 'الصفحة السابقة' });
  if (view.page + 1 < view.totalPages) rows.push({ id: `ntref_${flow.token}_next`, title: '➡️ التالي', description: 'الصفحة التالية' });
  await sendListMenu(rt.sock, chat, { title: guide ? '📖 دليل الأوامر' : '📋 كل الأوامر', body: `صفحة ${view.page + 1}/${view.totalPages} — اختر أمراً لعرض شرحه وطريقة استخدامه. لا ينفذ النقر عمليات حساسة.`, footer: 'بوت مدفوع احترافي', buttonText: 'عرض الأوامر', rows });
}
export async function showCommandHelp(rt, chat, raw) {
  const P = rt.rec.prefix || config.prefix || '.';
  const clean = String(raw || '').trim().replace(/^\.\./, '').replace(new RegExp('^' + P.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '');
  const def = resolve(clean);
  if (!def) return rt.sock.sendMessage(chat, { text: '❌ هذا الاسم غير مسجل في النسخة. أرسل .دليل لعرض الأوامر المنفذة فعلياً.' });
  const args = aliasesOf(def.name);
  const disabled = (rt.rec.disabledCmds || []).includes(def.name) || rt.rec.commandAccess?.[def.name] === 'blocked';
  let usage = def.usage ? String(def.usage).replace(/^[.!/#]/, P) : `${P}${def.name}`;
  if (def.developer) usage = `..${def.name}${def.usage ? ' ' + String(def.usage).split(/\s+/).slice(1).join(' ') : ''}`;
  const text = `📖 *شرح الأمر: ${P}${def.name}*\n\n${def.desc}\n\n🔑 ${permissionLabel(def)}\n🗂️ القسم: ${def.cat}\n${def.group ? '👥 للمجموعات فقط\n' : ''}${def.admin ? '🛡️ يتطلب إشراف الرقم في المجموعة\n' : ''}⌨️ الاستخدام: *${usage.trim()}*\n🔁 مرادفات: ${args.length ? args.join('، ') : 'لا يوجد'}\nالحالة: ${disabled ? '⛔ موقوف' : '✅ مسجل ومفعّل'}\n\nℹ️ التفعيل لا يضمن نجاح خدمة خارجية. التحميل يحتاج yt-dlp وffmpeg؛ الذكاء والترجمة يحتاجان مفتاح API صالحاً؛ الإرسال والصلاحيات تخضع لواتساب.` + FOOT;
  return rt.sock.sendMessage(chat, { text });
}
export async function handleReferenceFlow(rt, msg) {
  const chat = msg.key?.remoteJid;
  if (!chat || !ownMessage(rt, msg) || db.get().users[rt.rec.owner]?.banned) return false;
  const inner = unwrap(msg.message), id = selectedRowId(inner), text = normalizeDigits(textOf(inner)).trim();
  const flow = rt.referenceFlows?.get(chat), tell = (t) => rt.sock.sendMessage(chat, { text: t });
  if (!flow || Date.now() - flow.at > TTL) {
    rt.referenceFlows?.delete(chat);
    if (id?.startsWith('ntref_')) { await tell('انتهت القائمة. افتح .دليل أو .كل الاوامر مجدداً'); return true; }
    return false;
  }
  if (text === '0' || /^[.!/#](?:الغاء|إلغاء|cancel)$/iu.test(text)) { rt.referenceFlows.delete(chat); await tell('✅ أُغلقت القائمة'); return true; }
  const root = flow.guide ? 'دليل' : 'كل_الاوامر';
  if ((rt.rec.disabledCmds || []).includes(root) || rt.rec.commandAccess?.[root] === 'blocked') {
    rt.referenceFlows.delete(chat); await tell('⛔ أُوقف أمر القائمة من الإعدادات'); return true;
  }
  if (rt.rec.paused) { rt.referenceFlows.delete(chat); await tell('⏸️ أرسل .تشغيل أولاً'); return true; }
  if (id) {
    const match = /^ntref_([a-f0-9]+)_(c\d+|next|prev)$/.exec(id);
    if (!match || match[1] !== flow.token) { await tell('زر من قائمة قديمة؛ استخدم أحدث قائمة'); return true; }
    if (match[2] === 'next' || match[2] === 'prev') await showReference(rt, chat, { page: flow.page + (match[2] === 'next' ? 1 : -1), guide: flow.guide });
    else {
      const name = flow.names[Number(match[2].slice(1))];
      if (name) await showCommandHelp(rt, chat, name);
    }
    return true;
  }
  if (['التالي', 'السابق'].includes(text)) { await showReference(rt, chat, { page: flow.page + (text === 'التالي' ? 1 : -1), guide: flow.guide }); return true; }
  if (/^\d+$/.test(text)) {
    const entry = catalog()[Number(text) - 1];
    if (entry) await showCommandHelp(rt, chat, entry.name);
    else await tell('رقم غير صحيح. اختر رقم أمر من القائمة');
    return true;
  }
  rt.referenceFlows.delete(chat);
  return false;
}
