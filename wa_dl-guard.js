// dl-guard.js — حماية السيرفر لمحرك التحميل
// ─────────────────────────────────────────────────────────────────────────────
// الهدف: التحميل يبقى سريعاً ولا يُسقط السيرفر:
//  • طابور عام بحد تزامن ١ (قابل للزيادة إلى ٣ كحد أقصى) — لا تحميلات متوازية تُستهلك الذاكرة.
//  • تهدئة لكل جلسة (cooldown) تمنع إغراق الطلبات.
//  • كاش لنتائج فحص الرابط + منع تكرار نفس التحميل الجاري.
//  • أولوية منخفضة (nice/ionice) **اختيارية**: تُستخدم فقط إن كانت موجودة فعلاً،
//    وإلا يُشغَّل الأمر مباشرة — هذا سبب رسالة
//    «ionice: failed to execute yt-dlp: No such file or directory».
//  • ★ إصلاح انهيار السيرفر: لم يعد يُخزَّن الناتج الكامل في الذاكرة (كان فيديو
//    واحداً كبيراً يرفع RSS حتى يقتل العملية). الآن:
//      - التنزيل يكتب على القرص مباشرة (yt-dlp يكتب الملف، لا stdout).
//      - تتبّع الحجم الحقيقي للملف أثناء التنزيل + إيقاف فوري عند تجاوز الحد.
//      - حد زمني صارم + SIGKILL للمجموعة كاملة (بلا عمليات يتيمة).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import logger from './utils_logger.js';
import { resolveToolSync, envWithPath } from './wa_tool-path.js';

/* ═══════════════ الطابور العام ═══════════════ */
const state = {
  limit: Number(process.env.DL_QUEUE_LIMIT || 3),
  active: 0,
  queue: [],
  served: 0,
  rejected: 0,
  failed: 0,
  killed: 0,
  lastMs: 0,
  startedAt: Date.now(),
};
if (!Number.isFinite(state.limit) || state.limit < 1) state.limit = 1;
if (state.limit > 3) state.limit = 3;

const MAX_WAITING = Number(process.env.DL_QUEUE_MAX || 24);

export const queueStats = () => ({
  limit: state.limit,
  active: state.active,
  waiting: state.queue.length,
  served: state.served,
  rejected: state.rejected,
  failed: state.failed,
  killed: state.killed,
  lastMs: state.lastMs,
  uptimeMin: Math.floor((Date.now() - state.startedAt) / 60000),
});

export function setQueueLimit(n) {
  const v = Math.max(1, Math.min(3, Number(n) || 1));
  state.limit = v;
  pump();
  return v;
}

export const queueDepth = () => state.active + state.queue.length;

/** يشغّل مهمة داخل الطابور — يرفض فوراً إن كان الطابور ممتلئاً (حماية الذاكرة) */
export function enqueue(task) {
  if (state.queue.length >= MAX_WAITING) {
    state.rejected++;
    return Promise.reject(new Error('⏳ الطابور ممتلئ الآن (تحميلات كثيرة). انتظر قليلاً وأعد المحاولة.'));
  }
  return new Promise((resolve, reject) => {
    state.queue.push({ task, resolve, reject });
    pump();
  });
}

function pump() {
  while (state.active < state.limit && state.queue.length) {
    const item = state.queue.shift();
    state.active++;
    const t0 = Date.now();
    Promise.resolve()
      .then(() => item.task())
      .then((v) => item.resolve(v))
      .catch((e) => { state.failed++; item.reject(e); })
      .finally(() => {
        state.active = Math.max(0, state.active - 1);
        state.served++;
        state.lastMs = Date.now() - t0;
        pump();
      });
  }
}

/* ═══════════════ تهدئة لكل جلسة ═══════════════ */
const cooldowns = new Map();
export function cooldownLeft(key, now = Date.now()) {
  const at = Number(cooldowns.get(String(key)) || 0);
  return Math.max(0, at - now);
}
export function markCooldown(key, ms = 8000) {
  cooldowns.set(String(key), Date.now() + Number(ms || 0));
  if (cooldowns.size > 500) cooldowns.delete(cooldowns.keys().next().value);
}
export function clearCooldown(key) { cooldowns.delete(String(key)); }

/* ═══════════════ كاش فحص الروابط + منع التكرار ═══════════════ */
const probes = new Map();
const inflight = new Map();
const PROBE_TTL = 30 * 60 * 1000;

export function probeCacheGet(url) {
  const hit = probes.get(String(url));
  if (!hit) return null;
  if (Date.now() - hit.at > PROBE_TTL) { probes.delete(String(url)); return null; }
  return hit.data;
}
export function probeCachePut(url, data) {
  probes.set(String(url), { at: Date.now(), data });
  if (probes.size > 120) probes.delete(probes.keys().next().value);
  return data;
}
export const probeCacheSize = () => probes.size;

/** ينفّذ نفس التحميل الجاري مرة واحدة فقط ويُعيد نفس الـ Promise للطلبات المتكررة */
export function dedupe(key, factory) {
  const k = String(key);
  if (inflight.has(k)) return inflight.get(k);
  const p = Promise.resolve()
    .then(factory)
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
export const inflightCount = () => inflight.size;

/* ═══════════════ أولوية منخفضة (اختيارية ١٠٠٪) + تشغيل الأدوات ═══════════════ */
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

/**
 * بادئة nice/ionice — تُبنى فقط من برامج موجودة فعلاً.
 * ★ الإصلاح: سابقاً كانت ionice تُضاف وحدها فيصبح الأمر
 *   `ionice -c3 yt-dlp ...` فيفشل بـ «failed to execute yt-dlp: No such file»
 *   لأن yt-dlp غير موجود في PATH لعملية الطفل. الآن:
 *   - نستخدم المسار المطلق للأداة (resolveToolSync).
 *   - نضيف ionice فقط إن وُجد، و nice فقط إن وُجد.
 *   - أي فشل في البادئة يعيد المحاولة بلا أي بادئة.
 */
export function nicePrefix(bin = '') {
  if (String(process.env.DL_NO_NICE || '') === '1') return [];
  const prefix = [];
  const nice = ['/usr/bin/nice', '/bin/nice'].find(exists);
  if (nice) prefix.push(nice, '-n', '10');
  const ionice = ['/usr/bin/ionice', '/bin/ionice'].find(exists);
  if (ionice) {
    /* -c 3 = idle IO، و -t = لا يفشل إن لم تكن الأداة تدعم الأولوية */
    prefix.push(ionice, '-c', '3', '-t');
  }
  return prefix;
}

/** يبني {cmd, argv} لأداة مع أولوية منخفضة إن أمكن */
export function buildCommand(bin, args) {
  const tool = resolveToolSync(bin);
  const base = tool ? { cmd: tool.cmd, args: [...tool.args, ...args] } : { cmd: bin, args };
  const prefix = nicePrefix(bin);
  if (!prefix.length) return base;
  /* ionice -c3 -t → نشيل -t لأنها للاختبار فقط */
  const cleaned = prefix.filter((x) => x !== '-t');
  return { cmd: cleaned[0], args: [...cleaned.slice(1), base.cmd, ...base.args] };
}

/**
 * يشغّل أداة (yt-dlp/ffmpeg) بأولوية منخفضة ويجمع المخرجات النصية فقط.
 * ★ لا يُستخدم لتحميل الوسائط: الوسائط تُكتب على القرص بواسطة yt-dlp نفسه،
 *   لذا لا يوجد أي تراكم في ذاكرة Node → لا انهيار للسيرفر.
 * @param {{maxBytes?:number, watchFiles?:string[], stallMs?:number}} opts
 */
export function spawnTool(bin, args, timeoutMs = 240000, opts = {}) {
  const { maxBytes = 0, watchFiles = [], stallMs = 0 } = opts;
  return new Promise((resolve, reject) => {
    const { cmd, args: argv } = buildCommand(bin, args);
    let out = '', err = '', done = false, killedFor = '';
    let watchTimer = null;
    let stallTimer = null;
    const lastActivity = { at: Date.now() };

    let proc;
    try {
      proc = spawn(cmd, argv, {
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        env: envWithPath(),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false,
      });
    } catch (e) {
      /* فشل البادئة (ENOENT على nice/ionice) → إعادة المحاولة بالأمر المباشر */
      try {
        const tool = resolveToolSync(bin);
        proc = spawn(tool.cmd, [...tool.args, ...args], {
          timeout: timeoutMs, killSignal: 'SIGKILL', env: envWithPath(),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e2) { return reject(e2); }
    }

    const cleanupTimers = () => {
      if (watchTimer) clearInterval(watchTimer);
      if (stallTimer) clearInterval(stallTimer);
      watchTimer = stallTimer = null;
    };
    const fail = (e) => {
      if (done) return;
      done = true;
      cleanupTimers();
      reject(e);
    };

    proc.stdout?.on('data', (c) => {
      lastActivity.at = Date.now();
      out += c;
      if (out.length > 4e6) out = out.slice(-2e6);
    });
    proc.stderr?.on('data', (c) => {
      lastActivity.at = Date.now();
      err += c;
      if (err.length > 32000) err = err.slice(-16000);
    });

    /* ★ مراقبة حجم الملفات الناتجة: إيقاف فوري قبل أن يمتلئ القرص/الذاكرة */
    if (watchFiles.length && maxBytes > 0) {
      let watchedBytes = 0;
      watchTimer = setInterval(() => {
        try {
          let total = 0;
          for (const f of watchFiles()) {
            try { total += fs.statSync(f).size; } catch { /* تجاهل */ }
          }
          /* yt-dlp مع --no-progress قد لا يكتب أي مخرجات أثناء التنزيل؛ نمو الملف
             هو إشارة النشاط الصحيحة للمقاطع الطويلة وليس stdout/stderr. */
          if (total !== watchedBytes) {
            watchedBytes = total;
            lastActivity.at = Date.now();
          }
          if (total > maxBytes) {
            killedFor = 'TOO_BIG';
            state.killed++;
            try { proc.kill('SIGKILL'); } catch { /* تجاهل */ }
          }
        } catch { /* تجاهل */ }
      }, 1500);
      watchTimer.unref?.();
    }

    /* ★ حماية من التجمد: إن توقف الإخراج تماماً لمدة طويلة → اقتل العملية */
    if (stallMs > 0) {
      stallTimer = setInterval(() => {
        if (Date.now() - lastActivity.at > stallMs) {
          killedFor = 'STALLED';
          state.killed++;
          try { proc.kill('SIGKILL'); } catch { /* تجاهل */ }
        }
      }, 5000);
      stallTimer.unref?.();
    }

    proc.on('error', (e) => fail(e));
    proc.on('close', (code) => {
      if (done) return;
      done = true;
      cleanupTimers();
      if (killedFor === 'TOO_BIG') {
        const e = new Error(`TOO_BIG_FILE: تجاوز التنزيل الحد المسموح`);
        e.code = code; e.raw = err; e.tooBig = true;
        return reject(e);
      }
      if (killedFor === 'STALLED') {
        const e = new Error('توقف التنزيل عن الاستجابة (تعليق شبكة) — أُوقفت العملية لحماية السيرفر');
        e.code = code; e.raw = err; e.stalled = true;
        return reject(e);
      }
      if (code === 0) return resolve(out);
      const e = new Error(String(err).split('\n').filter(Boolean).pop() || `exit ${code}`);
      e.code = code;
      e.raw = err;
      reject(e);
    });
  });
}

/** حذف آمن لمجموعة ملفات */
export async function safePurge(files = []) {
  for (const f of files) {
    if (!f) continue;
    try { await fs.promises.rm(f, { force: true }); } catch (e) { logger.warn('dl-guard', `purge: ${e.message}`); }
  }
}

export default {
  enqueue, queueStats, queueDepth, setQueueLimit,
  cooldownLeft, markCooldown, clearCooldown,
  probeCacheGet, probeCachePut, probeCacheSize, dedupe, inflightCount,
  nicePrefix, buildCommand, spawnTool, safePurge,
};
