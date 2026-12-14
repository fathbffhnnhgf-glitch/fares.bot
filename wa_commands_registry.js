import { config } from './config.js';
import * as db from './db_store.js';

/** Registry of WhatsApp commands - data definitions loaded once at startup. */
const MAP = new Map();
// كل الأوامر أصبحت لها تنفيذات حقيقية — قائمة الحجب فارغة.
const UNSUPPORTED = new Set([]);
export const CATS = [];

function ensureCat(cat) {
  let c = CATS.find((x) => x.name === cat);
  if (!c) {
    c = { name: cat, commands: [] };
    CATS.push(c);
  }
  return c;
}

/**
 * Register a real command.
 * @param {{name:string, alias?:string[], cat:string, desc:string, usage?:string,
 *          owner?:boolean, admin?:boolean, group?:boolean, run:Function}} def
 */
export function reg(def) {
  if (!def || !def.name || typeof def.run !== 'function') {
    throw new Error(`bad command definition: ${def && def.name}`);
  }
  if (UNSUPPORTED.has(def.name) || MAP.has(def.name)) return def;
  const names = [def.name, ...(def.alias || [])].map((n) => String(n).trim()).filter(Boolean);
  for (const n of names) {
    if (MAP.has(n)) continue;
    MAP.set(n, def);
  }
  const c = ensureCat(def.cat || 'متنوع');
  if (!c.commands.includes(def.name)) c.commands.push(def.name);
  return def;
}

/** Register a batch: [[name, desc, run, opts], ...] */
export function regTable(cat, rows) {
  for (const row of rows) {
    const [name, desc, run, opts = {}] = row;
    reg({
      name,
      cat,
      desc,
      usage: opts.usage,
      alias: opts.alias,
      owner: !!opts.owner,
      admin: !!opts.admin,
      group: !!opts.group,
      run,
    });
  }
}

/** أوامر مخصصة من موقع الإعدادات (تُحفظ في قاعدة البيانات وتُنفَّذ فوراً) */
function customGet(name) {
  const list = db.get().customCommands || [];
  const hit = list.find((c) => c.name === String(name || '').trim());
  if (!hit) return null;
  return {
    name: hit.name, cat: 'مخصصة', desc: 'أمر مخصص من موقع الإعدادات',
    run: async (c) => c.reply(hit.text),
  };
}

/** Actual aliases in the dispatch map, not merely decorative metadata. */
export function aliasesOf(name) {
  const def = MAP.get(String(name || '').trim());
  if (!def) return [];
  return [...MAP.entries()].filter(([key, value]) => value === def && key !== def.name).map(([key]) => key);
}
export function addAliases(name, aliases = []) {
  const def = MAP.get(name);
  if (!def) throw new Error(`Unknown command: ${name}`);
  for (const raw of aliases) {
    const alias = String(raw || '').trim();
    if (alias && !MAP.has(alias)) MAP.set(alias, def);
  }
  return def;
}

export const get = (name) => MAP.get(String(name || '').trim()) || customGet(name);
export const list = () => Array.from(new Set(Array.from(MAP.values()))).filter((d) => d.name);
export const count = () => list().length;
export const prefix = () => config.prefix;

export function names() {
  return list().map((d) => d.name);
}

/** Build the `.الاوامر` menu, paginated by category. */
export function menuPages({ perPage = 26, customPrefix = prefix() } = {}) {
  const P = customPrefix;
  const customs = db.get().customCommands || [];
  const total = count() + customs.length;
  const head =
    `╭─「 *قائمة الأوامر* 」\n` +
    `│ 📚 الإجمالي: *${total}* أمر\n` +
    `│ 🔤 البادئة: *${P}*\n` +
    `│ ✍️ مثال: *${P}ping*\n` +
    `╰────────────────\n`;

  const pages = [];
  const pushPages = (catName, items) => {
    for (let i = 0; i < items.length; i += perPage) {
      const slice = items.slice(i, i + perPage);
      const body = slice
        .map((n, idx) => `│ ${String(i + idx + 1).padStart(3, '0')} ▪ ${P}${n}`)
        .join('\n');
      pages.push(
        `${head}\n*${catName}* (${i + 1}-${i + slice.length}/${items.length})\n${body}\n` +
          `╰────────────────\nصفحة ${pages.length + 1}`
      );
    }
  };
  for (const cat of CATS) pushPages(cat.name, cat.commands);
  if (customs.length) pushPages('مخصصة (من الموقع)', customs.map((c) => c.name));
  return pages;
}

/** Resolve a command name tolerantly (ignores case/diacritics/leading dots). */
export function resolve(raw) {
  const t = String(raw || '').replace(/^[.!/#]/, '').trim();
  if (MAP.has(t)) return MAP.get(t);
  const lower = t.toLowerCase();
  for (const [k, v] of MAP) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}
