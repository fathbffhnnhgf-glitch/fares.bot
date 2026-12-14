// media-cache.js — كاش رسائل الوسائط + فهرسة مفاتيح الوسيط — v10.3
// ─────────────────────────────────────────────────────────────────────────────
// ★ لماذا؟
//   عند الردّ على رسالة، النسخة داخل contextInfo.quotedMessage تكون «منزوعة»
//   من directPath/url (وربما من mediaKey/fileSha256)، فيفشل التنزيل.
//   الحل: نحتفظ بالأصل كما وصل (بمفاتيحه) + نفهرسه بعدة طرق.
//
// ★ v10.3 — إصلاح سبب «0 عرض لمرة واحدة في الكاش» رغم وصول الرسالة:
//   1) بصمة v10.2 كانت `${key}|${sha}` نصاً واحداً ⇒ إذا حمل الاقتباس mediaKey
//      فقط (بلا fileSha256) لم تُطابَق أبداً مع الأصل الذي يحمل الاثنين.
//      الآن كل مفتاح (mediaKey / fileSha256 / hex) له فهرس مستقل byToken.
//   2) مطابقة احتياطية داخل نفس المحادثة عندما لا يوجد سوى مرشّح واحد فقط
//      (سواء كان «عرض لمرة واحدة» أو وسيطاً واحداً) — وهذا يحل حالة المستخدم
//      التي أظهرت «1 رسالة وسائط» بلا أي مفاتيح مطابقة.
//   3) احتفاظ 12 ساعة + الحفظ على القرص + دوال تشخيص.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { unwrap, mediaNode } from './wa_media.js';
import logger from './utils_logger.js';

const TTL = Math.max(30, Number(process.env.MEDIA_CACHE_TTL_MIN || 720)) * 60000;
const MAX = Math.max(100, Number(process.env.MEDIA_CACHE_MAX || 1500));
const DIR = config?.dataDir ? path.resolve(config.dataDir) : path.resolve(ROOT, process.env.DATA_DIR || 'data');
const DISK = path.join(DIR, 'media-cache.json');

/** id → {at,chat,viewOnce,kind,tokens[],msg} */
const store = new Map();
/** token → id  (token = بصمة مفتاح واحد فقط: base64 أو hex) */
const byToken = new Map();
let saveTimer = null;
let loaded = false;

const isViewOnceWrapper = (m) => !!(m?.viewOnceMessage || m?.viewOnceMessageV2 || m?.viewOnceMessageV2Extension);

const asB64 = (v) => {
  if (!v) return '';
  try { return Buffer.isBuffer(v) ? v.toString('base64') : Buffer.from(v).toString('base64'); } catch { return ''; }
};
const asHex = (v) => {
  if (!v) return '';
  try { return Buffer.isBuffer(v) ? v.toString('hex') : Buffer.from(v).toString('hex'); } catch { return ''; }
};

/** كل بصمات مفتاح في عقدة وسيط — كل واحدة فهرس مستقل */
function tokensOf(node) {
  const out = new Set();
  const add = (v) => { const s = String(v || '').trim(); if (s && s.length >= 16) out.add(s); };
  for (const f of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    add(asB64(node?.[f]));
    add(asHex(node?.[f]));
  }
  return [...out];
}

/** يجمع contextInfo من داخل الأغلفة وبأي عمق معقول */
export function contextInfoOf(message = {}) {
  const deep = (x) => x?.extendedTextMessage?.contextInfo
    || x?.imageMessage?.contextInfo
    || x?.videoMessage?.contextInfo
    || x?.audioMessage?.contextInfo
    || x?.documentMessage?.contextInfo
    || x?.stickerMessage?.contextInfo
    || x?.ptvMessage?.contextInfo
    || null;
  let cur = message || {};
  for (let i = 0; i < 4; i++) {
    const hit = deep(cur);
    if (hit) return hit;
    const next = unwrap(cur);
    if (!next || next === cur) break;
    cur = next;
  }
  return null;
}

/** كل المعرّفات المحتملة لرسالة/اقتباس */
function idsOf(msg) {
  const ids = new Set();
  const add = (v) => { const s = String(v || '').trim(); if (s) ids.add(s); };
  add(msg?.key?.id);
  const ci = contextInfoOf(msg?.message || {});
  add(ci?.stanzaId);
  add(msg?.stanzaId);
  return [...ids];
}

function indexTokens(id, tokens) {
  for (const t of tokens) byToken.set(t, id);
}
function unindexTokens(tokens) {
  for (const t of tokens || []) byToken.delete(t);
}

function drop(id) {
  const v = store.get(String(id));
  if (v) unindexTokens(v.tokens);
  store.delete(String(id));
}

function prune() {
  const now = Date.now();
  for (const [id, v] of store) if (!v || now - v.at > TTL) drop(id);
  while (store.size > MAX) {
    const oldest = [...store.entries()].sort((a, b) => (a[1]?.at || 0) - (b[1]?.at || 0))[0];
    if (!oldest) break;
    drop(oldest[0]);
  }
}

/** يحفظ رسالة وسائط واردة (بمفاتيحها الأصلية) — يُستدعى عند الوصول */
export function rememberMediaMessage(rt, msg) {
  try {
    if (!msg?.message || !msg?.key?.id) return false;
    const inner = unwrap(msg.message);
    const media = mediaNode(inner);
    const viewOnce = isViewOnceWrapper(msg.message) || isViewOnceWrapper(inner) || !!media?.node?.viewOnce;
    if (!media && !viewOnce) return false;
    const id = String(msg.key.id);
    const tokens = tokensOf(media?.node);
    drop(id);
    store.set(id, {
      at: Date.now(),
      chat: String(msg.key.remoteJid || ''),
      viewOnce,
      kind: media?.kind || '',
      tokens,
      msg: {
        key: { ...msg.key },
        message: msg.message,
        messageTimestamp: msg.messageTimestamp,
        pushName: msg.pushName || '',
      },
    });
    indexTokens(id, tokens);
    prune();
    scheduleSave();
    return true;
  } catch (e) {
    logger.warn('media-cache', e.message);
    return false;
  }
}

const nodeOf = (m) => {
  try { return mediaNode(unwrap(m?.message || {}))?.node || null; } catch { return null; }
};
const isOnceMsg = (m) => {
  try {
    return isViewOnceWrapper(m?.message) || isViewOnceWrapper(unwrap(m?.message || {})) || !!nodeOf(m)?.viewOnce;
  } catch { return false; }
};

/** مرشّحو المحادثة — للاحتياطي الآمن */
function candidatesInChat(chat, onlyOnce) {
  const out = [];
  for (const v of store.values()) {
    if (!v || v.chat !== chat) continue;
    if (onlyOnce && !v.viewOnce) continue;
    out.push(v);
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * يبحث عن الرسالة الأصلية:
 *  معرّفات → بصمات المفاتيح (كل مفتاح على حدة) → مرشّح واحد في المحادثة.
 * @param {{chat?:string, allowSingle?:boolean}} opts
 */
export function lookupMediaMessage(rt, target, opts = {}) {
  try {
    if (!target) return null;
    prune();
    /* 1) بالمعرّفات */
    for (const id of idsOf(target)) {
      const hit = store.get(id);
      if (hit?.msg) return hit.msg;
    }
    /* 2) ببصمات المفاتيح — كل مفتاح منفرداً (إصلاح v10.3) */
    for (const t of tokensOf(nodeOf(target))) {
      const id = byToken.get(t);
      const hit = id ? store.get(id) : null;
      if (hit?.msg) return hit.msg;
    }
    /* 3) احتياطي آمن: مرشّح واحد فقط في المحادثة */
    const chat = String(opts.chat || target?.key?.remoteJid || '');
    if (!chat || opts.allowSingle === false) return null;
    const once = isOnceMsg(target);
    const list = candidatesInChat(chat, once);
    if (list.length === 1) return list[0].msg;
    if (!once) {
      /* الاقتباس قد يكون نصاً عادياً بدون علم view-once: نقبل مرشّحاً واحداً
         من نوع وسائط فقط إذا كان هو الوحيد في المحادثة كلها */
      const all = candidatesInChat(chat, false);
      if (all.length === 1) return all[0].msg;
    }
    return null;
  } catch (e) {
    logger.warn('media-cache', e.message);
    return null;
  }
}

/** أحدث «عرض لمرة واحدة» في محادثة */
export function findLatestViewOnce(rt, chat) {
  prune();
  const list = candidatesInChat(String(chat || ''), true);
  return list[0]?.msg || null;
}

export function cacheStats() {
  prune();
  let viewOnce = 0;
  let tokens = 0;
  for (const v of store.values()) {
    if (v?.viewOnce) viewOnce++;
    tokens += (v?.tokens || []).length;
  }
  return { size: store.size, ids: store.size, viewOnce, tokens, ttlMin: Math.round(TTL / 60000) };
}

/** تشخيص بشري لما في الكاش فعلاً (يستخدمه أمر .حفظ_تشخيص) */
export function cacheSnapshot(limit = 12) {
  prune();
  const rows = [...store.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((v) => ({
      id: String(v.msg?.key?.id || ''),
      chat: v.chat,
      kind: v.kind || '?',
      viewOnce: !!v.viewOnce,
      when: new Date(v.at).toLocaleString('ar-EG'),
      keys: !!nodeOf(v.msg)?.directPath || !!nodeOf(v.msg)?.url,
      tokens: (v.tokens || []).length,
    }));
  return { ...cacheStats(), rows };
}

export function lookupIdsSummary(target) {
  return { ids: idsOf(target), tokens: tokensOf(nodeOf(target)).length, once: isOnceMsg(target) };
}

/* ── الحفظ على القرص ── */
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; void saveDisk(); }, 2500);
  saveTimer.unref?.();
}

async function saveDisk() {
  try {
    prune();
    const rows = [...store.entries()].map(([id, v]) => ({ id, ...v }));
    await fsp.mkdir(DIR, { recursive: true });
    await fsp.writeFile(DISK, JSON.stringify({ at: Date.now(), rows }), 'utf8');
  } catch (e) { logger.warn('media-cache', `save: ${e.message}`); }
}

export async function loadDisk() {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs.existsSync(DISK)) return;
    const raw = JSON.parse(await fsp.readFile(DISK, 'utf8'));
    for (const row of raw?.rows || []) {
      const m = row?.msg || row;
      const id = String(row?.id || m?.key?.id || '');
      if (!id || !m?.key?.id) continue;
      const tokens = Array.isArray(row?.tokens) ? row.tokens : tokensOf(nodeOf(m));
      store.set(id, {
        at: Number(row?.at || Date.now()),
        chat: String(row?.chat || m?.key?.remoteJid || ''),
        viewOnce: !!row?.viewOnce,
        kind: String(row?.kind || ''),
        tokens,
        msg: m,
      });
      indexTokens(id, tokens);
    }
    prune();
  } catch (e) { logger.warn('media-cache', `load: ${e.message}`); }
}

export default { rememberMediaMessage, lookupMediaMessage, contextInfoOf, cacheStats, cacheSnapshot, loadDisk, findLatestViewOnce };
