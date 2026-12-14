import { reg } from './wa_commands_registry.js';
import { prefix } from './wa_commands_registry.js';

const P = () => prefix();

/* ================================================================
 * Generic, REAL implementations used by the big command families.
 * Each registered command maps to a concrete function + argument,
 * so nothing here is decorative filler.
 * ================================================================ */

const out = (fn) => async (c) => {
  try {
    const v = await fn(c);
    return c.reply(typeof v === 'string' ? v : String(v));
  } catch (e) {
    return c.reply(`⚠️ ${e.message}`);
  }
};

const need = (c, hint) => {
  if (!c.text) throw new Error(`اكتب بعد الأمر: ${hint}`);
  return c.text;
};

/* ---------------------------- نصوص ---------------------------- */
const TEXT = [
  ['كبير', 'تحويل النص إلى أحرف كبيرة', (t) => t.toUpperCase()],
  ['صغير', 'تحويل النص إلى أحرف صغيرة', (t) => t.toLowerCase()],
  ['عكس', 'عكس ترتيب أحرف النص', (t) => [...t].reverse().join('')],
  ['عكس-كلمات', 'عكس ترتيب الكلمات', (t) => t.split(/\s+/).reverse().join(' ')],
  ['عنوان', 'تحويل النص إلى Title Case', (t) => t.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase())],
  ['حروف-كبيرة-أولى', 'تكبير أول حرف من كل جملة', (t) => t.replace(/(^\s*\w|[.!?]\s*\w)/g, (x) => x.toUpperCase())],
  ['بدون-مسافات', 'حذف المسافات الزائدة', (t) => t.replace(/\s+/g, ' ').trim()],
  ['احذف-المسافات', 'حذف كل المسافات', (t) => t.replace(/\s/g, '')],
  ['عدد-الحروف', 'عدّ الأحرف', (t) => `🔠 ${[...t].length} حرف`],
  ['عدد-الكلمات', 'عدّ الكلمات', (t) => `📝 ${t.split(/\s+/).filter(Boolean).length} كلمة`],
  ['عدد-الاسطر', 'عدّ الأسطر', (t) => `📄 ${t.split(/\n/).length} سطر`],
  ['مقلوب-كل-سطر', 'عكس كل سطر على حدة', (t) => t.split('\n').map((l) => [...l].reverse().join('')).join('\n')],
  ['مرتب', 'ترتيب الأسطر أبجدياً', (t) => t.split('\n').sort((a, b) => a.localeCompare(b, 'ar')).join('\n')],
  ['مرتب-عكسي', 'ترتيب الأسطر عكسياً', (t) => t.split('\n').sort((a, b) => b.localeCompare(a, 'ar')).join('\n')],
  ['بدون-تكرار', 'حذف الأسطر المكررة', (t) => [...new Set(t.split('\n'))].join('\n')],
  ['بدون-فراغات', 'حذف الأسطر الفارغة', (t) => t.split('\n').filter((l) => l.trim()).join('\n')],
  ['اقتباس', 'تغليف النص في اقتباس', (t) => `> ${t.split('\n').join('\n> ')}`],
  ['كود', 'تغليف النص في بلوك كود', (t) => '```\n' + t + '\n```'],
  ['عريض', 'تحويل النص إلى عريض', (t) => `*${t}*`],
  ['مائل', 'تحويل النص إلى مائل', (t) => `_${t}_`],
  ['مشطوب', 'نص مشطوب', (t) => `~${t}~`],
  ['احادى-المسافة', 'إزالة المسافات بين الأحرف', (t) => t.split('').join(' ')],
  ['نقطي', 'تحويل كل حرف إلى نقطة', (t) => t.replace(/\S/g, '•')],
  ['نجوم', 'إخفاء النص بنجوم', (t) => t.replace(/\S/g, '*')],
  ['اطول-كلمة', 'أطول كلمة في النص', (t) => t.split(/\s+/).sort((a, b) => b.length - a.length)[0] || '—'],
  ['اقصر-كلمة', 'أقصر كلمة في النص', (t) => t.split(/\s+/).sort((a, b) => a.length - b.length)[0] || '—'],
  ['كلمات-فريدة', 'عدد الكلمات الفريدة', (t) => `✨ ${new Set(t.split(/\s+/)).size} كلمة فريدة`],
  ['تكرار', 'تكرار النص عدداً من المرات', null],
  ['عد-حرف', 'عدد مرات ظهور حرف', null],
  ['استبدال', 'استبدال كلمة بأخرى', null],
  ['قص', 'قص أول N حرف', null],
  ['اخر', 'آخر N حرف', null],
  ['سطر', 'رقم السطر المطلوب', null],
  ['حروف-فريدة', 'عدد الأحرف الفريدة', (t) => `🎯 ${new Set([...t]).size} حرف فريد`],
  ['بدون-ارقام', 'حذف الأرقام من النص', (t) => t.replace(/\d/g, '')],
  ['بدون-رموز', 'حذف الرموز الخاصة', (t) => t.replace(/[^\p{L}\p{N}\s]/gu, '')],
  ['بدون-عربي', 'حذف الحروف العربية', (t) => t.replace(/[\u0600-\u06FF]/g, '')],
  ['فقط-عربي', 'إبقاء الحروف العربية فقط', (t) => t.replace(/[^\u0600-\u06FF\s]/g, '')],
  ['فقط-انجليزي', 'إبقاء الحروف الإنجليزية فقط', (t) => t.replace(/[^A-Za-z\s]/g, '')],
  ['فقط-ارقام', 'إبقاء الأرقام فقط', (t) => t.replace(/\D/g, '')],
  ['حروف-عربية', 'عدّ الحروف العربية', (t) => `🇸🇦 ${(t.match(/[\u0600-\u06FF]/g) || []).length} حرف عربي`],
  ['طول-بايت', 'حجم النص بالبايت', (t) => `📦 ${Buffer.byteLength(t, 'utf8')} بايت`],
  ['عكس-اسطر', 'عكس ترتيب الأسطر', (t) => t.split('\n').reverse().join('\n')],
  ['مختصر', 'أول 100 حرف مع نقاط', (t) => (t.length > 100 ? t.slice(0, 100) + '…' : t)],
  ['جدول', 'تحويل الأسطر إلى جدول مرقّم', (t) => t.split('\n').map((l, i) => `${i + 1}️⃣ ${l}`).join('\n')],
  ['نقاط', 'تحويل الأسطر إلى نقاط', (t) => t.split('\n').map((l) => `• ${l}`).join('\n')],
  ['ارقام-عربيه', 'تحويل الأرقام إلى عربية', (t) => t.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])],
  ['تكرار-حرف', 'تكرار حرف بعدد مرات', null],
  ['فراغات-شرط', 'استبدال الأسطر الفارغة بفاصل', (t) => t.replace(/\n{2,}/g, '\n—\n')],
  ['نص-عشوائي', 'سطر عشوائي من النص', (t) => { const a = t.split('\n'); return a[Math.floor(Math.random() * a.length)]; }],
  ['تشكيل-حذف', 'حذف التشكيل من النص العربي', (t) => t.replace(/[\u064B-\u0652\u0670]/g, '')],
  ['همزات', 'توحيد الهمزات (أإآ ← ا)', (t) => t.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')],
  ['بحث-نص', 'عدد مرات ظهور كلمة', null],
  ['نسبة-تكرار', 'نسبة ظهور كلمة من الكلمات', null],
  ['تنسيق-هاتف', 'تنظيم رقم هاتف', (t) => t.replace(/(\d{3})(\d{3})(\d+)/, '+$1 $2 $3')],
  ['تنسيق-اسم', 'تنظيم اسم (الأول والأخير)', (t) => { const a = t.trim().split(/\s+/); return a.length > 2 ? `${a[0]} ${a[a.length - 1]}` : t; }],
  ['عكس-كلمة', 'عكس كل كلمة مع بقاء الترتيب', (t) => t.split(/\s+/).map((w) => [...w].reverse().join('')).join(' ')],
  ['مقارنة', 'مقارنة نصين (أ | ب)', (t) => { const [a, b] = t.split('|'); if (!b) throw new Error('اكتب: نص1 | نص2'); return a.trim() === b.trim() ? '✅ متطابقان' : '❌ مختلفان'; }],
];

const SIMPLE = [];
for (const [name, desc, fn] of TEXT) {
  if (fn) {
    SIMPLE.push([name, desc, out((c) => fn(need(c, `${P()}${name} النص`))), { usage: `${P()}${name} النص` }]);
  }
}

// الطبقة الثانية: أوامر تحتاج معاملات
SIMPLE.push(
  ['تكرار', 'تكرار النص N مرة', out((c) => {
    const [n, ...rest] = c.args;
    const t = rest.join(' ') || '—';
    const times = Math.min(Math.max(Number(n) || 1, 1), 30);
    return Array(times).fill(t).join(' ');
  }), { usage: `${P()}تكرار 3 نص` }],
  ['عد-حرف', 'عدد مرات ظهور حرف', out((c) => {
    const ch = c.args[0]; const t = c.args.slice(1).join(' ');
    if (!ch || !t) throw new Error('اكتب: حرف نص');
    return `🔎 "${ch}" تكرر ${[...t].filter((x) => x === ch).length} مرة`;
  }), { usage: `${P()}عد-حرف ا نص` }],
  ['استبدال', 'استبدال كلمة', out((c) => {
    const [a, b, ...rest] = c.args; const t = rest.join(' ');
    if (!a || b === undefined || !t) throw new Error('اكتب: قديم جديد النص');
    return t.split(a).join(b);
  }), { usage: `${P()}استبدال قديم جديد النص` }],
  ['قص', 'قص أول N حرف', out((c) => need(c, 'N نص').split(' ').slice(1).join(' ').slice(0, Number(c.args[0]) || 10)), { usage: `${P()}قص 10 النص` }],
  ['اخر', 'آخر N حرف', out((c) => {
    const t = c.args.slice(1).join(' ');
    return t.slice(-(Number(c.args[0]) || 10));
  }), { usage: `${P()}اخر 10 النص` }],
  ['سطر', 'جلب سطر برقمه', out((c) => {
    const t = c.args.slice(1).join(' ');
    const line = t.split('\n')[Number(c.args[0]) - 1];
    return line || '⚠️ السطر غير موجود';
  }), { usage: `${P()}سطر 2 النص` }],
  ['تكرار-حرف', 'تكرار حرف N مرة', out((c) => String(c.args[1] || '*').repeat(Math.min(Number(c.args[0]) || 5, 200))), { usage: `${P()}تكرار-حرف 10 *` }],
  ['بحث-نص', 'عدد مرات ظهور كلمة', out((c) => {
    const w = c.args[0]; const t = c.args.slice(1).join(' ');
    if (!w) throw new Error('اكتب الكلمة');
    return `🔎 "${w}": ${(t.match(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length} مرة`;
  }), { usage: `${P()}بحث-نص كلمة النص` }],
  ['نسبة-تكرار', 'نسبة كلمة من إجمالي الكلمات', out((c) => {
    const w = c.args[0]; const words = c.args.slice(1);
    if (!w || !words.length) throw new Error('اكتب: كلمة نص');
    const n = words.filter((x) => x === w).length;
    return `📊 ${((n / words.length) * 100).toFixed(1)}%`;
  }), { usage: `${P()}نسبة-تكرار كلمة نص` }]
);

/* ---------------------------- ترميز ---------------------------- */
const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..' };

reg({ name: 'ترميز', alias: ['base64'], cat: 'ترميز', desc: 'ترميز النص Base64', usage: `${P()}ترميز نص`, run: out((c) => Buffer.from(need(c, 'النص')).toString('base64')) });
reg({ name: 'فك-الترميز', alias: ['unbase64'], cat: 'ترميز', desc: 'فك ترميز Base64', run: out((c) => Buffer.from(need(c, 'Base64'), 'base64').toString('utf8')) });
reg({ name: 'هيكس', alias: ['hex'], cat: 'ترميز', desc: 'تحويل النص إلى HEX', run: out((c) => Buffer.from(need(c, 'النص')).toString('hex')) });
reg({ name: 'فك-هيكس', cat: 'ترميز', desc: 'تحويل HEX إلى نص', run: out((c) => Buffer.from(need(c, 'hex'), 'hex').toString('utf8')) });
reg({ name: 'ثنائي', alias: ['binary'], cat: 'ترميز', desc: 'تحويل النص إلى ثنائي', run: out((c) => [...need(c, 'النص')].map((ch) => ch.charCodeAt(0).toString(2).padStart(8, '0')).join(' ')) });
reg({ name: 'فك-ثنائي', cat: 'ترميز', desc: 'تحويل الثنائي إلى نص', run: out((c) => need(c, 'ثنائي').split(/\s+/).map((b) => String.fromCharCode(parseInt(b, 2))).join('')) });
reg({ name: 'رابط-ترميز', alias: ['urlencode'], cat: 'ترميز', desc: 'ترميز نص لرابط', run: out((c) => encodeURIComponent(need(c, 'النص'))) });
reg({ name: 'رابط-فك', alias: ['urldecode'], cat: 'ترميز', desc: 'فك ترميز الرابط', run: out((c) => decodeURIComponent(need(c, 'الرابط'))) });
reg({ name: 'مورس', cat: 'ترميز', desc: 'تحويل النص إلى شيفرة مورس', run: out((c) => need(c, 'نص').toLowerCase().split('').map((ch) => MORSE[ch] || (/ /.test(ch) ? '/' : '')).filter(Boolean).join(' ')) });
reg({ name: 'فك-مورس', cat: 'ترميز', desc: 'فك شيفرة مورس', run: out((c) => {
  const rev = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
  return need(c, 'مورس').split(/\s+/).map((x) => (x === '/' ? ' ' : rev[x] || '')).join('');
}) });
reg({ name: 'قيصر', cat: 'ترميز', desc: 'تشفير قيصر بإزاحة', usage: `${P()}قيصر 3 النص`, run: out((c) => {
  const k = Number(c.args[0]) || 3; const t = c.args.slice(1).join(' ') || need(c, 'النص');
  return t.replace(/[a-z]/gi, (ch) => String.fromCharCode(((ch.charCodeAt(0) - (ch <= 'Z' ? 65 : 97) + (k % 26) + 26) % 26) + (ch <= 'Z' ? 65 : 97)));
}) });
reg({ name: 'فك-قيصر', cat: 'ترميز', desc: 'فك تشفير قيصر', usage: `${P()}فك-قيصر 3 النص`, run: out((c) => {
  const k = Number(c.args[0]) || 3; const t = c.args.slice(1).join(' ') || need(c, 'النص');
  return t.replace(/[a-z]/gi, (ch) => String.fromCharCode(((ch.charCodeAt(0) - (ch <= 'Z' ? 65 : 97) - (k % 26) + 26) % 26) + (ch <= 'Z' ? 65 : 97)));
}) });
reg({ name: 'روت13', cat: 'ترميز', desc: 'تشفير ROT13', run: out((c) => need(c, 'النص').replace(/[a-z]/gi, (ch) => String.fromCharCode(((ch.charCodeAt(0) - (ch <= 'Z' ? 65 : 97) + 13) % 26) + (ch <= 'Z' ? 65 : 97)))) });
reg({ name: 'md5', cat: 'ترميز', desc: 'بصمة MD5 للنص', run: out(async (c) => {
  const { createHash } = await import('node:crypto');
  return createHash('md5').update(need(c, 'النص')).digest('hex');
}) });
reg({ name: 'sha1', cat: 'ترميز', desc: 'بصمة SHA1', run: out(async (c) => {
  const { createHash } = await import('node:crypto');
  return createHash('sha1').update(need(c, 'النص')).digest('hex');
}) });
reg({ name: 'sha256', cat: 'ترميز', desc: 'بصمة SHA256', run: out(async (c) => {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(need(c, 'النص')).digest('hex');
}) });
reg({ name: 'sha512', cat: 'ترميز', desc: 'بصمة SHA512', run: out(async (c) => {
  const { createHash } = await import('node:crypto');
  return createHash('sha512').update(need(c, 'النص')).digest('hex');
}) });
reg({ name: 'uuid', cat: 'ترميز', desc: 'توليد UUID v4', run: out(async () => (await import('node:crypto')).randomUUID()) });
reg({ name: 'كلمه-سر', alias: ['password'], cat: 'ترميز', desc: 'توليد كلمة مرور قوية', usage: `${P()}كلمه-سر 16`, run: out((c) => {
  const len = Math.min(Math.max(Number(c.args[0]) || 16, 8), 64);
  const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?';
  return '🔐 ' + Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}) });
reg({ name: 'بصمه', cat: 'ترميز', desc: 'بصمة قصيرة للنص', run: out((c) => {
  let h = 0; const t = need(c, 'النص');
  for (let i = 0; i < t.length; i += 1) h = (h * 31 + t.charCodeAt(i)) | 0;
  return '#' + Math.abs(h).toString(16).padStart(8, '0');
}) });
reg({ name: 'جزر', cat: 'ترميز', desc: 'ترميز ROT47', run: out((c) => need(c, 'النص').replace(/[!-~]/g, (ch) => String.fromCharCode(((ch.charCodeAt(0) - 33 + 47) % 94) + 33))) });
reg({ name: 'ascii', cat: 'ترميز', desc: 'أكواد ASCII للنص', run: out((c) => [...need(c, 'النص')].map((x) => x.charCodeAt(0)).join(' ')) });
reg({ name: 'من-ascii', cat: 'ترميز', desc: 'تحويل أكواد ASCII إلى نص', run: out((c) => need(c, 'أرقام').split(/\s+/).map((n) => String.fromCharCode(Number(n))).join('')) });
reg({ name: 'عكس-ترميز', cat: 'ترميز', desc: 'ترميز عكسي (Reverse Base64)', run: out((c) => Buffer.from([...need(c, 'النص')].reverse().join('')).toString('base64')) });
reg({ name: 'تجزيء', cat: 'ترميز', desc: 'تجزئة JWT-like', run: out((c) => Buffer.from(JSON.stringify({ t: need(c, 'النص'), iat: Date.now() })).toString('base64url')) });
reg({ name: 'هيكس-لون', cat: 'ترميز', desc: 'تحويل لون HEX إلى RGB', run: out((c) => {
  const h = need(c, '#RRGGBB').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error('صيغة غير صحيحة');
  return `RGB(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`;
}) });
reg({ name: 'rgb-لون', cat: 'ترميز', desc: 'تحويل RGB إلى HEX', usage: `${P()}rgb-لون 255 0 0`, run: out((c) => {
  const [r, g, b] = c.args.map(Number);
  if ([r, g, b].some((x) => Number.isNaN(x))) throw new Error('اكتب: R G B');
  return '#' + [r, g, b].map((x) => Math.min(255, Math.max(0, x)).toString(16).padStart(2, '0')).join('').toUpperCase();
}) });
reg({ name: 'بايت-نص', cat: 'ترميز', desc: 'تحويل بايت إلى نص', run: out((c) => Buffer.from(need(c, 'أرقام').split(/[,\s]+/).map(Number)).toString('utf8')) });
reg({ name: 'نص-بايت', cat: 'ترميز', desc: 'بايتات النص', run: out((c) => [...Buffer.from(need(c, 'النص'))].join(' ')) });
reg({ name: 'عنوان-مختصر', cat: 'ترميز', desc: 'توليد slug من نص', run: out((c) => need(c, 'النص').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')) });
reg({ name: 'json', cat: 'ترميز', desc: 'تنسيق JSON', run: out((c) => JSON.stringify(JSON.parse(need(c, 'JSON')), null, 2)) });
reg({ name: 'فك-json', cat: 'ترميز', desc: 'ضغط JSON إلى سطر واحد', run: out((c) => JSON.stringify(JSON.parse(need(c, 'JSON')))) });
reg({ name: 'تحقق-json', cat: 'ترميز', desc: 'التحقق من صحة JSON', run: out((c) => { try { JSON.parse(need(c, 'JSON')); return '✅ JSON صحيح'; } catch (e) { return `❌ ${e.message}`; } }) });

/* ---------------------------- رياضيات ---------------------------- */
const M = [
  ['جذر', 'الجذر التربيعي', (n) => `√${n} = ${Math.sqrt(n)}`],
  ['مربع', 'مربع الرقم', (n) => `${n}² = ${n * n}`],
  ['مكعب', 'مكعب الرقم', (n) => `${n}³ = ${n ** 3}`],
  ['لوغاريتم', 'اللوغاريتم الطبيعي', (n) => `ln(${n}) = ${Math.log(n).toFixed(6)}`],
  ['جا', 'الجيب (sin) بالدرجات', (n) => `sin(${n}°) = ${Math.sin((n * Math.PI) / 180).toFixed(6)}`],
  ['جتا', 'الجيب التمام', (n) => `cos(${n}°) = ${Math.cos((n * Math.PI) / 180).toFixed(6)}`],
  ['ظا', 'الظل', (n) => `tan(${n}°) = ${Math.tan((n * Math.PI) / 180).toFixed(6)}`],
  ['مطلق', 'القيمة المطلقة', (n) => `|${n}| = ${Math.abs(n)}`],
  ['تقريب', 'تقريب لأقرب عدد صحيح', (n) => `≈ ${Math.round(n)}`],
  ['تقريب-اعلى', 'تقريب لأعلى', (n) => `↑ ${Math.ceil(n)}`],
  ['تقريب-اسفل', 'تقريب لأسفل', (n) => `↓ ${Math.floor(n)}`],
  ['اسي', 'e أس الرقم', (n) => `e^${n} = ${Math.exp(n).toExponential(6)}`],
  ['عشري-ثنائي', 'تحويل عشري إلى ثنائي', (n) => n.toString(2)],
  ['عشري-ثماني', 'تحويل عشري إلى ثماني', (n) => n.toString(8)],
  ['عشري-ستة-عشر', 'تحويل عشري إلى HEX', (n) => n.toString(16).toUpperCase()],
  ['زوجي', 'هل الرقم زوجي؟', (n) => (n % 2 === 0 ? '✅ زوجي' : '❌ فردي')],
  ['موجب', 'هل الرقم موجب؟', (n) => (n > 0 ? '➕ موجب' : n < 0 ? '➖ سالب' : '⚪ صفر')],
];
const MATHROWS = M.map(([name, desc, fn]) => [name, desc, out((c) => {
  const n = Number(c.args[0]);
  if (Number.isNaN(n)) throw new Error('أرسل رقماً صحيحاً');
  return fn(n);
}), { cat: 'رياضيات', usage: `${P()}${name} 25` }]);

MATHROWS.push(
  ['اولي', 'هل الرقم أولي؟', out((c) => {
    const n = Number(c.args[0]);
    if (Math.abs(n) > 1000000) throw new Error('الحد 1000000');
    if (!Number.isInteger(n) || n < 2) return '❌ ليس أولياً';
    for (let i = 2; i * i <= n; i += 1) if (n % i === 0) return `❌ ليس أولياً (يقبل القسمة على ${i})`;
    return '✅ عدد أولي';
  }), { cat: 'رياضيات' }],
  ['عامل', 'تحليل الرقم إلى عوامله', out((c) => {
    let n = Math.abs(Number(c.args[0]));
    if (n > 1000000) throw new Error('الحد 1000000');
    if (!Number.isInteger(n) || n < 2) throw new Error('رقم غير صالح');
    const f = []; let d = 2;
    while (d * d <= n) { while (n % d === 0) { f.push(d); n /= d; } d += 1; }
    if (n > 1) f.push(n);
    return f.join(' × ');
  }), { cat: 'رياضيات' }],
  ['مضروب', 'المضروب n!', out((c) => {
    const n = Number(c.args[0]);
    if (n < 0 || n > 170) throw new Error('المدى 0..170');
    let r = 1; for (let i = 2; i <= n; i += 1) r *= i;
    return `${n}! = ${r}`;
  }), { cat: 'رياضيات' }],
  ['فيبوناتشي', 'أول N من متتالية فيبوناتشي', out((c) => {
    const n = Math.min(Number(c.args[0]) || 10, 40);
    const a = [0, 1]; while (a.length < n) a.push(a[a.length - 1] + a[a.length - 2]);
    return a.slice(0, n).join(', ');
  }), { cat: 'رياضيات' }],
  ['قاسم-مشترك', 'القاسم المشترك الأكبر', out((c) => {
    const g = (a, b) => (b ? g(b, a % b) : a);
    return `GCD = ${g(Math.abs(+c.args[0]), Math.abs(+c.args[1]))}`;
  }), { cat: 'رياضيات' }],
  ['مضاعف-مشترك', 'المضاعف المشترك الأصغر', out((c) => {
    const g = (a, b) => (b ? g(b, a % b) : a);
    const a = Math.abs(+c.args[0]); const b = Math.abs(+c.args[1]);
    return `LCM = ${(a * b) / g(a, b)}`;
  }), { cat: 'رياضيات' }],
  ['متوسط', 'المتوسط الحسابي', out((c) => { const a = c.args.map(Number).filter((x) => !Number.isNaN(x)); return `📊 ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2)}`; }), { cat: 'رياضيات' }],
  ['مجموع', 'مجموع الأرقام', out((c) => `➕ ${c.args.map(Number).filter((x) => !Number.isNaN(x)).reduce((x, y) => x + y, 0)}`), { cat: 'رياضيات' }],
  ['اصغر', 'أصغر رقم', out((c) => `⬇️ ${Math.min(...c.args.map(Number))}`), { cat: 'رياضيات' }],
  ['اكبر', 'أكبر رقم', out((c) => `⬆️ ${Math.max(...c.args.map(Number))}`), { cat: 'رياضيات' }],
  ['نسبه', 'نسبة مئوية من رقم', out((c) => `${c.args[0]}% من ${c.args[1]} = ${((+c.args[0] / 100) * +c.args[1]).toFixed(2)}`), { cat: 'رياضيات' }],
  ['زياده', 'زيادة نسبة مئوية', out((c) => `${c.args[1]} + ${c.args[0]}% = ${(+c.args[1] * (1 + +c.args[0] / 100)).toFixed(2)}`), { cat: 'رياضيات' }],
  ['خصم', 'خصم نسبة مئوية', out((c) => `${c.args[1]} - ${c.args[0]}% = ${(+c.args[1] * (1 - +c.args[0] / 100)).toFixed(2)}`), { cat: 'رياضيات' }],
  ['روماني', 'تحويل رقم إلى روماني', out((c) => {
    let n = Math.min(Number(c.args[0]) || 0, 3999);
    const map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let s = ''; for (const [v, r] of map) while (n >= v) { s += r; n -= v; }
    return s || '—';
  }), { cat: 'رياضيات' }],
  ['من-روماني', 'فك الرقم الروماني', out((c) => {
    const t = need(c, 'XIV').toUpperCase();
    const v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let sum = 0;
    for (let i = 0; i < t.length; i += 1) sum += v[t[i]] < v[t[i + 1]] ? -v[t[i]] : v[t[i]];
    return String(sum);
  }), { cat: 'رياضيات' }],
  ['ثنائي-عشري', 'ثنائي إلى عشري', out((c) => String(parseInt(need(c, '1010'), 2))), { cat: 'رياضيات' }],
  ['ستة-عشر-عشري', 'HEX إلى عشري', out((c) => String(parseInt(need(c, 'FF'), 16))), { cat: 'رياضيات' }],
  ['ثماني-عشري', 'ثماني إلى عشري', out((c) => String(parseInt(need(c, '17'), 8))), { cat: 'رياضيات' }],
  ['متباينه', 'هل يمكن تكوين مثلث بالأطوال؟', out((c) => {
    const [a, b, d] = c.args.map(Number).sort((x, y) => x - y);
    return a + b > d ? '✅ يمكن' : '❌ لا يمكن';
  }), { cat: 'رياضيات' }],
  ['مساحه-دائره', 'مساحة دائرة بنصف القطر', out((c) => `⭕ ${(Math.PI * (+c.args[0]) ** 2).toFixed(2)}`), { cat: 'رياضيات' }],
  ['محيط-دائره', 'محيط دائرة', out((c) => `⭕ ${(2 * Math.PI * +c.args[0]).toFixed(2)}`), { cat: 'رياضيات' }],
  ['مساحه-مستطيل', 'مساحة مستطيل', out((c) => `▭ ${+c.args[0] * +c.args[1]}`), { cat: 'رياضيات' }],
  ['مساحه-مثلث', 'مساحة مثلث', out((c) => `🔺 ${((+c.args[0] * +c.args[1]) / 2).toFixed(2)}`), { cat: 'رياضيات' }],
  ['وتر', 'طول الوتر (فيثاغورس)', out((c) => `📐 ${Math.hypot(+c.args[0], +c.args[1]).toFixed(3)}`), { cat: 'رياضيات' }],
  ['فائده', 'فائدة بسيطة (مبلغ نسبة سنوات)', out((c) => {
    const [p, r, t] = c.args.map(Number);
    return `💰 الفائدة = ${((p * r * t) / 100).toFixed(2)} | الإجمالي = ${(p + (p * r * t) / 100).toFixed(2)}`;
  }), { cat: 'رياضيات' }],
  ['مركبه', 'فائدة مركبة سنوية', out((c) => {
    const [p, r, t] = c.args.map(Number);
    return `💰 ${(p * (1 + r / 100) ** t).toFixed(2)}`;
  }), { cat: 'رياضيات' }],
  ['احتمال', 'احتمال حدث (نجاح/إجمالي)', out((c) => `${((+c.args[0] / +c.args[1]) * 100).toFixed(2)}%`), { cat: 'رياضيات' }],
  ['تباين', 'الانحراف المعياري', out((c) => {
    const a = c.args.map(Number).filter((x) => !Number.isNaN(x));
    const m = a.reduce((x, y) => x + y, 0) / a.length;
    const v = a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length;
    return `σ = ${Math.sqrt(v).toFixed(4)}`;
  }), { cat: 'رياضيات' }],
  ['ضرب', 'حاصل ضرب رقمين', out((c) => `${+c.args[0] * +c.args[1]}`), { cat: 'رياضيات' }],
  ['قسمه', 'قسمة رقمين', out((c) => { if (+c.args[1] === 0) throw new Error('قسمة على صفر'); return `${String(Number((+c.args[0] / +c.args[1]).toFixed(6)))}`; }), { cat: 'رياضيات' }],
  ['باقي', 'باقي القسمة', out((c) => `${+c.args[0] % +c.args[1]}`), { cat: 'رياضيات' }],
  ['قوه', 'رفع رقم لأس', out((c) => `${(+c.args[0]) ** (+c.args[1])}`), { cat: 'رياضيات' }]
);

/* ---------------------------- وحدات ---------------------------- */
const UNITS = [
  ['كم-ميل', 'كم ← ميل', (v) => `${(v * 0.621371).toFixed(3)} mi`],
  ['ميل-كم', 'ميل ← كم', (v) => `${(v / 0.621371).toFixed(3)} km`],
  ['م-قدم', 'متر ← قدم', (v) => `${(v * 3.28084).toFixed(3)} ft`],
  ['قدم-م', 'قدم ← متر', (v) => `${(v / 3.28084).toFixed(3)} m`],
  ['كجم-رطل', 'كجم ← رطل', (v) => `${(v * 2.20462).toFixed(3)} lb`],
  ['رطل-كجم', 'رطل ← كجم', (v) => `${(v / 2.20462).toFixed(3)} kg`],
  ['سم-انش', 'سم ← إنش', (v) => `${(v / 2.54).toFixed(3)} in`],
  ['انش-سم', 'إنش ← سم', (v) => `${(v * 2.54).toFixed(3)} cm`],
  ['لتر-جالون', 'لتر ← جالون', (v) => `${(v * 0.264172).toFixed(3)} gal`],
  ['جالون-لتر', 'جالون ← لتر', (v) => `${(v / 0.264172).toFixed(3)} L`],
  ['مئوي-فهرنهايت', 'درجة مئوية ← فهرنهايت', (v) => `${((v * 9) / 5 + 32).toFixed(2)} °F`],
  ['فهرنهايت-مئوي', 'فهرنهايت ← مئوية', (v) => `${(((v - 32) * 5) / 9).toFixed(2)} °C`],
  ['بايت-كيلو', 'بايت ← كيلوبايت', (v) => `${(v / 1024).toFixed(3)} KB`],
  ['كيلو-ميجا', 'كيلوبايت ← ميجابايت', (v) => `${(v / 1024).toFixed(3)} MB`],
  ['ميجا-جيجا', 'ميجابايت ← جيجابايت', (v) => `${(v / 1024).toFixed(3)} GB`],
  ['جيجا-ميجا', 'جيجابايت ← ميجابايت', (v) => `${(v * 1024).toFixed(0)} MB`],
  ['ثانيه-دقيقه', 'ثانية ← دقيقة', (v) => `${(v / 60).toFixed(2)} min`],
  ['دقيقه-ساعه', 'دقيقة ← ساعة', (v) => `${(v / 60).toFixed(2)} h`],
  ['ساعه-يوم', 'ساعة ← يوم', (v) => `${(v / 24).toFixed(3)} d`],
  ['يوم-ساعه', 'يوم ← ساعة', (v) => `${(v * 24).toFixed(0)} h`],
  ['هكتار-متر', 'هكتار ← متر مربع', (v) => `${(v * 10000).toFixed(0)} m²`],
  ['متر-هكتار', 'متر مربع ← هكتار', (v) => `${(v / 10000).toFixed(4)} ha`],
  ['عقده-كم', 'عقدة ← كم/س', (v) => `${(v * 1.852).toFixed(2)} km/h`],
  ['كم-عقده', 'كم/س ← عقدة', (v) => `${(v / 1.852).toFixed(2)} kn`],
  ['ميل-متر', 'ميل ← متر', (v) => `${(v * 1609.34).toFixed(0)} m`],
  ['يارده-م', 'ياردة ← متر', (v) => `${(v * 0.9144).toFixed(3)} m`],
  ['باوند-اونصه', 'باوند ← أونصة', (v) => `${(v * 16).toFixed(1)} oz`],
  ['طن-كجم', 'طن ← كجم', (v) => `${(v * 1000).toFixed(0)} kg`],
  ['كجم-طن', 'كجم ← طن', (v) => `${(v / 1000).toFixed(3)} t`],
  ['مليلتر-لتر', 'مل ← لتر', (v) => `${(v / 1000).toFixed(3)} L`],
];
const UNITROWS = UNITS.map(([name, desc, fn]) => [name, desc, out((c) => {
  const v = Number(c.args[0]);
  if (Number.isNaN(v)) throw new Error('أرسل القيمة الرقمية');
  return `🔄 ${v} → ${fn(v)}`;
}), { cat: 'وحدات' }]);

/* ---------------------------- وقت ---------------------------- */
const timer = (c, ms, label) => {
  if (ms < 1000 || ms > 6 * 3600000) throw new Error('المدى: ثانية إلى 6 ساعات');
  const h = setTimeout(() => {
    c.sock.sendMessage(c.chat, { text: `⏰ *${label}*\nانتهى المؤقت.` }).catch(() => {});
  }, ms);
  if (h.unref) h.unref();
  return `✅ تم ضبط مؤقت ${label}: ${ms / 1000} ثانية`;
};
SIMPLE.push(
  ['الطابع-الزمني', 'الطابع الزمني الحالي (ms)', out(() => String(Date.now())), { cat: 'وقت' }],
  ['من-طابع', 'تحويل طابع زمني إلى تاريخ', out((c) => new Date(Number(c.args[0])).toLocaleString('ar-EG')), { cat: 'وقت' }],
  ['فرق-وقت', 'الفرق بين تاريخين YYYY-MM-DD', out((c) => {
    const a = new Date(c.args[0]); const b = new Date(c.args[1] || Date.now());
    if (Number.isNaN(a.getTime())) throw new Error('صيغة التاريخ YYYY-MM-DD');
    return `⏳ ${Math.abs(Math.round((b - a) / 86400000))} يوم`;
  }), { cat: 'وقت' }],
  ['عمري', 'حساب العمر من تاريخ الميلاد', out((c) => {
    const b = new Date(need(c, '1990-01-01'));
    if (Number.isNaN(b.getTime())) throw new Error('صيغة التاريخ YYYY-MM-DD');
    const d = new Date();
    let y = d.getFullYear() - b.getFullYear();
    if (d < new Date(d.getFullYear(), b.getMonth(), b.getDate())) y -= 1;
    return `🎂 ${y} سنة`;
  }), { cat: 'وقت' }],
  ['مؤقت-دقيقه', 'مؤقت بعدد الدقائق', out((c) => timer(c, (Number(c.args[0]) || 1) * 60000, 'مؤقت')), { cat: 'وقت' }],
  ['مؤقت-ساعه', 'مؤقت بعدد الساعات', out((c) => timer(c, (Number(c.args[0]) || 1) * 3600000, 'مؤقت')), { cat: 'وقت' }],
  ['يوم-اسبوع', 'اسم يوم الأسبوع لتاريخ', out((c) => {
    const d = c.args[0] ? new Date(c.args[0]) : new Date();
    return ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getDay()];
  }), { cat: 'وقت' }],
  ['كم-باقي', 'الأيام المتبقية لتاريخ', out((c) => {
    const t = new Date(need(c, 'YYYY-MM-DD'));
    return `📆 ${Math.ceil((t - Date.now()) / 86400000)} يوم`;
  }), { cat: 'وقت' }],
  ['بدايه-الشهر', 'أول يوم في الشهر', out(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('ar-EG'); }), { cat: 'وقت' }],
  ['نهايه-الشهر', 'آخر يوم في الشهر', out(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).toLocaleDateString('ar-EG'); }), { cat: 'وقت' }],
  ['بدايه-السنه', 'أول يوم في السنة', out(() => new Date(new Date().getFullYear(), 0, 1).toLocaleDateString('ar-EG')), { cat: 'وقت' }],
  ['اسبوع-السنه', 'رقم الأسبوع في السنة', out(() => {
    const d = new Date(); const start = new Date(d.getFullYear(), 0, 1);
    return `🗓️ الأسبوع ${Math.ceil(((d - start) / 86400000 + start.getDay() + 1) / 7)}`;
  }), { cat: 'وقت' }],
  ['توقيت-جرينتش', 'الوقت بتوقيت UTC', out(() => new Date().toUTCString()), { cat: 'وقت' }],
  ['فرق-توقيت', 'فرق توقيتك عن UTC', out(() => `🌍 UTC${-new Date().getTimezoneOffset() / 60 >= 0 ? '+' : ''}${-new Date().getTimezoneOffset() / 60}`), { cat: 'وقت' }],
  ['ثواني-لوقت', 'تحويل ثواني إلى ساعة:دقيقة', out((c) => {
    const s = Number(c.args[0]) || 0;
    return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }), { cat: 'وقت' }],
  ['اشهر-عربيه', 'أسماء الأشهر الميلادية', out(() => 'يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر'), { cat: 'وقت' }],
  ['ايام-عربيه', 'أسماء أيام الأسبوع', out(() => 'السبت الأحد الإثنين الثلاثاء الأربعاء الخميس الجمعة'), { cat: 'وقت' }]
);

/* registration ------------------------------------------------- */
for (const [name, desc, run, opts = {}] of SIMPLE) {
  reg({ name, alias: opts.alias, cat: opts.cat || 'نصوص', desc, usage: opts.usage, run });
}
for (const [name, desc, run, opts = {}] of MATHROWS) {
  reg({ name, cat: opts.cat || 'رياضيات', desc, usage: opts.usage || `${P()}${name} 25`, run });
}
for (const [name, desc, run, opts = {}] of UNITROWS) {
  reg({ name, cat: opts.cat || 'وحدات', desc, usage: `${P()}${name} 100`, run });
}
