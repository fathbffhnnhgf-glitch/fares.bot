// jobs.js — ★ مخزن مهام دائم (JSON على القرص) v4.7
// ─────────────────────────────────────────────────────────────────────────────
// لماذا هذا الملف؟
//  • كل حالة كانت في الذاكرة فقط (picks / cooldowns / الحالات المعالجة) كانت
//    تضيع عند إعادة تشغيل السيرفر ⇒ يختفي طلب التحميل ولا يستأنف الأمر.
//  • الآن كل شيء مهم يُكتب على data/jobs.json بكتابة ذرّية (tmp + rename):
//      download → طلبات التحميل (بانتظار الجودة / ينزّل / يرسل / تمّ)
//      status   → الحالات الواردة التي لم تُشاهد/تُتفاعل بعد
//      command  → أوامر المالك الصادرة (لتُستانف بعد إعادة التشغيل)
//  • الكتابة مُجمّعة (debounce 200ms) حتى لا يتعب القرص، مع flush() فوري عند الحاجة.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import logger from '../utils/logger.js';

const FILE = () => path.join(config.dataDir, 'jobs.json');
const MAX_BUCKET = 600;
const AGE = { download: 12 * 3600e3, status: 26 * 3600e3, command: 6 * 3600e3 };
const DONE_KEEP = 30 * 60e3;

let state = null;
let timer = null;
let chain = Promise.resolve();

const empty = () => ({ v: 1, at: Date.now(), download: {}, status: {}, command: {} });

function ensureDir() {
  try { fs.mkdirSync(config.dataDir, { recursive: true }); } catch { /* تجاهل */ }
}

export function get() {
  if (state) return state;
  ensureDir();
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    state = { ...empty(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    for (const k of ['download', 'status', 'command']) {
      if (!state[k] || typeof state[k] !== 'object' || Array.isArray(state[k])) state[k] = {};
    }
  } catch (e) {
    if (e.code !== 'ENOENT') logger.warn('jobs', `jobs.json غير صالح (${e.message}) — بدأنا مخزناً جديداً`);
    state = empty();
  }
  return state;
}

function writeNow() {
  const data = JSON.stringify(get());
  chain = chain.then(async () => {
    ensureDir();
    const tmp = `${FILE()}.tmp`;
    await fs.promises.writeFile(tmp, data, 'utf8');
    await fs.promises.rename(tmp, FILE());
  }).catch((e) => logger.warn('jobs', `write: ${e.message}`));
  return chain;
}

/** كتابة مؤجلة (افتراضي 200ms) — لا تُكرِّر الكتابة لنفس التغيير */
export function touch(delay = 200) {
  if (timer) return;
  timer = setTimeout(() => { timer = null; void writeNow(); }, delay);
  timer.unref?.();
}

export function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  return writeNow();
}

function bucket(name) { return get()[name]; }

function pruneBucket(name) {
  const b = bucket(name);
  const now = Date.now();
  const maxAge = AGE[name] || 3600e3;
  for (const [k, v] of Object.entries(b)) {
    const at = Number(v?.at || v?.createdAt || 0);
    if (!Number.isFinite(at) || now - at > maxAge) { delete b[k]; continue; }
    const finished = ['done', 'failed', 'cancelled', 'skipped', 'resumed'].includes(String(v?.state));
    if (finished && now - at > DONE_KEEP) delete b[k];
  }
  const rows = Object.entries(b);
  if (rows.length > MAX_BUCKET) {
    rows.sort((a, b2) => Number(a[1]?.at || 0) - Number(b2[1]?.at || 0));
    for (const [k] of rows.slice(0, rows.length - MAX_BUCKET)) delete b[k];
  }
}

/* ═══════════════ ١) طلبات التحميل ═══════════════ */
export function putDownload(id, data = {}) {
  const b = bucket('download');
  b[id] = { ...(b[id] || {}), ...data, id, at: Date.now() };
  touch();
  return b[id];
}

export function getDownload(id) { return bucket('download')[id] || null; }

export function delDownload(id) {
  const b = bucket('download');
  if (b[id]) { delete b[id]; touch(); }
}

export function downloadsOf(sid, states = null) {
  pruneBucket('download');
  return Object.entries(bucket('download'))
    .filter(([, j]) => j && String(j.sid) === String(sid) && (!states || states.includes(j.state)))
    .map(([, j]) => j)
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
}

/* ═══════════════ ٢) الحالات (مشاهدة/تفاعل) ═══════════════ */
export const statusKey = (sid, id) => `${sid}:${id}`;

/** يسجّل حالة واردة كـ «بانتظار المشاهدة/التفاعل» إن لم تُعالج سابقاً */
export function queueStatus(sid, data = {}) {
  if (!sid || !data?.id) return null;
  const key = statusKey(sid, data.id);
  const b = bucket('status');
  const prev = b[key];
  if (prev && prev.state === 'done') return prev;
  b[key] = { ...(prev || {}), ...data, key, sid: String(sid), state: prev?.state || 'pending', at: Date.now() };
  touch(120);
  return b[key];
}

export function setStatusState(sid, id, st) {
  const key = statusKey(sid, id);
  const b = bucket('status');
  if (!b[key]) return null;
  b[key].state = st;
  b[key].updatedAt = Date.now();
  touch(120);
  return b[key];
}

export function pendingStatuses(sid, { maxAgeMs = 24 * 3600e3 } = {}) {
  pruneBucket('status');
  const now = Date.now();
  return Object.entries(bucket('status'))
    .filter(([, v]) => v && String(v.sid) === String(sid) && v.state !== 'done')
    .filter(([, v]) => {
      const ts = Number(v.ts || v.at || 0);
      return now - ts <= maxAgeMs;
    })
    .map(([, v]) => v)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
}

export function statusStats(sid) {
  const all = Object.entries(bucket('status')).filter(([, v]) => String(v?.sid) === String(sid));
  return { pending: all.filter(([, v]) => v.state !== 'done').length, total: all.length };
}

/* ═══════════════ ٣) أوامر المالك (استئناف بعد إعادة التشغيل) ═══════════════ */
export function queueCommand(sid, data = {}) {
  if (!sid || !data?.id) return null;
  const key = `${sid}:${data.id}`;
  const b = bucket('command');
  if (b[key]) return b[key];
  b[key] = { ...data, key, sid: String(sid), state: 'pending', at: Date.now() };
  touch(120);
  return b[key];
}

export function setCommandState(sid, id, st) {
  const key = `${sid}:${id}`;
  const b = bucket('command');
  if (!b[key]) return null;
  b[key].state = st;
  b[key].updatedAt = Date.now();
  touch(120);
  return b[key];
}

export function pendingCommands(sid, { maxAgeMs = 2 * 3600e3 } = {}) {
  pruneBucket('command');
  const now = Date.now();
  return Object.entries(bucket('command'))
    .filter(([, v]) => v && String(v.sid) === String(sid) && v.state === 'pending')
    .filter(([, v]) => {
      const ts = Number(v.ts || v.at || 0);
      return now - ts >= 0 && now - ts <= maxAgeMs;
    })
    .map(([, v]) => v)
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
}

export function commandStats(sid) {
  const all = Object.entries(bucket('command')).filter(([, v]) => String(v?.sid) === String(sid));
  return { pending: all.filter(([, v]) => v.state === 'pending').length, total: all.length };
}

export function summary() {
  const d = get();
  return {
    download: Object.keys(d.download).length,
    status: Object.keys(d.status).length,
    command: Object.keys(d.command).length,
    file: FILE(),
  };
}

export default {
  get, touch, flush,
  putDownload, getDownload, delDownload, downloadsOf,
  queueStatus, setStatusState, pendingStatuses, statusStats,
  queueCommand, setCommandState, pendingCommands, commandStats,
  summary,
};
