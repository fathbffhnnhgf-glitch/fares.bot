// dm-info.js — منطق بطاقة «جلب معلوماته» (معلومات شخص في الخاص)
// ─────────────────────────────────────────────────────────────────────────────
// دوال نقية (بلا شبكة ولا حالة) لتسهيل الاختبار:
//  • countryOf(phone)      : الدولة من مقدمة الرقم الدولي
//  • fmtPhone(phone)       : تنسيق +966 55 123 4567
//  • loveScore({in,out})   : نسبة الحب من عدد الرسائل المتبادلة + التوازن
//  • detectClient({...})   : نسخة واتساب (أعمال / رسمي) مع الأدلة
//  • buildDmCard(data)     : البطاقة النهائية المزخرفة
// ─────────────────────────────────────────────────────────────────────────────

export const LINE = '─────────────────────';

/* ═══════════════ 🌍 الدول ═══════════════ */
/** مفاتيح مرتّبة من الأطول للأقصر لضمان أفضل مطابقة */
const COUNTRY_RAW = {
  '967': 'اليمن 🇾🇪', '968': 'عُمان 🇴🇲', '971': 'الإمارات 🇦🇪', '972': 'فلسطين 🇵🇸',
  '973': 'البحرين 🇧🇭', '974': 'قطر 🇶🇦', '975': 'بوتان', '976': 'منغوليا', '977': 'نيبال',
  '962': 'الأردن 🇯🇴', '963': 'سوريا 🇸🇾', '964': 'العراق 🇮🇶', '965': 'الكويت 🇰🇼',
  '966': 'السعودية 🇸🇦', '961': 'لبنان 🇱🇧', '960': 'المالديف', '970': 'فلسطين 🇵🇸',
  '212': 'المغرب 🇲🇦', '213': 'الجزائر 🇩🇿', '216': 'تونس 🇹🇳', '218': 'ليبيا 🇱🇾',
  '220': 'غامبيا', '221': 'السنغال', '222': 'موريتانيا 🇲🇷', '249': 'السودان 🇸🇩',
  '20': 'مصر 🇪🇬', '27': 'جنوب أفريقيا', '30': 'اليونان', '31': 'هولندا',
  '32': 'بلجيكا', '33': 'فرنسا 🇫🇷', '34': 'إسبانيا 🇪🇸', '39': 'إيطاليا 🇮🇹',
  '40': 'رومانيا', '41': 'سويسرا', '43': 'النمسا', '44': 'المملكة المتحدة 🇬🇧',
  '45': 'الدنمارك', '46': 'السويد', '47': 'النرويج', '48': 'بولندا',
  '49': 'ألمانيا 🇩🇪', '51': 'بيرو', '52': 'المكسيك', '54': 'الأرجنتين',
  '55': 'البرازيل 🇧🇷', '56': 'تشيلي', '57': 'كولومبيا', '58': 'فنزويلا',
  '60': 'ماليزيا', '61': 'أستراليا 🇦🇺', '62': 'إندونيسيا', '63': 'الفلبين',
  '64': 'نيوزيلندا', '65': 'سنغافورة', '66': 'تايلاند', '81': 'اليابان 🇯🇵',
  '82': 'كوريا الجنوبية 🇰🇷', '84': 'فيتنام', '86': 'الصين 🇨🇳', '90': 'تركيا 🇹🇷',
  '91': 'الهند 🇮🇳', '92': 'باكستان 🇵🇰', '93': 'أفغانستان', '94': 'سريلانكا',
  '95': 'ميانمار', '98': 'إيران 🇮🇷', '1': 'أمريكا/كندا 🇺🇸', '7': 'روسيا 🇷🇺',
};

const COUNTRY_KEYS = Object.keys(COUNTRY_RAW).sort((a, b) => b.length - a.length);

/** اسم الدولة من الرقم الدولي (أفضل مطابقة بالمقدمة) */
export function countryOf(phone = '') {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length < 8) return '';
  for (const k of COUNTRY_KEYS) {
    if (d.startsWith(k)) return COUNTRY_RAW[k];
  }
  return '';
}

/* ═══════════════ 📱 تنسيق الرقم ═══════════════ */
/** +966 55 123 4567 — تنسيق مقروء يحافظ على كل الأرقام */
export function fmtPhone(phone = '') {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length < 9) return `+${d}`;
  const cc = COUNTRY_KEYS.find((k) => d.startsWith(k) && (d.length - k.length) >= 7) || '';
  const rest = d.slice(cc.length);
  const groups = [];
  if (cc) groups.push(cc);
  groups.push(rest.slice(0, 3));
  for (let i = 3; i < rest.length; i += 3) groups.push(rest.slice(i, i + 3));
  return `+${groups.filter(Boolean).join(' ')}`;
}

/* ═══════════════ 💗 نسبة الحب ═══════════════ */
/**
 * نسبة الحب من عدد الرسائل المتبادلة بين الشخص والرقم المربوط.
 * الفكرة: العمق (كم تراسلتم) + التوازن (مين يبدأ أكثر) = تواصل حقيقي متبادل.
 *  • depth   : لوغاريتمي حتى 300 رسالة ⇒ لا تُشبع النسبة برسائل قليلة ولا تنفجر بآلاف.
 *  • balance : 1 عندما تكون الواردة = الصادرة، و0 عندما تكون كلها من طرف واحد.
 * @param {{in?:number,out?:number,total?:number}} q
 * @returns {{score:number,label:string,kind:string,n:number,balance:number,depth:number}}
 */
export function loveScore({ in: inbound = 0, out = 0, total } = {}) {
  const i = Math.max(0, Number(inbound) || 0);
  const o = Math.max(0, Number(out) || 0);
  const n = Number.isFinite(Number(total)) && total !== undefined && total !== null
    ? Math.max(0, Number(total))
    : i + o;
  const both = i + o;
  const balance = both > 0 ? 1 - Math.abs(0.5 - i / both) * 2 : 0;
  const depth = Math.min(1, Math.log10(n + 1) / Math.log10(301));
  const score = n <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(100 * (0.74 * depth + 0.26 * balance))));
  const { label, kind } = loveLabel(score, n);
  return { score, label, kind, n, balance, depth };
}

/** وصف النسبة (يفصل بين «لا رسائل» و«رسائل قليلة») */
export function loveLabel(score = 0, n = 0) {
  if (n <= 0) return { label: 'لا يوجد تواصل بعد 💤', kind: 'none' };
  if (score >= 88) return { label: 'توأم روح 💘', kind: 'max' };
  if (score >= 70) return { label: 'حب قوي 💖', kind: 'high' };
  if (score >= 52) return { label: 'قلوب متقاربة 💞', kind: 'good' };
  if (score >= 34) return { label: 'مودة متبادلة 💛', kind: 'mid' };
  if (score >= 18) return { label: 'صداقة ودّية 🙂', kind: 'low' };
  return { label: 'تواصل خفيف 🍃', kind: 'min' };
}

/** شريط النسبة (١٠ خانات) */
export function loveBar(score = 0, len = 10) {
  const full = Math.max(0, Math.min(len, Math.round((Number(score) || 0) / (100 / len))));
  return `${'▰'.repeat(full)}${'▱'.repeat(len - full)}`;
}

/* ═══════════════ 📲 نسخة واتساب ═══════════════ */
/**
 * يحدّد نسخة واتساب المستخدمة من الأدلة المتاحة فعلياً:
 *  • بروفايل أعمال (وصف/تصنيف/موقع/بريد) ⇒ واتساب أعمال
 *  • اسم تجاري موثّق في الرسالة ⇒ أعمال
 *  • وإلا ⇒ واتساب رسمي، ويميّز إن كانت آخر رسالة من الهاتف أم من نسخة مرافقة (ويب/سطح مكتب)
 * @returns {{kind:string,label:string,source:string,evidence:string[]}}
 */
export function detectClient({ biz = null, contactBiz = false, verifiedBizName = '', deviceSent = false } = {}) {
  const evidence = [];
  const b = biz || {};
  const bizHit = [b.description, b.category, b.email, b.website, b.address, b.business_hours]
    .some((v) => (typeof v === 'string' ? v.trim() : v)) || !!b.categories;
  if (bizHit) {
    evidence.push('بروفايل أعمال متاح على الرقم');
    if (b.category) evidence.push(`التصنيف: ${String(b.category).slice(0, 40)}`);
    if (b.email) evidence.push('بريد عمل مسجّل');
    if (b.website) evidence.push('موقع إلكتروني مسجّل');
    return { kind: 'business', label: '💼 واتساب أعمال (WhatsApp Business)', source: deviceSent ? 'الهاتف 📱' : 'غير محدد', evidence };
  }
  if (contactBiz) {
    evidence.push('جهة الاتصال محفوظة كحساب أعمال');
    return { kind: 'business', label: '💼 واتساب أعمال (WhatsApp Business)', source: deviceSent ? 'الهاتف 📱' : 'غير محدد', evidence };
  }
  if (verifiedBizName) {
    evidence.push(`اسم تجاري موثّق: ${String(verifiedBizName).slice(0, 40)}`);
    return { kind: 'business', label: '💼 واتساب أعمال موثّق ✅', source: deviceSent ? 'الهاتف 📱' : 'غير محدد', evidence };
  }
  evidence.push('لا يوجد أي أثر لحساب أعمال');
  evidence.push(deviceSent ? 'آخر رسالة أُرسلت من الهاتف' : 'آخر رسالة أُرسلت من نسخة مرافقة (ويب/سطح مكتب)');
  return {
    kind: 'official',
    label: '📱 واتساب رسمي (Personal)',
    source: deviceSent ? 'الهاتف 📱' : 'واتساب ويب/سطح المكتب 💻',
    evidence,
  };
}

/* ═══════════════ 🕒 أدوات زمنية ═══════════════ */
export function since(ts = 0) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const diff = Math.max(0, Date.now() - n);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (d) return `${d} يوم`;
  if (h) return `${h} ساعة`;
  if (m) return `${m} دقيقة`;
  return 'الآن';
}

const pad = (n) => String(n).padStart(2, '0');
export function stamp(ts = Date.now()) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} — ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ═══════════════ 🪪 البطاقة ═══════════════ */
/**
 * يبني بطاقة معلومات الشخص كاملة (نص جاهز لواتساب).
 * @param {object} d بيانات جاهزة من الأمر
 */
export function buildDmCard(d = {}) {
  const {
    name = 'غير معروف', phone = '', jid = '', about = '', aboutSetAt = 0,
    mention = '', hasPic = false, msgs = {}, love = {}, client = {},
    chatLabel = 'محادثة خاصة', firstAt: firstAtRaw = 0, lastAt: lastAtRaw = 0,
    isGroup = false, approx = false,
  } = d;
  const firstAt = Number(firstAtRaw || msgs.firstAt || 0);
  const lastAt = Number(lastAtRaw || msgs.lastAt || 0);
  const i = Number(msgs.in || 0);
  const o = Number(msgs.out || 0);
  const total = Number.isFinite(Number(msgs.total)) ? Number(msgs.total) : i + o;
  const bal = i + o > 0 ? Math.round((Math.min(i, o) / Math.max(i, o)) * 100) : 0;
  const country = countryOf(phone);

  const rows = [
    '╔══════「 🕵️‍♂️ *𝕂𝔸𝕊ℍ𝔽 𝔸𝕃‑𝕄𝔼𝕃𝕆𝕆𝕄* 」══════╗',
    '',
    '╭─「 🪪 *الهوية* 」',
    `│ 👤 الاسم: *${name || 'غير معروف'}*`,
    `│ 📱 الرقم الفعلي: *${phone ? fmtPhone(phone) : 'غير متاح'}*`,
    country ? `│ 🌍 الدولة: *${country}*` : '',
    `│ 🆔 المعرف: \`${String(jid || '—').slice(0, 32)}\``,
    `│ 🖼️ الصورة: ${hasPic ? '✅ مرفقة أعلاه' : '🚫 لا توجد صورة'} `,
    `│ 🗂️ نوع المحادثة: *${chatLabel}*`,
    `╰${LINE}`,
    '',
    '╭─「 📝 *الحالة (حول)* 」',
    about
      ? `│ 💬 النص: ${about.length > 180 ? `${about.slice(0, 180)}…` : about}`
      : '│ 💬 النص: 🚫 مخفي أو غير متاح',
    aboutSetAt ? `│ 🕒 آخر تحديث: *${stamp(aboutSetAt)}* (${since(aboutSetAt)})` : '',
    `╰${LINE}`,
    '',
    '╭─「 💬 *الرسائل في الخاص* 」',
    `│ 📥 واردة منه: *${i.toLocaleString('en-US')}*`,
    `│ 📤 صادرة إليه: *${o.toLocaleString('en-US')}*`,
    `│ 🧮 الإجمالي المتبادل: *${total.toLocaleString('en-US')}*`,
    `│ ⚖️ توازن المبادرة: *${bal}%*`,
    firstAt ? `│ 🗓️ أول تواصل: *${stamp(firstAt)}*` : '',
    lastAt ? `│ ⏱️ آخر تواصل: *${since(lastAt)}* مضت` : '',
    approx ? '│ ℹ️ الأرقام من العدّاد التراكمي (العدّ التراكمي يبدأ بعد التحديث)' : '',
    `╰${LINE}`,
    '',
    '╭─「 💗 *نسبة الحب* 」',
    `│ 💘 النسبة: *${Number(love.score || 0)}%* — ${love.label || loveLabel(0, total).label}`,
    `│ 🎚️ ${loveBar(love.score || 0)}`,
    `│ 📌 التقييم مبني على *${total.toLocaleString('en-US')}* رسالة متبادلة وتوازن ${bal}%`,
    `╰${LINE}`,
    '',
    '╭─「 📲 *نسخة واتساب* 」',
    `│ 📦 النسخة: *${client.label || 'غير محددة'}*`,
    `│ 🖥️ آخر إرسال من: *${client.source || 'غير محدد'}*`,
    ...(Array.isArray(client.evidence) && client.evidence.length
      ? [`│ 🔎 الدليل: ${client.evidence.slice(0, 3).join(' · ')}`]
      : []),
    `╰${LINE}`,
    '',
    `╚═══════ 🕵️ ${stamp()} ═══════╝`,
  ];

  const body = rows
    .filter((x) => typeof x === 'string' && x.trim() !== '')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  const tail = mention ? `\n\n👤 ${mention}` : '';
  return `${body}${tail}${isGroup ? '\n\n💡 هذه البطاقة تعمل في الخاص والمجموعات — بالرد على رسالة الشخص.' : ''}`;
}

export default {
  LINE, countryOf, fmtPhone, loveScore, loveLabel, loveBar,
  detectClient, since, stamp, buildDmCard,
};
