// guard-rules.js — مولّد أوامر «حماية المجموعات» (1020 أمراً خاصاً بالمجموعات)
// ─────────────────────────────────────────────────────────────────────────────
// كل أمر = مفتاح حقيقي في rec.features بصيغة:  gg|<سياق>|<موضوع>|<إجراء>|<نطاق>
// والمحرّك (guard-engine.js) يقرأه على كل رسالة ويطبّق الإجراء فعلياً:
// حذف • تحذير • منشن • كتم • طرد • حظر • تقييد • تفاعل • حفظ • تحويل • تسجيل • إشعار.
// لا أسماء وهمية: كل أمر مربوط بمطابقة حقيقية (نوع وسائط، منصة رابط، فئة كلمات،
// نمط رسالة، عتبة تفجير) + نطاق تطبيق حقيقي (الكل / المشرفون / الأعضاء).
export const CTX = [
  { key: 'gp', name: 'المجموعات', suffix: 'المجموعات' },
  { key: 'pv', name: 'الخاص', suffix: 'الخاص' },
  { key: 'nl', name: 'القنوات', suffix: 'القنوات' },
];

export const SCOPES = [
  { key: 'all', word: '', name: 'الجميع (مشرفون وأعضاء)' },
  { key: 'admins', word: 'المشرفين', name: 'المشرفين فقط' },
  { key: 'members', word: 'الأعضاء', name: 'الأعضاء فقط (بلا مشرفين)' },
];

export const ACTION_LIST = [
  { key: 'block', word: 'منع', desc: 'حذف الرسالة + تحذير المرسل' },
  { key: 'del', word: 'حذف', desc: 'حذف الرسالة فقط بلا تحذير' },
  { key: 'silent', word: 'صامت', desc: 'حذف صامت تماماً بلا أي رد' },
  { key: 'warn', word: 'تحذير', desc: 'تحذير المرسل بلا حذف' },
  { key: 'mute', word: 'كتم', desc: 'تحذير متصاعد ثم إبلاغك بعد ٣ مخالفات' },
  { key: 'kick', word: 'طرد', desc: 'طرد المرسل من المجموعة (يتطلب أن يكون الرقم مشرفاً)' },
  { key: 'block3', word: 'حظر', desc: 'حظر رقم المرسل بعد ٣ مخالفات' },
  { key: 'restrict', word: 'تقييد', desc: 'حذف الرسالة + إبلاغك فوراً' },
  { key: 'react', word: 'تفاعل', desc: 'تفاعل إيموجي على الرسالة' },
  { key: 'save', word: 'حفظ', desc: 'نسخة من الرسالة إلى محادثتك' },
  { key: 'log', word: 'تسجيل', desc: 'تسجيل الحدث في محادثتك بلا حذف' },
  { key: 'forward', word: 'تحويل', desc: 'إعادة إرسال الرسالة إلى محادثتك' },
  { key: 'mention', word: 'منشن', desc: 'تحذير مع منشن @ للمرسل' },
  { key: 'notify', word: 'اشعار', desc: 'تنبيه فوري في محادثتك' },
];
const ACT = Object.fromEntries(ACTION_LIST.map((a) => [a.key, a]));

/* ── أنواع المحتوى: 14 إجراءً × 11 نوعاً ── */
export const TYPES = [
  ['text', 'نص'], ['image', 'صور'], ['video', 'فيديو'], ['audio', 'صوتيات'], ['ptt', 'فويس'],
  ['sticker', 'ملصقات'], ['gif', 'متحركه'], ['document', 'ملفات'], ['contact', 'جهات'],
  ['location', 'مواقع'], ['poll', 'استفتاء'],
];
const TYPE_ACTIONS = ['block', 'del', 'silent', 'warn', 'mute', 'kick', 'block3', 'restrict', 'react', 'save', 'log', 'forward', 'mention', 'notify'];

/* ── المنصات والروابط: 4 إجراءات × 22 منصة ── */
export const PLATFORMS = [
  ['youtube', 'يوتيوب', /(?:youtube\.com|youtu\.be)/i],
  ['tiktok', 'تيكتوك', /tiktok\.com/i],
  ['instagram', 'انستغرام', /instagram\.com|instagr\.am/i],
  ['facebook', 'فيسبوك', /facebook\.com|fb\.watch|fb\.me/i],
  ['twitter', 'تويتر', /(?:twitter\.com|x\.com)/i],
  ['snapchat', 'سناب', /snapchat\.com/i],
  ['soundcloud', 'ساوندكلاود', /soundcloud\.com/i],
  ['pinterest', 'بنترست', /pinterest\./i],
  ['reddit', 'ريديت', /reddit\.com/i],
  ['threads', 'ثريدز', /threads\.net/i],
  ['telegram', 'تليجرام', /(?:t\.me|telegram\.me)/i],
  ['wachannel', 'قنوات-واتساب', /whatsapp\.com\/channel/i],
  ['wame', 'رابط-واتساب', /wa\.me|chat\.whatsapp\.com/i],
  ['drive', 'درايف', /drive\.google\.com/i],
  ['mega', 'ميجا', /mega\.nz/i],
  ['mediafire', 'ميديا-فاير', /mediafire\.com/i],
  ['github', 'جيت-هب', /github\.com/i],
  ['spotify', 'سبوتيفاي', /spotify\.com/i],
  ['netflix', 'نتفليكس', /netflix\.com/i],
  ['twitch', 'تويتش', /twitch\.tv/i],
  ['vimeo', 'فيميو', /vimeo\.com/i],
  ['anylink', 'أي-رابط', /(?:https?:\/\/|www\.)[^\s]+/i],
];
const PLAT_ACTIONS = ['block', 'del', 'warn', 'block3'];

/* ── فئات الكلمات: 3 إجراءات × 14 فئة ── */
export const WORD_CATS = [
  { key: 'insult', word: 'شتائم', list: ['غبي', 'أحمق', 'احمق', 'حمار', 'كلب', 'خنزير', 'تافه', 'حقير', 'قذر', 'وسخ'] },
  { key: 'curse', word: 'سباب', list: ['تبا', 'اللعنة', 'لعنة', 'يلعن', 'خرا', 'زبالة'] },
  { key: 'threat', word: 'تهديد', list: ['سأقتل', 'بقتلك', 'أهدر دمك', 'اهدر دمك', 'سأفضحك', 'سافضحك'] },
  { key: 'drugs', word: 'مخدرات', list: ['حشيش', 'ماريجوانا', 'كوكايين', 'هيروين', 'ترامادول'] },
  { key: 'scam', word: 'احتيال', list: ['اربح الملايين', 'ربح مضمون', 'استثمار مضمون', 'حوّل المبلغ', 'حول المبلغ', 'بيانات بطاقتك'] },
  { key: 'ads', word: 'تسويق', list: ['خصم خاص', 'عرض لفترة محدودة', 'اطلب الآن', 'للبيع بالجملة', 'سعر الجملة'] },
  { key: 'harass', word: 'تحرش', list: ['أرسل صورك', 'ارسل صورك', 'وريني جسمك'] },
  { key: 'racism', word: 'عنصرية', list: ['يا عبد', 'يا خادم', 'أهل بلدك كلهم'] },
  { key: 'politics', word: 'سياسة', list: ['تظاهرات', 'انقلاب', 'تجنيد', 'مليشيا'] },
  { key: 'adult', word: 'اباحية', list: ['سكس', 'إباحي', 'اباحي', 'فيلم للكبار', 'مقاطع جنسية'] },
  { key: 'casino', word: 'قمار', list: ['كازينو', 'قمار', 'مراهنات', 'betting', '1xbet'] },
  { key: 'hack', word: 'اختراق', list: ['اختراق حساب', 'تهكير', 'هاك واتساب', 'سارق حسابات'] },
  { key: 'jokes', word: 'اساءة', list: ['يا كلب', 'يا حيوان', 'قليل الأدب', 'قليل الادب'] },
  { key: 'custom', word: 'مخصصة', list: [] },
];
const WORD_ACTIONS = ['block', 'del', 'warn'];

/* ── عتبات التفجير: 2 إجراء × 10 عتبات ── */
export const FLOOD_WINDOWS = [3, 5, 8, 10, 15, 20, 30, 45, 60, 120];
const FLOOD_ACTIONS = ['del', 'warn'];

/* ── أنماط الرسائل: 3 إجراءات × 12 نمطاً ── */
export const PATTERNS = [
  { key: 'massmention', word: 'منشن-جماعي', desc: 'رسالة تمنشن ٥ أعضاء أو أكثر', test: (t) => (String(t).match(/@\d{7,}/g) || []).length >= 5 },
  { key: 'hidden', word: 'رموز-مخفيه', desc: 'رسالة تحوي رموز تحكم مخفية', test: (t) => /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(String(t)) },
  { key: 'longmsg', word: 'رسائل-طويله', desc: 'رسالة نصية أطول من ١٢٠٠ حرف', test: (t) => String(t).length > 1200 },
  { key: 'repeat', word: 'حروف-مكرره', desc: 'تكرار نفس الحرف ٨ مرات أو أكثر', test: (t) => /(.)\1{7,}/u.test(String(t)) },
  { key: 'caps', word: 'كابيتال', desc: '١٥ حرفاً لاتينياً كبيراً متتالياً', test: (t) => /[A-Z]{15,}/.test(String(t)) },
  { key: 'emojibomb', word: 'ايموجي-مفرط', desc: '١٥ إيموجي أو أكثر في رسالة واحدة', test: (t) => { try { return (String(t).match(/\p{Extended_Pictographic}/gu) || []).length >= 15; } catch { return false; } } },
  { key: 'emails', word: 'ايميلات', desc: 'رسالة تحوي بريداً إلكترونياً', test: (t) => /[\w.+-]+@[\w-]+\.[\w.]{2,}/.test(String(t)) },
  { key: 'phones', word: 'ارقام-هواتف', desc: 'سلسلة أرقام تشبه رقم هاتف', test: (t) => /(?:\+?\d[\d\s-]{8,}\d)/.test(String(t)) },
  { key: 'coupons', word: 'اكواد-خصم', desc: 'رسالة تروّج لكود خصم', test: (t) => /(كود\s*خصم|discount\s*code|promo\s*code)/i.test(String(t)) },
  { key: 'invite', word: 'دعوات-مجموعات', desc: 'رابط دعوة لمجموعة واتساب', test: (t) => /chat\.whatsapp\.com\/[A-Za-z0-9]+/i.test(String(t)) },
  { key: 'pollspam', word: 'استفتاءات-مباشر', desc: 'رسالة استفتاء (تصويت)', test: (t, inner) => !!inner?.pollCreationMessage },
  { key: 'empty', word: 'رسائل-فارغه', desc: 'رسالة بلا نص ولا وسائط', test: (t, inner) => !String(t || '').trim() && !inner?.imageMessage && !inner?.videoMessage && !inner?.audioMessage },
];
const PAT_ACTIONS = ['block', 'del', 'warn'];

/* ═══════════════ بناء الأوامر ═══════════════ */
const specs = [];
const seen = new Set();

function add({ ctx, subject, action, scope, name, desc, family }) {
  if (seen.has(name)) return;
  seen.add(name);
  const ctxName = (CTX.find((c) => c.key === ctx) || {}).name || '';
  const sc = SCOPES.find((x) => x.key === scope);
  specs.push({
    name,
    flagKey: `gg|${ctx}|${subject}|${action}|${scope}`,
    ctx, subject, action, scope: scope || 'all', family,
    desc: `«${ctxName}» · ${ACT[action].desc} · ${sc.name}${desc ? ` · ${desc}` : ''}`,
    actionWord: ACT[action].word,
    actionDesc: ACT[action].desc,
  });
}

const FAMILY_NAME = { types: 'أنواع المحتوى', plat: 'الروابط والمنصات', words: 'الكلمات الممنوعة', flood: 'مضاد التفجير', pat: 'أنماط الرسائل' };

for (const ctx of CTX) {
  const ctxSuffix = ctx.suffix;
  for (const scope of SCOPES) {
    const scopeSuffix = scope.word ? `-${scope.word}` : '';
    /* أنواع المحتوى */
    for (const [type, tWord] of TYPES) {
      for (const action of TYPE_ACTIONS) {
        add({
          ctx: ctx.key, subject: `type:${type}`, action, scope: scope.key, family: 'types',
          name: `${ACT[action].word}-${tWord}-${ctxSuffix}${scopeSuffix}`,
          desc: `عند إرسال ${tWord}`,
        });
      }
    }
    /* المنصات */
    for (const [pid, pWord] of PLATFORMS) {
      for (const action of PLAT_ACTIONS) {
        add({
          ctx: ctx.key, subject: `plat:${pid}`, action, scope: scope.key, family: 'plat',
          name: `${ACT[action].word}-${pWord}-${ctxSuffix}${scopeSuffix}`,
          desc: `عند وجود رابط ${pWord}`,
        });
      }
    }
    /* الكلمات */
    for (const cat of WORD_CATS) {
      for (const action of WORD_ACTIONS) {
        add({
          ctx: ctx.key, subject: `wc:${cat.key}`, action, scope: scope.key, family: 'words',
          name: `${ACT[action].word}-كلمات-${cat.word}-${ctxSuffix}${scopeSuffix}`,
          desc: `عند كلمات ${cat.word}${cat.key === 'custom' ? ' (من قائمة rec.badwords)' : ''}`,
        });
      }
    }
    /* التفجير */
    for (const win of FLOOD_WINDOWS) {
      for (const action of FLOOD_ACTIONS) {
        add({
          ctx: ctx.key, subject: `flood:${win}`, action, scope: scope.key, family: 'flood',
          name: `${ACT[action].word}-فلود-${win}-ثواني-${ctxSuffix}${scopeSuffix}`,
          desc: `عند ${win} رسالة أو أكثر داخل ١٠ ثوانٍ من نفس المرسل`,
        });
      }
    }
    /* الأنماط */
    for (const p of PATTERNS) {
      for (const action of PAT_ACTIONS) {
        add({
          ctx: ctx.key, subject: `pat:${p.key}`, action, scope: scope.key, family: 'pat',
          name: `${ACT[action].word}-${p.word}-${ctxSuffix}${scopeSuffix}`,
          desc: p.desc,
        });
      }
    }
  }
}

export const GUARD_SPECS = specs;
export const GUARD_SPEC_COUNT = specs.length;
export const GUARD_GROUP_SPECS = specs.filter((s) => s.ctx === 'gp');
export const GUARD_FAMILIES = Object.entries(FAMILY_NAME).map(([key, name]) => ({
  key, name, count: specs.filter((s) => s.family === key && s.ctx === 'gp').length,
  total: specs.filter((s) => s.family === key).length,
}));

export const specByName = new Map(specs.map((s) => [s.name, s]));
export const specByFlag = new Map(specs.map((s) => [s.flagKey, s]));

/* فهرس التنفيذ: ctx → subject → action → [{spec}] */
const INDEX = new Map();
for (const s of specs) {
  if (!INDEX.has(s.ctx)) INDEX.set(s.ctx, new Map());
  const bySub = INDEX.get(s.ctx);
  if (!bySub.has(s.subject)) bySub.set(s.subject, new Map());
  const byAct = bySub.get(s.subject);
  if (!byAct.has(s.action)) byAct.set(s.action, []);
  byAct.get(s.action).push(s);
}

/* ── قراءة/كتابة الحالة ── */
export function ruleOn(rec, flagKey) { return !!(rec?.features && rec.features[flagKey]); }
export function setRule(rec, flagKey, on) {
  rec.features ||= {};
  if (on) rec.features[flagKey] = true; else delete rec.features[flagKey];
  return on;
}
export function enabledGuardCount(rec, ctx) {
  if (!rec?.features) return 0;
  let n = 0;
  for (const k of Object.keys(rec.features)) {
    if (!rec.features[k] || !k.startsWith('gg|')) continue;
    if (ctx && k.split('|')[1] !== ctx) continue;
    n++;
  }
  return n;
}

/* ── مطابقة موضوعات الرسالة ── */
export function matchSubjects({ type, text, inner, badwords = [], floodCount }) {
  const subs = new Set();
  if (type) subs.add(`type:${type}`);
  const t = String(text || '');
  if (t) {
    for (const [pid, , re] of PLATFORMS) if (re.test(t)) subs.add(`plat:${pid}`);
    const low = t.toLowerCase();
    for (const cat of WORD_CATS) {
      const list = cat.key === 'custom' ? (Array.isArray(badwords) ? badwords : []) : cat.list;
      if (list.some((w) => w && low.includes(String(w).toLowerCase()))) subs.add(`wc:${cat.key}`);
    }
  }
  for (const p of PATTERNS) { try { if (p.test(t, inner)) subs.add(`pat:${p.key}`); } catch { /* ignore */ } }
  if (Number(floodCount) > 0) for (const win of FLOOD_WINDOWS) if (Number(floodCount) >= win) subs.add(`flood:${win}`);
  return subs;
}

/**
 * الإجراءات المفعّلة لمجموعة موضوعات داخل سياق — مع مراعاة النطاق (الكل/مشرفين/أعضاء).
 * @returns {Map<string, object[]>}
 */
export function activeActions(rec, ctx, subjects, { isAdmin = false } = {}) {
  const bySub = INDEX.get(ctx);
  const out = new Map();
  if (!bySub || !rec?.features) return out;
  for (const subject of subjects) {
    const acts = bySub.get(subject);
    if (!acts) continue;
    for (const [action, list] of acts) {
      for (const spec of list) {
        if (!ruleOn(rec, spec.flagKey)) continue;
        if (spec.scope === 'admins' && !isAdmin) continue;
        if (spec.scope === 'members' && isAdmin) continue;
        if (!out.has(action)) out.set(action, []);
        out.get(action).push(spec);
      }
    }
  }
  return out;
}

export default {
  CTX, SCOPES, ACTION_LIST, TYPES, PLATFORMS, WORD_CATS, PATTERNS, FLOOD_WINDOWS,
  GUARD_SPECS, GUARD_GROUP_SPECS, GUARD_FAMILIES, GUARD_SPEC_COUNT,
  specByName, specByFlag, ruleOn, setRule, enabledGuardCount, matchSubjects, activeActions,
};
