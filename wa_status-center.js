// حالات مستلمة/منشورة محلياً؛ لا توليد لمشاهدات أو تجاوز لخصوصية واتساب.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as db from './db_store.js';
import { statusAudience, refreshContacts, mergeContacts } from './wa_contacts-book.js';
import logger from './utils_logger.js';
import { randomBytes } from 'node:crypto';
import { unwrap, mediaNode, textOf, phoneFromJid, downloadBuffer, mediaPayload } from './wa_media.js';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';

export const STATUS_TTL = 24 * 60 * 60 * 1000;
export const FLOW_TTL = 30 * 24 * 60 * 60 * 1000; // ★ ٣٠ يوماً
const MAX_STATUSES = 1000;
const PAGE_SIZE = 8;
const STATUS_VIDEO_MAX_BYTES = 48 * 1024 * 1024;
const STATUS_VIDEO_UPLOAD_BYTES = 16 * 1024 * 1024;
export const normalizeDigits = (s) => String(s || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
export const ownMessage = (rt, msg) => !!msg?.key?.fromMe && !rt.outgoing?.has(msg.key.id);
export const selfJid = (rt) => rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`;
const label = (kind) => ({ image: 'صورة', video: 'فيديو', text: 'نص' }[kind] || kind);
const normalizeJid = (j) => String(j || '').replace(/:\d+(?=@)/, '');

export function pruneStatuses(rt, now = Date.now()) {
  rt.statusInbox ||= new Map();
  for (const [key, entry] of rt.statusInbox) if (now - entry.at >= STATUS_TTL || now < entry.at - 300000) rt.statusInbox.delete(key);
  while (rt.statusInbox.size > MAX_STATUSES) rt.statusInbox.delete(rt.statusInbox.keys().next().value);
  for (const [id, entry] of rt.statusReceipts || []) if (now - entry.at >= STATUS_TTL) rt.statusReceipts.delete(id);
}
export function rememberStatus(rt, msg) {
  if (msg?.key?.remoteJid !== 'status@broadcast' || !msg.key.id) return;
  pruneStatuses(rt);
  const inner = unwrap(msg.message);
  const protocol = inner.protocolMessage;
  if (protocol && (Number(protocol.type) === 0 || String(protocol.type).toUpperCase() === 'REVOKE')) {
    for (const [key, entry] of rt.statusInbox) if (entry.message.key.id === protocol.key?.id) rt.statusInbox.delete(key);
    return;
  }
  const node = mediaNode(inner);
  if (!node && !textOf(inner)) return;
  if (node && !['image', 'video'].includes(node.kind)) return;
  const jid = normalizeJid(msg.key.participant || (msg.key.fromMe ? selfJid(rt) : ''));
  if (!jid) return;
  const timestamp = Number(msg.messageTimestamp || 0) * 1000;
  // لا تمديد للحالات القديمة عند وصول replay أو reconnect.
  if (!timestamp || Date.now() - timestamp >= STATUS_TTL || timestamp > Date.now() + 300000) return;
  const ownJid = normalizeJid(selfJid(rt));
  const isOwn = !!msg.key.fromMe || jid === ownJid || normalizeJid(msg.key.participantAlt) === ownJid;
  if (!isOwn) mergeContacts(rt, [{ id: jid, ...(msg.key.participantAlt ? { phoneNumber: msg.key.participantAlt } : {}), ...(msg.pushName ? { notify: msg.pushName } : {}) }]);
  rt.statusInbox.set(`${jid}:${msg.key.id}`, {
    message: msg, jid, phone: phoneFromJid(msg.key.participantAlt || jid),
    name: rt.sock.store?.contacts?.[jid]?.name || msg.pushName || '',
    kind: node?.kind || 'text', text: textOf(inner), at: timestamp, isOwn,
    // تخزين metadata فقط؛ الوسائط تُحمّل عند الاختيار، وليس عند كل حالة.
  });
  if (isOwn) {
    const ownKey = { ...msg.key, remoteJid: 'status@broadcast', fromMe: true, participant: msg.key.participant || selfJid(rt) };
    rt.rec.ownStatuses = Array.isArray(rt.rec.ownStatuses) ? rt.rec.ownStatuses : [];
    rt.rec.ownStatuses = rt.rec.ownStatuses.filter((x) => x?.id !== msg.key.id);
    rt.rec.ownStatuses.push({
      id: msg.key.id, key: ownKey, kind: node?.kind || 'text', text: textOf(inner).slice(0, 200),
      at: timestamp, recipients: [],
    });
    const cutoff = Date.now() - STATUS_TTL;
    rt.rec.ownStatuses = rt.rec.ownStatuses.filter((x) => Number(x.at) >= cutoff).slice(-40);
    db.save(3000);
  }
  pruneStatuses(rt);
}
export function statusEntries(rt, { own = false, jid } = {}) {
  pruneStatuses(rt);
  return [...rt.statusInbox.values()].filter((e) => e.isOwn === own && (!jid || e.jid === jid)).sort((a, b) => b.at - a.at);
}
export function clearFlow(rt, chat) { rt.ownerFlows?.delete(chat); }
export function setFlow(rt, chat, state) {
  rt.ownerFlows ||= new Map();
  for (const [key, value] of rt.ownerFlows) if (Date.now() - value.at > FLOW_TTL) rt.ownerFlows.delete(key);
  rt.ownerFlows.set(chat, { ...state, at: Date.now(), token: randomBytes(6).toString('hex') });
  while (rt.ownerFlows.size > 100) rt.ownerFlows.delete(rt.ownerFlows.keys().next().value);
  return rt.ownerFlows.get(chat);
}
export function getFlow(rt, chat) {
  const flow = rt.ownerFlows?.get(chat);
  if (flow && Date.now() - flow.at <= FLOW_TTL) return flow;
  clearFlow(rt, chat); return null;
}

/** كل نافذة تحمل رمزاً مختلفاً لمنع تنفيذ أزرار قائمة قديمة. */
export async function choose(rt, chat, { title, body = '', items, page = 0, kind, extra = {} }) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  page = Math.max(0, Math.min(pages - 1, page));
  const slice = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const options = slice.map((item) => ({ title: item.title, value: item.value, description: item.description || '' }));
  if (page > 0) options.push({ title: '⬅️ الصفحة السابقة', value: { page: page - 1 } });
  if (page < pages - 1) options.push({ title: '➡️ الصفحة التالية', value: { page: page + 1 } });
  const flow = setFlow(rt, chat, { kind, options, items, page, title, body, ...extra });
  const numbers = options.map((x, i) => `*〔 ${i + 1} 〕* ${x.title}${x.description ? `\n     ↲ ${x.description}` : ''}`).join('\n\n');
  await rt.sock.sendMessage(chat, { text: `*╮━━━〔 ${title} 〕━━━╭*\n\n${body}\n\n${numbers}\n\n╯━━━━━━━━━━━━━━━━╰\n> أرسل رقم الاختيار — 0 للرجوع\n> الصفحة ${page + 1}/${pages}\n> fares omar` });
  await sendListMenu(rt.sock, chat, {
    title, body: body || 'اختر من القائمة أو أرسل رقم الاختيار', footer: 'fares omar', buttonText: 'فتح القائمة',
    rows: options.map((x, i) => ({ title: x.title, description: x.description, id: `owner_${flow.token}_${i}` })),
  });
}
export function pickedIndex(flow, msg) {
  const inner = unwrap(msg.message);
  const id = selectedRowId(inner);
  if (id) {
    const match = /^owner_([a-f0-9]+)_(\d+)$/.exec(id);
    if (!match || match[1] !== flow.token) return -1;
    return Number(match[2]);
  }
  const text = normalizeDigits(textOf(inner)).trim();
  return /^\d+$/.test(text) ? Number(text) - 1 : -1;
}
export async function showStatusContacts(rt, chat, page = 0) {
  const all = statusEntries(rt);
  const groups = new Map();
  for (const e of all) {
    if (!groups.has(e.jid)) groups.set(e.jid, { ...e, count: 0 });
    groups.get(e.jid).count++;
  }
  if (!groups.size) {
    clearFlow(rt, chat);
    return rt.sock.sendMessage(chat, { text: '📭 لا توجد حالات متاحة استقبلها البوت خلال آخر 24 ساعة. أبقِ الرقم متصلاً حتى تصل حالات جديدة؛ لا يمكن جلب حالات لم يستقبلها البوت.' });
  }
  const items = [...groups.values()].map((e) => ({ title: e.phone ? `+${e.phone}` : 'رقم غير متاح (معرّف خاص)', description: `${e.name || 'جهة اتصال'} — ${e.count} حالة`, value: e.jid }));
  return choose(rt, chat, { title: '📥 تحميل حالات واتساب', body: 'جهات الاتصال التي وصلت حالاتها إلى البوت', items, page, kind: 'status-contacts' });
}
export async function showContactStatuses(rt, chat, jid, page = 0) {
  const items = statusEntries(rt, { jid }).map((e) => ({ title: `${label(e.kind)} — ${new Date(e.at).toLocaleTimeString('ar-EG')}`, description: e.text.slice(0, 65), value: `${e.jid}:${e.message.key.id}` }));
  return choose(rt, chat, { title: '📸 حالات جهة الاتصال', items, page, kind: 'status-items', extra: { jid } });
}
export async function deliverStatus(rt, key) {
  pruneStatuses(rt);
  const entry = rt.statusInbox.get(key);
  if (!entry) throw new Error('الحالة انتهت أو حُذفت؛ افتح .تحميل_حاله مجدداً');
  const inner = unwrap(entry.message.message);
  const node = mediaNode(inner);
  let payload;
  if (node) {
    const buffer = await downloadBuffer(rt, entry.message);
    if (!buffer) throw new Error('تعذر تنزيل الوسيط أو تجاوز حد 16 ميجابايت؛ لم تُرسل نسخة ناقصة');
    payload = mediaPayload(node.kind, buffer, node.node, node.cap);
  } else payload = { text: entry.text };
  const sent = await rt.sock.sendMessage(selfJid(rt), payload);
  if (!sent?.key?.id) throw new Error('لم يرجع واتساب تأكيد إرسال النسخة');
  rt.outgoing?.add(sent.key.id);
  return sent;
}
export async function beginPublish(rt, chat) {
  setFlow(rt, chat, { kind: 'publish' });
  await rt.sock.sendMessage(chat, { text: '📤 أرسل الحالة الآن: نص أو صورة أو فيديو.\nستُنشر على رقمك المربوط لجمهور جهات الاتصال المتاح في الجلسة.\nأرسل .الغاء للإلغاء. الفيديو حتى 48 MB؛ إذا تجاوز 16 MB سيحاول البوت ضغطه إلى MP4 مناسب، ثم يرفع النسخة ضمن المهلة المحددة.' });
}

async function prepareStatusVideo(rt, msg, node) {
  const declared = Number(node?.node?.fileLength || 0);
  if (declared > STATUS_VIDEO_MAX_BYTES) throw new Error('حجم المقطع أكبر من 48 MB؛ أرسل نسخة أصغر أو اضغطه على الهاتف.');
  let buffer = await downloadBuffer(rt, msg, STATUS_VIDEO_MAX_BYTES);
  if (!buffer) throw new Error('تعذر تنزيل المقطع أو تجاوز حجمه 48 MB؛ لم يبدأ رفع الحالة.');
  if (buffer.length <= STATUS_VIDEO_UPLOAD_BYTES) return buffer;

  const { ffmpegReady, normalizeVideo } = await import('./wa_video-normalize.js');
  if (!await ffmpegReady()) {
    logger.warn('status-upload', 'FFmpeg unavailable; attempting bounded original video upload');
    return buffer;
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-status-video-'));
  try {
    let best = buffer;
    for (const [index, profile] of [{ crf: 32, maxHeight: 540 }, { crf: 35, maxHeight: 360 }].entries()) {
      const input = path.join(dir, `incoming-${index}.mp4`);
      await fs.writeFile(input, buffer, { mode: 0o600 });
      const result = await normalizeVideo(input, { ...profile, preset: 'ultrafast', forceEncode: true, timeoutMs: 180000 });
      if (!result.normalized || result.method !== 'transcode-h264') {
        logger.warn('status-upload', `video compression failed: ${result.note || 'unknown error'}`);
        break;
      }
      const stat = await fs.stat(result.file);
      if (stat.size < best.length) best = await fs.readFile(result.file);
      if (stat.size <= STATUS_VIDEO_UPLOAD_BYTES) return await fs.readFile(result.file);
      await fs.rm(result.file, { force: true }).catch(() => {});
    }
    logger.warn('status-upload', `video remains ${best.length} bytes after compression; attempting bounded upload`);
    return best;
  } catch (e) {
    logger.warn('status-upload', `video compression fallback: ${e.message || e}`);
    return buffer;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function publishStatus(rt, msg) {
  const inner = unwrap(msg.message);
  const node = mediaNode(inner);
  let audience = await statusAudience(rt);
  if (!audience.length) { await refreshContacts(rt); audience = await statusAudience(rt); }
  if (!audience.length) throw new Error('لا توجد جهات اتصال أو مراسلون مباشرون معروفون لهذا الرقم بعد. افتح واتساب على الهاتف واترك المزامنة تكتمل، ثم أعد المحاولة. لا تُستخدم أرقام وهمية.');
  let payload;
  if (node) {
    if (!['image', 'video'].includes(node.kind)) throw new Error('المدعوم: نص أو صورة أو فيديو فقط');
    const cachedMedia = msg.key?.id ? rt.msgCache?.get(msg.key.id)?.media : null;
    const buffer = cachedMedia || (node.kind === 'video'
      ? await prepareStatusVideo(rt, msg, node)
      : await downloadBuffer(rt, msg, 16 * 1024 * 1024));
    if (!buffer) throw new Error('تعذر تحميل الصورة أو تجاوز حد 16 ميجابايت');
    payload = mediaPayload(node.kind, buffer, node.node, node.cap);
  } else {
    const text = textOf(inner).trim();
    if (!text || text.length > 4096) throw new Error('أرسل نصاً من 1 إلى 4096 حرفاً أو صورة أو فيديو');
    payload = { text };
  }
  // لا نضيف رقم الناشر إلى الجمهور؛ يحتفظ النظام بمفتاح الحالة محلياً لإظهارها
  // في «حالاتي» وإتاحة حذفها دون إرسالها إلى رقم الناشر كأنه مستلم.
  const statusJidList = [...new Set(audience || [])];
  const posted = await rt.sock.sendMessage('status@broadcast', payload, {
    broadcast: true, statusJidList, backgroundColor: '#0B141A', font: 3,
    mediaUploadTimeoutMs: node?.kind === 'video' ? 180000 : 90000,
  });
  if (!posted?.key?.id) throw new Error('لم يُرجع واتساب تأكيد نشر؛ تحقق من التطبيق قبل إعادة المحاولة');
  rt.rec.lastPublishedKey = posted.key;
  const ownKey = { ...posted.key, fromMe: true, remoteJid: 'status@broadcast', participant: posted.key.participant || selfJid(rt) };
  rememberStatus(rt, { ...posted, key: ownKey, message: posted.message || inner, messageTimestamp: posted.messageTimestamp || Math.floor(Date.now() / 1000) });
  /* ★ حفظ دائم لمفتاح الحالة في قاعدة البيانات: سابقاً كان يُحفظ بمتغيّر الجلسة
     فقط، فيضيع بعد إعادة التشغيل فلا تظهر الحالة في «حالاتي» ولا يستطيع
     .حذف-حالتي العثور عليها. */
  rt.rec.lastStatusAudience = statusJidList.slice(0, 300);
  rt.rec.ownStatuses = (rt.rec.ownStatuses || []).filter((x) => x?.id !== posted.key.id);
  rt.rec.ownStatuses.push({
    id: posted.key.id, key: ownKey,
    kind: node?.kind || 'text',
    text: String(node?.cap || textOf(inner) || '').slice(0, 200),
    at: Date.now(), recipients: statusJidList.slice(0, 300),
  });
  const cutoff = Date.now() - STATUS_TTL;
  rt.rec.ownStatuses = rt.rec.ownStatuses.filter((x) => Number(x.at) >= cutoff).slice(-40);
  return posted;
}

/** Baileys rc14 يرسل إيصالات الحالة في message-receipt.update؛ لا توجد messageInfo فيه. */
export function rememberStatusReceipt(rt, key, receipt) {
  if (key?.remoteJid !== 'status@broadcast' || !key.id || !receipt?.userJid || !key.fromMe) return;
  rt.statusReceipts ||= new Map();
  let entry = rt.statusReceipts.get(key.id);
  if (!entry) { entry = { viewers: new Set(), delivered: new Set(), at: Date.now() }; rt.statusReceipts.set(key.id, entry); }
  const viewer = normalizeJid(receipt.userJid);
  if (viewer === normalizeJid(selfJid(rt))) return;
  if (receipt.readTimestamp || receipt.playedTimestamp) entry.viewers.add(viewer);
  if (receipt.receiptTimestamp) entry.delivered.add(viewer);
  while (rt.statusReceipts.size > MAX_STATUSES) rt.statusReceipts.delete(rt.statusReceipts.keys().next().value);
  // لا نعدّ التسليم مشاهدة، ولا نكرر المشاهد بسبب تحديثات متعددة.
}
export async function readActualViews(rt, key) {
  pruneStatuses(rt);
  const entry = rt.statusReceipts?.get(key.id);
  return { views: entry?.viewers.size || 0, receipts: entry?.delivered.size || 0, scope: 'received-since-connection' };
}
