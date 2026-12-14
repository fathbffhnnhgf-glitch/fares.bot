// once-store.js — حفظ «بايتات» وسائط العرض لمرة واحدة على القرص — v10.3
// ─────────────────────────────────────────────────────────────────────────────
// ★ المشكلة التي يحلها نهائياً:
//   مفاتيح التنزيل (directPath / url / mediaKey) تعيش في نسخة الرسالة الواردة
//   فقط. وبعد الردّ على الرسالة تصبح غير متاحة، وأي إعادة تشغيل للبوت تُفرّغ
//   الكاش في الذاكرة. النتيجة: «لا توجد نسخة أصلية محفوظة لهذه الرسالة».
//   الحل: لحظة وصول أي «عرض لمرة واحدة» نُنزّل الملف **فوراً** ونحفظه على القرص
//   في data/once/ — فيبقى الملف نفسه موجوداً للأبد، ويعمل .حفظ منه مباشرة
//   حتى لو ضاعت المفاتيح أو أُعيد تشغيل السيرفر.
// هذا مستقل تماماً عن ميزة «.تفعيل_الوسائط» (تلك تُرسل للمحادثة، وهذه تحفظ الملف).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { unwrap, mediaNode } from './wa_media.js';
import { downloadToFile, fmtSize, extFor } from './wa_media-file.js';
import logger from './utils_logger.js';

const DIR = path.join(config?.dataDir ? path.resolve(config.dataDir) : path.resolve(ROOT, 'data'), 'once');
const INDEX = path.join(DIR, 'index.json');
const MAX_MB = Math.max(1, Number(process.env.ONCE_STORE_MAX_MB || 64));
const TTL = Math.max(1, Number(process.env.ONCE_STORE_TTL_H || 168)) * 3600000; // 7 أيام
const OFF = String(process.env.ONCE_STORE || '').toLowerCase() === 'off';

/** id → {file,size,mime,kind,fileName,chat,pushName,ids[],tokens[],at} */
const index = new Map();
const inflight = new Set();
let loaded = false;
let saveTimer = null;

const b64 = (v) => { try { return v ? (Buffer.isBuffer(v) ? v.toString('base64') : Buffer.from(v).toString('base64')) : ''; } catch { return ''; } };

function tokensOf(node) {
  const out = [];
  for (const f of ['mediaKey', 'fileSha256']) {
    const t = b64(node?.[f]);
    if (t && t.length >= 16) out.push(t);
  }
  return out;
}

const isOnce = (msg) => {
  const m = msg?.message || {};
  const inner = unwrap(m);
  const media = mediaNode(inner);
  return !!(m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension
    || inner?.viewOnceMessage || inner?.viewOnceMessageV2
    || media?.node?.viewOnce);
};

async function loadIndex() {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs.existsSync(INDEX)) return;
    const raw = JSON.parse(await fsp.readFile(INDEX, 'utf8'));
    for (const row of raw?.rows || []) {
      if (!row?.file) continue;
      if (!fs.existsSync(row.file)) continue;
      index.set(String(row.id || path.basename(row.file)), row);
    }
    pruneFiles();
  } catch (e) { logger.warn('once-store', `load: ${e.message}`); }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; void saveIndex(); }, 1500);
  saveTimer.unref?.();
}

async function saveIndex() {
  try {
    await fsp.mkdir(DIR, { recursive: true });
    const rows = [...index.entries()].map(([id, v]) => ({ id, ...v }));
    await fsp.writeFile(INDEX, JSON.stringify({ at: Date.now(), rows }), 'utf8');
  } catch (e) { logger.warn('once-store', `save: ${e.message}`); }
}

async function pruneFiles() {
  const now = Date.now();
  for (const [id, v] of index) {
    if (now - Number(v?.at || 0) > TTL) {
      await fsp.rm(v.file, { force: true }).catch(() => {});
      index.delete(id);
    }
  }
}

/**
 * ينزّل وسيط «عرض لمرة واحدة» ويحفظه على القرص. آمن للاستدعاء المتكرر.
 * @returns {Promise<object|null>} بيانات الملف المحفوظ
 */
export async function rememberOnceMedia(rt, msg) {
  if (OFF || !rt?.sock || !msg?.key?.id || !isOnce(msg)) return null;
  await loadIndex();
  const inner = unwrap(msg.message || {});
  const media = mediaNode(inner);
  if (!media || !['image', 'video', 'audio'].includes(media.kind)) return null;
  const declared = Number(media.node?.fileLength || 0);
  if (declared && declared > MAX_MB * 1048576) {
    logger.info?.('once-store', `skip ${fmtSize(declared)} > ${MAX_MB}MB`);
    return null;
  }
  const id = String(msg.key.id);
  if (index.has(id) || inflight.has(id)) return index.get(id) || null;
  inflight.add(id);
  let tmp = null;
  try {
    const got = await downloadToFile(rt.sock, msg, { maxBytes: MAX_MB * 1048576, label: 'once-store' });
    tmp = got.file;
    await fsp.mkdir(DIR, { recursive: true });
    const ext = extFor(got.mime, media.kind, media.node?.fileName);
    const dest = path.join(DIR, `${id.replace(/[^\w-]/g, '_')}.${ext}`);
    await fsp.copyFile(tmp, dest);
    const st = await fsp.stat(dest);
    const row = {
      file: dest,
      size: st.size,
      mime: got.mime,
      kind: media.kind,
      fileName: media.node?.fileName || `once-${id.slice(-6)}.${ext}`,
      chat: String(msg.key.remoteJid || ''),
      pushName: msg.pushName || '',
      ids: [id],
      tokens: tokensOf(media.node),
      viewOnce: true,
      at: Date.now(),
    };
    const ci = inner?.extendedTextMessage?.contextInfo || media.node?.contextInfo || null;
    if (ci?.stanzaId) row.ids.push(String(ci.stanzaId));
    index.set(id, row);
    scheduleSave();
    logger.info?.('once-store', `saved ${media.kind} ${fmtSize(st.size)}`);
    return row;
  } catch (e) {
    logger.warn('once-store', e?.message || String(e));
    return null;
  } finally {
    inflight.delete(id);
    if (tmp) await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}

/** بحث عن ملف محفوظ بالمعرّفات أو ببصمة المفتاح أو مرشّح وحيد في المحادثة */
export async function findOnceArtifact({ ids = [], tokens = [], chat = '' } = {}) {
  await loadIndex();
  const idSet = new Set(ids.map(String).filter(Boolean));
  for (const [id, v] of index) {
    if (idSet.has(String(id))) return v;
    if ((v.ids || []).some((x) => idSet.has(String(x)))) return v;
  }
  const tokSet = new Set(tokens.filter(Boolean));
  if (tokSet.size) {
    for (const v of index.values()) if ((v.tokens || []).some((t) => tokSet.has(t))) return v;
  }
  const c = String(chat || '');
  if (c) {
    const list = [...index.values()].filter((v) => v.chat === c).sort((a, b) => b.at - a.at);
    if (list.length === 1) return list[0];
  }
  return null;
}

export async function onceStats() {
  await loadIndex();
  let bytes = 0;
  for (const v of index.values()) bytes += Number(v.size || 0);
  return { files: index.size, size: fmtSize(bytes), dir: DIR, maxMb: MAX_MB };
}

export default { rememberOnceMedia, findOnceArtifact, onceStats };
