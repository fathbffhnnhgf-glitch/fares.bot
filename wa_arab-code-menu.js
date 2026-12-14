// arab-code-menu.js — «.فارس»: مركز أوامر تنفيذي حقيقي (بلا صلاحية زمنية)
// ─────────────────────────────────────────────────────────────────────────────
// المشكلة السابقة: اختيار أي عنصر كان يرسل *نصّ الكود/الرابط* فقط، والأمر غير فعلي،
// والقائمة تنتهي صلاحيتها. الآن:
//  • كل صف = أمر حقيقي مسجّل في محرّك البوت، ويُنفَّذ فعلياً داخل الرقم (نفس محرّك الأوامر).
//  • كل أمر له زر تشغيل/إيقاف فعلي يُحفظ في rec.disabledCmds ويسري فوراً.
//  • الأزرار تحمل حالتها داخلها (stateless) ⇒ تعمل في أي وقت لاحق بلا انتهاء صلاحية.
//  • فهرس Arab Code (161 كوداً) يُعرض داخل نفس القائمة، ويُنفَّذ منه ما له أمر حقيقي
//    مطابق في هذه النسخة (بمطابقة حقيقية مع السجل)، وما لا مقابل له يُعلَن صراحةً
//    أنه فهرس/رابط فقط — بلا أي ادّعاء تنفيذ.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { reg, list, resolve, CATS } from './wa_commands_registry.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { ownMessage, selfJid, normalizeDigits } from './wa_status-center.js';
import { unwrap } from './wa_media.js';

const CATALOG_PATH = path.join(ROOT, 'wa_arab-code-catalog.json');
let catalog = [];
try {
  const parsed = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  catalog = Array.isArray(parsed) ? parsed.filter((x) => /^https:\/\/www\.arab-code\.cv\/c\//.test(String(x.url || ''))) : [];
} catch { /* يظهر تنبيه عند غياب الملف */ }

const PAGE = 8;
const cut = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const P = (rt) => rt?.rec?.prefix || config.prefix || '.';

/* ── مطابقة حقيقية بين أكواد الموقع وأوامر البوت المسجّلة ── */
function norm(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0640]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/^امر\s*/u, '')
    .replace(/[^\u0621-\u064Aa-z0-9\s-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
const REAL = new Map(list().map((d) => [norm(d.name), d.name]));
for (const d of list()) for (const a of [d.name]) if (!REAL.has(norm(a))) REAL.set(norm(a), d.name);

/** يبحث عن أمر حقيقي مطابق لعنوان/وصف الكود (مطابقة كلمات كاملة، بلا تخمين) */
export function matchRealCommand(item) {
  const title = norm(item?.title || '');
  if (!title) return null;
  if (REAL.has(title)) return REAL.get(title);
  const words = title.split(' ').filter((w) => w.length >= 3);
  for (const w of words) if (REAL.has(w)) return REAL.get(w);
  const compact = title.replace(/\s/g, '');
  for (const [k, name] of REAL) if (k.replace(/\s/g, '') === compact) return name;
  return null;
}

const mapped = catalog.map((item, i) => ({ ...item, index: i, real: matchRealCommand(item) }));
const runnableCount = mapped.filter((m) => m.real).length;

/* ── حالة الإيقاف ── */
const isStopped = (rt, name) => (rt.rec?.disabledCmds || []).includes(name) || rt.rec?.commandAccess?.[name] === 'blocked';
function toggle(rt, name) {
  const rec = rt.rec;
  rec.disabledCmds ||= [];
  const off = rec.disabledCmds.includes(name);
  if (off) rec.disabledCmds = rec.disabledCmds.filter((n) => n !== name);
  else rec.disabledCmds = [...new Set([...rec.disabledCmds, name])];
  if (rec.commandAccess && rec.commandAccess[name] === 'blocked') delete rec.commandAccess[name];
  return !off; // true = يعمل الآن
}

/* ═══════════ القائمة الرئيسية: أوامر حقيقية + فهرس الموقع ═══════════ */
export async function openFarisMenu(rt, chat, { page = 0, quoted = null } = {}) {
  const cats = CATS.filter((c) => c.commands.length);
  const pages = Math.max(1, Math.ceil(cats.length / 6));
  const p = Math.max(0, Math.min(pages - 1, Number(page) || 0));
  const slice = cats.slice(p * 6, p * 6 + 6);

  const rows = slice.map((c) => ({
    id: `ac2|cat|${c.name}`,
    title: cut(`🗂️ ${c.name}`, 24),
    description: cut(`${c.commands.length} أمر فعلي — اضغط للتنفيذ أو الإيقاف`, 72),
  }));
  if (p > 0) rows.push({ id: `ac2|home|${p - 1}`, title: '⬅️ الأقسام السابقة', description: `الصفحة ${p}/${pages}` });
  if (p + 1 < pages) rows.push({ id: `ac2|home|${p + 1}`, title: '➡️ الأقسام التالية', description: `الصفحة ${p + 2}/${pages}` });
  rows.push({ id: 'ac2|idx|0', title: '📚 فهرس Arab Code', description: cut(`${catalog.length} كوداً · ${runnableCount} له أمر فعلي مطابق`, 72) });
  rows.push({ id: 'ac2|off|0', title: '⛔ الأوامر الموقوفة', description: 'عرض ما أوقفته وإعادة تشغيله' });

  const total = cats.reduce((n, c) => n + c.commands.length, 0);
  await sendListMenu(rt.sock, chat, {
    title: '⚡ مركز أوامر فارس',
    body: [
      `*${total}* أمر حقيقي مسجّل في محرّك البوت.`,
      'اختر قسماً ← اختر أمراً ← يُنفَّذ فعلياً داخل الرقم أو يُوقَف بضغطة.',
      `📚 فهرس الموقع: ${catalog.length} كوداً (${runnableCount} منها له أمر تنفيذي مطابق).`,
      '⏱️ القائمة تعمل في أي وقت — لا تنتهي صلاحيتها.',
    ].join('\n'),
    footer: `الصفحة ${p + 1}/${pages} · بادئة ${P(rt)}`,
    buttonText: '☰ الأقسام', rows, quoted, sectionPrefix: '⚡ الأقسام',
  });
  return true;
}

/* ═══════════ قسم: أوامر حقيقية بأزرار تنفيذ/إيقاف ═══════════ */
export async function openFarisCategory(rt, chat, { cat, page = 0 } = {}) {
  const c = CATS.find((x) => x.name === cat);
  if (!c) { await rt.sock.sendMessage(chat, { text: '⚠️ القسم غير موجود — أرسل .فارس لفتح القائمة.' }); return true; }
  const pages = Math.max(1, Math.ceil(c.commands.length / PAGE));
  const p = Math.max(0, Math.min(pages - 1, Number(page) || 0));
  const slice = c.commands.slice(p * PAGE, p * PAGE + PAGE);

  const rows = slice.map((name) => ({
    id: `ac2|cmd|${name}`,
    title: cut(`${isStopped(rt, name) ? '⛔' : '✅'} ${P(rt)}${name}`, 24),
    description: cut(resolve(name)?.desc || 'أمر مسجّل', 72),
  }));
  if (p > 0) rows.push({ id: `ac2|cat|${cat}`, title: '⬅️ السابق', description: `الصفحة ${p}/${pages}` });
  if (p + 1 < pages) rows.push({ id: `ac2|pg|${cat}|${p + 1}`, title: '➡️ التالي', description: `الصفحة ${p + 2}/${pages}` });
  rows.push({ id: 'ac2|menu|0', title: '🏠 كل الأقسام', description: 'رجوع إلى قائمة الأقسام' });

  const enabled = c.commands.filter((n) => !isStopped(rt, n)).length;
  await sendListMenu(rt.sock, chat, {
    title: cut(`🗂️ ${cat}`, 60),
    body: `*${cat}* — ${c.commands.length} أمر فعلي\n✅ يعمل: ${enabled} · ⛔ موقوف: ${c.commands.length - enabled}\nالصفحة ${p + 1}/${pages}`,
    footer: 'اختر أمراً للتنفيذ أو الإيقاف', buttonText: '☰ الأوامر', rows, sectionPrefix: `🗂️ ${cat}`,
  });
  return true;
}

/* ═══════════ لوحة أمر واحد: تنفيذ فعلي + إيقاف/تشغيل ═══════════ */
export async function openFarisCommand(rt, chat, name) {
  const def = resolve(name);
  if (!def) { await rt.sock.sendMessage(chat, { text: `⚠️ الأمر ${name} غير مسجّل.` }); return true; }
  const stopped = isStopped(rt, def.name);
  await rt.sock.sendMessage(chat, {
    text: [
      `╭━━ ${stopped ? '⛔' : '✅'} *${P(rt)}${def.name}* ━━╮`,
      `┃ 📖 ${def.desc || 'أمر مسجّل'}`,
      `┃ 🗂️ ${def.cat || '—'}`,
      `┃ ⚙️ ${stopped ? 'موقوف — لن يعمل حتى تشغّله' : 'يعمل الآن'}`,
      `┃ ⌨️ ${def.usage ? String(def.usage).replace(/^[.!/#]/, P(rt)) : `${P(rt)}${def.name}`}`,
      '╰━━━━━━━━━━━━━━',
    ].join('\n'),
  }).catch(() => {});

  const rows = [
    { id: `ac2|run|${def.name}`, title: '▶️ تنفيذ الأمر الآن', description: cut(`تشغيل ${P(rt)}${def.name} فعلياً على هذا الرقم`, 72) },
    { id: `ac2|tog|${def.name}`, title: stopped ? '✅ تشغيل الأمر' : '⛔ إيقاف الأمر', description: stopped ? 'إعادته للعمل فوراً' : 'منعه من العمل فوراً' },
    { id: `ac2|cat|${def.cat || 'الأساسية'}`, title: '↩️ رجوع للقسم', description: cut(def.cat || 'الأساسية', 72) },
    { id: 'ac2|menu|0', title: '🏠 كل الأقسام', description: 'قائمة الأقسام الرئيسية' },
  ];
  await sendListMenu(rt.sock, chat, {
    title: cut(`${P(rt)}${def.name}`, 60),
    body: `*${P(rt)}${def.name}* — ${cut(def.desc || '', 120)}\n⚙️ ${stopped ? 'موقوف' : 'يعمل'}`,
    footer: 'اختر إجراءً — يعمل في أي وقت', buttonText: '☰ خيارات', rows,
  });
  return true;
}

/* ═══════════ فهرس Arab Code ═══════════ */
export async function openCatalog(rt, chat, { page = 0 } = {}) {
  if (!catalog.length) {
    await rt.sock.sendMessage(chat, { text: '⚠️ تعذّر تحميل فهرس الأكواد (src/wa/arab-code-catalog.json غير موجود).' });
    return true;
  }
  const pages = Math.max(1, Math.ceil(mapped.length / PAGE));
  const p = Math.max(0, Math.min(pages - 1, Number(page) || 0));
  const slice = mapped.slice(p * PAGE, p * PAGE + PAGE);
  const rows = slice.map((item) => ({
    id: `ac2|item|${item.index}`,
    title: cut(`${item.real ? '✅' : '🔗'} ${item.title}`, 24),
    description: cut(item.real ? `أمر فعلي: ${P(rt)}${item.real}` : `${item.language || 'كود'} · فهرس/رابط فقط`, 72),
  }));
  if (p > 0) rows.push({ id: `ac2|idx|${p - 1}`, title: '⬅️ السابق', description: `الصفحة ${p}/${pages}` });
  if (p + 1 < pages) rows.push({ id: `ac2|idx|${p + 1}`, title: '➡️ التالي', description: `الصفحة ${p + 2}/${pages}` });
  rows.push({ id: 'ac2|menu|0', title: '🏠 الأقسام', description: 'رجوع للقائمة الرئيسية' });

  await sendListMenu(rt.sock, chat, {
    title: '📚 فهرس Arab Code',
    body: `فهرس ${catalog.length} كوداً من صفحة الموقع.\n✅ = له أمر تنفيذي مطابق في هذه النسخة (${runnableCount}).\n🔗 = فهرس/رابط فقط، لا يوجد تنفيذ مقابل له.\nالصفحة ${p + 1}/${pages}`,
    footer: 'اختر كوداً', buttonText: '📚 الفهرس', rows, sectionPrefix: '📚 الأكواد',
  });
  return true;
}

/* ═══════════ معالج كل نقرات .فارس (stateless) ═══════════ */
export async function handleFaris(rt, msg, exec) {
  const chat = String(msg?.key?.remoteJid || '');
  if (!chat) return false;
  const inner = unwrap(msg.message || {});
  const id = selectedRowId(inner);
  if (!id || !String(id).startsWith('ac2|')) return false;

  const allowed = ownMessage(rt, msg) || chat === selfJid(rt) || (rt.rec?.mode || 'private') === 'public';
  if (!allowed) return true;

  const p = String(id).split('|');
  const kind = p[1];
  const arg = p[2];

  if (kind === 'menu') { await openFarisMenu(rt, chat); return true; }
  if (kind === 'home') { await openFarisMenu(rt, chat, { page: Number(arg) || 0 }); return true; }
  if (kind === 'cat') { await openFarisCategory(rt, chat, { cat: p.slice(2).join('|') }); return true; }
  if (kind === 'pg') { await openFarisCategory(rt, chat, { cat: p[2], page: Number(p[3]) || 0 }); return true; }
  if (kind === 'idx') { await openCatalog(rt, chat, { page: Number(arg) || 0 }); return true; }
  if (kind === 'cmd') { await openFarisCommand(rt, chat, p.slice(2).join('|')); return true; }

  if (kind === 'off') {
    const off = rt.rec?.disabledCmds || [];
    if (!off.length) { await rt.sock.sendMessage(chat, { text: '✅ لا توجد أوامر موقوفة — كل الأوامر تعمل.' }); return true; }
    const rows = off.slice(0, 10).map((n) => ({ id: `ac2|tog|${n}`, title: cut(`⛔ ${P(rt)}${n}`, 24), description: 'اضغط لإعادة تشغيله' }));
    await sendListMenu(rt.sock, chat, {
      title: '⛔ الأوامر الموقوفة', body: `${off.length} أمر موقوف — اضغط أي أمر لإعادة تشغيله فوراً.`,
      footer: 'تشغيل فوري', buttonText: '☰ الموقوفة', rows, sectionPrefix: '⛔ الموقوفة',
    });
    return true;
  }

  if (kind === 'tog') {
    const name = p.slice(2).join('|');
    const def = resolve(name);
    const target = def?.name || name;
    const on = toggle(rt, target);
    await rt.sock.sendMessage(chat, { text: `${on ? '✅ تم تشغيل' : '⛔ تم إيقاف'} الأمر *${P(rt)}${target}*\n│ يسري فوراً بلا إعادة تشغيل.` }).catch(() => {});
    await openFarisCommand(rt, chat, target);
    return true;
  }

  if (kind === 'run') {
    const name = p.slice(2).join('|');
    const def = resolve(name);
    if (!def) { await rt.sock.sendMessage(chat, { text: '⚠️ الأمر غير موجود' }); return true; }
    if (isStopped(rt, def.name)) { await rt.sock.sendMessage(chat, { text: '⛔ هذا الأمر موقوف — شغّله أولاً.' }); return true; }
    try {
      rt.outgoing ||= new Set();
      const pseudo = { ...msg, key: { ...msg.key, fromMe: true }, message: { conversation: `${P(rt)}${def.name}` }, pushName: msg.pushName || '' };
      await exec(def, pseudo);
    } catch (e) {
      await rt.sock.sendMessage(chat, { text: `⚠️ فشل تنفيذ ${def.name}: ${String(e.message || e).slice(0, 200)}` }).catch(() => {});
    }
    return true;
  }

  if (kind === 'item') {
    const item = mapped[Number(arg)];
    if (!item) { await rt.sock.sendMessage(chat, { text: '⚠️ الكود غير موجود في الفهرس.' }); return true; }
    if (item.real && !isStopped(rt, item.real)) {
      const rows = [
        { id: `ac2|run|${item.real}`, title: `▶️ تنفيذ ${P(rt)}${item.real}`, description: cut('تشغيل الأمر الفعلي المطابق لهذا الكود', 72) },
        { id: `ac2|cmd|${item.real}`, title: '⚙️ لوحة الأمر (تشغيل/إيقاف)', description: cut(item.real, 72) },
        { id: `ac2|idx|0`, title: '↩️ رجوع للفهرس', description: 'الفهرس الكامل' },
      ];
      await rt.sock.sendMessage(chat, {
        text: `📄 *${cut(item.title, 100)}*\n│ أمر فعلي مطابق: *${P(rt)}${item.real}*\n│ ${cut(item.description || 'بلا وصف', 500)}\n│ صفحة الكود: ${item.url}`,
      }).catch(() => {});
      await sendListMenu(rt.sock, chat, {
        title: cut(item.title, 60), body: `له أمر تنفيذي حقيقي في هذه النسخة: ${P(rt)}${item.real}`,
        footer: 'اختر إجراءً', buttonText: '☰ خيارات', rows,
      });
      return true;
    }
    await rt.sock.sendMessage(chat, {
      text: `📄 *${cut(item.title, 100)}*\n│ اللغة: ${item.language || 'غير محددة'}\n│ ${cut(item.description || 'لا يوجد وصف منشور.', 700)}\n│ صفحة الكود: ${item.url}\n\nℹ️ هذا الكود منشور على الموقع ولا يوجد له أمر تنفيذي مطابق في هذه النسخة، لذلك لا يُنفَّذ داخل الرقم (لن أُرسل لك وهم تنفيذ).`,
    }).catch(() => {});
    return true;
  }

  return true;
}

reg({
  name: 'فارس',
  alias: ['arabcode', 'الاوامر_الفعليه'],
  cat: 'قائمة فارس',
  owner: true,
  desc: 'مركز أوامر فعلي: كل أمر يُنفَّذ أو يُوقَف من القائمة + فهرس Arab Code',
  usage: '.فارس [رقم الصفحة]',
  run: async (c) => {
    const rt = c.manager?.get?.(c.session?.id);
    if (!rt) return c.reply('⚠️ لا توجد جلسة واتساب متصلة لعرض القائمة.');
    const pageArg = Number(normalizeDigits(String(c.args?.[0] || 1)));
    return openFarisMenu(rt, c.chat, { page: Math.max(0, (Number.isFinite(pageArg) ? pageArg : 1) - 1), quoted: c.message });
  },
});

export default { openFarisMenu, openFarisCategory, openFarisCommand, openCatalog, handleFaris };
