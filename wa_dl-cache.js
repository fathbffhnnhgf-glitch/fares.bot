// dl-cache.js — ★ كاش التنزيلات لسرعة فورية (إعادة إرسال نفس الفيديو بأقل من ثانية)
// ─────────────────────────────────────────────────────────────────────────────
// الفكرة: أغلى خطوة هي التنزيل من المنصة. أي فيديو نُزّل سابقاً يُحفظ في
// data/downloads/cache مع فهرس JSON (مفتاح = url + الجودة). الطلب التالي لنفس
// الرابط/الجودة لا ينزّل شيئاً — يُرسل الملف الجاهز فوراً.
//  • حد أقصى للحجم الكلي (افتراضي 600MB) مع حذف الأقدم (LRU) تلقائياً.
//  • عمر أقصى للملف (افتراضي ٦ ساعات) لتفادي ملفات قديمة.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import logger from './utils_logger.js';

const DIR = () => path.join(config.dataDir, 'downloads', 'cache');
const INDEX = () => path.join(DIR(), 'index.json');
const MAX_TOTAL = Number(process.env.DL_CACHE_MB || 600) * 1024 * 1024;
const MAX_AGE = Number(process.env.DL_CACHE_TTL_MS || 6 * 3600 * 1000);

let index = null;

const keyOf = (url, tag) => crypto.createHash('sha1').update(`${url}|${tag}`).digest('hex').slice(0, 20);

function load() {
  if (index) return index;
  try { index = JSON.parse(fs.readFileSync(INDEX(), 'utf8')) || {}; }
  catch { index = {}; }
  return index;
}

function persist() {
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    const tmp = `${INDEX()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(load()), 'utf8');
    fs.renameSync(tmp, INDEX());
  } catch (e) { logger.warn('dl-cache', `persist: ${e.message}`); }
}

function enforceQuota() {
  const idx = load();
  const rows = Object.entries(idx).sort((a, b) => Number(a[1].at || 0) - Number(b[1].at || 0));
  let total = rows.reduce((n, [, v]) => n + Number(v.size || 0), 0);
  const now = Date.now();
  for (const [k, v] of rows) {
    const tooOld = now - Number(v.at || 0) > MAX_AGE;
    if (!tooOld && total <= MAX_TOTAL) continue;
    try { fs.rmSync(v.file, { force: true }); } catch { /* تجاهل */ }
    total -= Number(v.size || 0);
    delete idx[k];
  }
  persist();
}

/** يعيد {file,size,ext,title} إن كان في الكاش وصالحاً */
export function cacheGet(url, tag) {
  const idx = load();
  const k = keyOf(url, tag);
  const hit = idx[k];
  if (!hit) return null;
  if (Date.now() - Number(hit.at || 0) > MAX_AGE) { try { fs.rmSync(hit.file, { force: true }); } catch { /* تجاهل */ } delete idx[k]; persist(); return null; }
  try {
    const st = fs.statSync(hit.file);
    if (!st.size) throw new Error('empty');
    return { ...hit, size: st.size };
  } catch {
    delete idx[k]; persist(); return null;
  }
}

/** يحفظ ملفاً نُزّل للتو في الكاش (نقل، لا نسخ) */
export function cachePut(url, tag, file, { ext = 'mp4', title = '', normalized = false } = {}) {
  try {
    const dir = DIR();
    fs.mkdirSync(dir, { recursive: true });
    const k = keyOf(url, tag);
    const dest = path.join(dir, `${k}.${ext || 'mp4'}`);
    try { fs.renameSync(file, dest); }
    catch { fs.copyFileSync(file, dest); fs.rmSync(file, { force: true }); }
    const size = fs.statSync(dest).size;
    const idx = load();
    idx[k] = { file: dest, size, ext, title: String(title || '').slice(0, 120), normalized: !!normalized, at: Date.now(), url: String(url).slice(0, 300), tag };
    persist();
    enforceQuota();
    return { file: dest, size };
  } catch (e) {
    logger.warn('dl-cache', `put: ${e.message}`);
    return null;
  }
}

export function cacheStats() {
  const idx = load();
  const rows = Object.values(idx);
  return {
    entries: rows.length,
    mb: +(rows.reduce((n, v) => n + Number(v.size || 0), 0) / 1048576).toFixed(1),
    maxMb: Math.round(MAX_TOTAL / 1048576),
  };
}

export function cacheClear() {
  const idx = load();
  for (const v of Object.values(idx)) { try { fs.rmSync(v.file, { force: true }); } catch { /* تجاهل */ } }
  index = {};
  persist();
  return true;
}

export default { cacheGet, cachePut, cacheStats, cacheClear };
