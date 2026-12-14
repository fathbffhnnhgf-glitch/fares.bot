// guard-cmds.js — أوامر حماية المجموعات (1020 أمراً) + لوحاتها التفاعلية
// ─────────────────────────────────────────────────────────────────────────────
// يُستورد أولاً في commands/index.js حتى تكون أوامر .حماية هي المسجّلة فعلياً
// (قبل التعريفات القديمة المكرّرة في extra2/extra4).
import { reg } from './wa_commands_registry.js';
import { openGuardHome, toggleGuardRule, handleGuardNumberReply } from './wa_guard-menu.js';
import { GUARD_SPECS, GUARD_FAMILIES, GUARD_GROUP_SPECS, specByName, ruleOn, enabledGuardCount } from './wa_guard-rules.js';

const rtOf = (c) => c.manager?.get?.(c.session?.id) || null;
const P = () => '.';

/* ── الأمر الرئيسي: قائمة تفاعلية بكل أوامر الحماية ── */
reg({
  name: 'حماية',
  alias: ['حمايه', 'protection', 'اوامر_الحماية', 'حراسه', 'حارس'],
  cat: 'حماية',
  owner: true,
  desc: `قائمة أوامر حماية المجموعات — ${GUARD_SPECS.length} أمر (${GUARD_GROUP_SPECS.length} للمجموعات) يعمل/يتوقف من القائمة`,
  usage: '.حماية · .حماية تشغيل اسم_الأمر · .حماية ايقاف اسم_الأمر',
  run: async (c) => {
    const rt = rtOf(c);
    if (!rt) return c.reply('⚠️ لا توجد جلسة واتساب متصلة لعرض القائمة.');
    const text = String(c.text || '').trim();

    /* .حماية تشغيل <اسم> / .حماية ايقاف <اسم> */
    const m = /^(تشغيل|إيقاف|ايقاف|on|off)\s+(.+)$/u.exec(text);
    if (m) {
      const wantOn = /^(تشغيل|on)$/i.test(m[1]);
      const name = m[2].trim();
      const spec = specByName.get(name);
      if (!spec) return c.reply(`⚠️ لا يوجد أمر حماية بهذا الاسم: ${name}\nأرسل .حماية لعرض القائمة الكاملة.`);
      const cur = ruleOn(rt.rec, spec.flagKey);
      if (cur === wantOn) return c.reply(`${wantOn ? '✅ يعمل' : '⛔ موقوف'} بالفعل: ${spec.name}`);
      const r = await toggleGuardRule(rt, c.chat, spec.name);
      return c.reply(`${r.on ? '✅ تم تشغيل' : '⛔ تم إيقاف'} *${r.name}*\n│ ${r.desc}\n│ يسري فوراً.`);
    }

    /* .حماية اسم_الأمر → تبديل مباشر */
    if (text && text.split(/\s+/).length <= 6 && specByName.has(text)) {
      const r = await toggleGuardRule(rt, c.chat, text);
      return c.reply(`${r.on ? '✅ تشغيل' : '⛔ إيقاف'} — *${r.name}*\n│ ${r.desc}`);
    }

    /* .حماية احصاء */
    if (/^(احصاء|إحصاء|stat|stats)$/.test(text)) {
      return c.reply([
        `📊 *إحصاء أوامر الحماية*`,
        `│ الإجمالي: ${GUARD_SPECS.length}`,
        `│ للمجموعات: ${GUARD_GROUP_SPECS.length}`,
        `│ المفعّل: ${enabledGuardCount(rt.rec)}`,
        ...GUARD_FAMILIES.map((f) => `│ ${f.name}: ${GUARD_SPECS.filter((s) => s.family === f.key && ruleOn(rt.rec, s.flagKey)).length}/${f.total}`),
      ].join('\n'));
    }

    const pageArg = Number(String(c.args?.[0] || '').replace(/\D/g, ''));
    if (Number.isFinite(pageArg) && pageArg > 0 && !specByName.has(String(c.args[0]))) {
      /* رقم صفحة لعائلة «أنواع المحتوى» في المجموعات */
      const { openGuardList } = await import('./wa_guard-menu.js');
      return openGuardList(rt, c.chat, { ctx: 'gp', family: 'types', page: pageArg - 1 });
    }
    return openGuardHome(rt, c.chat, { quoted: c.message });
  },
});

/* ── تشغيل/إيقاف سريع لأي أمر حماية بالاسم المباشر ── */
reg({
  name: 'حماية-على',
  alias: ['حماية_on', 'guard-on'],
  cat: 'حماية',
  owner: true,
  desc: 'تشغيل أمر حماية بالاسم مباشرة',
  usage: `${P()}حماية-على منع-صور-المجموعات`,
  run: async (c) => {
    const rt = rtOf(c);
    if (!rt) return c.reply('⚠️ لا جلسة.');
    const name = String(c.text || '').trim();
    const spec = specByName.get(name);
    if (!spec) return c.reply(`⚠️ اسم غير موجود: ${name}\nأرسل .حماية للقائمة.`);
    if (!ruleOn(rt.rec, spec.flagKey)) await toggleGuardRule(rt, c.chat, spec.name);
    return c.reply(`✅ يعمل الآن: *${spec.name}*`);
  },
});

reg({
  name: 'حماية-ايقاف',
  alias: ['حماية_ايقاف', 'guard-off'],
  cat: 'حماية',
  owner: true,
  desc: 'إيقاف أمر حماية بالاسم مباشرة',
  usage: `${P()}حماية-ايقاف منع-صور-المجموعات`,
  run: async (c) => {
    const rt = rtOf(c);
    if (!rt) return c.reply('⚠️ لا جلسة.');
    const name = String(c.text || '').trim();
    const spec = specByName.get(name);
    if (!spec) return c.reply(`⚠️ اسم غير موجود: ${name}\nأرسل .حماية للقائمة.`);
    if (ruleOn(rt.rec, spec.flagKey)) await toggleGuardRule(rt, c.chat, spec.name);
    return c.reply(`⛔ أُوقف: *${spec.name}*`);
  },
});

/* ── عرض كل الأسماء نصّاً (للبحث والنسخ) ── */
reg({
  name: 'حماية-الاسماء',
  cat: 'حماية',
  owner: true,
  desc: 'طباعة أسماء كل أوامر الحماية نصّاً (للبحث)',
  usage: `${P()}حماية-الاسماء [اسم القسم]`,
  run: async (c) => {
    const rt = rtOf(c);
    const fam = String(c.text || '').trim();
    const list = fam ? GUARD_SPECS.filter((s) => s.family === fam || s.name.includes(fam)) : GUARD_SPECS;
    const head = `🛡️ أسماء أوامر الحماية (${list.length})\n`;
    const body = list.slice(0, 300).map((s) => `▪ ${s.name}`).join('\n');
    const tail = list.length > 300 ? `\n… و${list.length - 300} أمراً آخر — استخدم القائمة التفاعلية .حماية` : '';
    if (rt) await rt.sock.sendMessage(c.chat, { text: head + body + tail }).catch(() => {});
    else return c.reply(head + body + tail);
    return true;
  },
});

export { handleGuardNumberReply };
