// media-once-cmd.js — أوامر الوسائط لعرض مرة واحدة داخل الواتساب
// ─────────────────────────────────────────────────────────────────────────────
//  • .تفعيل_الوسائط  : تفعيل إرسال كل صورة/فيديو لعرض مرة واحدة إلى محادثة الرقم المربوط
//  • .ايقاف_الوسائط  : إيقاف الميزة فوراً (الحالة تُحفظ على القرص)
//  • .حالة_الوسائط   : عرض الحالة الحقيقية والعدادات
// ─────────────────────────────────────────────────────────────────────────────
import { reg } from './wa_commands_registry.js';
import { applyFeature, f } from './wa_features.js';
import * as db from './db_store.js';
import { ON_KEY, INFO_KEY, IMAGE_KEY, VIDEO_KEY, mediaOnceEnabled, viewOnceParts } from './wa_media-once.js';
import { unwrap, mediaNode, downloadBuffer, mediaPayload } from './wa_media.js';

const LINE = '─────────────────────';
const state = (on, yes = 'مفعّل 🟢', no = 'متوقف 🔴') => (on ? yes : no);

function runtimeOf(c) {
  const rt = c.manager?.get?.(c.session?.id);
  return rt && !rt.stopped ? rt : null;
}

async function toggle(c, value, title) {
  const rec = c.session;
  const rt = runtimeOf(c);
  const res = await applyFeature(rec, ON_KEY, value, rt);
  if (res && res.ok === false) {
    return c.reply(`⚠️ تعذّر تحديث الإعداد: ${res.error || 'خطأ غير معروف'}`);
  }
  const on = mediaOnceEnabled(rec);
  const lines = [
    `╭─「 *${title}* 」`,
    `│ 🔎 الحالة: ${on ? 'مفعّل 🟢' : 'متوقف 🔴'}`,
    `│ 🖼️ الصور: ${state(f(rec, IMAGE_KEY, true))}`,
    `│ 🎬 الفيديو: ${state(f(rec, VIDEO_KEY, true))}`,
    `│ 👤 الاسم والرقم الفعلي: ${state(f(rec, INFO_KEY, true), 'يُرسل ✅', 'لا يُرسل ✖️')}`,
    `│ 📥 الوجهة: محادثة رقمك المربوط (خاصي)`,
    `╰${LINE}`,
  ];
  if (on) {
    lines.push(
      '',
      '✅ من الآن: أي شخص يرسل *صورة* أو *فيديو* لعرض مرة واحدة في الخاص،',
      'ستصلك نسخة كاملة في محادثة رقمك المربوط مع اسمه ورقمه الفعلي ووقت الوصول.',
      '',
      `⛔ للإيقاف: ${c.prefix || '.'}ايقاف_الوسائط`,
    );
  } else {
    lines.push('', `▶️ للتفعيل: ${c.prefix || '.'}تفعيل_الوسائط`);
  }
  lines.push('', 'ℹ️ يعمل على الوسائط التي تصل للجلسة فعلياً أثناء الاتصال، والخاص فقط (ليس المجموعات).');
  return c.reply(lines.join('\n'));
}

reg({
  name: 'تفعيل_الوسائط',
  alias: ['تشغيل_الوسائط', 'تفعيل-الوسائط', 'احفظ_الوسائط', 'media_on', 'viewonce_on'],
  owner: true,
  cat: 'الوسائط',
  desc: 'تفعيل إرسال كل صورة أو فيديو «لعرض مرة واحدة» إلى محادثة رقمك المربوط مع اسم المُرسل ورقمه',
  usage: '.تفعيل_الوسائط',
  run: (c) => toggle(c, true, 'تفعيل وسائط العرض لمرة واحدة'),
});

reg({
  name: 'ايقاف_الوسائط',
  alias: ['إيقاف_الوسائط', 'اطفاء_الوسائط', 'إطفاء_الوسائط', 'ايقاف-الوسائط', 'media_off', 'viewonce_off'],
  owner: true,
  cat: 'الوسائط',
  desc: 'إيقاف إرسال وسائط العرض لمرة واحدة إلى محادثة رقمك المربوط',
  usage: '.ايقاف_الوسائط',
  run: (c) => toggle(c, false, 'إيقاف وسائط العرض لمرة واحدة'),
});

reg({
  name: 'حالة_الوسائط',
  alias: ['وسائط_العرض', 'اعدادات_الوسائط', 'media_once', 'viewonce_once'],
  owner: true,
  cat: 'الوسائط',
  desc: 'عرض حالة أمر وسائط العرض لمرة واحدة وعدّاد ما أُرسل فعلياً',
  usage: '.حالة_الوسائط',
  run: async (c) => {
    const rec = c.session;
    const sent = Number(db.get().stats.mediaOnce || 0);
    return c.reply(
      `╭─「 *حالة وسائط العرض لمرة واحدة* 」\n` +
      `│ 🔎 المفتاح: ${state(mediaOnceEnabled(rec))}\n` +
      `│ 🖼️ الصور: ${state(f(rec, IMAGE_KEY, true))}\n` +
      `│ 🎬 الفيديو: ${state(f(rec, VIDEO_KEY, true))}\n` +
      `│ 👤 بيانات المُرسل: ${state(f(rec, INFO_KEY, true), 'تُرفق ✅', 'لا تُرفق ✖️')}\n` +
      `│ 📊 أُرسل حتى الآن: ${sent}\n` +
      `╰${LINE}\n` +
      `${mediaOnceEnabled(rec) ? `⛔ للإيقاف: ${c.prefix || '.'}ايقاف_الوسائط` : `▶️ للتفعيل: ${c.prefix || '.'}تفعيل_الوسائط`}`
    );
  },
});

reg({
  name: 'عرض',
  alias: ['جلب', 'تنزيل_الوسيط', 'media_reply'],
  cat: 'الوسائط',
  desc: 'تنزيل صورة أو فيديو أو ملف عادي عبر الرد عليه؛ لا يتجاوز العرض لمرة واحدة',
  usage: '.عرض (بالرد على وسيط عادي)',
  run: async (c) => {
    const quoted = c.quoted;
    if (!quoted?.message) return c.reply('📥 ردّ على صورة أو فيديو أو ملف عادي ثم أرسل .عرض.');
    const raw = quoted.message || {};
    if (viewOnceParts(quoted)) {
      return c.reply('🔒 لا أستطيع تنزيل رسالة أُرسلت للعرض لمرة واحدة احتراماً لخصوصية مرسلها.');
    }
    const inner = unwrap(raw);
    const media = mediaNode(inner);
    if (!media) return c.reply('⚠️ الرسالة المردود عليها لا تحتوي وسيطاً مدعوماً.');
    const buffer = await downloadBuffer(c.manager?.get?.(c.session?.id), quoted, 16 * 1024 * 1024);
    if (!buffer) return c.reply('⚠️ تعذّر تنزيل الملف أو تجاوز حجمه 16 ميغابايت.');
    const caption = media.node?.caption ? String(media.node.caption).slice(0, 800) : undefined;
    try {
      await c.sock.sendMessage(c.chat, mediaPayload(media.kind, buffer, media.node, caption), { quoted: c.message });
    } catch (e) {
      return c.reply(`⚠️ تعذّر إرسال الملف: ${String(e?.message || e).slice(0, 180)}`);
    }
  },
});
