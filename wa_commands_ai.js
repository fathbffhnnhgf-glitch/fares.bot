// أوامر الذكاء الاصطناعي للرقم المربوط — تعمل على نفس المفتاح الموحّد
import { reg } from './wa_commands_registry.js';
import { chat as aiChat, yemenNews, fetchNews, transcribe, SYSTEM_AR } from './ai_index.js';
import { f } from './wa_features.js';
import { unwrap, mediaNode, textOf, downloadBuffer } from './wa_media.js';
import { translateText, langLabel } from './wa_translate.js';

const guard = (c) => {
  if (!f(c.session, 'ai_enabled', true)) { c.reply('🤖 أوامر الذكاء موقوفة لهذا الرقم — فعّلها من موقع الإعدادات ← الذكاء الاصطناعي.'); return false; }
  return true;
};
const ask = (c, prompt, opts = {}) => aiChat([
  { role: 'system', content: opts.system || SYSTEM_AR },
  { role: 'user', content: prompt },
], { phone: c.session.phone, maxTokens: opts.maxTokens || 1200, temperature: opts.temperature ?? 0.6 });

async function run(c, prompt, opts = {}) {
  if (!guard(c)) return;
  if (!prompt || !prompt.trim()) return c.reply(opts.hint || '✍️ اكتب طلبك بعد الأمر.\nمثال: .' + (opts.name || 'ذكاء') + ' ما هي عاصمة اليمن؟');
  await c.reply('🤖 أُفكّر…');
  const r = await ask(c, prompt, opts);
  if (!r.ok) return c.reply('⚠️ تعذّر الوصول للذكاء الاصطناعي: ' + r.error);
  await c.reply(r.text);
}

/** نص من رسالة مقتبسة أو من وسيط صوتي */
async function contextText(c) {
  if (c.text && c.text.trim()) return c.text.trim();
  const q = c.quoted;
  if (!q) return '';
  const inner = unwrap(q.message);
  const t = textOf(inner);
  if (t && String(t).trim()) return String(t).trim();
  const node = mediaNode(inner);
  if (node && (node.kind === 'audio' || node.kind === 'voice')) {
    const buf = await downloadBuffer(c, q, 20 * 1024 * 1024).catch(() => null);
    if (buf) { const tr = await transcribe(buf, { phone: c.session.phone }); if (tr.ok) return tr.text; }
  }
  return '';
}

/* ═══════════ ١) أسئلة عامة ═══════════ */
reg({
  name: 'ذكاء', alias: ['ai', 'بوت'], cat: 'ذكاء اصطناعي', desc: 'اسأل الذكاء الاصطناعي أي شيء',
  async run(c) { await run(c, c.text, { name: 'ذكاء' }); },
});
reg({
  name: 'اسأل', alias: ['اسال', 'ask'], cat: 'ذكاء اصطناعي', desc: 'سؤال مباشر للذكاء',
  async run(c) { await run(c, c.text, { name: 'اسأل', maxTokens: 900 }); },
});

/* ═══════════ ٢) ترجمة — محرّك مجاني مستقل بلا حدّ ٤٥ ثانية ═══════════ */
reg({
  name: 'ترجم', alias: ['translate'], cat: 'ذكاء اصطناعي', desc: 'ترجمة نص أو رسالة مقتبسة (محرّك مجاني مباشر)',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ اكتب النص بعد الأمر، أو ردّ على رسالة.\nمثال: .ترجم Hello world');
    await c.reply('🌐 أُترجم…');
    const r = await translateText(src);
    if (!r.ok) return c.reply(`⚠️ تعذّرت الترجمة: ${r.error}`);
    const dir = `${langLabel(r.from)} ← ${langLabel(r.to)}`;
    const body = r.text.length > 3500 ? r.text.slice(0, 3500) + '…' : r.text;
    await c.reply(`🌐 *ترجمة* (${dir})\n──────────────\n${body}\n──────────────\n⚙️ محرّك: ${r.engine === 'google' ? 'Google' : 'MyMemory'} · بلا حدّ انتظار`);
  },
});

/* ═══════════ ٣) تلخيص ═══════════ */
reg({
  name: 'تلخيص', alias: ['لخص', 'summarize'], cat: 'ذكاء اصطناعي', desc: 'تلخيص نص/رسالة في نقاط',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ ردّ على رسالة طويلة أو اكتب النص بعد الأمر.');
    await c.reply('📝 أُلخّص…');
    const r = await ask(c, `لخّص ما يلي في نقاط قصيرة وواضحة (٥ نقاط كحد أقصى):\n\n${src.slice(0, 6000)}`, { maxTokens: 900, temperature: 0.3 });
    await c.reply(r.ok ? r.text : '⚠️ ' + r.error);
  },
});

/* ═══════════ ٤) شرح ═══════════ */
reg({
  name: 'شرح', alias: ['اشرح', 'explain'], cat: 'ذكاء اصطناعي', desc: 'شرح مبسّط لأي مفهوم',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ اكتب المفهوم بعد الأمر. مثال: .شرح قاعدة البيانات');
    await run(c, `اشرح ببساطة وبالعربية، مع مثال عملي واحد:\n${src}`, { maxTokens: 1200, temperature: 0.5 });
  },
});

/* ═══════════ ٥) كود ═══════════ */
reg({
  name: 'كود', alias: ['code'], cat: 'ذكاء اصطناعي', desc: 'كتابة أو إصلاح كود برمجي',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ اكتب ما تريد برمجته. مثال: .كود دالة جافاسكربت لترتيب مصفوفة');
    await c.reply('💻 أكتب الكود…');
    const r = await ask(c, `اكتب كوداً نظيفاً مع شرح مختصر. حدّد اللغة. اطلب:\n${src}`, { maxTokens: 2000, temperature: 0.2, system: 'أنت مهندس برمجيات خبير. أجب بالعربية مع الكود داخل ```.' });
    await c.reply(r.ok ? r.text : '⚠️ ' + r.error);
  },
});

/* ═══════════ ٦) كتابة ═══════════ */
reg({
  name: 'اكتب', alias: ['كتابة'], cat: 'ذكاء اصطناعي', desc: 'كتابة نص/رسالة/منشور',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ اكتب الموضوع. مثال: .اكتب منشوراً قصيراً عن يوم الجمعة');
    await run(c, `اكتب النص التالي بأسلوب جميل ومنظم وجاهز للنشر:\n${src}`, { maxTokens: 1400, temperature: 0.8 });
  },
});

/* ═══════════ ٧) برومبت ═══════════ */
reg({
  name: 'برومبت', alias: ['prompt'], cat: 'ذكاء اصطناعي', desc: 'توليد برومبت احترافي للصور/النماذج',
  async run(c) {
    const src = await contextText(c) || 'صورة احترافية';
    await c.reply('🎯 أصنع البرومبت…');
    const r = await ask(c, `حوّل الفكرة التالية إلى برومبت احترافي بالإنجليزية لنموذج توليد صور، مع نسخة عربية للشرح:\n${src}`, { maxTokens: 700, temperature: 0.7 });
    await c.reply(r.ok ? r.text : '⚠️ ' + r.error);
  },
});

/* ═══════════ ٨) رياضيات ═══════════ */
reg({
  name: 'رياضيات', alias: ['حل', 'math'], cat: 'ذكاء اصطناعي', desc: 'حل مسألة رياضية خطوة بخطوة',
  async run(c) {
    if (!c.text) return c.reply('✍️ اكتب المسألة. مثال: .رياضيات ٢س + ٥ = ١٥');
    await c.reply('🧮 أحل…');
    const r = await ask(c, `حل المسألة التالية خطوة بخطوة بالعربية:\n${c.text}`, { maxTokens: 900, temperature: 0.1 });
    await c.reply(r.ok ? r.text : '⚠️ ' + r.error);
  },
});

/* ═══════════ ٩) أخبار اليمن ═══════════ */
reg({
  name: 'اخبار-اليمن', alias: ['اخبار_اليمن', 'أخبار-اليمن', 'اليمن'], cat: 'ذكاء اصطناعي', desc: 'آخر أخبار اليمن من مصادر حقيقية مع تلخيص',
  async run(c) {
    if (!guard(c)) return;
    await c.reply('📰 أجمع أخبار اليمن من مصادرها…');
    const n = await yemenNews({ phone: c.session.phone, limit: 8, summarize: true });
    if (!n.ok) return c.reply('⚠️ تعذّر جلب الأخبار: ' + n.error);
    await c.reply(n.digest.slice(0, 11000));
  },
});
reg({
  name: 'اخبار-العالم', alias: ['اخبار_العالم', 'أخبار', 'news'], cat: 'ذكاء اصطناعي', desc: 'آخر الأخبار العالمية',
  async run(c) {
    if (!guard(c)) return;
    await c.reply('🌍 أجمع الأخبار…');
    const n = await fetchNews({ sourceId: 'google-world', limit: 8 });
    if (!n.ok) return c.reply('⚠️ تعذّر جلب الأخبار: ' + n.error);
    const r = await ask(c, `لخّص هذه الأخبار في ٦ نقاط عربية موجزة مع ذكر المصدر:\n\n${n.items.map((x) => '- ' + x.title).join('\n')}`, { maxTokens: 800, temperature: 0.3 });
    await c.reply(r.ok ? r.text : n.items.map((x) => '• ' + x.title).join('\n'));
  },
});

/* ═══════════ ١٠) صوت إلى نص ═══════════ */
reg({
  name: 'صوت-نص', alias: ['نص', 'stt'], cat: 'ذكاء اصطناعي', desc: 'تحويل رسالة صوتية إلى نص',
  async run(c) {
    if (!guard(c)) return;
    if (!f(c.session, 'ai_voice_to_text', true)) return c.reply('🎙️ تحويل الصوت موقوف لهذا الرقم.');
    const q = c.quoted;
    if (!q) return c.reply('🎙️ ردّ على رسالة صوتية بالأمر.');
    const buf = await downloadBuffer(c, q, 20 * 1024 * 1024).catch(() => null);
    if (!buf) return c.reply('⚠️ تعذّر تنزيل الصوت (الحد 20MB).');
    await c.reply('🎙️ أُفرّغ الصوت…');
    const tr = await transcribe(buf, { phone: c.session.phone });
    await c.reply(tr.ok ? '📝 النص:\n' + tr.text : '⚠️ ' + tr.error);
  },
});

/* ═══════════ ١١) وصف صورة ═══════════ */
reg({
  name: 'صور-وصف', alias: ['وصف', 'صف'], cat: 'ذكاء اصطناعي', desc: 'وصف/تحليل صورة مرسلة',
  async run(c) {
    if (!guard(c)) return;
    const q = c.quoted;
    if (!q) return c.reply('🖼️ ردّ على صورة بالأمر لوصفها.');
    const inner = unwrap(q.message);
    const node = mediaNode(inner);
    if (!node || node.kind !== 'image') return c.reply('🖼️ الأمر يعمل على الصور فقط.');
    const buf = await downloadBuffer(c, q, 10 * 1024 * 1024).catch(() => null);
    if (!buf) return c.reply('⚠️ تعذّر تنزيل الصورة.');
    await c.reply('🔍 أُحلّل الصورة…');
    const b64 = buf.toString('base64');
    const r = await aiChat([{
      role: 'user',
      content: [
        { type: 'text', text: (c.text || 'صف هذه الصورة بالعربية بتفصيل مفيد.') },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
      ],
    }], { phone: c.session.phone, model: 'meta-llama/llama-4-scout-17b-16e-instruct', maxTokens: 700 });
    await c.reply(r.ok ? r.text : '⚠️ نموذج الصور غير متاح على المفتاح: ' + r.error);
  },
});

/* ═══════════ ١٢) أفكار ═══════════ */
reg({
  name: 'أفكار', alias: ['افكار', 'ideas'], cat: 'ذكاء اصطناعي', desc: 'توليد أفكار لمشروع/محتوى',
  async run(c) {
    const src = await contextText(c) || 'مشروع صغير مربح';
    await run(c, `أعطني ٧ أفكار مبتكرة حول: ${src}\nكل فكرة في سطرين مع سبب نجاحها.`, { maxTokens: 1100, temperature: 0.9 });
  },
});

/* ═══════════ ١٣) تحسين نص ═══════════ */
reg({
  name: 'تحسين', alias: ['حسن'], cat: 'ذكاء اصطناعي', desc: 'تحسين صياغة نص مع تصحيح الأخطاء',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ ردّ على النص أو اكتبه بعد الأمر.');
    await run(c, `صحّح الأخطاء اللغوية وحسّن الصياغة مع الحفاظ على المعنى، واعرض النسخة النهائية فقط:\n\n${src}`, { maxTokens: 1000, temperature: 0.3 });
  },
});

/* ═══════════ ١٤) مقارنة ═══════════ */
reg({
  name: 'قارن', alias: ['مقارنة'], cat: 'ذكاء اصطناعي', desc: 'مقارنة بين شيئين بجدول',
  async run(c) {
    if (!c.text) return c.reply('✍️ مثال: .قارن أندرويد و آيفون');
    await run(c, `قارن بين ما يلي في جدول نصي بسيط (٣ أعمدة) ثم خلاصة سطرين:\n${c.text}`, { maxTokens: 1100, temperature: 0.4 });
  },
});

/* ═══════════ ١٥) تشخيص/تحليل ═══════════ */
reg({
  name: 'حلل', alias: ['تحليل'], cat: 'ذكاء اصطناعي', desc: 'تحليل نص/موقف واقتراح حلول',
  async run(c) {
    const src = await contextText(c);
    if (!src) return c.reply('✍️ اكتب ما تريد تحليله، أو ردّ على رسالة.');
    await run(c, `حلّل ما يلي: الأسباب، المخاطر، ثم ٣ حلول عملية:\n\n${src}`, { maxTokens: 1300, temperature: 0.5 });
  },
});

/* ═══════════ ١٦) اختبار المفتاح ═══════════ */
reg({
  name: 'ذكاء-حالة', alias: ['ai-status', 'حالة-الذكاء'], cat: 'ذكاء اصطناعي', owner: true,
  desc: 'اختبار مفتاح الذكاء والنموذج المستخدم',
  async run(c) {
    await c.reply('🔌 أختبر المفتاح…');
    const r = await aiChat([{ role: 'user', content: 'قل: المفتاح يعمل' }], { phone: c.session.phone, maxTokens: 50 });
    await c.reply(r.ok ? `✅ يعمل\n• النموذج: ${r.model}\n• الرد: ${r.text}` : '⚠️ ' + r.error);
  },
});
