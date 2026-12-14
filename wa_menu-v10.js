// menu-v10.js — قائمة أوامر واتساب: مزخرفة + تفاعلية + تنفيذ حقيقي بلا أي انتهاء صلاحية
// ─────────────────────────────────────────────────────────────────────────────
// ★ التغيير الجوهري (v11): كل زر يحمل حالته داخله (statless id) ⇒
//   • لا مؤقّت ولا توكن ولا رسالة «انتهت القائمة».
//   • أي زر من أي قائمة سابقة يعمل في أي وقت لاحق.
//   • اختيار أي أمر = تنفيذ فعلي للأمر داخل الرقم (run)، لا إرسال نص الكود.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { CATS, list, resolve, aliasesOf } from './wa_commands_registry.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { ownMessage } from './wa_status-center.js';
import { unwrap } from './wa_media.js';

const PALETTE = ['🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '⬛', '⬜', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🟤', '⚫', '⚪'];
const colorOf = (i) => PALETTE[Math.abs(Number(i) || 0) % PALETTE.length];

const FRAMES = [
  ['✦', '✧'], ['✺', '✹'], ['❖', '◆'], ['◈', '◇'], ['★', '☆'], ['⟡', '⟢'], ['❉', '❈'], ['✵', '✴'],
];
const frameOf = (seed = 0) => FRAMES[Math.abs(Number(seed) || 0) % FRAMES.length];

const CAT_ICON = {
  'الأساسية': '⚡', 'التحميل': '📥', 'تحميل': '📥', 'ذكاء اصطناعي': '🤖', 'الحالات': '📸',
  'الملصقات': '🎨', 'ملصقات': '🎨', 'المجموعات': '👥', 'الخصوصية': '🔐', 'حماية': '🛡️', 'الحماية': '🛡️',
  'الرقم': '📱', 'N-TECH': '🧠', 'تقنية': '🧪', 'مخصصة': '✨', 'متنوع': '🎲',
  'أدوات': '🧰', 'الصوت': '🎧', 'الصور': '🖼️', 'القنوات': '📢', 'مهام': '📋', 'أذكار': '🕌', 'مراجع': '📚',
  'معلومات': '💡', 'أكواد الموقع': '📚', 'إعدادات': '⚙️', 'شخصي': '👤',
};
const iconOf = (cat) => CAT_ICON[cat] || '🔹';

const cut = (s, n) => { const t = String(s ?? ''); return t.length <= n ? t : `${t.slice(0, Math.max(0, n - 1))}…`; };
const pad = (s, n) => { const t = String(s ?? ''); return t.length >= n ? t : t + ' '.repeat(n - t.length); };

/** الأقسام الحقيقية من السجل (تُقرأ لحظياً — لا حالة محفوظة) */
export function sections() {
  return CATS.filter((c) => c.commands.length).map((c) => ({ name: c.name, icon: iconOf(c.name), commands: c.commands.slice() }));
}

/** القائمة النصية المزخرفة: عمودان */
export function renderFancyMenu({ prefix = '.', pushName = '', page = 0, seed = Date.now() }) {
  const cats = sections();
  const total = cats.reduce((a, c) => a + c.commands.length, 0);
  const [l, r] = frameOf(seed);
  const cat = cats[Math.max(0, Math.min(cats.length - 1, page))] || { name: '—', icon: '🔹', commands: [] };
  const head = [
    `╭${'━'.repeat(11)}❰ ${l} ⚡ 𝐍-𝐓𝐄𝐂𝐇 ⚡ ${r} ❱${'━'.repeat(11)}╮`,
    `┃  🎨 *قـائـمـة الأوامـر الـتـفـاعـلـيـة*`,
    `┃  👋 ${pushName || 'أهلاً بك'} · 🧩 ${total} أمر · 📂 ${cats.length} قسم`,
    `┃  🎯 كل أمر بلونه · 📱 اختر من القائمة وتُنفَّذ فوراً`,
    `╰${'━'.repeat(35)}╯`,
  ].join('\n');

  let i = 0;
  const rows = [];
  for (let k = 0; k < cat.commands.length; k += 2) {
    const a = cat.commands[k];
    const b = cat.commands[k + 1];
    rows.push(`┃ ${pad(`${colorOf(i++)} *${prefix}${a}*`, 20)} ${b ? `${colorOf(i++)} *${prefix}${b}*` : ''}`);
  }
  const body = [
    '',
    `╭─「 ${cat.icon} *${cat.name}* 」${'─'.repeat(Math.max(0, 18 - cat.name.length))}╮`,
    ...(rows.length ? rows : ['┃ لا أوامر في هذا القسم']),
    `╰${'─'.repeat(31)}╯`,
    '',
    `📄 القسم ${Math.max(1, Math.min(cats.length, page + 1))}/${cats.length} — تنقّل بالأزرار 👇`,
    `💡 مثال: *${prefix}الاوامر* · لشرح أمر: *${prefix}دليل الأمر*`,
  ].join('\n');
  return head + body;
}

async function maybeBanner(rt, chat) {
  if (String(process.env.MENU_BANNER || '1') === '0') return;
  if (Date.now() - (rt.bannerAt || 0) < 30 * 60 * 1000) return;
  const file = path.join(ROOT, 'public', 'menu-banner.gif');
  try {
    if (!fs.existsSync(file)) return;
    await rt.sock.sendMessage(chat, { video: { url: file }, gifPlayback: true, caption: '🎨 قائمة الأوامر' });
    rt.bannerAt = Date.now();
  } catch { /* تجميلي */ }
}

/** يفتح قائمة الأوامر لقسم معيّن */
export async function openCommandsMenu(rt, chat, { page = 0, quoted = null, pushName = '' } = {}) {
  const P = rt?.rec?.prefix || config.prefix || '.';
  const cats = sections();
  if (!cats.length) { await rt.sock.sendMessage(chat, { text: '⚠️ لا أوامر مسجّلة' }); return true; }
  const p = Math.max(0, Math.min(cats.length - 1, Number(page) || 0));
  const cat = cats[p];

  await maybeBanner(rt, chat);
  try { await rt.sock.sendMessage(chat, { text: renderFancyMenu({ prefix: P, pushName, page: p }) }); } catch { /* تجميلي */ }

  const rows = cat.commands.slice(0, 8).map((name, i) => ({
    id: `mn11|c|${p}|${i}`,
    title: cut(`${colorOf(i)} ${P}${name}`, 24),
    description: cut(`اضغط للتحكم بهذا الأمر · ${cat.name}`, 72),
  }));
  rows.push({ id: 'mn11|nav|index|0', title: '🗂️ كل الأقسام', description: cut(`عرض ${cats.length} قسماً والتنقّل بينها`, 72) });
  if (p > 0) rows.push({ id: `mn11|go|${p - 1}|0`, title: '⬅️ القسم السابق', description: cut(cats[p - 1].name, 72) });
  if (p + 1 < cats.length) rows.push({ id: `mn11|go|${p + 1}|0`, title: '➡️ القسم التالي', description: cut(cats[p + 1].name, 72) });

  await sendListMenu(rt.sock, chat, {
    title: `${cat.icon} ${cat.name}`,
    body: `⚡ *${cat.name}* — ${cat.commands.length} أمر\nاختر أمراً لتنفيذه فعلياً أو تشغيله/إيقافه.\n🎨 ملوّنة · 📱 تفاعلية · 🧭 تنقّل بالأقسام`,
    footer: `الصفحة ${p + 1}/${cats.length} · بادئة ${P}`,
    buttonText: '☰ افتح الأوامر',
    rows, quoted, sectionPrefix: '📚 الأوامر',
  });
  return true;
}

/** قائمة أمر واحد: تنفيذ • إيقاف/تشغيل • صيغة • مرادفات */
async function openCommandMenu(rt, chat, name) {
  const P = rt?.rec?.prefix || config.prefix || '.';
  const def = resolve(name) || list().find((d) => d.name === name);
  if (!def) { await rt.sock.sendMessage(chat, { text: `⚠️ الأمر ${name} غير مسجّل.` }); return; }
  const aliases = aliasesOf(def.name);
  const perm = def.developer ? '🛡️ للمطور' : def.owner ? '🔐 للمالك' : '🌐 للجميع';
  const usage = def.usage ? String(def.usage).replace(/^[.!/#]/, P) : `${P}${def.name}`;
  const stopped = (rt.rec?.disabledCmds || []).includes(def.name) || rt.rec?.commandAccess?.[def.name] === 'blocked';
  const safeName = def.name;

  const text = [
    `╭━━❰ ${colorOf(safeName.length)} *${P}${safeName}* ❱━━╮`,
    `┃ 📖 ${def.desc || 'أمر مسجّل'}`,
    `┃ 🗂️ القسم: ${def.cat || '—'}`,
    `┃ 🔑 الصلاحية: ${perm}`,
    `┃ ⌨️ الاستخدام: *${usage.trim()}*`,
    `┃ ⚙️ الحالة: ${stopped ? '⛔ موقوف' : '✅ يعمل'}`,
    `┃ 🔁 المرادفات: ${aliases.length ? aliases.slice(0, 6).join('، ') : 'لا يوجد'}`,
    '╰━━━━━━━━━━━━━━━━',
    '',
    '📱 اختر من القائمة التفاعلية 👇',
  ].join('\n');
  await rt.sock.sendMessage(chat, { text }).catch(() => {});

  const rows = [
    { id: `mn11|run|${safeName}|0`, title: '▶️ تنفيذ الأمر الآن', description: cut(`تشغيل ${P}${safeName} فعلياً على هذا الرقم`, 72) },
    { id: `mn11|tog|${safeName}|0`, title: stopped ? '✅ تشغيل الأمر (إلغاء الإيقاف)' : '⛔ إيقاف الأمر', description: cut(stopped ? 'إعادة الأمر للعمل فوراً' : 'منع الأمر من العمل فوراً', 72) },
    { id: `mn11|use|${safeName}|0`, title: '📋 صيغة الاستخدام', description: cut(usage.trim(), 72) },
    { id: `mn11|al|${safeName}|0`, title: '🔁 المرادفات', description: cut(aliases.length ? aliases.join('، ') : 'لا مرادفات', 72) },
    { id: 'mn11|nav|index|0', title: '🗂️ كل الأقسام', description: 'التنقّل بين أقسام الأوامر' },
    { id: 'mn11|nav|home|0', title: '🏠 القسم الأول', description: 'أول قسم في قائمة الأوامر' },
  ];
  await sendListMenu(rt.sock, chat, {
    title: cut(`${P}${safeName}`, 60),
    body: `*${P}${safeName}* — ${cut(def.desc || '', 120)}\n🔑 ${perm} · 🗂️ ${def.cat || '—'} · ${stopped ? '⛔ موقوف' : '✅ يعمل'}`,
    footer: 'اختر إجراءً — يعمل في أي وقت', buttonText: '☰ خيارات الأمر', rows,
  });
}

async function openIndex(rt, chat) {
  const cats = sections();
  const rows = cats.slice(0, 10).map((c, i) => ({
    id: `mn11|go|${i}|0`,
    title: cut(`${c.icon} ${c.name}`, 24),
    description: cut(`${c.commands.length} أمر — ${c.commands.slice(0, 4).join('، ')}`, 72),
  }));
  await sendListMenu(rt.sock, chat, {
    title: '🗂️ أقسام الأوامر',
    body: `اختر قسماً (${cats.length} أقسام) لعرض أوامره بألوانها وتنفيذها.`,
    footer: 'تنقّل سريع — بلا انتهاء صلاحية', buttonText: '☰ الأقسام', rows,
  });
}

/** تشغيل/إيقاف أمر من داخل القائمة (يُحفظ في rec.disabledCmds) */
function toggleCommand(rt, name) {
  const rec = rt.rec;
  rec.disabledCmds ||= [];
  const off = rec.disabledCmds.includes(name);
  if (off) rec.disabledCmds = rec.disabledCmds.filter((n) => n !== name);
  else rec.disabledCmds = [...new Set([...rec.disabledCmds, name])];
  if (rec.commandAccess && rec.commandAccess[name] === 'blocked') delete rec.commandAccess[name];
  try { (rt.dbSave || (() => {}))(); } catch { /* ignore */ }
  return !off; // true = صار يعمل
}

/**
 * يعالج نقرات قائمة الأوامر — stateless تماماً (يعمل في أي وقت).
 * @returns {Promise<boolean>} true إذا التُقط الحدث
 */
export async function handleMenuV10(rt, msg, exec) {
  const chat = msg?.key?.remoteJid;
  if (!chat) return false;
  const inner = unwrap(msg.message || {});
  const idRaw = selectedRowId(inner);
  if (!idRaw) return false;

  /* دعم صيغة v11 الجديدة + صيغة قديمة mn10 (بدون أي انتهاء صلاحية) */
  let id = String(idRaw);
  if (id.startsWith('mn10~')) {
    const parts = id.split('~'); // mn10 ~ token ~ kind ~ arg
    id = `mn11|${parts[2]}|${parts[3]}|0`;
    if (parts[2] === 'c') {
      /* v10 كان يخزّن الاسم في الحالة؛ الآن نأخذه من الفهرس الحقيقي */
      const cats = sections();
      const flowHit = rt.menuV10?.get?.(chat);
      const cp = Number(flowHit?.catPage || 0);
      const nm = (cats[cp] || {}).commands?.[Number(parts[3])];
      if (nm) id = `mn11|c|${cp}|${parts[3]}`;
    }
    if (parts[2] === 'nav' && ['back', 'home'].includes(parts[3])) id = 'mn11|nav|home|0';
    if (parts[2] === 'go') id = `mn11|go|${parts[3]}|0`;
  }
  if (!id.startsWith('mn11|')) return false;

  const p = id.split('|');
  const kind = p[1];
  const arg1 = p[2];
  const arg2 = p[3];
  const P = rt?.rec?.prefix || config.prefix || '.';

  if (kind === 'nav') {
    if (arg1 === 'index') { await openIndex(rt, chat); return true; }
    await openCommandsMenu(rt, chat, { page: 0 });
    return true;
  }
  if (kind === 'go') { await openCommandsMenu(rt, chat, { page: Number(arg1) || 0 }); return true; }

  if (kind === 'c') {
    const cats = sections();
    const name = (cats[Number(arg1)] || {}).commands?.[Number(arg2)];
    if (!name) { await rt.sock.sendMessage(chat, { text: '⚠️ الأمر غير متاح — أرسل .الاوامر لفتح القائمة من جديد.' }); return true; }
    await openCommandMenu(rt, chat, name);
    return true;
  }

  const name = arg1;

  if (kind === 'tog') {
    const on = toggleCommand(rt, name);
    await rt.sock.sendMessage(chat, { text: `${on ? '✅ تم تشغيل' : '⛔ تم إيقاف'} الأمر *${P}${name}*\n│ الحالة: ${on ? 'يعمل الآن' : 'موقوف — أعد الضغط لتشغيله'}\n│ يسري فوراً بلا إعادة تشغيل البوت.` }).catch(() => {});
    await openCommandMenu(rt, chat, name);
    return true;
  }

  if (kind === 'use') {
    const def = resolve(name);
    const usage = def?.usage ? String(def.usage).replace(/^[.!/#]/, P) : `${P}${name}`;
    await rt.sock.sendMessage(chat, { text: `📋 صيغة الاستخدام:\n\`\`\`${usage.trim()}\`\`\`` });
    return true;
  }

  if (kind === 'al') {
    const def = resolve(name);
    const aliases = def ? aliasesOf(def.name) : [];
    await rt.sock.sendMessage(chat, { text: aliases.length ? `🔁 مرادفات ${name}:\n${aliases.join('، ')}` : '🔁 لا مرادفات لهذا الأمر' });
    return true;
  }

  if (kind === 'run') {
    const def = resolve(name);
    if (!def) { await rt.sock.sendMessage(chat, { text: '⚠️ الأمر غير موجود في السجل' }); return true; }
    const blocked = (rt.rec?.disabledCmds || []).includes(def.name) || rt.rec?.commandAccess?.[def.name] === 'blocked';
    if (blocked) { await rt.sock.sendMessage(chat, { text: '⛔ هذا الأمر موقوف — اختر «تشغيل الأمر» أولاً.' }); return true; }
    try {
      rt.outgoing ||= new Set();
      const pseudo = {
        ...msg,
        key: { ...msg.key, fromMe: true },
        message: { conversation: `${P}${def.name}` },
        pushName: msg.pushName || '',
      };
      await exec(def, pseudo);
    } catch (e) {
      await rt.sock.sendMessage(chat, { text: `⚠️ فشل تنفيذ ${def.name}: ${String(e.message || e)}` }).catch(() => {});
    }
    return true;
  }
  return false;
}

export default { openCommandsMenu, handleMenuV10, renderFancyMenu, sections };
