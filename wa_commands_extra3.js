import { reg } from './wa_commands_registry.js';
import { prefix } from './wa_commands_registry.js';
import { prettyPhone } from './utils_format.js';

const P = () => prefix();
const out = (fn) => async (c) => {
  try { return c.reply(String(await fn(c))); } catch (e) { return c.reply(`⚠️ ${e.message}`); }
};
const need = (c, hint) => { if (!c.text) throw new Error(`اكتب بعد الأمر: ${hint}`); return c.text; };
const nums = (c) => c.args.map(Number).filter((x) => !Number.isNaN(x));

/* =========================================================
 * إحصاء وأرقام (٣٢ أمراً)
 * ========================================================= */
const STAT = [
  ['وسيط', 'الوسيط الحسابي', (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }],
  ['منوال', 'القيمة الأكثر تكراراً', (a) => { const m = new Map(); a.forEach((x) => m.set(x, (m.get(x) || 0) + 1)); return [...m.entries()].sort((x, y) => y[1] - x[1])[0][0]; }],
  ['مدى', 'الفرق بين الأكبر والأصغر', (a) => Math.max(...a) - Math.min(...a)],
  ['ترتيب-ارقام', 'ترتيب الأرقام تصاعدياً', (a) => [...a].sort((x, y) => x - y).join(' , ')],
  ['ترتيب-تنازلي', 'ترتيب الأرقام تنازلياً', (a) => [...a].sort((x, y) => y - x).join(' , ')],
  ['عكس-رقم', 'عكس أرقام العدد', (a) => [...String(a[0])].reverse().join('')],
  ['عدد-ارقام', 'عدد خانات العدد', (a) => String(Math.abs(a[0])).replace(/\D/g, '').length],
  ['مجموع-ارقام', 'مجموع خانات العدد', (a) => [...String(Math.abs(a[0]))].reduce((s, d) => s + (Number(d) || 0), 0)],
  ['تكرار-رقم', 'هل تتكرر الخانات؟', (a) => { const s = String(a[0]); return new Set(s).size === s.length ? 'لا تكرار ✅' : 'فيه تكرار 🔁'; }],
  ['تحقق-زوجيه', 'عدد الأرقام الزوجية في القائمة', (a) => `زوجي: ${a.filter((x) => x % 2 === 0).length} | فردي: ${a.filter((x) => x % 2 !== 0).length}`],
  ['جدول-ضرب', 'جدول ضرب رقم', (a) => Array.from({ length: 10 }, (_, i) => `${a[0]} × ${i + 1} = ${a[0] * (i + 1)}`).join('\n')],
  ['مربعات', 'مربعات أول N رقم', (a) => Array.from({ length: Math.min(a[0] || 10, 50) }, (_, i) => (i + 1) ** 2).join(' , ')],
  ['مكعبات', 'مكعبات أول N رقم', (a) => Array.from({ length: Math.min(a[0] || 10, 30) }, (_, i) => (i + 1) ** 3).join(' , ')],
  ['اعداد-اوليه', 'الأعداد الأولية حتى N', (a) => {
    const n = Math.min(a[0] || 50, 500); const r = [];
    for (let i = 2; i <= n; i += 1) { let ok = true; for (let j = 2; j * j <= i; j += 1) if (i % j === 0) { ok = false; break; } if (ok) r.push(i); }
    return r.join(' , ');
  }],
  ['مثلث-باسكال', 'مثلث باسكال N صفوف', (a) => {
    const n = Math.min(a[0] || 6, 14); const rows = [[1]];
    for (let i = 1; i < n; i += 1) { const prev = rows[i - 1]; const cur = [1]; for (let j = 1; j < prev.length; j += 1) cur.push(prev[j - 1] + prev[j]); cur.push(1); rows.push(cur); }
    return rows.map((r) => r.join(' ')).join('\n');
  }],
  ['نسبه-مئويه', 'نسبة رقم من رقم', (a) => `${((a[0] / a[1]) * 100).toFixed(2)}%`],
  ['فرق-نسبه', 'نسبة التغير بين رقمين', (a) => `${(((a[1] - a[0]) / a[0]) * 100).toFixed(2)}%`],
  ['تقريب-عشري', 'تقريب لعدد خانات', (a) => Number(a[0]).toFixed(Math.min(a[1] || 2, 8))],
  ['سقف', 'أعلى عدد صحيح أصغر أو يساوي', (a) => Math.floor(a[0])],
  ['ارضيه', 'أقرب عدد صحيح لأسفل', (a) => Math.floor(a[0])],
  ['مقياس-عشري', 'تحويل إلى كيلو/ميجا', (a) => `${a[0]} → ${(a[0] / 1000).toFixed(3)}K → ${(a[0] / 1e6).toFixed(6)}M`],
  ['صنف-رقم', 'تصنيف الرقم (موجب/سالب/صفر)', (a) => (a[0] > 0 ? '➕ موجب' : a[0] < 0 ? '➖ سالب' : '⚪ صفر')],
  ['قابل-القسمه', 'هل يقبل القسمة على؟', (a) => `${a[0]} ÷ ${a[1]} ${a[0] % a[1] === 0 ? '✅ يقبل' : '❌ لا يقبل'}`],
  ['قواسم', 'كل قواسم العدد', (a) => { const r = []; for (let i = 1; i <= Math.abs(a[0]); i += 1) if (a[0] % i === 0) r.push(i); return r.join(' , '); }],
  ['عدد-القواسم', 'كم قاسماً للعدد؟', (a) => { let n = 0; for (let i = 1; i <= Math.abs(a[0]); i += 1) if (a[0] % i === 0) n += 1; return `${n} قاسم`; }],
  ['مضاعفات', 'أول N مضاعف', (a) => Array.from({ length: Math.min(a[1] || 10, 30) }, (_, i) => a[0] * (i + 1)).join(' , ')],
  ['كسر-عشري', 'تحويل كسر إلى عشري', (a) => (a[0] / a[1]).toFixed(6)],
  ['باقي-قسمه', 'باقي القسمة', (a) => a[0] % a[1]],
  ['اكبر-قاسمه', 'هل العدد يقبل القسمة على 2 و3 و5؟', (a) => `2:${a[0] % 2 === 0 ? '✅' : '❌'} 3:${a[0] % 3 === 0 ? '✅' : '❌'} 5:${a[0] % 5 === 0 ? '✅' : '❌'}`],
  ['اس-سريع', 'قوة عدد بسرعة', (a) => `${a[0]}^${a[1]} = ${(a[0] ** a[1]).toExponential(6)}`],
  ['لوغاريتم-اساس', 'لوغاريتم بأساس مخصص', (a) => `${Math.log(a[1]) / Math.log(a[0])}`],
  ['عشوائي-بين', 'رقم عشوائي بين حدين', (a) => `${Math.floor(Math.random() * (Math.max(...a) - Math.min(...a) + 1)) + Math.min(...a)}`],
];
for (const [name, desc, fn] of STAT) {
  reg({ name, cat: 'رياضيات', desc, usage: `${P()}${name} 10 20 30`, run: out((c) => {
    const a = nums(c); if (a.length > 100 || a.some(n => !Number.isFinite(n) || Math.abs(n) > 100000)) throw new Error('الحد: 100 قيمة، كل قيمة حتى 100000'); if (!a.length) throw new Error('أرسل أرقاماً مفصولة بمسافة');
    return `🧮 ${fn(a)}`;
  }) });
}

/* =========================================================
 * بنك محتوى: نكت / اقتباسات / حكم / ألغاز / معلومات تقنية
 * ========================================================= */
const JOKES = [
  'قالوا للبطاطس: أنتِ كبيرة! قالت: لا، أنا بس مقلقلة 😂',
  'واحد دخل مطعم قال: عندكم أكل؟ قالوا: لا، بس ناس نأكلهم 😅',
  'الفرق بيني وبين الإنترنت: الإنترنت يشتغل بسرعة وأنا ببطء 🐢',
  'صديقي قال: عندي ذاكرة حديدية… نسيت وين حطيت المفتاح 🧠',
  'القهوة بدون سكر مثل الشات بدون رد… ناقصة حاجة ☕',
  'قال المبرمج لزوجته: عندي مشكلة في العلاقة… قالت: ريستارت؟ 🔌',
  'واحد سأل: كيف تخسر ١٠ كيلو؟ قال: اشتر ميزان جديد 😄',
  'قال الطالب للمعلم: أنا ناسي الواجب، قال: طيب نسيانك للامتحان أحسن 📚',
  'الواي فاي في بيتنا نفس العلاقات: يقطع بدون سبب 📶',
  'واحد ركب تاكسي قال: خذ أقصر طريق، قال: طيب نروح مشي 🚕',
  'قالوا لي كن إيجابياً… صرت أقول لنفسي "بكرا أحسن" كل يوم 🌤️',
  'الدكتور قال: لازم توقف القهوة. قلت: أوقف أنا أو هي؟ ☕😂',
  'أمي تقول: كنت أتمنى لك الأفضل… وأنا أتمنى نوم أكثر 😴',
  'واحد كتب في السيرة الذاتية: أتقن التعامل مع الضغط… وأنا أضغط Ctrl+C 😅',
  'الهاتف يقول ٥٪ شحن وأنا عندي ٥٪ طاقة… نتفق 🪫',
  'قال الفيل للنملة: تعالي نلعب، قالت: أنا مشغولة أوصل بطيخة 🍉',
  'جاري كل يوم يطلع يركض… ما أدري يركض من إيش 🏃',
  'قال الشباك للبيت: أنا عينك، قال: لا أنت سبب البرد 🪟',
  'أعطي نفسي جائزة كل يوم… الجائزة: يوم إضافي من التسويف 🏆',
  'قال المخترع: اخترعت شيء يوفّر الوقت! قيل: وشو؟ قال: النوم 😴',
];
const QUOTES = [
  'النجاح ليس أن لا تخطئ، بل أن لا تكرر الخطأ.',
  'من جدّ وجد، ومن زرع حصد.',
  'الوقت كالسيف إن لم تقطعه قطعك.',
  'لا تؤجل عمل اليوم إلى الغد.',
  'العلم في الصغر كالنقش على الحجر.',
  'من أراد العلا سهر الليالي.',
  'الصبر مفتاح الفرج.',
  'خير الكلام ما قل ودل.',
  'اتقِ شر من أحسنت إليه.',
  'لا تحكم على كتاب من غلافه.',
  'القناعة كنز لا يفنى.',
  'من يعرف نفسه يعرف طريقه.',
  'الخطوة الأولى هي الأصعب.',
  'العقل السليم في الجسم السليم.',
  'من صبر ظفر.',
  'تعلم من الأمس، وعش اليوم، وارجُ الأفضل للغد.',
  'لا يوجد فشل، بل تجارب نتائجها غير متوقعة.',
  'التواضع تاج العلم.',
  'من أراد أن يُطاع فليأمر بما يُستطاع.',
  'اجعل من عملك دعاءً ومن صبرك سلاحاً.',
];
const HIKAM = [
  'لا تحمل همّاً لا تملك حلّه.',
  'نصف الراحة في ترك الجدال.',
  'من راقب الناس مات هماً.',
  'قلبك بيتك، لا تدخله من لا يستحق.',
  'الهدوء أقوى رد.',
  'لا تشرح نفسك لمن لا يريد أن يفهم.',
  'الاعتذار قوة لا ضعف.',
  'من ترك شيئاً لله عوّضه الله خيراً.',
  'إن أحسنت فاستبشر، وإن أسأت فاستغفر.',
  'الرزق مقسوم، والسعي مطلوب.',
  'من زرع الإحسان حصد الامتنان.',
  'أحسن الظن، وخذ بالأسباب.',
  'لا تجعل يومك رهينة مزاجك.',
  'استعن بالله ولا تعجز.',
  'من عرف قدر نفسه ارتاح.',
];
const RIDDLES = [
  ['ما الشيء الذي كلما أخذت منه كبر؟', 'الحفرة'],
  ['له أسنان ولا يعض؟', 'المشط'],
  ['يمشي بلا أرجل ويبكي بلا عيون؟', 'السحاب'],
  ['كلب في وسط البيت مربوط بحبل طوله متر وما فيه شيء يقدر يوصله… كيف؟', 'الحبل غير مربوط بشيء'],
  ['شيء يكتب ولا يقرأ؟', 'القلم'],
  ['بيت بلا أبواب ولا نوافذ؟', 'بيت الشعر'],
  ['له رأس ولا رقبة؟', 'الدبوس'],
  ['يسمع بلا أذن ويتكلم بلا لسان؟', 'الهاتف'],
  ['ما هو الشيء الذي يزيد إذا أنقصت منه؟', 'العمر'],
  ['أخت خالك وليست خالتك؟', 'أمك'],
];
const TECH = [
  ['DNS', 'نظام يحوّل أسماء المواقع إلى عناوين IP.'],
  ['HTTP', 'بروتوكول نقل صفحات الويب بين المتصفح والسيرفر.'],
  ['HTTPS', 'نسخة مشفّرة من HTTP عبر TLS.'],
  ['API', 'واجهة برمجية تسمح لتطبيقين بالتواصل.'],
  ['RAM', 'ذاكرة مؤقتة سريعة تُحفظ فيها البيانات أثناء التشغيل.'],
  ['CPU', 'المعالج، ينفّذ التعليمات ويُدير العمليات.'],
  ['Cache', 'ذاكرة وسيطة لتسريع الوصول للبيانات المتكررة.'],
  ['CDN', 'شبكة توزيع محتوى تُقارب المستخدم جغرافياً.'],
  ['VPN', 'نفق مشفّر يخفي عنوان IP ويحمي الاتصال.'],
  ['Docker', 'تقنية حاويات لعزل التطبيقات.'],
  ['Git', 'نظام إدارة إصدارات الشيفرة.'],
  ['JSON', 'صيغة بيانات خفيفة قائمة على أزواج مفتاح/قيمة.'],
  ['WebSocket', 'اتصال مزدوج الاتجاه يبقى مفتوحاً.'],
  ['TLS', 'طبقة تشفير تحمي البيانات أثناء النقل.'],
  ['Load Balancer', 'موزّع حمل يوزّع الطلبات على سيرفرات.'],
];
const RECIPES = [
  ['شاي-نعنع', 'شاي + نعنع طازج + سكر حسب الرغبة، يُغلى 3 دقائق.'],
  ['عصير-ليمون', 'ليمون معصور + ماء بارد + سكر + ثلج، يخلط جيداً.'],
  ['بيض-مسلوق', 'ماء يغلي + بيض 8 دقائق ثم ماء بارد فوراً.'],
  ['ارز-ابيض', 'أرز مغسول + ماء بنسبة 1:2 + ملح، 15 دقيقة على نار هادئة.'],
  ['دجاج-مشوي', 'دجاج + ليمون + زيت زيتون + بهارات، 30 دقيقة فرن 200°.'],
  ['سلطه-خضراء', 'خس + خيار + طماطم + زيت زيتون وليمون.'],
  ['قهوه-تركيه', 'قهوة ناعمة + ماء + سكر، تُغلى على نار هادئة مرتين.'],
  ['بان-كيك', 'دقيق + حليب + بيض + بيكنج باودر، يُطهى على صاج ساخن.'],
  ['شوربه-عدس', 'عدس + بصل + كمون + ماء، تُخلط بعد الاستواء.'],
  ['عصير-برتقال', 'برتقال طازج معصور + ثلج، بدون سكر.'],
];

JOKES.forEach((j, i) => reg({ name: `نكته-${i + 1}`, cat: 'نكت', desc: 'نكتة خفيفة', run: out(() => `😄 ${j}`) }));
QUOTES.forEach((q, i) => reg({ name: `اقتباس-${i + 1}`, cat: 'اقتباسات', desc: 'اقتباس تحفيزي', run: out(() => `💬 "${q}"`) }));
HIKAM.forEach((h, i) => reg({ name: `حكمه-${i + 1}`, cat: 'اقتباسات', desc: 'حكمة', run: out(() => `🕌 ${h}`) }));
RIDDLES.forEach(([q], i) => {
  reg({ name: `لغز-${i + 1}`, cat: 'ألغاز', desc: 'لغز مع الإجابة', run: out(() => `🧩 ${q}\n\n||الإجابة: ${RIDDLES[i][1]}||`) });
});
TECH.forEach(([k, v]) => {
  reg({ name: k.toLowerCase(), cat: 'تقنية', desc: `تعريف ${k}`, run: out(() => `🖥️ *${k}*\n${v}`) });
});
RECIPES.forEach(([k, v]) => {
  reg({ name: k, cat: 'وصفات', desc: 'وصفة سريعة', run: out(() => `🍽️ *${k}*\n${v}`) });
});

/* =========================================================
 * أوامر نظام حقيقية (تعمل على السيرفر نفسه)
 * ========================================================= */
reg({ name: 'النظام', cat: 'تقنية', desc: 'معلومات نظام السيرفر', run: out(async () => {
  const os = await import('node:os');
  return `🖥️ *النظام*\n│ النظام: ${os.platform()} ${os.arch()}\n│ النواة: ${os.release()}\n│ المعالجات: ${os.cpus().length}\n│ الذاكرة الكلية: ${(os.totalmem() / 1073741824).toFixed(2)} GB\n│ المتاحة: ${(os.freemem() / 1073741824).toFixed(2)} GB\n│ التشغيل: ${Math.floor(os.uptime() / 3600)} ساعة`;
}) });
reg({ name: 'العمليات', cat: 'تقنية', desc: 'معلومات عملية البوت', run: out(async () => {
  const m = process.memoryUsage();
  return `⚙️ *العملية*\n│ PID: ${process.pid}\n│ Node: ${process.version}\n│ Heap: ${(m.heapUsed / 1048576).toFixed(1)} MB\n│ RSS: ${(m.rss / 1048576).toFixed(1)} MB\n│ Uptime: ${Math.floor(process.uptime())}s\n│ المنصة: ${process.platform}`;
}) });
reg({ name: 'الملفات', cat: 'تقنية', desc: 'حجم ملفات الجلسة', run: out(async (c) => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { config } = await import('./config.js');
  const dir = path.join(config.sessionsDir, c.session.id);
  let total = 0; let files = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else { files += 1; total += fs.statSync(p).size; }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return `📁 *ملفات الجلسة*\n│ الملفات: ${files}\n│ الحجم: ${(total / 1024).toFixed(1)} KB`;
}) });
reg({ name: 'بنج-موقع', cat: 'تقنية', desc: 'قياس استجابة موقع', usage: `${P()}بنج-موقع google.com`, run: out(async (c) => {
  const host = need(c, 'اسم الموقع');
  const t = Date.now();
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`https://${host.replace(/^https?:\/\//, '')}`, { method: 'HEAD', signal: ctrl.signal });
    return `🌐 ${host}\n│ الحالة: ${r.status}\n│ الزمن: ${Date.now() - t} ms`;
  } finally { clearTimeout(to); }
}) });
reg({ name: 'ايب', cat: 'تقنية', desc: 'عنوان IP العام للسيرفر', run: out(async () => {
  const r = await fetch('https://api.ipify.org?format=json');
  const j = await r.json();
  return `🌍 IP: ${j.ip}`;
}) });
reg({ name: 'ويكيبيديا', cat: 'تقنية', desc: 'ملخص من ويكيبيديا', usage: `${P()}ويكيبيديا الرياض`, run: out(async (c) => {
  const q = need(c, 'الموضوع');
  const r = await fetch(`https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error('لا يوجد ملخص لهذا الموضوع');
  const j = await r.json();
  return `📚 *${j.title}*\n\n${(j.extract || '').slice(0, 900)}\n\n🔗 ${j.content_urls?.desktop?.page || ''}`;
}) });
reg({ name: 'سعر-صرف', cat: 'تقنية', desc: 'سعر صرف عملتين', usage: `${P()}سعر-صرف USD SAR`, run: out(async (c) => {
  const [from, to] = c.args.map((x) => String(x || '').toUpperCase());
  if (!from || !to) throw new Error('مثال: ' + P() + 'سعر-صرف USD SAR');
  const r = await fetch(`https://api.frankfurter.app/latest?from=${from}&to=${to}`);
  const j = await r.json();
  const v = j.rates?.[to];
  if (!v) throw new Error('عملة غير مدعومة');
  return `💱 1 ${from} = ${v} ${to}\n📅 ${j.date}`;
}) });
reg({ name: 'نصائح-امنيه', cat: 'تقنية', desc: 'نصائح أمن رقمي', run: out(() => 
  '🔐 *أمان رقمي*\n│ فعّل التحقق بخطوتين\n│ لا تشارك كود الاقتران أبداً\n│ استخدم كلمة مرور مختلفة لكل حساب\n│ راجع الأجهزة المرتبطة دورياً\n│ لا تفتح روابط مجهولة'
) });
reg({ name: 'حجم-الذاكره', cat: 'تقنية', desc: 'الذاكرة المستخدمة الآن', run: out(() => `${(process.memoryUsage().heapUsed / 1048576).toFixed(2)} MB`) });
reg({ name: 'مسح-الكاش', cat: 'تقنية', desc: 'تفريغ ذاكرة الجلسة المؤقتة', run: out((c) => {
  if (c.sock.store) { c.sock.store.messages = {}; }
  if (global.gc) global.gc();
  return '🧹 تم تفريغ الكاش المؤقت.';
}) });
reg({ name: 'نشط', cat: 'تقنية', desc: 'هل الجلسة تستجيب الآن؟', run: out(async (c) => {
  const ok = !!c.sock?.ws;
  return ok ? '✅ الجلسة نشطة ومتصلة' : '⚠️ الاتصال غير متاح';
}) });
reg({ name: 'متصلين', cat: 'تقنية', desc: 'عدّ الجلسات المتصلة على السيرفر', run: out(async (c) => `👥 ${c.manager.all().filter((r) => r.status === 'connected').length} جلسة متصلة من ${c.manager.count()}`) });
reg({ name: 'رقمي-تقني', cat: 'تقنية', desc: 'تفاصيل تقنية لرقمك', run: out(async (c) => `📱 ${prettyPhone(c.session.jid)}\n│ JID كامل: ${c.session.jid}\n│ الجهاز: ${c.sock.authState?.creds?.platform || '—'}\n│ الإصدار: ${(c.session.waVersion || '—')}`) });
reg({ name: 'تصدير-جلسه', cat: 'تقنية', desc: 'حجم بيانات الجلسة المفيدة', run: out(async (c) => {
  const s = { ...c.session }; delete s.lastStatusKey;
  return `💾 ${Buffer.byteLength(JSON.stringify(s))} بايت من الإعدادات`;
}) });

/* =========================================================
 * أوامر إشراف داخل الرقم (٥ أوامر)
 * ========================================================= */
reg({ name: 'قائمه-الاوامر-الفرعيه', cat: 'الأساسية', desc: 'فهرس الأقسام مع الأعداد', run: out(async (c) => {
  const { CATS, count } = await import('./wa_commands_registry.js');
  return '🗂️ *فهرس الأوامر*\n' + CATS.map((x) => `│ ${x.name}: ${x.commands.length}`).join('\n') + `\n╰ الإجمالي: ${count()}`;
}) });
reg({ name: 'الفهرس', cat: 'الأساسية', desc: 'اختصار لفهرس الأقسام', run: out(async (c) => {
  const { CATS } = await import('./wa_commands_registry.js');
  return CATS.map((x, i) => `${i + 1}. ${x.name} (${x.commands.length})`).join('\n');
}) });
reg({ name: 'صفحه', cat: 'الأساسية', desc: 'صفحة محددة من قائمة الأوامر', usage: `${P()}صفحه 3`, run: out(async (c) => {
  const { menuPages } = await import('./wa_commands_registry.js');
  const pages = menuPages();
  const i = Math.min(Math.max(Number(c.args[0]) || 1, 1), pages.length);
  return pages[i - 1];
}) });
reg({ name: 'وصف-امر', cat: 'الأساسية', desc: 'وصف أمر معين', usage: `${P()}وصف-امر ping`, run: out(async (c) => {
  const { get } = await import('./wa_commands_registry.js');
  const d = get(c.args[0]);
  if (!d) throw new Error('الأمر غير موجود');
  return `📌 *${P()}${d.name}*\n│ الفئة: ${d.cat}\n│ الوصف: ${d.desc}\n│ الاستخدام: ${d.usage || P() + d.name}`;
}) });
reg({ name: 'اسم-الامر', cat: 'الأساسية', desc: 'التحقق من وجود أمر', usage: `${P()}اسم-الامر ping`, run: out(async (c) => {
  const { get } = await import('./wa_commands_registry.js');
  return get(c.args[0]) ? '✅ الأمر موجود' : '❌ غير موجود';
}) });
