// keyboards.js — أزرار بوت التليجرام
// ─────────────────────────────────────────────────────────────────────────────
// 4.0: ❌ حُذفت أزرار القائمة القديمة (ربط مفتاح API / قناة وإيموجيات / تفاعلات مدفوعة).
//      ✅ زر واحد «🪙 العملات والتفاعلات» يفتح المسار الجديد كاملاً.
// ─────────────────────────────────────────────────────────────────────────────
import { InlineKeyboard } from 'grammy';
import * as gate from '../db/gate.js';

/** بناء لوحة: صفوف من [label, data] بعرض محدد */
export function grid(items, { width = 2, extraRows = [] } = {}) {
  const kb = new InlineKeyboard();
  let i = 0;
  while (i < items.length) {
    const row = items.slice(i, i + width);
    row.forEach((b) => kb.text(b.label, b.data));
    kb.row();
    i += width;
  }
  for (const r of extraRows) {
    r.forEach((b) => kb.text(b.label, b.data));
    kb.row();
  }
  return kb;
}

export function list(items, { back = 'home', extra = [] } = {}) {
  const kb = new InlineKeyboard();
  for (const b of items) kb.text(b.label, b.data).row();
  for (const b of extra) kb.text(b.label, b.data).row();
  if (back) kb.text('⬅️ رجوع', back);
  return kb;
}

/** فاصل قسم — زر غير قابل للنقر */
export const DIV = (label) => `▬▬▬ ${label} ▬▬▬`;

/* ═══════════ القائمة الرئيسية — ★ v10.4 تصميم فخم منسّق ═══════════ */
export const MAIN = (state = {}) => {
  const on = (v) => (v ? '✅' : '❌');
  const kb = new InlineKeyboard();

  kb.text('╔═══ 🔗 رابطك ودعواتك ═══╗', 'noop').row();
  kb.text('🔗 رابطك الخاص — انشر وافتح البوت', 'gate_share')
    .text('📊 مدعوّوك', 'gate_stats').row();

  kb.text('╔═══ 🎛️ الأوامر المطوّرة ═══╗', 'noop').row();
  kb.text('🎛️ ١٠٠ أمر مطوّر', 'c100')
    .text('🔗 الربط التلقائي', 'linkauto').row();

  kb.text('╔═══ 📱 الأرقام والربط ═══╗', 'noop').row();
  kb.text('🔗 ربط رقم جديد', 'link').text('📱 أرقامي', 'accounts').row();
  kb.text('🎯 الرقم النشط', 'pick').text('📡 حالة الاتصال', 'status').row();

  kb.text('╔═══ 👁️ الحالات والتفاعل ═══╗', 'noop').row();
  kb.text('👁️ محرك الحالات', 'engine').text('😀 إيموجي الحالات', 'emoji').row();
  kb.text(`${on(state.autoView)} المشاهدة التلقائية`, 'autoview')
    .text(`${on(state.autoReact)} التفاعل على الحالات`, 'autoreact').row();
  kb.text(`${on(state.autoReply)} الرد التلقائي`, 'autoreply').text('✍️ نص الرد', 'replytext').row();

  kb.text('╔═══ 🛡️ الحماية والخصوصية ═══╗', 'noop').row();
  kb.text(`👻 وضع الشبح ${on(state.ghost)}`, 'ghostpanel')
    .text(`🛡️ مضاد الحذف ${on(state.antidelete)}`, 'antidelete').row();
  kb.text(`🗑️ إشعار حذف الحالات ⛔ معطل نهائياً`, 'statusdel')
    .text(`🔎 كشف العرض ${on(state.antiViewOnce)}`, 'antiviewonce').row();
  kb.text('🔐 الخصوصية', 'privacy').text('🎛️ وضع رقمك', 'nummode').row();

  kb.text('╔═══ 👋 المجموعات ═══╗', 'noop').row();
  kb.text(`👋 الترحيب ${on(state.welcome)}`, 'welcome')
    .text(`🚪 الوداع ${on(state.goodbye)}`, 'goodbye').row();

  kb.text('╔═══ 📡 النشر التلقائي ═══╗', 'noop').row();
  kb.text('📡 من قنوات الواتساب → قناتي', 'fw').row();
  kb.text('📤 من تليجرام → قناتي', 'tw').row();
  kb.text('🔕 الرد الآلي (عدم الإزعاج)', 'dndtime').text('🔑 كلمة مرور رقمي', 'pwd').row();

  kb.text('╔═══ 🧩 الإضافات ═══╗', 'noop').row();
  kb.text('🧩 فتح الإضافات (مجانية)', 'addons').text('📋 إضافاتي المفعّلة', 'admine:0').row();

  if (state.isDev) {
    kb.text('╔═══ 👁️ مشاهدات الحالة ═══╗', 'noop').row();
    kb.text('👁️ مشاهدات حالتك الفعلية', 'statusviews').row();
  }

  kb.text('╔═══ 🤖 الذكاء والتحميل ═══╗', 'noop').row();
  kb.text('🤖 الذكاء الاصطناعي', 'aimenu').text('⬇️ التحميل من المنصات', 'dl').row();

  kb.text('╔═══ ⚙️ الإعدادات ═══╗', 'noop').row();
  kb.text('🔤 البادئة', 'prefix').text('⏸️ إيقاف/تشغيل الأوامر', 'pause').row();
  kb.text('🔇 وضع الهدوء', 'quiet').text('⚙️ إعداداتي', 'settings').row();

  kb.text('╔═══ 📚 الأوامر والمعلومات ═══╗', 'noop').row();
  kb.text('📚 أوامر الواتساب', 'wacmds').text('📊 إحصائياتي', 'mystats').row();
  kb.text('🧩 أدوات', 'tools').text('⚙️ إعدادات رقمك الخاصة', 'site').row();
  kb.text('ℹ️ عن البوت', 'about').text('📞 الدعم', 'support').row();

  if (state.isDev) {
    kb.text('╔═══ 👑 المطور ═══╗', 'noop').row();
    kb.text('🛠️ لوحة المطور', 'panel').row();
  }
  kb.text('━━━━━━━━━━━━━━━━━━━━', 'noop').row();
  kb.text('🏠 تحديث القائمة', 'home').row();
  return kb;
};

export const BACK = () => new InlineKeyboard().text('⬅️ القائمة الرئيسية', 'home');

/** قائمة العملات والتفاعلات الكاملة (تُفتح من زر 🪙 في /start) */
export const COIN_MENU = (state = {}) => {
  const kb = new InlineKeyboard();
  kb.text('▬▬▬ 🔐 حساب التفاعلات ▬▬▬', 'noop').row();
  kb.text(state.loggedIn ? '🟢 مفتاح API مربوط' : '🔐 ربط مفتاح API', 'as_login')
    .text(state.loggedIn ? '🚪 خروج' : '❓ كيف تعمل الخدمة', state.loggedIn ? 'as_logout' : 'chelp').row();
  kb.text('▬▬▬ 📢 قناتي والتفاعل ▬▬▬', 'noop').row();
  kb.text('📢 إضافة رابط قناتي', 'as_channel').text('😀 إيموجيات التفاعل', 'as_emojis').row();
  kb.text(`${state.active ? '⏸️ إيقاف' : '▶️ تشغيل'} التفاعل التلقائي`, 'as_toggle')
    .text('⚡ تفاعل الآن', 'as_test').row();
  kb.text('🔁 نمط التفاعل', 'as_mode:menu').text('📊 حالة قناتي', 'as_status').row();
  kb.text('▬▬▬ 🪙 الاقتصاد ▬▬▬', 'noop').row();
  kb.text('👥 رابط دعوتي (+50 عملة)', 'cinvite').text('💬 تفاعلات مدفوعة', 'clike').row();
  kb.text('🧾 سجل طلباتي', 'chistory').text('❓ كيف تعمل الخدمة', 'chelp').row();
  kb.text('🔌 حالة خدمة التفاعلات', 'cpanel').row();
  kb.text('⬅️ القائمة الرئيسية', 'home');
  return kb;
};

/** لوحة الإيموجيات + زر مخصص */
export const EMOJIS = () => {
  const set = ['❤️', '🧡', '💛', '💚', '💙', '💜', '🤍', '🤎', '🔥', '🎉', '👏', '👍', '😍', '😂', '😮', '😢', '🙏', '💯', '⭐', '🌹', '☕', '🍀', '⚡', '🥰'];
  const kb = new InlineKeyboard();
  for (let i = 0; i < set.length; i += 6) {
    set.slice(i, i + 6).forEach((e) => kb.text(e, `emoji:${e}`));
    kb.row();
  }
  kb.text('✍️ إيموجي مخصص', 'emoji-custom').row();
  kb.text('📜 إيموجياتي المحفوظة', 'emoji-mine').row();
  kb.text('⬅️ رجوع', 'home');
  return kb;
};

/** اختيار نمط التفاعل مع الحالات */
export const EMOJI_MODES = () => new InlineKeyboard()
  .text('🌀 مجمع معاً (افتراضي)', 'emojimode:joined').row()
  .text('🔄 تدوير بين الإيموجيات', 'emojimode:rotate').row()
  .text('1️⃣ الأول فقط', 'emojimode:single').row()
  .text('⬅️ رجوع', 'emoji');

/** لوحة محرك الحالات */
export const ENGINE = (s = {}) => {
  const on = (v) => (v ? '✅ مفعّل' : '❌ معطل');
  return new InlineKeyboard()
    .text(`👁️ المشاهدة: ${on(s.autoView)}`, 'autoview').row()
    .text(`❤️ التفاعل: ${on(s.autoReact)}`, 'autoreact').row()
    .text(`💬 الرد: ${on(s.autoReply)}`, 'autoreply').row()
    .text('😀 تغيير الإيموجي', 'emoji').text('✍️ نص الرد', 'replytext').row()
    .text('🌀 نمط التفاعل', 'emojimode-menu').text('♻️ إعادة ضبط', 'resetstatus').row()
    .text('⬅️ رجوع', 'home');
};

/** paginated command list keyboard */
export function pager(items, page, perPage, prefixTag) {
  const kb = new InlineKeyboard();
  const start = page * perPage;
  const slice = items.slice(start, start + perPage);
  for (let i = 0; i < slice.length; i += 2) {
    const row = slice.slice(i, i + 2);
    row.forEach((b) => kb.text(b.label, b.data));
    kb.row();
  }
  const total = Math.ceil(items.length / perPage);
  if (total > 1) {
    if (page > 0) kb.text('⟵ السابق', `${prefixTag}:${page - 1}`);
    kb.text(`${page + 1}/${total}`, 'noop');
    if (page < total - 1) kb.text('التالي ⟶', `${prefixTag}:${page + 1}`);
    kb.row();
  }
  kb.text('⬅️ القائمة', 'home');
  return kb;
}
