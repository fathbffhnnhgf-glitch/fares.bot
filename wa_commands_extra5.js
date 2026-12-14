/**
 * أوامر النسخة 5.0 — إضافات جديدة كلياً (حاسبات وأدوات ذكية).
 * كل أمر هنا جديد تماماً وغير مكرر مع الملفات الأخرى.
 */
import { regTable } from './wa_commands_registry.js';

const out = (fn) => async (c) => {
  try { const value = await fn(c); return value === '' || value == null ? null : c.reply(String(value)); }
  catch (e) { return c.reply(`⚠️ ${e.message}`); }
};
const num = (v) => Number(String(v || '').replace(/[^\d.\-]/g, ''));
const ar = (n) => Number(n).toLocaleString('ar-EG');

/* ═══════ حاسبات جديدة كلياً — النسخة 5.0 ═══════ */
regTable('حاسبات 5.0', [
  ['عمر', 'حساب العمر بالسنوات والأشهر والأيام من تاريخ الميلاد', out(async (c) => {
    const raw = c.text.replace(/[^0-9/\-.]/g, ' ').trim().split(/\s+/)[0];
    if (!raw) throw new Error('اكتب تاريخ ميلادك: .عمر 2005-3-15');
    const parts = raw.split(/[/\-.]/).map(Number);
    const [y, m, d] = parts.length >= 3 ? parts : [NaN, NaN, NaN];
    const birth = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    if (isNaN(birth.getTime()) || y < 1900 || y > 2100) throw new Error('تاريخ غير صالح. الصيغة: .عمر 2005-3-15');
    const now = new Date();
    let years = now.getUTCFullYear() - birth.getUTCFullYear();
    let months = now.getUTCMonth() - birth.getUTCMonth();
    let days = now.getUTCDate() - birth.getUTCDate();
    if (days < 0) { months--; days += new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate(); }
    if (months < 0) { years--; months += 12; }
    const totalDays = Math.floor((now - birth) / 86400000);
    return `🎂 العمر: *${years}* سنة و*${months}* شهر و*${days}* يوم\n📅 إجمالي أيام حياتك: *${ar(totalDays)}* يوم تقريباً`;
  }), { usage: '.عمر 2005-3-15' }],

  ['نسبة', 'حساب النسبة المئوية: كم نسبة X من Y، أو X% من Y', out(async (c) => {
    const nums = c.text.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
    if (nums.length < 2) throw new Error('الاستخدام: .نسبة 25 200 (كم نسبة 25 من 200؟) أو .نسبة 20% من 150');
    const [a, b] = nums;
    return `📊 النتيجة:\n• ${ar(a)} من ${ar(b)} = *${((a / b) * 100).toFixed(2)}%*\n• ${a}% من ${ar(b)} = *${ar((a / 100) * b)}*`;
  }), { usage: '.نسبة 25 200' }],

  ['زكاة', 'حاسبة زكاة المال حسب نسبة 2.5%', out(async (c) => {
    const money = num(c.text);
    if (!money || money <= 0) throw new Error('اكتب المبلغ: .زكاة 50000');
    const nisab = 6530;
    if (money < nisab) return `💰 المبلغ *${ar(money)}* أقل من نصاب الزكاة التقريبي (${ar(nisab)} ريال ≈ 85غ ذهب) فلا تجب الزكاة.\n⚠️ النصاب يتغير حسب سعر الذهب اليومي — راجع جهة موثوقة.`;
    const zakat = money * 0.025;
    return `🕌 زكاة مبلغ *${ar(money)}*\n• المطلوب: *${ar(zakat.toFixed(2))}* (نسبة 2.5%)\n• المتبقي: *${ar((money - zakat).toFixed(2))}*\n⚠️ التقديرات إرشادية؛ النصاب الدقيق يعتمد سعر الذهب اليومي.`;
  }), { usage: '.زكاة 50000' }],

  ['قسط', 'حاسبة القسط الشهري لقرض برموز: .قسط المبلغ نسبة% عدد-الأشهر', out(async (c) => {
    const nums = c.text.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
    if (nums.length < 3) throw new Error('الاستخدام: .قسط 60000 4 48 (المبلغ، نسبة الفائدة السنوية، عدد الأشهر)');
    const [P, rate, n] = nums;
    if (P <= 0 || n <= 0) throw new Error('قيم غير صالحة');
    const i = rate / 100 / 12;
    const pay = i === 0 ? P / n : P * i * Math.pow(1 + i, n) / (Math.pow(1 + i, n) - 1);
    return `🏦 القسط الشهري التقريبي: *${ar(pay.toFixed(2))}*\n• إجمالي المدفوع: *${ar((pay * n).toFixed(2))}*\n• عدد الأقساط: *${ar(n)}* شهر`;
  }), { usage: '.قسط 60000 4 48' }],

  ['معدل-الوزن', 'حساب كتلة الجسم BMI: .معدل-الوزن الوزن الطول(سم)', out(async (c) => {
    const nums = c.text.match(/\d+(\.\d+)?/g)?.map(Number) || [];
    if (nums.length < 2) throw new Error('الاستخدام: .معدل-الوزن 70 175 (الوزن كجم، الطول سم)');
    const [w, h] = nums;
    const bmi = w / Math.pow(h / 100, 2);
    const cat = bmi < 18.5 ? 'نقص في الوزن 🟡' : bmi < 25 ? 'وزن طبيعي 🟢' : bmi < 30 ? 'زيادة في الوزن 🟠' : 'سمنة 🔴';
    return `⚖️ كتلة الجسم: *${bmi.toFixed(1)}* — ${cat}\n(النتيجة إرشادية ولا تُغني عن استشارة طبية)`;
  }), { usage: '.معدل-الوزن 70 175' }],

  ['فهرنهايت', 'تحويل درجات الحرارة بين مئوية وفهرنهايت', out(async (c) => {
    const v = num(c.text);
    if (isNaN(v) || !c.text.match(/\d/)) throw new Error('اكتب الدرجة: .فهرنهايت 37 (مئوية → فهرنهايت)');
    return `🌡️ ${ar(v)}°مئوية = *${((v * 9) / 5 + 32).toFixed(1)}°فهرنهايت*\n🔁 للعكس: (${v}−32)×5÷9 = ${(((v - 32) * 5) / 9).toFixed(1)}°مئوية`;
  }), { usage: '.فهرنهايت 37' }],

  ['عدد-الايام', 'كم يوماً تبقى حتى تاريخ معين؟', out(async (c) => {
    const raw = c.text.replace(/[^0-9/\-.]/g, ' ').trim().split(/\s+/)[0];
    const parts = raw?.split(/[/\-.]/).map(Number) || [];
    if (parts.length < 3 || parts.some(isNaN)) throw new Error('الصيغة: .عدد-الايام 2027-1-1');
    const target = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (isNaN(target.getTime())) throw new Error('تاريخ غير صالح');
    const diff = Math.ceil((target - Date.now()) / 86400000);
    if (diff > 0) return `⏳ يتبقى *${ar(diff)}* يوم حتى ${raw}`;
    if (diff === 0) return '🎉 هذا اليوم هو اليوم!';
    return `✅ مرّ على هذا التاريخ *${ar(-diff)}* يوم`;
  }), { usage: '.عدد-الايام 2027-1-1' }],

  ['ساعة-عالمية', 'الوقت الآن في عواصم العالم', out(async () => {
    const zones = [['الرياض', 'Asia/Riyadh'], ['القاهرة', 'Africa/Cairo'], ['لندن', 'Europe/London'], ['نيويورك', 'America/New_York'], ['طوكيو', 'Asia/Tokyo']];
    const lines = zones.map(([city, tz]) => `• ${city}: ${new Date().toLocaleTimeString('ar-EG', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}`);
    return `🌐 الوقت الآن بالعواصم:\n${lines.join('\n')}`;
  })],

  ['وسط-حسابي', 'الوسط الحسابي (المتوسط) لمجموعة أرقام', out(async (c) => {
    const nums = c.text.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
    if (!nums.length) throw new Error('اكتب الأرقام: .وسط-حسابي 10 20 30 40');
    const sum = nums.reduce((a, b) => a + b, 0);
    return `🧮 عدد القيم: ${nums.length}\n• المجموع: ${ar(sum)}\n• الوسط الحسابي: *${(sum / nums.length).toFixed(2)}*\n• الأكبر: ${Math.max(...nums)} · الأصغر: ${Math.min(...nums)}`;
  }), { usage: '.وسط-حسابي 10 20 30' }],

  ['معادلة', 'حل معادلة من الدرجة الثانية: .معادلة أ ب ج', out(async (c) => {
    const nums = c.text.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
    if (nums.length < 3) throw new Error('الاستخدام: .معادلة 1 -5 6 (لأجل x²−5x+6=0)');
    const [a, b, cc] = nums;
    if (a === 0) throw new Error('المعامل الأول (أ) لا يمكن أن يكون صفراً');
    const d = b * b - 4 * a * cc;
    if (d < 0) return `📐 الدلتا = ${d} سالبة ⇒ لا حلول حقيقية (حلان عقديان)`;
    const r1 = (-b + Math.sqrt(d)) / (2 * a), r2 = (-b - Math.sqrt(d)) / (2 * a);
    return `📐 الدلتا = ${d}\n${d === 0 ? `حل واحد مكرر: x = *${r1}*` : `الجذران: x₁ = *${r1.toFixed(3)}* ، x₂ = *${r2.toFixed(3)}*`}`;
  }), { usage: '.معادلة 1 -5 6' }],
]);
