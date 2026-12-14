// guard-menu.js — قائمة «.حماية» التفاعلية الكاملة (1020 أمراً) بلا أي صلاحية زمنية
// ─────────────────────────────────────────────────────────────────────────────
// • كل صف = أمر حماية حقيقي يُشغّل ويوقف فوراً (يُحفظ في rec.features).
// • الأزرار تحمل الحالة داخلها (stateless) ⇒ أي زر من أي قائمة سابقة يعمل في أي وقت
//   لاحق، بلا توكن ولا مؤقّت ولا رسالة «انتهت الصلاحية».
import * as db from './db_store.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { normalizeDigits } from './wa_status-center.js';
import { unwrap } from './wa_media.js';
import {
  CTX, GUARD_SPECS, GUARD_FAMILIES, specByName,
  ruleOn, setRule, enabledGuardCount,
} from './wa_guard-rules.js';

const PAGE_SIZE = 9;
const cut = (s, n) => { const t = String(s ?? ''); return t.length <= n ? t : `${t.slice(0, n - 1)}…`; };
const onoff = (v) => (v ? '✅ مفعّل' : '⛔ موقوف');
const save = () => { try { db.save(200); } catch { /* ignore */ } };
const ctxName = (k) => (CTX.find((c) => c.key === k) || {}).name || 'المجموعات';
const famName = (k) => (GUARD_FAMILIES.find((f) => f.key === k) || {}).name || 'أنواع المحتوى';
const ctxIndex = (k) => Math.max(0, CTX.findIndex((c) => c.key === k));
const famIndex = (k) => Math.max(0, GUARD_FAMILIES.findIndex((f) => f.key === k));

function rulesOf(ctx, family) {
  return GUARD_SPECS.filter((s) => (!ctx || s.ctx === ctx) && (!family || s.family === family));
}
function pageOf(ctx, family, page) {
  const all = rulesOf(ctx, family);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const p = Math.max(0, Math.min(pages - 1, Number(page) || 0));
  return { all, pages, page: p, slice: all.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE) };
}

/** القائمة الرئيسية: السياق + العائلة + تفعيل/إيقاف الكل */
export async function openGuardHome(rt, chat, { quoted = null } = {}) {
  const rec = rt.rec;
  const rows = [];
  for (const c of CTX) {
    const n = rulesOf(c.key).length;
    rows.push({ id: `gm|h|${c.key}|0`, title: `🛡️ ${cut(c.name, 20)}`, description: cut(`${n} أمر حماية — اضغط لعرض عائلاته`, 72) });
  }
  for (const f of GUARD_FAMILIES) {
    rows.push({ id: `gm|l|gp|${f.key}|0`, title: `🗂️ ${cut(f.name, 20)}`, description: cut(`${f.count} أمر في المجموعات — اضغط لعرضها`, 72) });
  }
  rows.push({ id: 'gm|all|on', title: '⚡ تفعيل كل الأوامر', description: `تشغيل ${GUARD_SPECS.length} أمر حماية على الرقم فوراً` });
  rows.push({ id: 'gm|all|off', title: '🧹 إيقاف كل الأوامر', description: 'تصفير كل أوامر الحماية المفعّلة' });
  rows.push({ id: 'gm|stat', title: '📊 إحصاء الحماية', description: `المفعّل الآن: ${enabledGuardCount(rec)} من ${GUARD_SPECS.length}` });

  const body = [
    '🛡️ *أوامر حماية المجموعات*',
    `│ الإجمالي: *${GUARD_SPECS.length}* أمر حقيقي`,
    `│ المفعّل الآن: *${enabledGuardCount(rec)}*`,
    '│ كل أمر يُشغَّل ويُوقف من داخله بضغطة واحدة',
    '│ القائمة تعمل في أي وقت — لا تنتهي صلاحيتها 👇',
  ].join('\n');

  await sendListMenu(rt.sock, chat, {
    title: '🛡️ حماية المجموعات', body, footer: 'اختر قسماً لعرض أوامره', buttonText: '☰ أوامر الحماية', rows, quoted,
    sectionPrefix: '🛡️ أقسام الحماية',
  });
  return true;
}

/** قائمة أوامر سياق + عائلة بصفحات */
export async function openGuardList(rt, chat, { ctx = 'gp', family = 'types', page = 0, quoted = null } = {}) {
  const rec = rt.rec;
  const view = pageOf(ctx, family, page);
  const rows = view.slice.map((s) => ({
    id: `gm|t|${s.name}`,
    title: cut(`${ruleOn(rec, s.flagKey) ? '✅' : '⛔'} ${s.name}`, 24),
    description: cut(s.desc, 72),
  }));
  if (view.page > 0) rows.push({ id: `gm|l|${ctx}|${family}|${view.page - 1}`, title: '⬅️ الصفحة السابقة', description: `الصفحة ${view.page}/${view.pages}` });
  if (view.page + 1 < view.pages) rows.push({ id: `gm|l|${ctx}|${family}|${view.page + 1}`, title: '➡️ الصفحة التالية', description: `الصفحة ${view.page + 2}/${view.pages}` });
  for (const f of GUARD_FAMILIES) {
    if (f.key === family) continue;
    rows.push({ id: `gm|l|${ctx}|${f.key}|0`, title: `🗂️ ${cut(f.name, 18)}`, description: cut(`تبديل العائلة — ${f.count} أمر`, 72) });
  }
  for (const c of CTX) {
    if (c.key === ctx) continue;
    rows.push({ id: `gm|l|${c.key}|${family}|0`, title: `🛡️ ${cut(c.name, 16)}`, description: cut(`نفس العائلة في ${c.name}`, 72) });
  }
  rows.push({ id: 'gm|home', title: '🏠 القائمة الرئيسية', description: 'تغيير السياق أو تفعيل الكل' });

  const enabledHere = view.all.filter((s) => ruleOn(rec, s.flagKey)).length;
  const body = [
    `🛡️ *${ctxName(ctx)} — ${famName(family)}*`,
    `│ الأوامر: *${view.all.length}* · المفعّل منها: *${enabledHere}*`,
    `│ الصفحة ${view.page + 1}/${view.pages}`,
    '│ اضغط أي أمر لتشغيله أو إيقافه فوراً.',
  ].join('\n');

  await sendListMenu(rt.sock, chat, {
    title: cut(`🛡️ ${ctxName(ctx)} · ${famName(family)}`, 60),
    body, footer: `المفعّل كلياً: ${enabledGuardCount(rec)}/${GUARD_SPECS.length}`,
    buttonText: '☰ الأوامر', rows, quoted, sectionPrefix: `🛡️ ${famName(family)}`,
  });
  return true;
}

/** تشغيل/إيقاف أمر واحد */
export async function toggleGuardRule(rt, chat, name) {
  const spec = specByName.get(String(name || '').trim());
  if (!spec) return { ok: false, error: 'أمر حماية غير معروف' };
  const next = !ruleOn(rt.rec, spec.flagKey);
  setRule(rt.rec, spec.flagKey, next);
  save();
  return { ok: true, name: spec.name, on: next, desc: spec.desc, flagKey: spec.flagKey };
}

/**
 * كل نقرات قائمة .حماية — stateless بلا انتهاء صلاحية.
 * @returns {Promise<boolean>} true إذا التُقط النقر
 */
export async function handleGuardMenu(rt, msg) {
  const chat = String(msg?.key?.remoteJid || '');
  if (!chat) return false;
  const inner = unwrap(msg.message || {});
  const id = selectedRowId(inner);
  if (!id || !String(id).startsWith('gm|')) return false;

  const p = String(id).split('|'); // gm | kind | …
  const kind = p[1];
  const rec = rt.rec;
  const tell = (t) => rt.sock.sendMessage(chat, { text: t }).catch(() => {});

  if (kind === 'home') { await openGuardHome(rt, chat); return true; }

  if (kind === 'h') { await openGuardList(rt, chat, { ctx: p[2] || CTX[ctxIndex(p[2])].key, family: 'types', page: 0 }); return true; }

  if (kind === 'l') {
    const ctx = CTX.some((c) => c.key === p[2]) ? p[2] : 'gp';
    const family = GUARD_FAMILIES.some((f) => f.key === p[3]) ? p[3] : 'types';
    await openGuardList(rt, chat, { ctx, family, page: Number(p[4]) || 0 });
    return true;
  }

  if (kind === 't') {
    const name = p.slice(2).join('|');
    const r = await toggleGuardRule(rt, chat, name);
    if (!r.ok) { await tell(`⚠️ ${r.error} — أرسل .حماية لفتح القائمة من جديد.`); return true; }
    await tell(`${r.on ? '✅ تم تشغيل' : '⛔ تم إيقاف'} أمر الحماية *${r.name}*\n│ ${r.desc}\n│ الحالة: ${onoff(r.on)}\n│ يسري فوراً بلا إعادة تشغيل.`);
    const spec = specByName.get(name);
    await openGuardList(rt, chat, { ctx: spec.ctx, family: spec.family, page: Math.floor(rulesOf(spec.ctx, spec.family).findIndex((s) => s.name === name) / PAGE_SIZE) });
    return true;
  }

  if (kind === 'all') {
    const on = p[2] === 'on';
    for (const s of GUARD_SPECS) setRule(rec, s.flagKey, on);
    save();
    await tell(on ? `⚡ فُعّلت كل أوامر الحماية (${GUARD_SPECS.length})` : '🧹 أُوقفت كل أوامر الحماية');
    return true;
  }

  if (kind === 'stat') {
    await tell([
      '📊 *إحصاء أوامر الحماية*',
      `│ الإجمالي: ${GUARD_SPECS.length}`,
      `│ المفعّل: ${enabledGuardCount(rec)}`,
      ...CTX.map((c) => `│ ${c.name}: ${rulesOf(c.key).filter((s) => ruleOn(rec, s.flagKey)).length}/${rulesOf(c.key).length}`),
      ...GUARD_FAMILIES.map((f) => `│ ${f.name}: ${GUARD_SPECS.filter((s) => s.family === f.key && ruleOn(rec, s.flagKey)).length}/${f.count}`),
    ].join('\n'));
    return true;
  }
  return true;
}

/** الرد الرقمي على أي قائمة (نص) عند تعطّل التفاعل في بناء معيّن */
export async function handleGuardNumberReply(rt, msg) {
  const chat = String(msg?.key?.remoteJid || '');
  const inner = unwrap(msg.message || {});
  const text = normalizeDigits(textOf(inner)).trim();
  if (!/^\d{1,3}$/.test(text)) return false;
  const flow = rt.guardTextFlow?.get?.(chat) || null;
  if (!flow) return false;
  if (flow.at && Date.now() - flow.at > 6 * 60 * 60 * 1000) rt.guardTextFlow.delete(chat);
  const n = Number(text);
  if (n === 0) { await openGuardHome(rt, chat); return true; }
  const name = flow.names?.[n - 1];
  if (!name) return false;
  const r = await toggleGuardRule(rt, chat, name);
  if (r.ok) await rt.sock.sendMessage(chat, { text: `${r.on ? '✅ تشغيل' : '⛔ إيقاف'} — ${r.name}` }).catch(() => {});
  return true;
}

export default { openGuardHome, openGuardList, handleGuardMenu, handleGuardNumberReply, toggleGuardRule };
