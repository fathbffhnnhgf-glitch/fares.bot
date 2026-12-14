// ═══════════════════════════════════════════════════════════════════════════
// dev-relay.js — مراسلة المطور مع ردٍّ يعود إلى محادثة الرقم المربوط (v6.1)
// ───────────────────────────────────────────────────────────────────────────
// العطل الذي كان يمنع وصول الرد: كان الرد يُرسَل دائمًا من **جلسة رقم المطور**
// إلى `entry.chat` — أي أن رسالة المطور تخرج من رقمه الشخصي إلى خاص المستخدم
// (أو تفشل كليًا لأن الجلسة مختلفة/غير متصلة)، ولا تظهر أبداً داخل محادثة
// الرقم المربوط الذي أرسل الرسالة.
//
// الإصلاح:
//  • خريطة الترحيل تخزّن الآن `sessionId` (جلسة الرقم المربوط) + `chat`.
//  • الرد يُرسَل من **جلسة الرقم المربوط فقط** إلى محادثته الذاتية (rec.jid)،
//    ولا يظهر في محادثة رقم المطور.
//  • إن لم تكن جلسة الرقم المربوط متصلة فلا يوجد إرسال بديل إلى أي خاص؛
//    يظهر للمطور تنبيه واضح لإعادة الاتصال ثم إعادة الرد.
//  • مطابقة الاقتباس صارت متينة: stanzaId ← بحث في الخريطة ← آخر مرسل مطابق
//    للرقم/الاسم، مع تجاهل رسائل رؤوس الترحيل والأوامر.
//  • يُخزَّن أيضاً وقت الوصول ونصّ الرسالة، فتُبنى رسالة الرد بمرجع واضح.
// ═══════════════════════════════════════════════════════════════════════════
import { randomBytes } from 'node:crypto';
import * as db from './db_store.js';
import { unwrap, textOf, mediaNode, mediaPayload, downloadBuffer } from './wa_media.js';
import { parseCommand } from './wa_command-parser.js';
import logger from './utils_logger.js';
import { f } from './wa_features.js';
import { chat as aiChat } from './ai_index.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';

export const DEV_PHONE = String(process.env.DEV_PHONE || process.env.DEVELOPER_PHONE || '967773987296').replace(/\D/g, '');
export const DEV_JID = `${DEV_PHONE}@s.whatsapp.net`;
const FLOW_TTL = 30 * 24 * 60 * 60 * 1000;
const RELAY_MEDIA_LIMIT = 48 * 1024 * 1024;
const RELAY_MAX = 400;
const DEV_RELAY_FEATURE = 'dev_relay_enabled';

function devStore() {
  const d = db.get();
  d.dev ||= {};
  d.dev.relayMap ||= {};
  d.dev.relayIndex ||= {};
  return d.dev;
}

const relayMap = () => devStore().relayMap;

function rememberRelay(id, meta) {
  if (!id) return;
  const d = db.get();
  const m = devStore().relayMap;
  m[id] = { ...meta, at: Date.now() };
  // فهرس سريع: آخر ترحيل لكل محادثة ⇒ يستخدمه المطور إن ردّ دون اقتباس
  d.dev.relayIndex[String(meta.sessionId || '')] = id;
  const ids = Object.keys(m).sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
  while (ids.length > RELAY_MAX) delete m[ids.shift()];
  db.save(300);
}

function findRelay({ quotedId = '', sessionId = '', chat = '' } = {}) {
  const m = relayMap();
  if (quotedId && m[quotedId]) return { id: quotedId, entry: m[quotedId] };
  if (chat && sessionId) {
    const cands = Object.entries(m)
      .filter(([, v]) => String(v.chat || '') === String(chat) && String(v.sessionId || '') === String(sessionId))
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
    if (cands.length) return { id: cands[0][0], entry: cands[0][1] };
  }
  const idxId = sessionId ? devStore().relayIndex[String(sessionId)] : '';
  if (idxId && m[idxId]) return { id: idxId, entry: m[idxId] };
  const all = Object.entries(m).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  if (all.length) return { id: all[0][0], entry: all[0][1] };
  return null;
}

/**
 * واتساب قد يضع الاقتباس داخل extendedTextMessage أو داخل غلاف مؤقت/عرض مرة
 * واحدة، كما أن بعض إصدارات Baileys تستخدم stanzaId وأخرى تستخدم quotedMessage
 * مع نفس الرسالة. استخراج المعرف بشكل مركزي يمنع ضياع الرد بسبب اختلاف الشكل.
 */
function quotedStanzaId(message = {}) {
  const seen = new Set();
  const walk = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return '';
    seen.add(value);
    const direct = value.contextInfo?.stanzaId || value.stanzaId;
    if (direct) return String(direct);
    for (const child of Object.values(value)) {
      const found = walk(child, depth + 1);
      if (found) return found;
    }
    return '';
  };
  return walk(message);
}

function quotedRemoteJid(message = {}) {
  const seen = new Set();
  const walk = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return '';
    seen.add(value);
    if (value.contextInfo?.stanzaId) return String(value.contextInfo.remoteJid || '');
    for (const child of Object.values(value)) {
      const found = walk(child, depth + 1);
      if (found) return found;
    }
    return '';
  };
  return walk(message);
}

function phoneOf(chat = '') {
  const m = String(chat || '').match(/^(\d{6,16})@/);
  return m ? m[1] : '';
}

const isDevSession = (rt) => String(rt?.rec?.phone || '') === DEV_PHONE;
const devSelfJid = () => DEV_JID;
const relayEnabled = (rt) => f(rt?.rec, DEV_RELAY_FEATURE, true);

const DEV_RELAY_ROWS = [
  { title: '📨 إرسال رسالة للمطور', description: 'ابدأ طلب مراسلة جديد', id: 'devrelay_send' },
  { title: '✅ تشغيل مراسلة المطور', description: 'السماح بطلبات المراسلة', id: 'devrelay_on' },
  { title: '⛔ إيقاف مراسلة المطور', description: 'إيقاف الخدمة مؤقتاً', id: 'devrelay_off' },
  { title: '📊 حالة المراسلة', description: 'عرض حالة الخدمة والذكاء', id: 'devrelay_status' },
  { title: '🤖 تشغيل المساعد الذكي', description: 'تفعيل أوامر الذكاء الاصطناعي', id: 'devrelay_ai_on' },
  { title: '🔕 إيقاف المساعد الذكي', description: 'إيقاف أوامر الذكاء الاصطناعي', id: 'devrelay_ai_off' },
  { title: '🧪 اختبار مزود الذكاء', description: 'التأكد من اتصال مزود الذكاء', id: 'devrelay_ai_test' },
  { title: '📚 أوامر الذكاء الاصطناعي', description: 'عرض أوامر المزود المتاحة', id: 'devrelay_ai_commands' },
];

function setFeature(rt, key, value) {
  rt.rec.features ||= {};
  rt.rec.features[key] = Boolean(value);
  db.save();
}

function devRelayStatus(rt) {
  return `📊 *حالة مراسلة المطور*\n\n` +
    `📨 الخدمة: ${relayEnabled(rt) ? '✅ مفعّلة' : '⛔ متوقفة'}\n` +
    `🤖 المساعد الذكي: ${f(rt.rec, 'ai_enabled', true) ? '✅ مفعّل' : '⛔ متوقف'}\n` +
    `🔐 الردود: اقتباس صحيح من محادثة المطور فقط\n` +
    `♻️ كل طلب مراسلة يُستخدم مرة واحدة فقط.`;
}

async function runDevRelayMenuAction(rt, chat, id) {
  switch (String(id || '')) {
    case 'devrelay_send':
      if (!relayEnabled(rt)) return rt.sock.sendMessage(chat, { text: '⛔ مراسلة المطور متوقفة. اختر «تشغيل مراسلة المطور» أولاً.' });
      return openDevRelay(rt, chat);
    case 'devrelay_on':
      setFeature(rt, DEV_RELAY_FEATURE, true);
      return rt.sock.sendMessage(chat, { text: '✅ تم تشغيل مراسلة المطور.' });
    case 'devrelay_off':
      rt.devRelayFlows?.delete(chat);
      setFeature(rt, DEV_RELAY_FEATURE, false);
      return rt.sock.sendMessage(chat, { text: '⛔ تم إيقاف مراسلة المطور وإلغاء أي طلب انتظار.' });
    case 'devrelay_status':
      return rt.sock.sendMessage(chat, { text: devRelayStatus(rt) });
    case 'devrelay_ai_on':
      setFeature(rt, 'ai_enabled', true);
      return rt.sock.sendMessage(chat, { text: '🤖 تم تشغيل المساعد الذكي ومزود أوامر الذكاء.' });
    case 'devrelay_ai_off':
      setFeature(rt, 'ai_enabled', false);
      return rt.sock.sendMessage(chat, { text: '🔕 تم إيقاف المساعد الذكي.' });
    case 'devrelay_ai_test': {
      const r = await aiChat([{ role: 'user', content: 'أجب بكلمة واحدة فقط: جاهز' }], { phone: rt.rec.phone, maxTokens: 20, temperature: 0 });
      return rt.sock.sendMessage(chat, { text: r.ok ? `✅ مزود الذكاء يعمل.\n\nالرد: ${r.text}` : `⚠️ تعذر الاتصال بمزود الذكاء:\n${String(r.error || 'خطأ غير معروف').slice(0, 300)}` });
    }
    case 'devrelay_ai_commands':
      return rt.sock.sendMessage(chat, { text: '📚 *أوامر مزود الذكاء*\n\n.ذكاء — سؤال عام\n.اسأل — سؤال مباشر\n.ترجم — ترجمة\n.تلخيص — تلخيص\n.شرح — شرح مفهوم\n.كود — مساعدة برمجية\n.اكتب — كتابة نص\n.برومبت — توليد برومبت\n.رياضيات — حل مسائل\n.ذكاء-حالة — اختبار المزود\n\nاستخدم .مراسله_المطور للعودة إلى هذه القائمة.' });
    default:
      return false;
  }
}

export async function openDevRelayMenu(rt, chat) {
  const body = `${devRelayStatus(rt)}\n\nاختر العملية المطلوبة من القائمة:`;
  rt.devRelayMenuFlows ||= new Map();
  rt.devRelayMenuFlows.set(String(chat), Date.now() + 10 * 60 * 1000);
  const mode = await sendListMenu(rt.sock, chat, {
    title: '📨 مراسلة المطور', body, footer: 'إدارة المراسلة والذكاء الاصطناعي',
    buttonText: 'فتح القائمة', rows: DEV_RELAY_ROWS, sectionPrefix: '⚙️ الإعدادات',
  });
  if (mode === 'failed') {
    await rt.sock.sendMessage(chat, { text: `${body}\n\n1️⃣ إرسال رسالة للمطور\n2️⃣ تشغيل المراسلة\n3️⃣ إيقاف المراسلة\n4️⃣ حالة المراسلة\n5️⃣ تشغيل الذكاء\n6️⃣ إيقاف الذكاء\n7️⃣ اختبار مزود الذكاء\n8️⃣ أوامر الذكاء\n\nأرسل رقم الخيار أو استخدم القائمة التفاعلية.` });
  }
  return mode;
}

export async function handleDevRelayMenu(rt, msg) {
  if (!msg?.key?.fromMe) return false;
  const chat = String(msg.key.remoteJid || '');
  const inner = unwrap(msg.message);
  const numeric = ['devrelay_send', 'devrelay_on', 'devrelay_off', 'devrelay_status', 'devrelay_ai_on', 'devrelay_ai_off', 'devrelay_ai_test', 'devrelay_ai_commands'];
  const selected = selectedRowId(inner);
  const text = String(textOf(inner) || '').trim();
  const menuUntil = rt.devRelayMenuFlows?.get(chat) || 0;
  const id = selected || (menuUntil > Date.now() && /^[1-8]$/.test(text) ? numeric[Number(text) - 1] : '');
  if (!id || !String(id).startsWith('devrelay_')) return false;
  rt.devRelayMenuFlows?.delete(chat);
  await runDevRelayMenuAction(rt, chat, id);
  return true;
}

/** جلسة رقم المطور على هذا السيرفر (إن كانت متصلة) */
function devRuntime() {
  try {
    const mgr = global.__linkerManager;
    if (!mgr) return null;
    const rec = db.allSessions().find((s) => String(s.phone || '') === DEV_PHONE);
    if (!rec) return null;
    const rt = mgr.get(rec.id);
    return rt && rt.status === 'connected' && rt.sock ? rt : null;
  } catch { return null; }
}

/** البحث عن جلسة الرقم المربوط بالمعرّف، أو بجلسة متصلة لنفس صاحب الجلسة */
function runtimeById(id) {
  try {
    const mgr = global.__linkerManager;
    if (!mgr || !id) return null;
    const rt = mgr.get(id);
    return rt && rt.sock ? rt : null;
  } catch { return null; }
}

/** توصيل رسالة المستخدم إلى محادثة رقم المطور (ذاتية أولاً ثم خاص كبديل) */
async function deliverToDev(rt, payload) {
  const devRt = devRuntime();
  if (devRt) {
    try {
      const sent = await devRt.sock.sendMessage(devRt.rec.jid || devSelfJid(), payload);
      if (sent?.key?.id) devRt.outgoing?.add(sent.key.id);
      return { ok: true, id: sent?.key?.id || '', mode: 'dev-self' };
    } catch (e) {
      logger.warn('dev-relay', `dev-self failed: ${e.message}`);
    }
  }
  const sent = await rt.sock.sendMessage(DEV_JID, payload);
  if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
  return { ok: true, id: sent?.key?.id || '', mode: 'dev-private' };
}

/** فتح التدفق: طلب نص الرسالة */
export async function openDevRelay(rt, chat) {
  rt.devRelayFlows ||= new Map();
  for (const [key, value] of rt.devRelayFlows) if (Date.now() - (value.at || 0) > FLOW_TTL) rt.devRelayFlows.delete(key);
  const flow = { at: Date.now(), token: randomBytes(6).toString('hex'), step: 'await-text' };
  const sent = await rt.sock.sendMessage(chat, {
    text: '*📨 مراسلة المطور*\n\nأرسل رسالتك الآن (نص أو صورة/فيديو مع وصف) وستوصل مباشرة وسريّة إلى المطور.\nوسيصلك رده هنا في محادثة رقمك.\n\n> أرسل .الغاء للإلغاء',
  });
  flow.menuId = sent?.key?.id;
  rt.devRelayFlows.set(chat, flow);
  while (rt.devRelayFlows.size > 100) rt.devRelayFlows.delete(rt.devRelayFlows.keys().next().value);
  return flow;
}

/** معالجة تدفق مراسلة المطور + التقاط ردود المطور */
export async function handleDevRelay(rt, msg) {
  const chat = String(msg?.key?.remoteJid || '');
  if (!chat.endsWith('@s.whatsapp.net') && !chat.endsWith('@lid')) return false;
  if (db.get().users?.[rt.rec.owner]?.banned) return false;
  if (isDevSession(rt)) return handleDevReply(rt, msg);
  if (!relayEnabled(rt)) return false;

  const flow = rt.devRelayFlows?.get(chat);
  if (!flow) return false;
  const inner = unwrap(msg.message);
  const text = String(textOf(inner) || '').trim();
  if (parseCommand(text, rt.rec.prefix || '.')) { rt.devRelayFlows.delete(chat); return false; }
  if (!text && !mediaNode(inner)) return false;
  rt.devRelayFlows.delete(chat);

  const s = rt.rec;
  const phone = s.phone || phoneOf(chat);
  const name = msg.pushName || rt.sock?.store?.contacts?.[chat]?.name || '';
  const stamp = new Date().toLocaleString('ar-EG', { timeZone: 'Asia/Aden' });
  const head = `📨 *رسالة من مستخدم عبر .مراسله_المطور*\n\n👤 الاسم: ${name || 'غير معروف'}\n📱 الرقم: +${phone}\n🕒 ${stamp}\n\n💬 الرسالة:\n${text.slice(0, 2000)}`;

  try {
    const node = mediaNode(inner);
    let sentId = '';
    if (node) {
      const buf = await downloadBuffer(rt, msg, RELAY_MEDIA_LIMIT);
      if (buf) {
        const payload = mediaPayload(node.kind, buf, node.node, head.slice(0, 900));
        if (node.kind === 'document') {
          payload.fileName = node.node?.fileName || 'file';
          payload.mimetype = node.node?.mimetype || 'application/octet-stream';
        }
        const r = await deliverToDev(rt, payload);
        sentId = r.id;
      } else {
        const r = await deliverToDev(rt, { text: `${head}\n\n⚠️ تعذّر تنزيل الوسيط — أُرسل نصّها فقط.` });
        sentId = r.id;
      }
    } else {
      const r = await deliverToDev(rt, { text: head });
      sentId = r.id;
    }
    if (sentId) {
      rememberRelay(sentId, {
        sessionId: rt.id, chat, phone, name,
        quotedKey: { ...msg.key, remoteJid: chat, fromMe: false },
        text: text.slice(0, 300), at: Date.now(),
      });
    }
    await rt.sock.sendMessage(chat, { text: '✅ *تم ارسال رسالتك للمطور، انتظر الرد وشكرا*' });
  } catch (e) {
    await rt.sock.sendMessage(chat, { text: `⚠️ تعذر إرسال رسالتك: ${String(e?.message || e).slice(0, 120)}` });
  }
  return true;
}

/** هل الرسالة هي رأس ترحيل/إشعار نظام لا يُعدّ ردّاً؟ */
function isRelayNoise(text = '') {
  const t = String(text || '').trim();
  if (!t) return true;
  return /^(📨|📬|✅ \*تم ارسال رسالتك|✅ تم ارسال ردك)/u.test(t);
}

/**
 * التقاط رد المطور وإرساله إلى محادثة الرقم المربوط الذاتية فقط.
 */
async function handleDevReply(rt, msg) {
  const chat = String(msg.key.remoteJid || '');
  // لا نعتمد على DEV_JID وحده: الحسابات الحديثة قد تعيد self-chat بصيغة LID.
  // نتحقق من جلسة المطور ومن كون الرسالة صادرة منه، ثم نتحقق من خريطة الترحيل.
  // self-chat قد يصل من واتساب بصيغة LID، بينما الخاص بالرقم المربوط
  // سيُرفض لاحقًا إذا لم يحمل معرّف رسالة الترحيل المسجل.
  const isDevChat = chat === devSelfJid() || chat === String(rt.rec?.jid || '') || chat.endsWith('@lid');
  if (!isDevSession(rt) || !isDevChat) return false;
  if (!msg.key.fromMe) return false;

  const inner = unwrap(msg.message);
  const text = String(textOf(inner) || '').trim();
  const node = mediaNode(inner);
  if (!text && !node) return false;
  if (text && parseCommand(text, rt.rec.prefix || '.')) return false;
  if (text && isRelayNoise(text)) return false;

  const quotedId = quotedStanzaId(inner);
  // الرسالة الخاصة العادية من المطور ليست ردًا. لا نعتمد على «آخر رسالة
  // مرحّلة» كبديل؛ الرد المقبول يجب أن يكون اقتباسًا صريحًا لرسالة الترحيل.
  if (!quotedId) return false;

  const hit = findRelay({ quotedId, chat, sessionId: rt.id });
  if (!hit) return false;
  const entry = hit.entry;
  // كل طلب مراسلة المطور يُستهلك عند أول رد صحيح فقط. بعد ذلك لا يمكن
  // لاقتباس قديم أو اقتباس لاحق من نفس المحادثة أن يشغّل الإرسال مرة أخرى.
  if (entry.consumedAt) return false;
  entry.consumedAt = Date.now();
  delete relayMap()[hit.id];
  db.save(300);
  const originRt = runtimeById(entry.sessionId);
  // الرد يخرج من جلسة الرقم المربوط ويصل إلى self-chat الخاص به فقط.
  // لا نستخدم entry.chat ولا جلسة المطور حتى لا يظهر الرد في محادثة المطور.
  const target = originRt?.rec?.jid || (originRt?.rec?.phone ? `${originRt.rec.phone}@s.whatsapp.net` : '');
  if (!target) return false;

  // اقتباس رسالة المستخدم الأصلية (إن كانت الجلسة تحتفظ بها) — يظهر الرد كـ «ردّ» في محادثة الرقم
  let quotedRef = null;
  try {
    if (entry.text) quotedRef = {
      key: { remoteJid: target, fromMe: false, id: hit.id },
      message: { conversation: entry.text },
    };
  } catch { quotedRef = null; }

  const header = `📬 *رد المطور:*\n\n`;
  const body = text ? { text: `${header}${text.slice(0, 2000)}` } : null;

  const sendAs = async (sock) => {
    const opt = quotedRef ? { quoted: quotedRef } : {};
    if (body) return sock.sendMessage(target, body, opt);
    // الوسيط الأصلي موجود في جلسة المطور، لذلك يُنزّل من rt ثم يُرسل من originRt.
    const buf = await downloadBuffer(rt, msg, RELAY_MEDIA_LIMIT);
    if (!buf) throw new Error('تعذّر تنزيل وسيط رد المطور');
    const payload = mediaPayload(node.kind, buf, node.node, header);
    if (node.kind === 'document') {
      payload.fileName = node.node?.fileName || 'file';
      payload.mimetype = node.node?.mimetype || 'application/octet-stream';
    }
    return sock.sendMessage(target, payload, opt);
  };

  try {
    if (originRt && originRt.status === 'connected') {
      const sent = await sendAs(originRt.sock);
      if (sent?.key?.id) originRt.outgoing?.add(sent.key.id);
      db.save(300);
      await originRt.sock.sendMessage(target, { text: '✅ تم ارسال ردك إلى محادثة الرقم المربوط الذاتية.' }).catch(() => {});
      return true;
    }
  } catch (e) {
    logger.warn('dev-relay', `origin send failed: ${e.message}`);
  }

  // لا يوجد بديل من جلسة المطور إلى خاص المستخدم؛ ذلك يخالف المسار المطلوب.
  await rt.sock.sendMessage(chat, {
    text: `⚠️ الرقم المربوط (+${entry.phone || '؟'}) غير متصل، لذلك لم يُرسل الرد. أعد اتصاله ثم أعد الرد على الرسالة.`,
  }).catch(() => {});
  return false;
}

export default { openDevRelay, handleDevRelay, DEV_JID, DEV_PHONE };
