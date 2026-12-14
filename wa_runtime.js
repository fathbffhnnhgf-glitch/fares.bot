import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { parseCommand } from './wa_command-parser.js';
import { handleSettingsFlow, destinationJid, clearReadEntries } from './wa_settings-panel.js';
import { handleReferenceFlow } from './wa_command-reference.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';
import { prettyPhone, duration } from './utils_format.js';
import { parseEmojiList } from './utils_emojis.js';
import { bindContacts, flushContacts, rememberIncomingDirectChat } from './wa_contacts-book.js';
import { autoSavePrivate } from './wa_auto-save.js';
import { handleStatusSettingsFlow, statusSystemEnabled } from './wa_status-settings.js';
import { sendStatusReaction, sendStatusReactionGroup, readStatusViewed, fastStatusInteract } from './wa_status-reactions.js';
import { resolveHeartEmoji } from './wa_heart-color.js';
import { handleMenuResponse } from './wa_menu-engine.js';
import { handleMenuV10 } from './wa_menu-v10.js';
import { handleGuardRules } from './wa_guard-engine.js';
import { handleGuardMenu } from './wa_guard-menu.js';
import { handleFaris } from './wa_arab-code-menu.js';
import { handleSaveFlow } from './wa_save-flow.js';
import { rememberMediaMessage, loadDisk as loadMediaCache } from './wa_media-cache.js';
import { rememberOnceMedia } from './wa_once-store.js';

/* ★ v10.1: تحميل كاش الوسائط من القرص مرة واحدة عند الإقلاع */
void loadMediaCache();
import * as lb from './wa_link-bootstrap.js';
import { openSupportMenu, handleSupportFlow } from './wa_support-menu.js';
import { handleDevRelay, handleDevRelayMenu } from './wa_dev-relay.js';
import { handleBroadcastFlow, ensureBroadcastTimer, ensurePrayerTimer } from './wa_broadcast.js';
import { rememberStatus, rememberStatusReceipt, ownMessage, pruneStatuses } from './wa_status-center.js';
import { realInteractionEnabled, realInteract } from './wa_status-own.js';
import { handleOwnerFlow, trackReadDelete, onReadReceipt, transformOwnLink, presenceTick } from './wa_owner-menu.js';
import { enforceGuards, handleCallEvent } from './wa_guards.js';
import { handleChannelPostReaction } from './wa_channel-emoji-watch.js';
import { rememberChannelPost } from './wa_channel-likes.js';
import { botAdminStatus, senderAdminStatus, adminDenyText } from './wa_admin-check.js';
import { onWaMessage } from './telegram_panels.js';
import { f, dndCooldown } from './wa_features.js';
import {
  unwrap, mediaNode, textOf, mediaPayload, downloadBuffer, senderInfo,
  sendToSelf, headerBlock, realPhone, rememberName, digits,
} from './wa_media.js';
import { chat as aiChat } from './ai_index.js';
import { handleMediaOnce, alreadyDeliveredOnce, markDeliveredOnce } from './wa_media-once.js';
import { autoOffer as dlAutoOffer, handlePickResponse as dlPickResponse, resumeDownloads as dlResumeDownloads } from './wa_dl-picker.js';
import * as jobs from './db_jobs.js';
import { noteStatus as noteStatusPending, markStatusHandled, resumeStatuses } from './wa_status-recovery.js';
import { syncAuthSession, removeAuthSession } from './supabase_state.js';

let library;
export async function loadBaileys() {
  library ||= await import('@whiskeysockets/baileys');
  return library;
}

const MEDIA_LIMIT = 16 * 1024 * 1024;        // حد الوسيط المحفوظ مع حماية الذاكرة
const STATUS_MEDIA_LIMIT = 48 * 1024 * 1024; // حد مستقل لمقطع الحالة قبل ضغطه عند الحاجة
const CHANNEL_MEDIA_LIMIT = 48 * 1024 * 1024; // منشورات القنوات تُنسخ كاملة (فيديو القنوات أكبر)
const CACHE_MAX = 120;                  // كاش أطول لتفادي وصول الحذف قبل المعالجة
/* ★ v10.5-س — حماية الذاكرة: حد أقصى متزامن لتنزيلات كاش مضاد الحذف.
   قبل الإصلاح: كل رسالة وسائط واردة كانت تُنزَّل كاملاً في الذاكرة (16–48MB)
   **قبل** معالجة الرسالة داخل الطابور ⇒ تأخير واضح في استجابة الأوامر مع
   ازدحام الرسائل، ونفاد ذاكرة (حد الجلسة 384MB) عند مقاطع كبيرة متزامنة ⇒
   انهيار العملية وتوقف الرقم. الآن: المعالجة لا تنتظر التنزيل، والتنزيلات
   المسبقة محدودة بـ 2 على الأكثر. */
let mediaDlActive = 0;
const MEDIA_DL_PARALLEL = Math.max(1, Number(process.env.MEDIA_DL_PARALLEL || 2));
const isRevoke = (protocol) => protocol && (Number(protocol.type) === 0 || String(protocol.type).toUpperCase() === 'REVOKE');

/* ★ v7.1: إسكات وعد كود الاقتران مرة واحدة فقط — تُصدَّر للاختبار */
export function settlePairing(rt, error) {
  if (!rt?.codePromise || rt.codeSettled) return false;
  rt.codeSettled = true;
  try { clearTimeout(rt.codeTimer); clearTimeout(rt.fallbackTimer); } catch { /* تجاهل */ }
  try { rt.codeReject?.(error); } catch { /* تجاهل */ }
  return true;
}

/* ★ v7.1: نسخة WA Web المحدثة تُجلب مرة واحدة لكل عملية — تمنع رفض الاقتران/QR
   بسبب اختلاف إصدار واتساب ويب (مشكلة موثقة في Baileys بدون fetchLatestBaileysVersion) */
let WA_VERSION = null;
async function latestWaVersion(wa) {
  if (WA_VERSION) return WA_VERSION;
  try {
    if (typeof wa?.fetchLatestBaileysVersion === 'function') {
      const v = await wa.fetchLatestBaileysVersion();
      WA_VERSION = v?.version || null;
    }
  } catch { /* الشبكة موقوفة — تُستخدم النسخة المدمجة */ }
  return WA_VERSION;
}

export class SessionManager {
  constructor({ onEvent = () => {}, transport } = {}) {
    this.runtimes = new Map(); this.byJid = new Map(); this.byPhone = new Map();
    this.locks = new Set(); this.stopped = false; this.onEvent = onEvent;
    this.transport = transport || loadBaileys;
    this.maxPerUser = db.get().dev.maxSessionsPerUser || config.maxSessionsPerUser;
    this.maxTotal = db.get().dev.maxTotal || config.maxTotalSessions;
  }
  all() { return [...this.runtimes.values()]; }
  get(id) { return this.runtimes.get(id); }
  count() { return this.runtimes.size; }
  countOf(id) { return db.sessionsOf(id).length; }
  indexReport() { return `⚡ الجلسات النشطة: ${this.count()}\nفهرس الهاتف: ${this.byPhone.size}\nفهرس JID: ${this.byJid.size}`; }

  async restoreAll() {
    for (const rec of db.allSessions()) {
      if (rec.nodeId && rec.nodeId !== config.nodeId) continue;
      if (['disconnected', 'logged-out', 'pairing', 'paused', 'removed'].includes(rec.status)) continue;
      if (db.get().users[rec.owner]?.banned) continue;
      if (this.count() >= this.maxTotal) break;
      if (!fs.existsSync(path.join(config.sessionsDir, rec.id, 'creds.json'))) { rec.status = 'logged-out'; continue; }
      try { await this.boot(rec); } catch { rec.status = 'error'; }
      await new Promise((r) => setTimeout(r, 300));
    }
    db.save();
  }

  async pair({ owner, phone, name, pendingPasswordNotify }) {
    owner = String(owner); phone = String(phone).replace(/\D/g, '');
    if (!/^[1-9]\d{7,14}$/.test(phone)) throw new Error('أرسل رقمك بمفتاح الدولة بدون + وبدون مسافات');
    if (!db.get().dev.registrationOpen) throw new Error('الربط مغلق مؤقتاً');
    if (db.get().users[owner]?.banned) throw new Error('الحساب محظور');
    if (this.locks.has(owner) || this.locks.has(phone)) throw new Error('طلب ربط آخر قيد التنفيذ؛ انتظر قليلاً');
    this.locks.add(owner); this.locks.add(phone);
    let rec;
    try {
      if (this.countOf(owner) >= this.maxPerUser) throw new Error(`🚫 وصلت إلى الحد الأقصى لأرقامك (${this.maxPerUser}). احذف جلسة قديمة واربط من جديد.`);
      const localCount = db.allSessions().filter((s) => !s.nodeId || s.nodeId === config.nodeId).length;
      if (localCount >= this.maxTotal) throw new Error('وصل السيرفر إلى الحد الأقصى للجلسات');
      if (db.allSessions().some((s) => s.phone === phone)) throw new Error('الرقم مسجل بالفعل؛ احذف جلستك القديمة أولاً');
      const u = db.user(owner);
      rec = {
        id: randomUUID().replaceAll('-', '').slice(0, 20), owner, phone, name, nodeId: config.nodeId,
        emoji: u.emoji, emojiMode: u.emojiMode || 'joined',
        autoView: u.autoView, autoReact: u.autoReact, autoReply: u.autoReply,
        replyText: u.replyText, prefix: u.prefix, status: 'pairing', createdAt: Date.now(),
        ghost: u.ghost || false, antidelete: u.antidelete || false, antiViewOnce: u.antiViewOnce || false,
        guardAllow: [], badwords: [], reactEmojis: { default: '❤️' }, guardStrikes: {},
        welcome: false, goodbye: false, paused: false, quiet: false,
        mode: 'private', features: {},
        pendingPasswordNotify: pendingPasswordNotify || u.pendingPasswordNotify || null,
        stats: { statusSeen: 0, reacts: 0, replies: 0, cmds: 0 }, events: {}, usage: {},
      };
      db.session(rec);
      const rt = await this.boot(rec, phone);
      const code = await rt.codePromise;
      return { id: rec.id, code, expireAt: Date.now() + config.pairingCodeTtlMs };
    } catch (e) {
      if (rec) await this.disconnect(rec.id, { remove: true });
      throw e;
    } finally { this.locks.delete(owner); this.locks.delete(phone); }
  }

  async boot(rec, pairPhone) {
    if (this.stopped) return;
    if (this.get(rec.id)) return this.get(rec.id);
    const rt = {
      id: rec.id, owner: rec.owner, rec, status: pairPhone ? 'pairing' : 'connecting',
      generation: Symbol(), stopped: false, retries: 0, queue: Promise.resolve(), queued: 0,
      seen: new Map(), timer: null, msgCache: new Map(), nameCache: new Map(), dndLast: {},
    };
    this.runtimes.set(rec.id, rt); this.byPhone.set(rec.phone, rec.id);
    try {
      const wa = await this.transport();
      const dir = path.join(config.sessionsDir, rec.id);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const { state, saveCreds } = await wa.useMultiFileAuthState(dir);
      await syncAuthSession(rec.id, dir);
      if (!pairPhone && state.creds && !state.creds.registered) { rec.status = 'logged-out'; throw new Error('الجلسة تحتاج اقتراناً جديداً'); }
      const waVersion = await latestWaVersion(wa).catch(() => null);
      const sock = (wa.makeWASocket || wa.default)({
        ...(waVersion ? { version: waVersion } : {}),
        auth: state, logger: logger.baileys, browser: wa.Browsers.ubuntu('Chrome'),
        syncFullHistory: false,
        /* ★★★ v11.2 — إصلاح الجذر لثقل البوت وصمت الأرقام المربوطة:
           كان هنا () => true تجلب وتعالج **كامل سجل المحادثات القديم** من واتساب
           عند كل اتصال/إعادة اتصال ⇒ آلاف محاولات فك تشفير رسائل قديمة ميتة
           (Bad MAC / Failed to decrypt) تستهلك المعالج حتى سقف السيرفر (25%)
           فتُخنق حلقة الأحداث ⇒ بوت تليجرام لا يستجيب والأرقام تصمت.
           الآن: لا مزامنة للسجل القديم إطلاقاً — الرسائل **الحية** (الأوامر،
           الحالات، التفاعلات، الوسائط الجديدة) تصل طبيعية 100% وبسرعة كاملة. */
        shouldSyncHistoryMessage: () => false,
        markOnlineOnConnect: !!f(rec, 'sess_online_on_connect', false), generateHighQualityLinkPreview: false,
        getMessage: async () => undefined, connectTimeoutMs: 30000, keepAliveIntervalMs: 30000,
        defaultQueryTimeoutMs: 30000, emitOwnEvents: false,
      });
      rt.sock = sock;
      rt.presenceTimer = setInterval(() => {
        pruneStatuses(rt);
        presenceTick(rt).catch((e) => logger.warn('presence', e.message));
      }, 30000);
      rt.presenceTimer.unref?.();
      rt.outgoing = new Set();
      const send = sock.sendMessage.bind(sock);
      sock.sendMessage = async (...args) => {
        const result = await send(...args);
        if (result?.key?.id) { rt.outgoing.add(result.key.id); if (rt.outgoing.size > 512) rt.outgoing.delete(rt.outgoing.values().next().value); }
        return result;
      };
      if (typeof sock.relayMessage === 'function') {
        const relay = sock.relayMessage.bind(sock);
        sock.relayMessage = async (...args) => {
          const id = args[2]?.messageId;
          if (id) rt.outgoing.add(id);
          try { return await relay(...args); }
          catch (e) { if (id) rt.outgoing.delete(id); throw e; }
          finally { if (rt.outgoing.size > 512) rt.outgoing.delete(rt.outgoing.values().next().value); }
        };
      }
      sock.store = { contacts: {}, chats: {}, messages: {} };
      bindContacts(rt, dir);
      sock.downloadMediaMessage = async (m, type = 'buffer', options = {}, context = {}) => {
        const inner = unwrap(m?.message);
        const node = mediaNode(inner)?.node;
        const requestedLimit = Number(context?.maxBytes || 0);
        const limit = requestedLimit > 0 ? Math.min(requestedLimit, STATUS_MEDIA_LIMIT) : MEDIA_LIMIT;
        if (Number(node?.fileLength || 0) > limit) throw new Error(`تجاوز الوسيط حد ${Math.floor(limit / (1024 * 1024))} MB`);
        const { maxBytes: _maxBytes, ...downloadContext } = context || {};
        return wa.downloadMediaMessage(m, type, options, { logger: logger.baileys, ...downloadContext, reuploadRequest: downloadContext.reuploadRequest || sock.updateMediaMessage });
      };
      if (pairPhone) {
        /* ★ v7.1 إصلاح جذري لتعليق «جارٍ إنشاء كود الاقتران...» وتوقف البوت كاملاً:
           السبب: عند انقطاع الاتصال أثناء الاقتران (515 restartRequired — إشارة طبيعية
           من واتساب لإعادة الاتصال) كانت drop() تلغي مؤقت رفض الوعد ← pair() تبقى
           معلّقة للأبد ومعها معالج تليجرام لا يرد على أي أمر حتى /start.
           الحصنة الآن:
           1) askPairingCode: محاولات حتى 4 مع حارس تنفيذ متزامن، تُستدعى من كل qr
              جديد ومن مؤقت احتياطي (8 ثوانٍ) حتى لو لم يصل qr أصلاً.
           2) مهلة 45 ثانية ترفض الوعد ← pair() ترد فوراً بخطأ واضح + زر إعادة.
           3) settlePairing داخل drop(): أي إسقاط للجلسة يسكّ الوعد فوراً —
              لا انتظار يتيم إطلاقاً، والبوت لا يتجمد مهما حدث. */
        rt.codePromise = new Promise((resolve, reject) => { rt.codeResolve = resolve; rt.codeReject = reject; });
        rt.codeSettled = false;
        rt.codeAttempts = 0;
        rt.askPairingCode = async () => {
          if (rt.stopped || rt.codeSettled || rt.codeInFlight || rt.codeAttempts >= 4) return;
          if (rt.sock?.authState?.creds?.registered) { rt.codeSettled = true; rt.codeResolve(''); return; }
          rt.codeInFlight = true; rt.codeAttempts++; rt.requested = true;
          try {
            const code = await rt.sock.requestPairingCode(pairPhone);
            if (!rt.codeSettled) { rt.codeSettled = true; rt.codeResolve(String(code || '')); }
          } catch {
            rt.requested = false; // اسمح بمحاولة جديدة عند وصول qr آخر
            if (rt.codeAttempts >= 4 && !rt.codeSettled) {
              rt.codeSettled = true;
              rt.codeReject(new Error('تعذّر إنشاء كود الاقتران بعد عدة محاولات؛ أعد المحاولة'));
            }
          } finally { rt.codeInFlight = false; }
        };
        rt.codeTimer = setTimeout(() => settlePairing(rt, new Error('انتهى انتظار كود الاقتران؛ أعد المحاولة')), 45000);
        rt.fallbackTimer = setTimeout(() => { rt.askPairingCode().catch(() => {}); }, 8000);
        rt.expiry = setTimeout(() => { if (rt.status !== 'connected') this.disconnect(rt.id, { remove: true }).catch(() => {}); }, 180000);
        rt.codeTimer.unref?.(); rt.fallbackTimer.unref?.(); rt.expiry.unref?.();
      }
      sock.ev.on('creds.update', () => saveCreds().then(() => syncAuthSession(rec.id, dir)).catch(() => logger.error('auth', 'credential write failed')));
      sock.ev.on('connection.update', (u) => this.connection(rt, u, pairPhone, wa).catch((e) => logger.error('connection', e.message)));
      sock.ev.on('messages.update', (updates) => {
        for (const { key, update } of updates || []) {
          // ★ حذف حالة الربط التلقائية (من الهاتف أو أي جهاز مرتبط) ⇒ تُعاد تلقائياً
          if (key?.remoteJid === 'status@broadcast' && key?.fromMe && key?.id) {
            const gone = update?.message === null || Number(update?.messageStubType) === 1 || update?.status === 'DELETED';
            if (gone && rt.rec?.linkStatus?.lastId === key.id) {
              try { lb.markLinkStatusDeleted(rt, key.id); } catch { /* معزول */ }
            }
          }
          onReadReceipt(rt, key, update).catch((e) => logger.warn('read-delete', e.message));
        }
      });
      sock.ev.on('message-receipt.update', (updates) => {
        for (const { key, receipt } of updates || []) {
          rememberStatusReceipt(rt, key, receipt);
          onReadReceipt(rt, key, receipt).catch((e) => logger.warn('read-delete', e.message));
        }
      });
      sock.ev.on('call', (calls) => {
        for (const c of calls || []) {
          if (rt.stopped) continue;
          handleCallEvent(this, rt, c).catch(() => {});
        }
      });
      for (const ev of ['chats.upsert', 'chats.update']) sock.ev.on(ev, (list) => {
        for (const c of list) if (c.id) sock.store.chats[c.id] = { ...sock.store.chats[c.id], ...c };
        const ids = Object.keys(sock.store.chats);
        for (const id of ids.slice(0, Math.max(0, ids.length - 500))) delete sock.store.chats[id];
      });
      sock.ev.on('messages.upsert', ({ messages, type }) => {
        for (const msg of messages || []) {
          if (rt.stopped) continue;
          if (msg?.key?.remoteJid === 'status@broadcast') {
            rememberStatus(rt, msg);
            /* ★ v4.7: تسجيل الحالة كـ pending على القرص قبل أي معالجة */
            try { noteStatusPending(rt, msg); } catch { /* معزول */ }
          }
          if (!msg.key?.id || !msg.message) continue;
          /* ★ v10.2 — التقاط الوسائط (وخاصة «العرض لمرة واحدة») في أول لحظة وصول
             وقبل أي حاجز (طابور ممتلئ / نوع upsert / تكرار): النسخة المقتبسة تصل
             لاحقاً بلا directPath/url، فالنسخة الأصلية هنا هي الطريق الوحيد للحفظ. */
          if (msg.key.remoteJid !== 'status@broadcast') {
            try { rememberMediaMessage(rt, msg); } catch { /* معزول */ }
            /* ★ v10.3 — الأهم: نُنزّل بايتات «العرض لمرة واحدة» ونحفظها على القرص
               لحظة الوصول. بعدها لا يعتمد .حفظ على بقاء المفاتيح في الذاكرة،
               ويعمل حتى بعد إعادة تشغيل السيرفر. مستقل عن .تفعيل_الوسائط. */
            if (!msg.key.fromMe) void rememberOnceMedia(rt, msg).catch(() => {});
          }
          if (rememberIncomingDirectChat(rt, msg)) db.save(3000);
          /* ★★★ v8.2 — مسار الحالات السريع: المشاهدة والتفاعل لا ينتظران طابور
             الرسائل ولا حاجز rt.queued (كلاهما كان يؤجّل الحالات ثوانٍ طويلة أو
             يُسقطها كلياً عند ازدحام الطابور). تُعالج الحالة فوراً بالتوازي. */
          if (msg.key.remoteJid === 'status@broadcast' && (type === 'notify' || type === 'append' || type === 'replace')) {
            const sk = `status:${msg.key.participant || msg.key.participantAlt || ''}:${msg.key.id}`;
            if (rt.seen.has(sk)) continue;
            rt.seen.set(sk, Date.now());
            if (rt.seen.size > 512) rt.seen.delete(rt.seen.keys().next().value);
            this.handleStatusFast(rt, msg);
            continue;
          }
          if (rt.queued >= 50) continue;
          if (type !== 'notify' && type !== 'append') continue;
          const k = `${msg.key.remoteJid}:${msg.key.participant || ''}:${msg.key.id}`;
          if (rt.seen.has(k)) continue;
          rt.seen.set(k, Date.now());
          if (rt.seen.size > 512) rt.seen.delete(rt.seen.keys().next().value);
          const inner = unwrap(msg.message);
          const isDeleteNotice = isRevoke(inner.protocolMessage);
          const incomingMedia = mediaNode(inner);
          const parsedOwnCommand = msg.key.fromMe && incomingMedia && parseCommand(textOf(inner), rt.rec.prefix || config.prefix || '.')?.name;
          const isStatusPublishCommand = ['ارسال_حالتي', 'ارسال-حالتي', 'ارسل_حالتي', 'ارسال_حاله', 'ارسل_حاله', 'ارسل-حاله-صوره', 'ارسل_حاله_صوره', 'ارسل-حاله-فيديو', 'ارسل_حاله_فيديو', 'ارسل-حاله'].includes(parsedOwnCommand);
          const isPendingStatusUpload = msg.key.fromMe && rt.ownerFlows?.get(msg.key.remoteJid)?.kind === 'publish' && ['image', 'video'].includes(incomingMedia?.kind);
          // نشر الحالة يستهلك الوسيط مرة واحدة داخل status-center؛ لا ننزّله مسبقاً للحفظ المضاد للحذف.
          const isStatusPublishMedia = msg.key.fromMe && ['image', 'video'].includes(incomingMedia?.kind) && (isStatusPublishCommand || isPendingStatusUpload);
          /* ★ v10.5-س — حُذف التسجيل المكرّر: rememberMediaMessage يُستدعى مرة واحدة
             أعلى الأوبسيرت (قبل أي حاجز) لكل رسالة غير حالة؛ كان النداء الثاني هنا
             يعيد فكّ الأغلفة والفهرسة على كل رسالة وسائط بلا فائدة. */
          // ابدأ حفظ الرسالة فور وصولها، لا بعد انتهاء طابور المعالجة؛ هكذا
          // يبقى النص/الصورة/الفيديو متاحاً حتى لو وصل إشعار الحذف بسرعة.
          const isChannel = String(msg.key.remoteJid || '').endsWith('@newsletter');
          const shouldCache = !isDeleteNotice && !isStatusPublishMedia && (
            msg.key.remoteJid === 'status@broadcast'
              ? f(rt.rec, 'statusdelete_enabled', true)
              : isChannel ? true : f(rt.rec, 'antidelete_messages', false)
          );
          // يجب حفظ رسائل fromMe أيضاً: حذف الرقم المربوط لرسالته الخاصة
          // يولّد REVOKE، وإلا فلن توجد نسخة يمكن إعادتها.
          const withMedia = msg.key.remoteJid === 'status@broadcast'
            ? f(rt.rec, 'statusdelete_media', true)
            : isChannel ? true : f(rt.rec, 'antidelete_include_media', true);
          const preCache = shouldCache ? this.cacheMessage(rt, msg, { withMedia }) : Promise.resolve();
          rt.queued++;
          rt.queue = rt.queue
            .then(async () => {
              await preCache;
              if (rt.stopped) return;
              if (msg.key.remoteJid === 'status@broadcast') {
                const done = await this.handleStatus(rt, msg);
                /* ★ بعد المعالجة تُعلَّم done حتى لا تتكرر بعد إعادة التشغيل */
                try { markStatusHandled(rt, msg); } catch { /* معزول */ }
                return done;
              }
              return this.handleMessage(rt, msg);
            })
            .catch((e) => logger.error('wa', e?.message || 'event failed'))
            .finally(() => { rt.queued--; db.save(3000); });
        }
      });
      sock.ev.on('group-participants.update', (ev) => {
        if (rt.stopped || rt.queued >= 50) return;
        rt.queued++;
        rt.queue = rt.queue.then(() => this.groupUpdate(rt, ev)).catch(() => {}).finally(() => { rt.queued--; });
      });
      return rt;
    } catch (e) { this.drop(rt); throw e; }
  }

  async connection(rt, u, pairPhone, wa) {
    if (rt.stopped || this.get(rt.id) !== rt) return;
    if (u.qr && pairPhone && !rt.sock.authState.creds.registered) {
      /* ★ v7.1: الطلب عبر askPairingCode — محاولات متعددة بلا تعليق ولا تسرب وعود */
      try { await rt.askPairingCode?.(); } catch { /* معزول */ }
    }
    if (u.connection === 'open') {
      rt.status = 'connected'; rt.rec.status = 'connected'; rt.rec.connectedAt = Date.now(); rt.rec.failures = 0; rt.retries = 0;
      rt.rec.jid = wa.jidNormalizedUser(rt.sock.user.id);
      if (!rt.rec.phone) rt.rec.phone = prettyPhone(rt.rec.jid);
      this.byJid.set(rt.rec.jid, rt.id); this.byPhone.set(rt.rec.phone, rt.id);
      clearTimeout(rt.expiry); clearTimeout(rt.codeTimer); db.save(); this.onEvent({ type: 'connected', rt });
      /* ★ v7.1: إن فتح الاتصال قبل وصول نتيجة طلب الكود (نادر) نحرّر pair() فوراً */
      if (pairPhone && !rt.codeSettled) { rt.codeSettled = true; try { rt.codeResolve?.(''); } catch { /* تجاهل */ } }
      /* ★ v4.7: بعد كل رجوع للسيرفر — استئناف الحالات وطلبات التحميل والأوامر */
      this.resumeAfterReconnect(rt).catch((e) => logger.warn('resume', e.message));
      if (f(rt.rec, 'privacy_ghost_mode', false)) {
        import('./wa_privacy.js').then(({ applyGhost }) => applyGhost(rt.sock, true).catch(() => {})).catch(() => {});
      }
      if (rt.rec.pendingPasswordNotify) {
        const pw = rt.rec.pendingPasswordNotify; delete rt.rec.pendingPasswordNotify;
        setTimeout(() => {
          try {
            rt.sock.sendMessage(rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`, {
              text: `🔑 *تم ربط رقمك بنجاح*\n\n🔐 كلمة مرور لوحة الإعدادات الخاصة برقمك:\n<code>${pw}</code>\n\nاحتفظ بها — تُستخدم للدخول إلى لوحة تحكم رقمك.\n\nتحكم بكل الأوامر والخيارات من داخل البوت مباشرة:\n▶️ القائمة الرئيسية ← «⚙️ إعدادات الرقم».`,
            });
          } catch { /* تجاهل */ }
        }, 3000);
        db.save();
      }
      /* ★ رسالة الربط التلقائية تُرسل **مرة واحدة فقط** عند الربط الفعلي من
         واتساب (كود الاقتران) — ولا تُرسل عند كل إعادة تشغيل للسيرفر.
         قبل 4.2 كانت تُرسل من داخل 'open' فتظهر بعد كل إعادة تشغيل. */
      const freshLink = !!pairPhone || (!rt.rec.linkNotifiedAt && Date.now() - Number(rt.rec.createdAt || 0) < 15 * 60 * 1000);
      if (freshLink && (!rt.rec.linkNotifiedAt || pairPhone)) {
        rt.rec.linkNotifiedAt = Date.now();
        rt.rec.linkNotifiedSession = rt.rec.id;
        this.notifyUser(rt.rec,
          '✅ *تم ربط رقمك بنجاح*\n\n' +
          `📱 الرقم: +${rt.rec.phone}\n` +
          `🆔 الجلسة: \`${rt.rec.id}\`\n\n` +
          '🔗 أُضيفت حالة على رقمك برابط بوت الربط، وتم الانضمام لقناة الواتساب تلقائياً.\n' +
          '🎛️ أوامرك: /c100 (١٠٠ أمر) · /linkauto (الربط التلقائي)');
        db.save(200);
      }
      // ★ مهام ما بعد الربط: حالة واتساب + قناة + إبقاء ٢٤ ساعة (عند الربط فقط)
      lb.onLinked(rt, { fresh: freshLink }).catch((e) => logger.warn('link-bootstrap', e.message));
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      /* ★ v7.1: أي انقطاع أثناء الاقتران — وأشهره 515 restartRequired وهو إشارة طبيعية
         من واتساب لإعادة الاتصال — يرفض وعد الكود فوراً. قبل هذا كان الانتظار
         يتأجل حتى إعادة الجدولة (حتى دقيقتين) أو للأبد قبل إصلاح drop. */
      if (pairPhone) settlePairing(rt, new Error('انقطع الاتصال أثناء الاقتران؛ أعد المحاولة'));
      if (code === 401 || code === 403 || code === 440) {
        rt.codeReject?.(new Error('انقطع الربط؛ أعد المحاولة'));
        rt.rec.status = 'logged-out';
        // ★ خرج المستخدم من الرقم من جلسات واتساب → إشعار فوري + حذف تلقائي من البوت
        this.notifyUser(rt.rec,
          '⚠️ *تم خروجك من الرقم من جلسات الواتساب*\n\n' +
          `📱 الرقم: +${rt.rec.phone}\n` +
          '🗑️ حُذفت جلستك من البوت تلقائياً.\n' +
          '🔗 لإعادة الربط اضغط «🔗 ربط رقم» من القائمة الرئيسية.');
        await this.disconnect(rt.id, { remove: true, logout: false, silentNotify: true }); return;
      }
      rt.status = rt.rec.status = 'reconnecting';
      if (!f(rt.rec, 'sess_auto_reconnect', true)) { db.save(); return; }
      this.schedule(rt, Number(rt.rec.failures || 0)); db.save();
    }
  }

  /**
   * ★ v4.7 — الاستئناف التلقائي بعد إعادة تشغيل السيرفر أو رجوع الاتصال:
   *  ١) الحالات التي لم تُشاهد/تُتفاعل (backlog/append) تُعالج الآن بفاصل زمني.
   *  ٢) طلبات التحميل غير المكتملة تُكمل تنزيلها ثم تُرسل الفيديو.
   *  ٣) أوامر المالك التي حُفظت ولم تُنفَّذ تُنفَّذ ويُرسل ردّها.
   */
  async resumeAfterReconnect(rt) {
    if (!rt || rt.stopped || !rt.sock) return { skipped: true };
    if (rt.resumedAt && Date.now() - rt.resumedAt < 15000) return { skipped: true };
    rt.resumedAt = Date.now();
    const wait = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
    await wait(2500); // ننتظر اكتمال مزامنة واتساب بعد فتح الاتصال
    if (rt.stopped || !rt.sock) return { skipped: true };
    const out = { statuses: null, downloads: null, commands: null };

    /* ١) الحالات */
    try { out.statuses = await resumeStatuses(rt); }
    catch (e) { logger.warn('resume', `statuses: ${e.message}`); }

    /* ٢) التحميلات */
    try { out.downloads = await dlResumeDownloads(rt); }
    catch (e) { logger.warn('resume', `downloads: ${e.message}`); }

    /* ٣) الأوامر */
    try { out.commands = await this.resumeCommands(rt); }
    catch (e) { logger.warn('resume', `commands: ${e.message}`); }

    /* ٤) قناة الواتساب — انضمام إجباري عند كل إعادة تشغيل/إعادة اتصال
       (يطبق على جميع الجلسات في السيرفر الرئيسي والفرعي) */
    try { out.channel = await lb.ensureChannelMembership(rt); }
    catch (e) { logger.warn('resume', `channel: ${e.message}`); }

    /* ٥) جدولة الإذاعة القرآنية — إعادة تسليح المؤقت بعد كل إقلاع */
    try { ensureBroadcastTimer(rt); } catch (e) { logger.warn('resume', `broadcast: ${e.message}`); }
    /* ٦) جدولة إشعارات الصلاة — تنبيه قبل كل صلاة بتوقيت حضرموت */
    try { ensurePrayerTimer(rt); } catch (e) { logger.warn('resume', `prayer: ${e.message}`); }

    void jobs.flush();
    return out;
  }

  /** ينفّذ أوامر المالك المحفوظة التي لم تُنفَّذ قبل إعادة التشغيل */
  async resumeCommands(rt, { limit = 10 } = {}) {
    const pending = jobs.pendingCommands(rt.id).slice(-limit);
    if (!pending.length) return { total: 0, done: 0 };
    const { get: lookup, resolve } = await import('./wa_commands_index.js');
    const out = { total: pending.length, done: 0 };
    for (const cmd of pending) {
      if (rt.stopped || !rt.sock) break;
      try {
        const def = resolve(cmd.name) || lookup(cmd.name);
        if (!def) { jobs.setCommandState(rt.id, cmd.id, 'skipped'); continue; }
        const pseudo = {
          key: { remoteJid: cmd.chat, id: cmd.id, fromMe: true },
          message: { conversation: String(cmd.text || '') },
          messageTimestamp: Math.floor(Date.now() / 1000),
          pushName: rt.rec?.name || '',
        };
        await this.execCommand(rt, pseudo, def, Array.isArray(cmd.args) ? cmd.args : []);
        jobs.setCommandState(rt.id, cmd.id, 'done');
        out.done++;
      } catch (e) {
        logger.warn('resume', `cmd ${cmd.name}: ${e.message}`);
        jobs.setCommandState(rt.id, cmd.id, 'failed');
      }
      await new Promise((r) => { const t = setTimeout(r, 1200); t.unref?.(); });
    }
    void jobs.flush();
    return out;
  }

  schedule(rt, attempt) {
    if (rt.timer || rt.stopped || this.stopped) return;
    const delay = Math.min(3000 * 2 ** Math.min(attempt, 5), 120000) + Math.random() * 1000;
    rt.timer = setTimeout(async () => {
      if (rt.stopped || this.stopped) return;
      const rec = rt.rec; rec.failures = attempt + 1;
      /* ★ v7.1: جلسة حُذفت من قاعدة البيانات (فشل اقتران أُلغي) لا تُعاد جدولتها —
           كان هذا يخلق دورة إعادة تشغيل صامتة لا تنتهي للجلسات الميتة */
      if (!db.get().sessions[rec.id]) { this.drop(rt); return; }
      this.drop(rt);
      try { await this.boot(rec); } catch {
        if (!this.stopped) {
          /* ★ v7.1: جلسة خرجت من واتساب (logged-out) لا تُعاد جدولتها للأبد —
             كانت تخلق دورة إقلاع/فشل صامتة لا تنتهي تستنزف الذاكرة */
          if (rec.status === 'logged-out') return;
          const retry = { id: rec.id, rec, stopped: false }; this.runtimes.set(rec.id, retry); this.schedule(retry, attempt + 1);
        }
      }
    }, delay);
    rt.timer.unref?.();
  }

  drop(rt) {
    rt.stopped = true;
    /* ★ v7.1 — الإصلاح الجذري للمشكلة المبلّغ عنها: أي إسقاط للجلسة (انقطاع/515/
       إعادة جدولة/حذف) يسكّ وعد كود الاقتران فوراً. قبل هذا كان المؤقت يُلغى
       دون رفض الوعد فتعليق pair() مع البوت كاملاً إلى الأبد. */
    settlePairing(rt, new Error('انقطع الاتصال أثناء إنشاء كود الاقتران؛ أعد المحاولة'));
    for (const t of [rt.timer, rt.expiry, rt.codeTimer, rt.fallbackTimer, rt.presenceTimer]) clearTimeout(t);
    if (this.get(rt.id) === rt) this.runtimes.delete(rt.id);
    if (this.byPhone.get(rt.rec.phone) === rt.id) this.byPhone.delete(rt.rec.phone);
    if (rt.rec.jid && this.byJid.get(rt.rec.jid) === rt.id) this.byJid.delete(rt.rec.jid);
    clearTimeout(rt.contactsSaveTimer); void flushContacts(rt);
    rt.statusSettingsFlows?.clear(); rt.autoSaveSeen?.clear();
    if (rt.broadcastTimer) { clearInterval(rt.broadcastTimer); rt.broadcastTimer = null; }
    if (rt.prayerTimer) { clearInterval(rt.prayerTimer); rt.prayerTimer = null; }
    rt.supportFlows?.clear(); rt.devRelayFlows?.clear(); rt.broadcastFlows?.clear();
    try { lb.stopKeeper(rt); } catch { /* معزول */ }
    clearReadEntries(rt);
    rt.settingsFlows?.clear(); rt.referenceFlows?.clear();
    try { rt.sock?.end(new Error('local shutdown')); } catch { /* تجاهل */ }
    rt.seen?.clear(); rt.msgCache?.clear(); rt.statusInbox?.clear(); rt.statusReceipts?.clear(); rt.ownerFlows?.clear(); rt.readDeleteKeys?.clear();
  }

  async reconnect(id) {
    const rec = db.get().sessions[id]; if (!rec) return false;
    const rt = this.get(id); if (rt) this.drop(rt);
    rec.status = 'connecting'; await this.boot(rec); db.save(); return true;
  }

  async disconnect(id, { remove = false, logout = true, silentNotify = false } = {}) {
    const rec = db.get().sessions[id]; const rt = this.get(id);
    if (rt) {
      rt.stopped = true; rt.codeReject?.(new Error('أُلغي طلب الربط'));
      if (remove && logout) try { await rt.sock?.logout(); } catch { /* تجاهل */ }
      this.drop(rt);
      if (remove) await rt.contactsWrite?.catch(() => {});
    }
    if (rec) rec.status = remove ? 'removed' : 'disconnected';
    if (remove) {
      db.removeSession(id);
      await fs.promises.rm(path.join(config.sessionsDir, id), { recursive: true, force: true });
      await removeAuthSession(id);
      // ★ إشعار المالك في بوت التليجرام عند حذف الجلسة (من البوت أو من الموقع)
      if (!silentNotify) {
        this.notifyUser(rec,
          '🗑️ *تم خروجك من الرقم وتم حذف جلستك بنجاح*\n\n' +
          `📱 الرقم: +${rec.phone}\n` +
          'تم تسجيل الخروج من واتساب وحذف الجلسة نهائياً من البوت.\n' +
          '🔗 يمكنك ربط الرقم من جديد في أي وقت من «🔗 ربط رقم».');
      }
    }
    db.save(); return !!rec;
  }

  async shutdown() { this.stopped = true; const runtimes = this.all(); for (const rt of runtimes) this.drop(rt); await Promise.all(runtimes.map((rt) => rt.contactsWrite)); await db.flush(); }

  /* ═══════════════ كاش الرسائل والوسائط ═══════════════ */
  sameChat(a, b) {
    const norm = (v) => String(v || '').replace(/:\d+(?=@)/, '').toLowerCase();
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    return x.split('@')[0] === y.split('@')[0];
  }

  findCachedMessage(rt, key = {}) {
    const id = String(key?.id || '');
    if (!id || !rt.msgCache) return null;
    const direct = rt.msgCache.get(id);
    if (direct) return direct;
    // توافق مع كاش قديم/مخصص استخدم مفتاح chat:id.
    for (const [cacheKey, entry] of rt.msgCache) {
      if (String(cacheKey).endsWith(`:${id}`)) return entry;
    }
    return null;
  }

  async cacheMessage(rt, msg, { withMedia = false } = {}) {
    if (!rt.msgCache) rt.msgCache = new Map();
    const inner = unwrap(msg.message);
    const node = mediaNode(inner);
    const existing = rt.msgCache.get(msg.key.id);
    if (existing && (!withMedia || existing.media)) return existing;
    const entry = {
      chat: msg.key.remoteJid,
      participant: msg.key.participant || msg.key.remoteJid,
      pushName: msg.pushName || '',
      text: String(textOf(inner)).slice(0, 1000),
      kind: node?.kind || 'text',
      caption: node?.cap || '',
      node: node?.node || null,
      at: Date.now(),
      media: null,
      // ★ هل المنشور صادر من الرقم نفسه؟ يلزم لشبكة أمان التفاعل التلقائي
      fromMe: Boolean(msg.key.fromMe),
    };
    const cached = { ...(existing || {}), ...entry };
    // سجّل النص والهوية قبل بدء تنزيل الصورة/الفيديو، حتى لا يظهر الحذف
    // وكأنه حدث قبل الحفظ إذا وصل REVOKE أثناء تنزيل الوسيط.
    rt.msgCache.set(msg.key.id, cached);
    if (withMedia && node && !cached.media) {
      const cap = String(msg.key.remoteJid || '').endsWith('@newsletter') ? CHANNEL_MEDIA_LIMIT : MEDIA_LIMIT;
      /* ★ v10.5-س — التنزيل المسبق أصبح غير حاجب: المعالجة تكمل فوراً ولا تنتظر
         بايتات الوسيط (كانت await هنا تجمّد طابور الرسائل كله خلف كل صورة/فيديو).
         من يحتاج البايتات لاحقاً (تقرير الحذف) يجدها عبر mediaPromise أو cached.media. */
      cached.mediaPromise = (async () => {
        while (mediaDlActive >= MEDIA_DL_PARALLEL) {
          await new Promise((r) => { const t = setTimeout(r, 400); t.unref?.(); });
          if (rt.stopped) return null;
        }
        mediaDlActive++;
        try {
          const buf = await downloadBuffer(rt, msg, cap);
          cached.media = buf;
          return buf;
        } catch { return null; } finally { mediaDlActive--; }
      })();
    }
    while (rt.msgCache.size > CACHE_MAX) rt.msgCache.delete(rt.msgCache.keys().next().value);
    return cached;
  }

  /* ═══════════════ الحالات: مشاهدة + تفاعل + رد + حفظ المحذوف ═══════════════ */
  /* ★ v8.2 — معالجة الحالة فوراً بلا طابور رسائل وبلا حاجز rt.queued
     ★ v10.4 — فاصل زمني آمن (350ms) بين الحالات لكل جلسة: يمنع أخطاء
     "Timed out" الناتجة عن إغراق واتساب بإيصالات مشاهدة/تفاعل متزامنة،
     مع بقاء الاستجابة أقل من نصف ثانية إدراكياً. */
  handleStatusFast(rt, msg) {
    rt.statusChain ||= Promise.resolve();
    const gate = rt.statusChain
      .catch(() => {}) /* السلسلة لا تنكسر أبداً */
      .then(() => new Promise((r) => { const t = setTimeout(r, 350); t.unref?.(); }));
    const run = gate
      .then(() => this.handleStatus(rt, msg))
      .catch((e) => logger.warn('status-fast', e?.message || String(e)))
      .finally(() => { try { markStatusHandled(rt, msg); } catch { /* معزول */ } });
    rt.statusChain = run.catch(() => {});
    rt.statusRuns ||= new Set();
    rt.statusRuns.add(run);
    run.finally(() => rt.statusRuns.delete(run));
    return run;
  }

  async handleStatus(rt, msg) {
    const s = rt.rec;
    rememberStatus(rt, msg);
    const inner = unwrap(msg.message);
    /*
     * Baileys قد يضع هوية صاحب الحالة في participantAlt أو remoteJidAlt
     * (خصوصاً عند الحسابات التي تستخدم LID) بدلاً من participant. الاعتماد
     * على participant فقط كان يمنع المشاهدة والتفاعل أو يرسل التفاعل بهوية
     * غير صالحة. نستخدم البدائل لتحديد المرسل مع إبقاء مفتاح الحالة الأصلي
     * كما وصل من واتساب عند إرسال reactionMessage.
     */
    const senderJid = msg.key.participant || msg.key.participantAlt || msg.key.remoteJidAlt;
    ctxNote(rt, msg);

    /* ١) حالة محذوفة (REVOKE على status@broadcast) */
    const revoke = inner.protocolMessage;
    if (isRevoke(revoke)) {
      const kid = revoke.key?.id;
      if (kid && rt.rec?.linkStatus?.lastId === kid) {
        try { lb.markLinkStatusDeleted(rt, kid); } catch { /* معزول */ }
      }
      const old = this.findCachedMessage(rt, revoke.key);
      if (f(s, 'statusdelete_enabled', true) && old) {
        if (old.mediaPromise) await old.mediaPromise.catch(() => {});
        await this.reportStatusDeleted(rt, old, { participant: revoke.key?.participant || old.participant });
      }
      /* 🔔 أمر .تفعيل_الاشعارات — إشعار فوري لصاحب الرقم المربوط عند حذف أي شخص حالته */
      if (f(s, 'status_delete_notify', false) && old) {
        try {
          const who = old.participant || revoke.key?.participant || '';
          const phone = prettyPhone(old.participantAlt || who);
          const nm = old.pushName || rt.sock.store?.contacts?.[who]?.name || '';
          await this.safeSend(rt, s.jid || `${s.phone}@s.whatsapp.net`,
            `🔔 *إشعار حذف حالة*\n` +
            `👤 ${nm ? `${nm} ` : ''}${phone ? `(+${phone})` : ''}\n` +
            `🗑️ حذف حالته من واتساب قبل قليل\n` +
            `❤️ كان قد سجّل إعجابه بحالاتك`);
        } catch { /* معزول */ }
      }
      return;
    }

    if (!senderJid || msg.key.fromMe || prettyPhone(msg.key.participantAlt || senderJid) === s.phone) return;
    const age = Date.now() - Number(msg.messageTimestamp || 0) * 1000;
    if (age > 86400000 || age < -300000) return;
    const senderPhone = prettyPhone(msg.key.participantAlt || msg.key.participant || senderJid);
    if ((s.statusBlock || []).map(String).includes(senderPhone)) return;

    s.events ||= {}; s.events.status = (s.events.status || 0) + 1;
    s.stats ||= {}; s.stats.statusSeen = (s.stats.statusSeen || 0) + 1; s.lastStatusAt = Date.now();
    rememberName(rt, senderJid, msg.pushName);

    const node = mediaNode(inner);
    const kindOn = {
      image: f(s, 'status_react_image', true), video: f(s, 'status_react_video', true),
      audio: f(s, 'status_react_audio', true), text: f(s, 'status_react_text', true),
    };
    const reactForThis = node ? kindOn[node.kind] !== false : kindOn.text !== false;

    // حفظ نسخة للاستعادة عند الحذف
    const needCache = f(s, 'statusdelete_enabled', true) && (node ? f(s, 'statusdelete_media', true) || f(s, 'statusdelete_text', true) : f(s, 'statusdelete_text', true));
    /* ★★★ v8.2 — الحفظ المضاد للحذف يبدأ في الخلفية ولا يؤخّر المشاهدة والتفاعل.
       سابقاً كان await هنا ينزّل الصورة/الفيديو كاملاً قبل التفاعل، فتأخرت
       المشاهدة ثوانٍ طويلة وفشلت الحالات الكبيرة. */
    if (needCache) {
      this.cacheMessage(rt, msg, { withMedia: !!node && f(s, 'statusdelete_media', true) }).catch(() => null);
    }

    /* ═══════════ ★★★ v8.2 — التفاعل الفوري الموحّد (أقل من ثانية) ★★★ ═══════════
       ما كان معطّلاً:
         • خنق زمني 800ms بين كل حالة (rt.lastReact) كان يُسقط تفاعل الحالات المتتالية.
         • انتظار ٢.٥ ثانية قبل إعادة محاولة إيصال المشاهدة.
         • كل مسار (التفعيل الحقيقي / يدوي / عادي) كان يُنفَّذ منفصلاً فيتكرر الإرسال.
       الآن: قرار واحد → مشاهدة + إيموجي في استدعاء واحد بلا أي فواصل زمنية. */
    const statusSystemOn = statusSystemEnabled(s);
    const ghostMode = f(s, 'privacy_ghost_mode', false);
    const manualAuto = !!f(s, 'status_manual_auto_react', false);
    const realMode = realInteractionEnabled(s);

    rt.autoReactedIds ||= new Set();
    const alreadyDone = msg?.key?.id ? rt.autoReactedIds.has(msg.key.id) : false;

    const wantView = statusSystemOn && !ghostMode &&
      (f(s, 'status_auto_view', true) || manualAuto || realMode);
    const wantReact = statusSystemOn && !ghostMode && reactForThis && !alreadyDone &&
      (f(s, 'status_auto_react', true) || manualAuto || realMode);

    /* النص المخصص له الأولوية المطلقة، ثم القلب (أخضر عند مطابقة الرقم)، ثم الإيموجي */
    const customText = String(s.statusReactionText || '').trim();
    const emojiList = parseEmojiList(s.emoji, ['❤️']);
    let reactText = '';
    let heartColor = null;
    if (wantReact) {
      if (s.statusReactionMode === 'text' && customText) {
        reactText = customText;
      } else {
        const heart = resolveHeartEmoji(msg.key.participant || senderJid, emojiList, s);
        heartColor = heart;
        const list = heart.emojis?.length ? heart.emojis : emojiList;
        const mode = s.statusReactionMode || s.emojiMode || 'joined';
        if (list.length > 1) reactText = list.join('') || '❤️';   // عدة إيموجيات ⇒ تُرسل مجمّعة
        else if (mode === 'rotate') reactText = list[Math.floor(Math.random() * list.length)] || list[0] || '❤️';
        else reactText = list[0] || '❤️';
      }
    }

    if (wantView || reactText) {
      const altJid = msg.key.participantAlt || msg.key.remoteJidAlt || senderJid;
      const res = await fastStatusInteract(rt.sock, msg, { emoji: reactText, view: wantView, altJid })
        .catch((e) => ({ viewed: false, reacted: false, error: e?.message || String(e), ms: 0 }));
      s.stats ||= {};
      if (res.viewed) { s.stats.statusViewed = (s.stats.statusViewed || 0) + 1; s.lastStatusViewedAt = Date.now(); }
      if (reactText) {
        if (res.reacted) {
          s.stats.reacts = (s.stats.reacts || 0) + 1;
          s.stats.autoReacts = (s.stats.autoReacts || 0) + 1;
          try { db.get().stats.statusReacts = (db.get().stats.statusReacts || 0) + 1; } catch { /* معزول */ }
          if (heartColor?.color === 'green') s.stats.heartGreen = (s.stats.heartGreen || 0) + 1;
          rt.autoReactedIds.add(msg.key.id);
          if (rt.autoReactedIds.size > 600) rt.autoReactedIds = new Set([...rt.autoReactedIds].slice(-300));
          /* ★ v8.4: تتبّع دائم — النجاح يُسجّل في قاعدة البيانات فلا يُكرّر التفاعل
             على نفس الحالة أبداً حتى بعد إعادة التشغيل (يستخدمه .التفاعل-لكل-الحالات) */
          s.reactedStatusIds = Array.isArray(s.reactedStatusIds) ? s.reactedStatusIds : [];
          if (!s.reactedStatusIds.includes(msg.key.id)) s.reactedStatusIds.push(msg.key.id);
          if (s.reactedStatusIds.length > 2000) s.reactedStatusIds = s.reactedStatusIds.slice(-1200);
        } else {
          s.stats.reactErrors = (s.stats.reactErrors || 0) + 1;
          logger.warn('status-fast', `فشل تفاعل ${msg.key.id}: ${res.error || 'بلا تفاصيل'}`);
        }
        s.heartLast = {
          phone: senderPhone, color: heartColor?.color || 'red', matched: !!heartColor?.matched,
          by: realMode ? 'real' : 'auto', text: reactText, ok: !!res.reacted, at: Date.now(),
        };
      }
      logger.info('status-fast', `⚡ حالة ${senderPhone || '؟'} — مشاهدة:${res.viewed ? '✅' : '⛔'} تفاعل:${res.reacted ? `✅ ${reactText}` : '⛔'} (${res.ms}ms)`);
      rt.lastReact = Date.now();
    }

    const realHandled = true; /* مسار واحد فقط — لا تكرار ولا إرسال مزدوج */

    if (f(s, 'status_save_copy', false) && node) {
      const cached = rt.msgCache.get(msg.key.id)?.media;
      const buf = cached || await downloadBuffer(rt, msg, MEDIA_LIMIT).catch(() => null);
      if (buf) {
        const info = await senderInfo(rt, msg, { pushName: msg.pushName });
        await sendToSelf(rt, mediaPayload(node.kind, buf, node.node, `📥 نسخة من حالة ${info.name} (+${info.phone || '؟'})`));
      }
    }
    if (statusSystemEnabled(s) && s.statusReactionMode !== 'text' && f(s, 'status_auto_reply', false) && s.replyText) {
      const delay = f(s, 'status_delay_reply', false) ? 3000 : 0;
      const send = async () => {
        try {
          const target = (await realPhone(rt, msg)) || senderJid;
          await rt.sock.sendMessage(target.includes('@') ? target : `${target}@s.whatsapp.net`, { text: s.replyText }, { quoted: msg });
          s.stats.replies = (s.stats.replies || 0) + 1; db.get().stats.statusReplies++;
        } catch { s.stats.replyErrors = (s.stats.replyErrors || 0) + 1; }
      };
      if (delay) setTimeout(() => { send(); }, delay); else await send();
    }
    db.save(3000);
  }

  /** تقرير حالة محذوفة: الوسائط + الرقم الفعلي + الاسم المسجّل */
  async reportStatusDeleted(rt, old, { participant } = {}) {
    const s = rt.rec;
    const target = s.statusDeleteTarget && s.statusDeleteTarget !== 'self' ? s.statusDeleteTarget : (s.jid || `${s.phone}@s.whatsapp.net`);
    const fakeMsg = { key: { remoteJid: 'status@broadcast', participant: participant || old.participant, id: 'x' }, pushName: old.pushName };
    const info = await senderInfo(rt, fakeMsg, { pushName: old.pushName });
    const when = new Date(old.at || Date.now()).toLocaleString('ar-EG');
    const extra = [
      old.text ? `📝 النص: ${String(old.text).slice(0, 400)}` : '',
      old.kind && old.kind !== 'text' ? `🎞️ النوع: ${labelKind(old.kind)}` : '',
    ];
    const head = headerBlock({ icon: '🗑️', title: 'حذف حالة (ستوري)', info: { ...info, when, chatLabel: 'حالة' }, extra });
    if (old.media && f(s, 'statusdelete_media', true)) {
      const payload = mediaPayload(old.kind === 'audio' ? 'audio' : old.kind, old.media, old.node, head);
      const ok = await rt.sock.sendMessage(target, payload).then(() => true).catch(() => false);
      if (!ok) await this.safeSend(rt, target, head);
    } else {
      await this.safeSend(rt, target, head);
    }
    /* 🔕 v10.4 — إشعارات حذف الحالات إلى بوت تليجرام **معطّلة نهائياً**:
       لا تُرسل أي رسالة لتليجرام عند حذف أي شخص حالته. تُعاد فقط إذا ضُبط
       STATUS_DELETE_TG_NOTIFY=1 صراحةً في متغيرات البيئة. حذف الرسائل
       الخاصة/العادية (antidelete) يبقى يعمل كما هو بلا أي تأثير. */
    if (process.env.STATUS_DELETE_TG_NOTIFY === '1' && f(s, 'statusdelete_notify_telegram', false)) this.notifyOwner(rt, head);
    db.log({ type: 'status-deleted', sid: rt.id, phone: info.phone });
  }

  async deliverArchive(rt, kind, chat, payload) {
    try {
      const target = destinationJid(rt, kind, chat);
      const sent = await rt.sock.sendMessage(target, payload);
      if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
      return true;
    } catch (e) {
      logger.warn('archive', e.message);
      await sendToSelf(rt, { text: `⚠️ تعذر إرسال النسخة للوجهة المضبوطة: ${String(e.message).slice(0, 180)}. افتح .الاعدادات للتحقق من الوجهة.` });
      return false;
    }
  }

  /* ═══════════════ مضاد الحذف + كشف العرض ═══════════════ */
  async handleAnti(rt, msg) {
    const s = rt.rec;
    const inner = unwrap(msg.message);
    const chat = msg.key.remoteJid || '';

    /* إشعار الحذف؛ غلاف protocol قد يكون fromMe حتى حين تكون الرسالة المحذوفة واردة. */
    const protocol = inner.protocolMessage;
    if (isRevoke(protocol)) {
      const deletedKey = protocol.key || {};
      const kid = deletedKey.id;
      let old = this.findCachedMessage(rt, deletedKey);
      const originalChat = deletedKey.remoteJid || chat;
      // بعض إصدارات Baileys ترسل remoteJid بصيغة PN في الرسالة الأصلية
      // وبصيغة LID في REVOKE؛ نستخدم id الفريد ولا نسقط المحتوى بسبب اختلاف الصيغة.
      const isGroup = originalChat.endsWith('@g.us');
      const watched = isGroup ? f(s, 'antidelete_groups', true) : f(s, 'antidelete_private', true);
      if (f(s, 'antidelete_messages', false) && watched) {
        if (old?.mediaPromise) await old.mediaPromise.catch(() => {});
        const who = old?.participant || deletedKey.participantAlt || deletedKey.participant || msg.key.participantAlt || msg.key.participant || originalChat;
        const info = await senderInfo(rt, { key: { remoteJid: originalChat, participant: who, participantAlt: deletedKey.participantAlt || msg.key.participantAlt }, pushName: old?.pushName });
        // الوجهة من نفس لوحة إعدادات الرقم، مع توافق الإعداد القديم.
        if (old) {
          const when = new Date(old.at || Date.now()).toLocaleString('ar-EG');
          const extra = [
            f(s, 'antidelete_include_sender_info', true) ? '' : '',
            old.text ? `📝 النص: ${String(old.text).slice(0, 500)}` : '',
            old.kind && old.kind !== 'text' ? `🎞️ النوع: ${labelKind(old.kind)}` : '',
            isGroup ? `👥 المجموعة: ${originalChat}` : '',
          ];
          const head = headerBlock({ icon: '🛡️', title: 'رسالة محذوفة', info: { ...info, when, chatLabel: isGroup ? 'مجموعة' : 'محادثة خاصة' }, extra });
          if (old.media && f(s, 'antidelete_include_media', true)) {
            const payload = mediaPayload(old.kind, old.media, old.node, head);
            const sent = await this.deliverArchive(rt, 'anti', originalChat, payload);
            if (!sent) await this.deliverArchive(rt, 'anti', originalChat, { text: head });
          } else {
            await this.deliverArchive(rt, 'anti', originalChat, { text: head });
          }
          if (f(s, 'antidelete_notify_tg', false)) this.notifyOwner(rt, head);
          db.get().stats.antiDeleted = (db.get().stats.antiDeleted || 0) + 1;
        } else {
          const notice = `🛡️ *رسالة محذوفة*\n│ من: ${info.name} (+${info.phone || 'غير متاح'})\n│ (حُذفت قبل حفظها في الكاش)`;
          await this.deliverArchive(rt, 'anti', originalChat, { text: notice });
        }
      }
      return true;
    }

    // لا تحفظ رسائل الرقم نفسه في كاش الوارد ولا تعالجها ككشف عرض لمرة واحدة.
    if (msg.key.fromMe) return false;

    await this.cacheMessage(rt, msg, { withMedia: f(s, 'antidelete_messages', false) && f(s, 'antidelete_include_media', true) });

    /* كشف العرض لمرة واحدة */
    if (f(s, 'viewonce_reveal', false) && !(s.autoSavePrivate && /@(?:s\.whatsapp\.net|lid|hosted\.lid)$/.test(chat))) {
      const raw = msg.message || {};
      const vo = raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension;
      const directOnce = !!mediaNode(inner)?.node?.viewOnce;
      if ((vo || directOnce) && !alreadyDeliveredOnce(rt, msg)) {
        const voyInner = vo ? unwrap(vo.message || {}) : inner;
        const node = mediaNode(voyInner);
        if (!node || (node.kind === 'audio' ? f(s, 'viewonce_audio', true) : true)) {
          const info = await senderInfo(rt, msg, { pushName: msg.pushName });
          const when = new Date().toLocaleString('ar-EG');
          const extra = [node ? `🎞️ النوع: ${labelKind(node.kind)}` : '', textOf(voyInner) ? `📝 النص: ${textOf(voyInner).slice(0, 400)}` : ''];
          const head = headerBlock({ icon: '🔎', title: 'كشف العرض لمرة واحدة', info: { ...info, when, chatLabel: chat.endsWith('@g.us') ? 'مجموعة' : 'محادثة خاصة' }, extra });
          let mediaBuf = null;
          if (node && f(s, 'viewonce_media', true)) mediaBuf = await downloadBuffer(rt, msg, MEDIA_LIMIT);
          if (mediaBuf) {
            const delivered = await this.deliverArchive(rt, 'view', chat, mediaPayload(node.kind === 'audio' ? 'audio' : node.kind, mediaBuf, node.node, head));
            if (!delivered) await sendToSelf(rt, { text: '⚠️ تعذر إرسال وسيط العرض لمرة واحدة. لم تُرسل نسخة ناجحة.' });
          } else if (f(s, 'viewonce_notify', true)) {
            await this.deliverArchive(rt, 'view', chat, { text: head + '\n⚠️ لم يتوفر الوسيط؛ هذه معلومات الرسالة فقط.' });
          }
          markDeliveredOnce(rt, msg);
          db.get().stats.viewOnce = (db.get().stats.viewOnce || 0) + 1;
          db.save(1500);
        }
      }
    }
    return false;
  }

  /* ═══════════════ معالج الرسائل والأوامر ═══════════════ */
  async handleMessage(rt, msg) {
    if (msg.key.remoteJid === 'status@broadcast') return this.handleStatus(rt, msg);

    // النشر التلقائي (قنوات الواتساب ← قناتي / الرد الآلي) يعمل أولاً وبمعزل عن
    // الحماية والأوامر: سابقاً كان يُستدعى بعد enforceGuards، وأي إعداد حماية
    // (وضع الهدوء/الحماية) كان يقطع الطريق فيفشل نسخ المنشورات بصمت.
    try { await onWaMessage(rt, msg, unwrap(msg.message)); } catch { /* معزول */ }

    // 💚 تفاعل بإيموجيات المستخدم على منشورات قناته (تُضاف من بوت التليجرام)
    if (String(msg.key?.remoteJid || '').endsWith('@newsletter')) {
      /* خزّن معرّف المنشور كخطة احتياطية عند فشل طلب message_updates من السيرفر */
      try { rememberChannelPost(rt, msg); } catch { /* معزول */ }
      try { await handleChannelPostReaction(rt, msg); } catch { /* معزول */ }
    }

    if (!rt.outgoing?.has(msg.key.id) && !db.get().users[rt.rec.owner]?.banned) {
      try { await autoSavePrivate(rt, msg); } catch (e) { logger.warn('auto-save', e.message); }
    }
    // 🔎 وسائط العرض لمرة واحدة (أمر .تفعيل_الوسائط): قبل بقية المعالجات حتى لا يمنعها أي حماية
    try { await handleMediaOnce(this, rt, msg); } catch (e) { logger.warn('media-once', e.message); }
    if (await this.handleAnti(rt, msg)) return;
    if (msg.pushName) rememberName(rt, msg.key.participant || msg.key.remoteJid, msg.pushName);

    if (db.get().users[rt.rec.owner]?.banned) return;
    if (rt.outgoing?.has(msg.key.id)) return;
    if (await handleStatusSettingsFlow(rt, msg)) return;
    /* 🆘 قائمة الدعم + 📖 الإذاعة القرآنية + 📨 مراسلة المطور — تدفقات تفاعلية */
    if (await handleSupportFlow(rt, msg)) return;
    if (await handleBroadcastFlow(rt, msg)) return;
    if (await handleDevRelayMenu(rt, msg)) return;
    if (await handleDevRelay(rt, msg)) return;
    if (await handleSettingsFlow(rt, msg)) return;
    if (await handleReferenceFlow(rt, msg)) return;
    if (await handleOwnerFlow(rt, msg, this)) return;
    trackReadDelete(rt, msg);
    try { if (await transformOwnLink(rt, msg)) return; }
    catch (e) { logger.warn('owner-link', e.message); }

    // 🛡️ الحماية الذكية (حماية الخاص/الروابط/الوسائط/التفاعل الآلي/القراءة/الفلتر) — تُقرأ من الإعدادات لحظياً
    const innerNow = unwrap(msg.message);
    if (await enforceGuards(this, rt, msg, innerNow)) return;

    /* 🛡️ أوامر حماية المجموعات (1020 أمراً) — تُقرأ من rec.features لحظياً */
    try { if (await handleGuardRules(this, rt, msg, innerNow)) return; } catch (e) { logger.warn('guard-rules', e.message); }

    /* 🛡️ قائمة .حماية التفاعلية (تعمل في أي وقت — بلا انتهاء صلاحية) */
    try { if (await handleGuardMenu(rt, msg)) return; } catch (e) { logger.warn('guard-menu', e.message); }

    /* ⚡ قائمة .فارس: تنفيذ فعلي + تشغيل/إيقاف لكل أمر (بلا انتهاء صلاحية) */
    try {
      if (await handleFaris(rt, msg, async (def, m) => { if (!ownMessage(rt, m)) return; await this.execCommand(rt, m, def, []); })) return;
    } catch (e) { logger.warn('faris-menu', e.message); }

    /* ★ v10: قوائم الأوامر التفاعلية الجديدة + تدفّق الحفظ بالحجم الحقيقي */
    try {
      const v10 = await handleMenuV10(rt, msg, async (def, m) => { if (!ownMessage(rt, m)) return; await this.execCommand(rt, m, def, []); });
      if (v10) return;
    } catch (e) { logger.warn('menu-v10', e.message); }
    try { if (await handleSaveFlow(rt, msg)) return; } catch (e) { logger.warn('save-flow', e.message); }

    const picked = await handleMenuResponse(rt, msg, async (def, m) => { if (!ownMessage(rt, m)) return; await this.execCommand(rt, m, def, []); });
    if (picked) return;

    // ⬇️ رد على قائمة الجودة (رقم أو زر) — يُلتقط قبل أي أمر آخر
    try { if (await dlPickResponse(rt, msg)) return; } catch (e) { logger.warn('dl-picker', e.message); }

    await this.maybeAutoReply(rt, msg);

    const s = rt.rec;
    this.countMessage(rt, msg);
    if (db.get().users[s.owner]?.banned) return;
    /* 🆘 أمر .الدعم متاح لأي شخص يراسل الرقم المربوط في الخاص (قبل بوابة الوضع الخاص) */
    const preChat = String(msg.key.remoteJid || '');
    if (!preChat.endsWith('@g.us') && !preChat.endsWith('@newsletter')) {
      const pre = parseCommand(textOf(unwrap(msg.message)), s.prefix || config.prefix || '.');
      if (pre && ['الدعم', 'دعم', 'support'].includes(pre.name)) {
        return openSupportMenu(rt, preChat);
      }
    }
    const publicMode = (s.mode || 'private') === 'public';
    const fromMe = !!msg.key.fromMe && !rt.outgoing?.has(msg.key.id);
    // الوضع الخاص: فقط المالك (الرسائل الصادرة من الرقم) — الوضع العام: أي شخص
    if (!fromMe && !publicMode) return;
    if (rt.outgoing?.has(msg.key.id)) return;

    s.events ||= {}; s.events.messages = (s.events.messages || 0) + 1;
    if (msg.key.remoteJid?.endsWith('@g.us')) s.events.groups = (s.events.groups || 0) + 1;

    const inner = unwrap(msg.message);
    const text = textOf(inner);

    // 🎬 رابط فيديو مُرسل كهذا (بلا أمر) ⇒ قائمة جودة تفاعلية
    try { if (await dlAutoOffer(rt, msg)) return; } catch (e) { logger.warn('dl-picker', e.message); }

    const parsed = parseCommand(text, s.prefix || config.prefix || '.');
    if (!parsed) return;
    const { name, args } = parsed;
    /* ★ v4.7: كل أمر صادر من المالك يُحفظ على القرص — إن انقطع السيرفر قبل
       نفاذه يُستأنف تلقائياً ويُرسل ردّه بعد الرجوع. */
    if (fromMe) {
      try { jobs.queueCommand(rt.id, { id: msg.key.id, chat: msg.key.remoteJid, text, name, args: Array.isArray(args) ? args : [] }); } catch { /* معزول */ }
    }
    if (s.paused && !['تشغيل', 'resume', 'الاوامر', 'أوامر', 'قائمه', 'قائمة', 'الغاء', 'صلاحية', 'خاص'].includes(name)) return;

    // حجب حسب القسم (نفس مفتاح الخيار في الموقع)
    const { get: lookup, resolve } = await import('./wa_commands_index.js');
    const def = resolve(name) || lookup(name);
    if (!def) return;
    if (f(s, 'groups_admin_only', false) && msg.key.remoteJid?.endsWith('@g.us') && !fromMe) {
      const ok = await this.isGroupAdmin(rt, msg).catch(() => false);
      if (!ok) return;
    }
    if (def.name !== 'صلاحية' && (s.disabledCmds || []).includes(def.name)) {
      return this.safeSend(rt, msg.key.remoteJid, '⛔ هذا الأمر موقوف من موقع الإعدادات');
    }
    // ★ إيقاف عالمي من لوحة المطور — يُطبَّق على كل الجلسات لحظة التنفيذ
    if (def.name !== 'صلاحية' && (db.get().dev?.globalDisabledCmds || []).includes(def.name)) {
      return this.safeSend(rt, msg.key.remoteJid, '⛔ هذا الأمر موقوف من لوحة المطور');
    }
    await this.execCommand(rt, msg, def, args);
    if (fromMe) { try { jobs.setCommandState(rt.id, msg.key.id, 'done'); } catch { /* معزول */ } }
  }

  /** ★ عدّاد الرسائل لكل مُرسل ولكل مجموعة — يغذّي أمر .ايدي (رسائلي/رسائل المجموعة/رتبتي) */
  countMessage(rt, msg) {
    const s = rt?.rec;
    if (!s || !msg?.key?.id) return;
    const chat = String(msg.key.remoteJid || '');
    if (!chat || chat === 'status@broadcast' || chat.endsWith('@newsletter')) return;
    s.counts ||= { total: 0, users: {}, groups: {}, dm: {} };
    s.counts.users ||= {}; s.counts.groups ||= {}; s.counts.dm ||= {};
    const who = String(msg.key.participant || chat);
    s.counts.total = (s.counts.total || 0) + 1;
    if (who) s.counts.users[who] = (s.counts.users[who] || 0) + 1;
    if (chat.endsWith('@g.us')) s.counts.groups[chat] = (s.counts.groups[chat] || 0) + 1;
    /* 💬 عدّاد المحادثات الخاصة (وارد/صادر) — يغذّي أمر .جلب_معلوماته ونسبة الحب */
    if (!chat.endsWith('@g.us') && chat !== 'status@broadcast') {
      const d = s.counts.dm[chat] || { in: 0, out: 0, firstAt: Date.now(), lastAt: 0 };
      if (msg.key.fromMe) d.out = (Number(d.out) || 0) + 1;
      else d.in = (Number(d.in) || 0) + 1;
      if (!d.firstAt) d.firstAt = Date.now();
      d.lastAt = Date.now();
      s.counts.dm[chat] = d;
    }
  }

  /** الرد الآلي (عدم الإزعاج) — نص أو ذكاء، مع فترة كتم مخصّصة */
  async maybeAutoReply(rt, msg) {
    const s = rt.rec;
    if (msg.key.fromMe) return;
    const chat = msg.key.remoteJid;
    if (!chat || chat.endsWith('@g.us') || chat === 'status@broadcast' || chat.endsWith('@newsletter')) return;
    const enabled = f(s, 'dnd_enabled', false) || (s.autoReplies || []).length > 0;
    if (!enabled) return;
    const inner = unwrap(msg.message);
    const text = String(textOf(inner) || '').trim();
    const rules = (s.autoReplies || []).map((r) => (typeof r === 'string' ? { trigger: '*', reply: r } : r));
    const hit = rules.find((r) => r.trigger && r.trigger !== '*' && text && text.toLowerCase().includes(String(r.trigger).toLowerCase()));
    const cooldown = Math.max(1, Number(dndCooldown(s)) || 60) * 60000;
    rt.dndLast ||= {};
    const last = rt.dndLast[chat] || 0;
    const within = Date.now() - last < cooldown;

    if (hit) {
      rt.dndLast[chat] = Date.now();
      await this.safeSend(rt, chat, hit.reply, msg);
      return;
    }
    if (!f(s, 'dnd_enabled', false) || within) return;

    let reply = s.dndText || rules[0]?.reply || '🔕 صاحب هذا الرقم غير متاح حالياً — تم استلام رسالتك وسيتواصل معك قريباً.';
    if (f(s, 'dnd_ai_mode', false) && f(s, 'ai_enabled', true)) {
      const r = await aiChat([
        { role: 'user', content: `رسالة وصلت لصاحب الرقم: «${text || 'مرحباً'}»\nاكتب رداً آلياً مهذباً قصيراً بالعربية (سطرين) يخبر المرسل أن صاحب الرقم غير متاح حالياً وسيتواصل معه.` },
      ], { phone: s.phone, maxTokens: 250 }).catch(() => ({ ok: false }));
      if (r.ok && r.text) reply = r.text;
    }
    rt.dndLast[chat] = Date.now();
    await this.safeSend(rt, chat, reply, msg);
  }

  async isGroupAdmin(rt, msg) {
    const r = await senderAdminStatus(rt.sock, msg, msg.key.remoteJid, { transport: () => this.transport() });
    return r.admin;
  }

  /** تنفيذ أمر واتساب */
  async execCommand(rt, msg, def, preArgs = []) {
    const s = rt.rec;
    const inner = unwrap(msg.message);
    const text = textOf(inner);
    const p = s.prefix || config.prefix || '.';
    let args = preArgs;
    if (!args.length && text) {
      const parsed = parseCommand(text, p);
      if (parsed && (parsed.name === def.name || (await import('./wa_commands_registry.js')).resolve(parsed.name) === def)) args = parsed.args;
    }
    const owner = ownMessage(rt, msg);
    if (db.get().users[s.owner]?.banned || rt.outgoing?.has(msg.key.id)) return;
    if (def.developer && !db.isDev(String(s.owner))) return this.safeSend(rt, msg.key.remoteJid, '🛡️ هذا الأمر لمطور البوت فقط');
    const access = s.commandAccess?.[def.name];
    // صلاحية لا تُحجب عن المالك كي لا يغلق لوحة التحكم على نفسه.
    if (def.name !== 'صلاحية' && ((s.disabledCmds || []).includes(def.name) || access === 'blocked')) return this.safeSend(rt, msg.key.remoteJid, '⛔ هذا الأمر موقوف من الإعدادات');
    if (!owner && (def.owner || access === 'owner' || (s.mode || 'private') !== 'public')) return this.safeSend(rt, msg.key.remoteJid, '👑 هذا الأمر لمالك الرقم فقط');
    if (s.paused && !['تشغيل', 'resume', 'الاوامر', 'قائمه', 'صلاحية', 'خاص', 'الغاء'].includes(def.name)) return this.safeSend(rt, msg.key.remoteJid, '⏸️ الأوامر موقوفة مؤقتاً');
    if (Date.now() - (rt.lastCmd || 0) < 350) return;
    rt.lastCmd = Date.now();
    const chat = msg.key.remoteJid, isGroup = !!chat?.endsWith('@g.us');
    const safeReply = async (t) => this.safeSend(rt, chat, t, msg);
    if (def.group && !isGroup) return safeReply('هذا الأمر للمجموعات فقط');
    if (def.admin && isGroup) {
      const st = await botAdminStatus(rt.sock, s, chat, { transport: () => this.transport() });
      if (st.error) {
        logger.warn('admin', `groupMetadata failed ${chat}: ${st.error}`);
        return safeReply(`تعذر قراءة بيانات المجموعة؛ حاول لاحقاً\n❌ ${String(st.error).slice(0, 140)}`);
      }
      if (st.known && !st.admin) return safeReply(adminDenyText(st, rt.sock));
      if (!st.known) {
        /* تعذّر التعرف على الهوية داخل قائمة المشاركين (LID) — لا نمنع الأمر بناءً على شكّ،
           بل نُنبّه مرة واحدة لكل مجموعة. إن لم يكن مشرفاً فعلاً سيرفض واتساب العملية برسالته الحقيقية. */
        rt.adminUnknown ||= new Set();
        if (!rt.adminUnknown.has(chat)) {
          rt.adminUnknown.add(chat);
          logger.warn('admin', `bot identity unmatched in ${chat} (${st.participants.length} participants) — allowing`);
          safeReply('ℹ️ تعذّر التحقق من صلاحية الإشراف تلقائياً (معرّفات المجموعة بصيغة LID). نُفِّذ الأمر — وإن ظهر خطأ صلاحيات فاجعل الرقم مشرفاً وأعد المحاولة.').catch(() => {});
        }
      }
    }
    const info = inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo || inner.videoMessage?.contextInfo;
    const quoted = info?.quotedMessage ? {
      key: { remoteJid: chat, id: info.stanzaId, participant: info.participant, fromMe: prettyPhone(info.participant) === s.phone },
      message: info.quotedMessage, sender: info.participant,
    } : null;
    const c = {
      sock: rt.sock, session: s, manager: this, message: msg, quoted, chat,
      sender: s.jid || `${s.phone}@s.whatsapp.net`, isGroup,
      pushName: msg.pushName || '', text: args.join(' '), args, prefix: p,
      reply: safeReply,
      edit: async (m, t) => { if (m?.key) await rt.sock.sendMessage(chat, { text: t, edit: m.key }); },
      sendToSelf: (payload) => sendToSelf(rt, payload),
      features: (key, def2) => f(s, key, def2),
    };
    s.stats ||= {}; s.stats.cmds = (s.stats.cmds || 0) + 1;
    s.usage ||= {}; s.usage[def.name] = (s.usage[def.name] || 0) + 1;
    db.get().stats.commands = (db.get().stats.commands || 0) + 1;
    try { await def.run(c); }
    catch (e) {
      logger.error('cmd', `${def.name}: ${e?.message || e}`);
      await safeReply(`⚠️ فشل الأمر *${def.name}*:\n${String(e?.message || e).slice(0, 300)}`);
    }
    db.save();
  }

  async safeSend(rt, jid, text, quoted) {
    if (!text || rt.stopped || rt.rec.quiet) return null;
    try {
      const target = String(jid || '').includes('@') ? jid : `${jid}@s.whatsapp.net`;
      const sent = await rt.sock.sendMessage(target, { text: String(text).slice(0, 12000) }, quoted ? { quoted } : {});
      if (sent?.key?.id) rt.outgoing?.add(sent.key.id);
      return sent;
    } catch (e) { logger.warn('send', e.message); return null; }
  }

  notifyOwner(rt, text) {
    const d = db.get();
    const ids = [...new Set([...(config.devIds || []), ...(d.admins || [])])].filter(Boolean);
    const api = global.__linkerManager?.botApi?.api;
    if (!api) return;
    for (const id of ids) api.sendMessage(id, String(text).slice(0, 4000)).catch(() => {});
  }

  /** ★ إرسال رسالة تلقائية لصاحب الرقم في بوت التليجرام */
  notifyUser(rec, text) {
    const api = global.__linkerManager?.botApi?.api;
    if (!api || !rec?.owner) return;
    api.sendMessage(String(rec.owner), String(text).slice(0, 4000), { parse_mode: 'Markdown' }).catch(() => {});
  }

  async groupUpdate(rt, ev) {
    if (rt.stopped) return;
    const s = rt.rec;
    const ids = (ev.participants || []).map((x) => (typeof x === 'string' ? x : x.id)).filter(Boolean);
    if (!ids.length) return;
    if (ev.action === 'add' && f(s, 'groups_welcome', false)) {
      await rt.sock.sendMessage(ev.id, {
        text: (s.welcomeText || 'أهلاً @user 🌿').replace('@user', `@${prettyPhone(ids[0])}`),
        mentions: ids,
      }).catch(() => {});
    }
    if (ev.action === 'remove' && f(s, 'groups_goodbye', false)) {
      await rt.sock.sendMessage(ev.id, {
        text: (s.goodbyeText || 'وداعاً @user 👋').replace('@user', `@${prettyPhone(ids[0])}`),
        mentions: ids,
      }).catch(() => {});
    }
  }
}

function labelKind(kind) {
  return { image: 'صورة', video: 'فيديو', audio: 'صوت', sticker: 'ملصق', document: 'ملف', text: 'نص' }[kind] || kind;
}

/** تتبّع أسماء المرسلين من كل الأحداث (يساعد في تقارير الحذف) */
function ctxNote(rt, msg) {
  if (msg.pushName) rememberName(rt, msg.key.participant || msg.key.remoteJid, msg.pushName);
}

export default SessionManager;
