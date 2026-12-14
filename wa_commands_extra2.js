import { reg } from './wa_commands_registry.js';
import { prefix } from './wa_commands_registry.js';
import { prettyPhone, num, fmtDate } from './utils_format.js';
import { botAdminStatus, senderAdminStatus } from './wa_admin-check.js';

const P = () => prefix();
const out = (fn) => async (c) => {
  try { const value = await fn(c); return value === '' || value == null ? null : c.reply(String(value)); } catch (e) { return c.reply(`⚠️ ${e.message}`); }
};
const clean = (v) => (typeof v === 'string' ? v : String(v));

/** safe list container per session (notes / todos / remind) */
function L(c, key) {
  if (!Array.isArray(c.session[key])) c.session[key] = [];
  if (c.session[key].length > 100) c.session[key].splice(0,c.session[key].length-100);
  return c.session[key];
}
const mark = (c) => { c.session.dirty = true; };

/* ===================== أدوات المجموعات ===================== */
async function groupMeta(c) {
  if (!c.isGroup) throw new Error('هذا الأمر للمجموعات فقط');
  const meta = await c.sock.groupMetadata(c.chat);
  return meta;
}
/* إصلاح: المقارنة المباشرة بـ x.id === c.sender تفشل عندما تكون المعرّفات LID/PN مختلطة */
const isAdmin = async (c) => {
  if (!c.isGroup) return false;
  const r = await senderAdminStatus(c.sock, c.message, c.chat, { transport: () => c.manager?.transport?.() });
  return r.admin;
};
const botAdmin = async (c) => {
  if (!c.isGroup) return false;
  const r = await botAdminStatus(c.sock, c.session, c.chat, { transport: () => c.manager?.transport?.() });
  return r.admin;
};

const GROUPS = [
  ['الاعضاء', 'قائمة أعضاء المجموعة', out(async (c) => {
    const m = await groupMeta(c);
    return `👥 *${m.subject}*\n│ الأعضاء: ${m.participants.length}\n` + m.participants.slice(0, 60).map((p, i) => `│ ${i + 1}. ${prettyPhone(p.id)}${p.admin ? ' 👑' : ''}`).join('\n');
  }), { group: true }],
  ['مشرفين', 'قائمة المشرفين', out(async (c) => {
    const m = await groupMeta(c);
    const a = m.participants.filter((p) => p.admin);
    return `👑 *المشرفون* (${a.length})\n` + a.map((p) => `│ ${prettyPhone(p.id)}${p.admin === 'superadmin' ? ' ⭐' : ''}`).join('\n');
  }), { group: true }],
  ['معلومات-المجموعه', 'بيانات المجموعة', out(async (c) => {
    const m = await groupMeta(c);
    return `🏷️ *${m.subject}*\n│ المعرف: ${m.id}\n│ الأعضاء: ${m.participants.length}\n│ المشرفون: ${m.participants.filter((p) => p.admin).length}\n│ إنشاء: ${m.creation ? fmtDate(m.creation * 1000) : '—'}\n│ مقفلة: ${m.announce ? 'نعم' : 'لا'}\n│ الوصف: ${m.desc || '—'}`;
  }), { group: true }],
  ['ترقيه', 'ترقية عضو لمشرف (بالرد)', out(async (c) => {
    const t = c.quoted?.sender || c.args[0];
    if (!t) throw new Error('اعمل رد على رسالة العضو');
    await c.sock.groupParticipantsUpdate(c.chat, [t], 'promote');
    return '👑 تمت الترقية.';
  }), { group: true, admin: true }],
  ['تنزيل', 'تنزيل مشرف إلى عضو', out(async (c) => {
    const t = c.quoted?.sender || c.args[0];
    if (!t) throw new Error('اعمل رد على رسالة المشرف');
    await c.sock.groupParticipantsUpdate(c.chat, [t], 'demote');
    return '⬇️ تم التنزيل.';
  }), { group: true, admin: true }],
  ['اطرد', 'طرد عضو (بالرد)', out(async (c) => {
    const t = c.quoted?.sender;
    if (!t) throw new Error('اعمل رد على رسالة العضو');
    await c.sock.groupParticipantsUpdate(c.chat, [t], 'remove');
    return '🚪 تم الطرد.';
  }), { group: true, admin: true }],
  ['اضف', 'إضافة رقم للمجموعة', out(async (c) => {
    const n = (c.args[0] || '').replace(/\D/g, '');
    if (!n) throw new Error('أرسل الرقم بمفتاح الدولة');
    const r = await c.sock.groupParticipantsUpdate(c.chat, [`${n}@s.whatsapp.net`], 'add');
    return `📥 ${JSON.stringify(r?.[0]?.status || 'ok')}`;
  }), { group: true, admin: true }],
  ['رابط-المجموعه', 'رابط دعوة المجموعة', out(async (c) => {
    const code = await c.sock.groupInviteCode(c.chat);
    return `🔗 https://chat.whatsapp.com/${code}`;
  }), { group: true, admin: true }],
  ['الغ-رابط', 'إلغاء رابط الدعوة الحالي', out(async (c) => { await c.sock.groupRevokeInvite(c.chat); return '♻️ تم إلغاء الرابط.'; }), { group: true, admin: true }],
  ['الموضوع', 'تغيير اسم المجموعة', out(async (c) => {
    if (!c.text) throw new Error('أرسل الاسم الجديد');
    await c.sock.groupUpdateSubject(c.chat, c.text.slice(0, 100));
    return '✅ تم تغيير الاسم.';
  }), { group: true, admin: true }],
  ['الوصف', 'تغيير وصف المجموعة', out(async (c) => {
    if (!c.text) throw new Error('أرسل الوصف');
    await c.sock.groupUpdateDescription(c.chat, c.text.slice(0, 500));
    return '✅ تم تغيير الوصف.';
  }), { group: true, admin: true }],
  ['اغلق', 'إغلاق المجموعة (المشرفون فقط)', out(async (c) => { await c.sock.groupSettingUpdate(c.chat, 'announcement'); return '🔒 أُغلقت المجموعة.'; }), { group: true, admin: true }],
  ['افتح', 'فتح المجموعة للجميع', out(async (c) => { await c.sock.groupSettingUpdate(c.chat, 'not_announcement'); return '🔓 فُتحت المجموعة.'; }), { group: true, admin: true }],
  ['اقفل-الرسائل', 'السماح للمشرفين فقط بالكتابة', out(async (c) => { await c.sock.groupSettingUpdate(c.chat, 'announcement'); return '🔒 المشرفون فقط.'; }), { group: true, admin: true }],
  ['اقفل-التعديل', 'قفل تعديل معلومات المجموعة', out(async (c) => { await c.sock.groupSettingUpdate(c.chat, 'locked'); return '🔐 تم القفل.'; }), { group: true, admin: true }],
  ['افتح-التعديل', 'فتح تعديل معلومات المجموعة', out(async (c) => { await c.sock.groupSettingUpdate(c.chat, 'unlocked'); return '🔓 تم الفتح.'; }), { group: true, admin: true }],
  ['تاق', 'منشن الجميع برسالة', out(async (c) => {
    const m = await groupMeta(c);
    const mentions = m.participants.map((p) => p.id);
    const txt = c.text || '📢 تنبيه';
    await c.sock.sendMessage(c.chat, { text: mentions.map((j) => `@${j.split('@')[0]}`).join(' ') + `\n\n${txt}`, mentions });
    return '';
  }), { group: true, admin: true }],
  ['تاق-مشرفين', 'منشن المشرفين فقط', out(async (c) => {
    const m = await groupMeta(c);
    const mentions = m.participants.filter((p) => p.admin).map((p) => p.id);
    await c.sock.sendMessage(c.chat, { text: mentions.map((j) => `@${j.split('@')[0]}`).join(' ') + `\n\n${c.text || '📢 تنبيه للمشرفين'}`, mentions });
    return '';
  }), { group: true, admin: true }],
  ['عدد-الاعضاء', 'عدد أعضاء المجموعة', out(async (c) => `👥 ${(await groupMeta(c)).participants.length}`), { group: true }],
  ['صلاحيتي', 'هل أنت مشرف؟', out(async (c) => ((await isAdmin(c)) ? '👑 أنت مشرف' : '👤 أنت عضو')), { group: true }],
  ['صلاحيه-البوت', 'هل البوت مشرف؟', out(async (c) => ((await botAdmin(c)) ? '✅ البوت مشرف' : '❌ البوت ليس مشرفاً')), { group: true }],
  ['مغادرة', 'مغادرة المجموعة', out(async (c) => { await c.sock.groupLeave(c.chat); return '👋 غادرت المجموعة.'; }), { group: true, admin: true }],
  ['قائمه-المجموعات', 'المجموعات المشارك بها', out(async (c) => {
    const groups = Object.values(c.sock.store?.chats || {}).filter((x) => x.id?.endsWith('@g.us'));
    return groups.length ? groups.slice(0, 40).map((g, i) => `${i + 1}. ${g.name || prettyPhone(g.id)}`).join('\n') : 'لا توجد بيانات.';
  })],
  ['بحث-مجموعه', 'البحث عن مجموعة بالاسم', out(async (c) => {
    const q = c.text; if (!q) throw new Error('أرسل اسم المجموعة');
    const groups = Object.values(c.sock.store?.chats || {}).filter((x) => x.id?.endsWith('@g.us') && (x.name || '').includes(q));
    return groups.length ? groups.map((g) => `• ${g.name} — ${g.id}`).join('\n') : '❌ لا نتائج.';
  })],
  ['تغيير-الاسم', 'تغيير اسمك داخل مجموعة', out(async (c) => {
    await c.sock.updateProfileName(c.text.slice(0, 25));
    return '✅ تم.';
  }), { group: true }],
  ['اخفاء-المنشن', 'منشن صامت لعضو', out(async (c) => {
    const t = c.quoted?.sender || (c.args[0] || '').replace(/\D/g, '') + '@s.whatsapp.net';
    await c.sock.sendMessage(c.chat, { text: `@${t.split('@')[0]}${c.text ? ' ' + c.text : ''}`, mentions: [t] });
    return '';
  }), { group: true }],
];

/* ===================== ملصقات ووسائط ===================== */
const STICK = [
  ['ملصق', 'تحويل صورة إلى ملصق', out(async (c) => {
    const q = c.quoted;
    const m = q?.message?.imageMessage || c.message?.message?.imageMessage;
    if (!m) throw new Error('اعمل رد على صورة');
    const buf = await c.sock.downloadMediaMessage(q || c.message);
    const sharp = (await import('sharp')).default;
    const webp = await sharp(buf, {limitInputPixels:16000000}).resize(512,512,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}}).webp().toBuffer();
    await c.sock.sendMessage(c.chat, { sticker: webp });
    return '';
  })],
  ['صوره-من-ملصق', 'تحويل ملصق إلى صورة', out(async (c) => {
    if (!c.quoted?.message?.stickerMessage) throw new Error('اعمل رد على ملصق');
    const buf = await c.sock.downloadMediaMessage(c.quoted);
    const sharp = (await import('sharp')).default;
    await c.sock.sendMessage(c.chat, { image: await sharp(buf,{limitInputPixels:16000000}).png().toBuffer() });
    return '';
  })],
  ['ملصق-نص', 'ملصق نصي سريع', out(async (c) => {
    if (!c.text) throw new Error('أرسل النص');
    return '⚠️ يتطلب مكتبة رسم؛ استخدم صورة مع ' + P() + 'ملصق';
  })],
  ['حجم-الوسائط', 'حجم وسائط مقتبسة', out(async (c) => {
    const m = c.quoted?.message;
    const inner = m?.imageMessage || m?.videoMessage || m?.audioMessage || m?.documentMessage;
    if (!inner) throw new Error('اعمل رد على وسائط');
    return `📦 ${(Number(inner.fileLength || 0) / 1024 / 1024).toFixed(2)} MB\n🎞️ ${inner.mimetype || '—'}`;
  })],
  ['بيانات-الرساله', 'بيانات تقنية للرسالة المقتبسة', out(async (c) => {
    if (!c.quoted) throw new Error('اعمل رد على رسالة');
    return '```' + JSON.stringify({ id: c.quoted.key.id, type: c.quoted.type, from: prettyPhone(c.quoted.sender) }, null, 2) + '```';
  })],
  ['حمّل-صوره', 'إعادة إرسال الصورة المقتبسة', out(async (c) => {
    if (!c.quoted?.message?.imageMessage) throw new Error('اعمل رد على صورة');
    const buf = await c.sock.downloadMediaMessage(c.quoted);
    await c.sock.sendMessage(c.chat, { image: buf, caption: c.text || '' });
    return '';
  })],
  ['حمّل-فيديو', 'إعادة إرسال الفيديو المقتبس', out(async (c) => {
    if (!c.quoted?.message?.videoMessage) throw new Error('اعمل رد على فيديو');
    const buf = await c.sock.downloadMediaMessage(c.quoted);
    await c.sock.sendMessage(c.chat, { video: buf, caption: c.text || '' });
    return '';
  })],
  ['حمّل-صوت', 'إعادة إرسال المقطع الصوتي', out(async (c) => {
    if (!c.quoted?.message?.audioMessage) throw new Error('اعمل رد على مقطع صوتي');
    const buf = await c.sock.downloadMediaMessage(c.quoted);
    await c.sock.sendMessage(c.chat, { audio: buf, mimetype: 'audio/mp4' });
    return '';
  })],
  ['اعاده-ارسال', 'إعادة إرسال الرسالة المقتبسة', out(async (c) => {
    if (!c.quoted) throw new Error('اعمل رد على رسالة');
    await c.sock.sendMessage(c.chat, { forward: c.quoted, forceForward: true });
    return '';
  })],
  ['نسخ-رساله', 'نص الرسالة المقتبسة', out(async (c) => {
    const t = c.quoted?.message?.conversation || c.quoted?.message?.extendedTextMessage?.text;
    if (!t) throw new Error('لا يوجد نص');
    return '```' + t + '```';
  })],
];

/* ===================== قوائم مهام وحفظ ===================== */
const TASKS = [
  ['اضف-مهمه', 'إضافة مهمة للقائمة', out(async (c) => {
    if (!c.text) throw new Error('أرسل نص المهمة');
    L(c, 'todos').push({ t: c.text.slice(0, 200), done: false, at: Date.now() });
    mark(c);
    return `✅ أُضيفت. الإجمالي: ${c.session.todos.length}`;
  })],
  ['مهامي', 'عرض المهام', out(async (c) => {
    const l = L(c, 'todos');
    if (!l.length) return '📋 القائمة فارغة.';
    return '📋 *المهام*\n' + l.map((x, i) => `│ ${i + 1}. ${x.done ? '✅' : '⬜'} ${x.t}`).join('\n');
  })],
  ['تم-مهمه', 'إتمام مهمة برقمها', out(async (c) => {
    const i = Number(c.args[0]) - 1; const l = L(c, 'todos');
    if (!l[i]) throw new Error('رقم غير موجود');
    l[i].done = true; mark(c);
    return `✅ أُتمت: ${l[i].t}`;
  })],
  ['احذف-مهمه', 'حذف مهمة', out(async (c) => {
    const i = Number(c.args[0]) - 1; const l = L(c, 'todos');
    if (!l[i]) throw new Error('رقم غير موجود');
    const [x] = l.splice(i, 1); mark(c);
    return `🗑️ حُذفت: ${x.t}`;
  })],
  ['امسح-المهام', 'حذف كل المهام', out(async (c) => { c.session.todos = []; mark(c); return '🧹 تم المسح.'; })],
  ['مهام-متبقيه', 'عدد المهام غير المكتملة', out(async (c) => `⬜ ${L(c, 'todos').filter((x) => !x.done).length} مهمة متبقية`)],
  ['مهام-مكتمله', 'عدد المهام المكتملة', out(async (c) => `✅ ${L(c, 'todos').filter((x) => x.done).length} مكتملة`)],
  ['ملاحظه', 'إضافة ملاحظة', out(async (c) => {
    if (!c.text) throw new Error('أرسل النص');
    L(c, 'notes').push({ t: c.text.slice(0, 500), at: Date.now() }); mark(c);
    return `📝 محفوظة (${c.session.notes.length})`;
  })],
  ['ملاحظاتي', 'عرض الملاحظات', out(async (c) => {
    const l = L(c, 'notes'); if (!l.length) return 'لا ملاحظات.';
    return '📝 *ملاحظاتي*\n' + l.map((x, i) => `${i + 1}. ${x.t} (${fmtDate(x.at)})`).join('\n');
  })],
  ['احذف-ملاحظه', 'حذف ملاحظة', out(async (c) => {
    const i = Number(c.args[0]) - 1; const l = L(c, 'notes');
    if (!l[i]) throw new Error('رقم غير موجود');
    l.splice(i, 1); mark(c); return '🗑️ تم.';
  })],
  ['امسح-الملاحظات', 'حذف كل الملاحظات', out(async (c) => { c.session.notes = []; mark(c); return '🧹 تم.'; })],
  ['حفظ-رقم', 'حفظ رقم باسم في قائمة خاصة', out(async (c) => {
    const n = (c.args[0] || '').replace(/\D/g, ''); const name = c.args.slice(1).join(' ');
    if (!n || !name) throw new Error('الشكل: ' + P() + 'حفظ-رقم 9665xxxxx أحمد');
    L(c, 'book').push({ n, name }); mark(c);
    return '📇 محفوظ.';
  })],
  ['دفتر-الارقام', 'عرض الأرقام المحفوظة', out(async (c) => {
    const l = L(c, 'book'); if (!l.length) return 'الدفتر فارغ.';
    return '📇 *الدفتر*\n' + l.map((x, i) => `${i + 1}. ${x.name} — +${x.n}`).join('\n');
  })],
  ['ابحث-رقم', 'البحث في الدفتر', out(async (c) => {
    const q = c.text; const l = L(c, 'book').filter((x) => x.name.includes(q) || x.n.includes(q));
    return l.length ? l.map((x) => `• ${x.name} +${x.n}`).join('\n') : '❌ لا نتائج.';
  })],
  ['احذف-رقم', 'حذف رقم من الدفتر', out(async (c) => {
    const i = Number(c.args[0]) - 1; const l = L(c, 'book');
    if (!l[i]) throw new Error('رقم غير موجود');
    l.splice(i, 1); mark(c); return '🗑️ تم.';
  })],
  ['عداد', 'عداد تصاعدي بالاسم', out(async (c) => {
    const k = c.text || 'عام'; L(c, 'counters');
    const e = c.session.counters.find((x) => x.k === k);
    if (e) e.v += 1; else c.session.counters.push({ k, v: 1 });
    mark(c);
    return `🔢 ${k}: ${(e ? e.v : 1)}`;
  })],
  ['عداداتي', 'كل العدادات', out(async (c) => {
    const l = L(c, 'counters');
    return l.length ? l.map((x) => `• ${x.k}: ${x.v}`).join('\n') : 'لا عدادات.';
  })],
  ['امسح-عدادات', 'حذف العدادات', out(async (c) => { c.session.counters = []; mark(c); return '🧹 تم.'; })],
  ['كلمه-يوميه', 'كلمة اليوم المحفوظة', out(async (c) => c.session.wordOfDay || 'لم تُحدَّد. استخدم ' + P() + 'كلمه-يوميه-set نص'),
  ],
  ['كلمه-يوميه-set', 'تحديد كلمة اليوم', out(async (c) => {
    if (!c.text) throw new Error('أرسل النص');
    c.session.wordOfDay = c.text.slice(0, 300); mark(c); return '✅ تم.';
  })],
  ['اهداف', 'أهدافك المحفوظة', out(async (c) => {
    const l = L(c, 'goals');
    return l.length ? l.map((x, i) => `${i + 1}. ${x}`).join('\n') : 'لا أهداف.';
  })],
  ['اضف-هدف', 'إضافة هدف', out(async (c) => { if (!c.text) throw new Error('أرسل الهدف'); L(c, 'goals').push(c.text.slice(0, 200)); mark(c); return '🎯 تم.'; })],
];

/* ===================== حماية وأمان ===================== */
const SEC = [
  ['حمايه', 'تشغيل/إيقاف حماية المجموعة', out(async (c) => {
    c.session.guard = !c.session.guard; mark(c);
    return `🛡️ الحماية: ${c.session.guard ? 'مفعلة' : 'معطلة'}`;
  })],
  ['منع-الروابط', 'حذف الرسائل التي تحتوي روابط', out(async (c) => {
    c.session.antiLink = !c.session.antiLink; mark(c);
    return `🔗 منع الروابط: ${c.session.antiLink ? 'مفعل' : 'معطل'}`;
  })],
  ['منع-الشتائم', 'منع كلمات مسيئة', out(async (c) => {
    c.session.antiBad = !c.session.antiBad; mark(c);
    return `🚫 منع الشتائم: ${c.session.antiBad ? 'مفعل' : 'معطل'}`;
  })],
  ['منع-التكرار', 'منع تكرار نفس الرسالة', out(async (c) => {
    c.session.antiSpam = !c.session.antiSpam; mark(c);
    return `🌀 منع التكرار: ${c.session.antiSpam ? 'مفعل' : 'معطل'}`;
  })],
  ['منع-التعديل', 'منع تعديل الرسائل (إشعار)', out(async (c) => {
    c.session.antiEdit = !c.session.antiEdit; mark(c);
    return `✏️ إشعار التعديل: ${c.session.antiEdit ? 'مفعل' : 'معطل'}`;
  })],
  ['حد-الرسائل', 'حد الرسائل بالدقيقة', out(async (c) => {
    c.session.rateLimit = Math.min(Math.max(Number(c.args[0]) || 20, 3), 200); mark(c);
    return `⏱️ الحد: ${c.session.rateLimit}/دقيقة`;
  })],
  ['طرد-تلقائي', 'طرد المرسلين المزعجين', out(async (c) => {
    c.session.autoKick = !c.session.autoKick; mark(c);
    return `👢 الطرد التلقائي: ${c.session.autoKick ? 'مفعل' : 'معطل'}`;
  })],
  ['حظر', 'حظر رقم', out(async (c) => {
    const n = (c.args[0] || '').replace(/\D/g, '');
    if (!n) throw new Error('أرسل الرقم');
    await c.sock.updateBlockStatus(`${n}@s.whatsapp.net`, 'block');
    return `🚫 تم حظر +${n}`;
  })],
  ['الغاء-حظر', 'إلغاء حظر رقم', out(async (c) => {
    const n = (c.args[0] || '').replace(/\D/g, '');
    await c.sock.updateBlockStatus(`${n}@s.whatsapp.net`, 'unblock');
    return `✅ تم إلغاء حظر +${n}`;
  })],
  ['المحظورين', 'قائمة المحظورين', out(async (c) => {
    const b = await c.sock.fetchBlocklist();
    return b?.length ? b.map((x) => `🚫 +${prettyPhone(x)}`).join('\n') : '✅ لا يوجد.';
  })],
  ['ابلاغ', 'إبلاغ عن رقم لواتساب', out(async (c) => {
    const t = c.quoted?.sender || ((c.args[0] || '').replace(/\D/g, '') + '@s.whatsapp.net');
    if (!t || t === '@s.whatsapp.net') throw new Error('اعمل رد أو أرسل الرقم');
    await c.sock.updateBlockStatus(t, 'block');
    return '⚠️ تم الحظر والإبلاغ محلياً.';
  })],
  ['الغاء-كل-الحظر', 'إلغاء حظر الجميع', out(async (c) => {
    const b = await c.sock.fetchBlocklist();
    for (const j of b || []) await c.sock.updateBlockStatus(j, 'unblock');
    return `✅ أُلغي حظر ${b?.length || 0} رقم.`;
  })],
  ['كلمات-محظوره', 'عرض الكلمات المحظورة', out(async (c) => {
    const l = c.session.badWords || [];
    return l.length ? l.join(', ') : 'لا كلمات. استخدم ' + P() + 'كلمه-محظوره-اضف';
  })],
  ['كلمه-محظوره-اضف', 'إضافة كلمة محظورة', out(async (c) => {
    if (!c.text) throw new Error('أرسل الكلمة');
    c.session.badWords = Array.from(new Set([...(c.session.badWords || []), c.text])); mark(c);
    return '✅ تم.';
  })],
  ['كلمه-محظوره-احذف', 'حذف كلمة محظورة', out(async (c) => {
    c.session.badWords = (c.session.badWords || []).filter((x) => x !== c.text); mark(c);
    return '🗑️ تم.';
  })],
  ['ترحيب', 'تفعيل رسالة الترحيب', out(async (c) => {
    c.session.welcome = !c.session.welcome; mark(c);
    return `👋 الترحيب: ${c.session.welcome ? 'مفعل' : 'معطل'}`;
  }), { group: true }],
  ['ترحيب-نص', 'تحديد نص الترحيب', out(async (c) => {
    if (!c.text) throw new Error('أرسل النص (استخدم @user للمنشن)');
    c.session.welcomeText = c.text.slice(0, 300); mark(c); return '✅ تم.';
  }), { group: true }],
  ['وداع', 'تفعيل رسالة الوداع', out(async (c) => {
    c.session.goodbye = !c.session.goodbye; mark(c);
    return `👋 الوداع: ${c.session.goodbye ? 'مفعل' : 'معطل'}`;
  }), { group: true }],
  ['تحذير', 'إرسال تحذير لعضو', out(async (c) => {
    const t = c.quoted?.sender;
    if (!t) throw new Error('اعمل رد على العضو');
    await c.sock.sendMessage(c.chat, { text: `⚠️ تحذير لـ @${t.split('@')[0]}\n${c.text || 'التزم بقواعد المجموعة'}`, mentions: [t] });
    return '';
  }), { group: true, admin: true }],
  ['تحذيراتي', 'عدد تحذيراتك', out(async (c) => `⚠️ ${(c.session.warns?.[c.sender] || 0)} تحذير`)],
  ['امسح-تحذيرات', 'تصفير التحذيرات', out(async (c) => { c.session.warns = {}; mark(c); return '✅ تم.'; }), { group: true, admin: true }],
];

/* ===================== محتوى هادف ===================== */
const ADHKAR = [
  ['سبحان-الله', 'تسبيح', 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ، سُبْحَانَ اللَّهِ الْعَظِيم'],
  ['الحمدلله', 'حمد', 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ'],
  ['لا-اله-الا-الله', 'تهليل', 'لَا إِلَهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ'],
  ['استغفار', 'استغفار', 'أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ وَأَتُوبُ إِلَيْهِ'],
  ['الله-اكبر', 'تكبير', 'اللَّهُ أَكْبَرُ كَبِيرًا وَالْحَمْدُ لِلَّهِ كَثِيرًا'],
  ['حول-وقوه', 'حوقلة', 'لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ'],
  ['بسم-الله', 'بسملة', 'بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ'],
  ['صلي-على-النبي', 'صلاة على النبي', 'اللَّهُمَّ صَلِّ وَسَلِّمْ عَلَى نَبِيِّنَا مُحَمَّد'],
  ['دعاء-الخير', 'دعاء', 'اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَافِيَةَ وَالْهُدَى وَالتُّقَى وَالْغِنَى'],
  ['دعاء-الرزق', 'دعاء الرزق', 'اللَّهُمَّ اكْفِنِي بِحَلَالِكَ عَنْ حَرَامِكَ وَأَغْنِنِي بِفَضْلِكَ عَمَّنْ سِوَاك'],
  ['دعاء-الهم', 'دعاء الهم', 'اللَّهُمَّ إِنِّي أَعُوذُ بِكَ مِنَ الْهَمِّ وَالْحَزَنِ وَالْعَجْزِ وَالْكَسَل'],
  ['دعاء-السفر', 'دعاء السفر', 'سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ'],
  ['دعاء-الطعام', 'دعاء الطعام', 'اللَّهُمَّ بَارِكْ لَنَا فِيمَا رَزَقْتَنَا وَقِنَا عَذَابَ النَّار'],
  ['دعاء-الوالدين', 'دعاء للوالدين', 'رَبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا'],
  ['اية-الكرسي', 'آية الكرسي', 'اللَّهُ لَا إِلَهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ...'],
  ['خواتيم-البقره', 'خواتيم سورة البقرة', 'آمَنَ الرَّسُولُ بِمَا أُنزِلَ إِلَيْهِ مِن رَّبِّهِ...'],
];
const REF = [
  ['اسماء-الله', 'أسماء الله الحسنى (99)', 'الرحمن، الرحيم، الملك، القدوس، السلام، المؤمن، المهيمن، العزيز، الجبار، المتكبر، الخالق، البارئ، المصور، الغفار، القهار...'],
  ['اركان-الاسلام', 'أركان الإسلام الخمسة', 'الشهادتان، الصلاة، الزكاة، الصوم، الحج'],
  ['اركان-الايمان', 'أركان الإيمان الستة', 'الإيمان بالله، وملائكته، وكتبه، ورسله، واليوم الآخر، والقدر'],
  ['سور-قصيره', 'سور قصيرة للحفظ', 'الفاتحة، الإخلاص، الفلق، الناس، الكوثر، العصر، الفيل، قريش'],
  ['اشهر-حرم', 'الأشهر الحرم', 'ذو القعدة، ذو الحجة، محرم، رجب'],
  ['ارياف-الدنيا', 'قارات العالم', 'آسيا، أفريقيا، أوروبا، أمريكا الشمالية، أمريكا الجنوبية، أستراليا، القارة القطبية الجنوبية'],
  ['كواكب', 'كواكب المجموعة الشمسية', 'عطارد، الزهرة، الأرض، المريخ، المشتري، زحل، أورانوس، نبتون'],
  ['الوان-قوس', 'ألوان قوس قزح', 'أحمر، برتقالي، أصفر، أخضر، أزرق، نيلي، بنفسجي'],
  ['عواصم-عربيه', 'عواصم عربية', 'الرياض، القاهرة، عمّان، بيروت، دمشق، بغداد، الكويت، الدوحة، أبوظبي، مسقط، صنعاء، طرابلس، تونس، الرباط، الجزائر، الخرطوم، نواكشوط، مقديشو'],
  ['لغات-عالميه', 'أكثر اللغات انتشاراً', 'الإنجليزية، الصينية، الهندية، الإسبانية، الفرنسية، العربية، البنغالية، الروسية'],
  ['وحدات-قياس', 'وحدات القياس الأساسية', 'متر، كيلوغرام، ثانية، أمبير، كلفن، مول، كانديلا'],
  ['اختصارات-دول', 'رموز دول شائعة', 'SA السعودية، AE الإمارات، EG مصر، KW الكويت، QA قطر، JO الأردن، MA المغرب'],
  ['مصطلحات-شبكات', 'مصطلحات شبكات', 'IP، DNS، DHCP، VPN، LAN، WAN، NAT، HTTP'],
  ['امراض-شائعه', 'أمراض شائعة وأعراضها', 'الزكام: رشح وعطاس | الصداع: ألم بالرأس | الحموضة: حرقة بالمعدة'],
  ['فيتامينات', 'أهم الفيتامينات', 'A للنظر، B للطاقة، C للمناعة، D للعظام، E للبشرة، K للتخثر'],
];

/* ===================== إعدادات إضافية ===================== */
const SET = [
  ['اعداداتي', 'ملخص إعدادات الجلسة', out(async (c) => `⚙️ *إعداداتك*\n│ الإيموجي: ${c.session.emoji}\n│ المشاهدة: ${c.session.autoView ? '✅' : '❌'}\n│ التفاعل: ${c.session.autoReact ? '✅' : '❌'}\n│ الرد: ${c.session.autoReply ? '✅' : '❌'}\n│ البادئة: ${c.session.prefix || P()}\n│ الحماية: ${c.session.guard ? '✅' : '❌'}\n│ منع الروابط: ${c.session.antiLink ? '✅' : '❌'}\n│ الهدوء: ${c.session.quiet ? '✅' : '❌'}`)],
  ['تصدير-اعدادات', 'تصدير إعداداتك JSON', out(async (c) => {
    const s = { ...c.session }; delete s.jid; delete s.lastStatusKey;
    return '```' + JSON.stringify(s, null, 2).slice(0, 3000) + '```';
  })],
  ['اعاده-ضبط', 'إرجاع كل الإعدادات للافتراضي', out(async (c) => {
    c.session.emoji = '❤️'; c.session.autoView = true; c.session.autoReact = false;
    c.session.autoReply = false; c.session.guard = false; c.session.antiLink = false;
    c.session.quiet = false; c.session.paused = false; mark(c);
    return '♻️ تمت إعادة الضبط.';
  })],
  ['لغه', 'تغيير لغة ردود البوت (ar/en)', out(async (c) => {
    c.session.lang = (c.args[0] || 'ar').toLowerCase() === 'en' ? 'en' : 'ar'; mark(c);
    return `🌐 ${c.session.lang}`;
  })],
  ['وضع-مطور', 'معلومات وضع المطور', out(async (c) => '👑 أوامر المطور تُدار من تليجرام (/dev)')],
  ['ملفي', 'ملخص حسابك', out(async (c) => `👤 ${c.pushName || '—'}\n📱 +${prettyPhone(c.session.jid)}\n🆔 ${c.session.id}\n📅 ${fmtDate(c.session.createdAt)}`)],
  ['الجلسات-المتاحه', 'عدد الجلسات المسموحة لك', out(async (c) => `📦 ${c.session.slot || 1}/${c.manager.maxPerUser}`)],
  ['تسريع', 'حالة فهرس الجلسات', out(async (c) => c.manager.indexReport())],
  ['استهلاك', 'استهلاك البوت الحالي', out(async () => {
    const m = process.memoryUsage();
    return `🧠 Heap: ${(m.heapUsed / 1048576).toFixed(1)} MB / ${(m.heapTotal / 1048576).toFixed(1)} MB\n📈 RSS: ${(m.rss / 1048576).toFixed(1)} MB\n⏱️ ${Math.floor(process.uptime())}s`;
  })],
  ['الاحداث', 'عدد الأحداث المرصودة', out(async (c) => `📡 رسائل: ${c.session.events?.messages || 0}\n📸 حالات: ${c.session.events?.status || 0}\n👥 مجموعات: ${c.session.events?.groups || 0}`)],
  ['نمط-الرد', 'أسلوب رد البوت: نص/اقتباس', out(async (c) => {
    c.session.replyStyle = c.text === 'نص' ? 'plain' : 'quote'; mark(c);
    return `💬 ${c.session.replyStyle}`;
  })],
  ['توقيت-الرد', 'تأخير الرد بالثواني', out(async (c) => {
    c.session.replyDelay = Math.min(Math.max(Number(c.args[0]) || 0, 0), 10); mark(c);
    return `⏱️ ${c.session.replyDelay}s`;
  })],
  ['امنع-الاوامر-لمن', 'تقييد الأوامر للمشرفين', out(async (c) => {
    c.session.adminOnlyCmds = !c.session.adminOnlyCmds; mark(c);
    return `🔒 ${c.session.adminOnlyCmds ? 'للمشرفين فقط' : 'للجميع'}`;
  })],
  ['اسم-البوت', 'اسم البوت في الردود', out(async (c) => {
    if (!c.text) throw new Error('أرسل الاسم');
    c.session.botName = c.text.slice(0, 30); mark(c); return '✅ تم.';
  })],
  ['عرض-البادئه', 'عرض البادئة الحالية', out(async (c) => `🔤 ${c.session.prefix || P()}`)],
  ['نسخه-احتياطيه', 'نسخة احتياطية من الإعدادات', out(async (c) => `💾 الحجم: ${Buffer.byteLength(JSON.stringify(c.session))} بايت`)],
  ['تقرير', 'تقرير عام عن الجلسة', out(async (c) => `📊 *تقرير*\n│ الأوامر: ${c.session.stats?.cmds || 0}\n│ الحالات: ${c.session.stats?.statusSeen || 0}\n│ التفاعلات: ${c.session.stats?.reacts || 0}\n│ الرسائل: ${c.session.events?.messages || 0}\n│ مدة التشغيل: ${Math.floor((Date.now() - (c.session.startedAt || Date.now())) / 1000)}s`)],
  ['امر-عشوائي', 'اقتراح أمر عشوائي', out(async (c) => {
    const { list } = await import('./wa_commands_registry.js');
    const a = list(); const d = a[Math.floor(Math.random() * a.length)];
    return `🎲 جرّب: ${P()}${d.name}\n${d.desc}`;
  })],
];

/* ===================== تسجيل الكل ===================== */
function regAll(cat, rows) {
  for (const [name, desc, run, opts = {}] of rows) {
    reg({
      name,
      cat: opts.cat || cat,
      desc,
      usage: opts.usage || `${P()}${name}`,
      group: !!opts.group,
      admin: !!opts.admin,
      owner: !!opts.owner,
      run,
    });
  }
}

regAll('المجموعات', GROUPS);
regAll('ملصقات', STICK);
regAll('مهام', TASKS);
regAll('حماية', SEC);
regAll('إعدادات', SET);

for (const [name, desc, text] of ADHKAR) {
  reg({ name, cat: 'أذكار', desc, run: out(() => `🕌 ${text}`) });
}
for (const [name, desc, text] of REF) {
  reg({ name, cat: 'مراجع', desc, run: out(() => `📚 *${desc}*\n${text}`) });
}

/* عائلة «معلومة» — 20 أمراً بمحتوى حقيقي ثابت */
const FACTS = [
  ['معلومه-1', 'الماء يشكل 71% من سطح الأرض'],
  ['معلومه-2', 'الضوء يقطع 300 ألف كم في الثانية'],
  ['معلومه-3', 'قلب الإنسان ينبض ~100 ألف مرة يومياً'],
  ['معلومه-4', 'النحلة تزور ~1000 زهرة يومياً'],
  ['معلومه-5', 'أطول نهر في العالم: النيل بطول 6650 كم'],
  ['معلومه-6', 'الجبل الأطول: إيفرست 8848 م'],
  ['معلومه-7', 'المحيط الهادئ أكبر محيطات الأرض'],
  ['معلومه-8', 'عدد عظام الإنسان البالغ 206 عظمة'],
  ['معلومه-9', 'الدماغ يستهلك 20% من طاقة الجسم'],
  ['معلومه-10', 'الصوت لا ينتقل في الفراغ'],
  ['معلومه-11', 'العسل لا يفسد مع الزمن'],
  ['معلومه-12', 'القطط تنام 12-16 ساعة يومياً'],
  ['معلومه-13', 'الأرض تدور 1670 كم/س عند خط الاستواء'],
  ['معلومه-14', 'أقصر حرب في التاريخ: 38 دقيقة'],
  ['معلومه-15', 'اللغة العربية تضم 28 حرفاً'],
  ['معلومه-16', 'سنة كبيسة كل 4 سنوات'],
  ['معلومه-17', 'الفراولة من الفصيلة الوردية'],
  ['معلومه-18', 'الجهاز العصبي أسرع من الإنترنت في الإشارات القصيرة'],
  ['معلومه-19', 'البصمة الصوتية فريدة كبصمة الإصبع'],
  ['معلومه-20', 'الفيل أقوى حاسة شم بين الثدييات'],
];
for (const [name, text] of FACTS) {
  reg({ name, cat: 'معلومات', desc: 'معلومة عامة', run: out(() => `💡 ${text}`) });
}

/* عائلة «نصيحه» — 15 */
const TIPS = [
  'اشرب الماء قبل القهوة صباحاً.',
  'خصص 10 دقائق للقراءة يومياً.',
  'اكتب مهامك الثلاث الأهم قبل بدء اليوم.',
  'خذ استراحة 5 دقائق كل ساعة عمل.',
  'نم 7-8 ساعات لتحسين الذاكرة.',
  'قلل السكر المضاف تدريجياً.',
  'مارس المشي 20 دقيقة يومياً.',
  'أغلق الإشعارات أثناء العمل العميق.',
  'راجع مصاريفك أسبوعياً.',
  'تعلم شيئاً جديداً كل أسبوع.',
  'اتصل بوالديك كل يوم.',
  'لا ترد وأنت غاضب.',
  'اكتب ما تشكر عليه قبل النوم.',
  'احتفظ بنسخة احتياطية لبياناتك.',
  'اقرأ شروط أي تطبيق قبل تصريح الوصول.',
];
TIPS.forEach((t, i) => {
  reg({ name: `نصيحه-${i + 1}`, cat: 'معلومات', desc: 'نصيحة يومية', run: out(() => `🌿 ${t}`) });
});

/* أوامر سريعة متعددة العلامات (اختصارات) */
const SHORTS = [
  ['اوامر', 'اختصار لـ .الاوامر'],
  ['منيو', 'اختصار لـ .الاوامر'],
  ['ترحيب-سريع', 'رسالة ترحيب سريعة'],
];
for (const [n, desc] of SHORTS) {
  reg({ name: n, cat: 'الأساسية', desc, run: async (c) => c.reply(`استخدم ${P()}الاوامر`) });
}
