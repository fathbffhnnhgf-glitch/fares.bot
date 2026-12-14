import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import logger from './utils_logger.js';
import { syncDbFile } from './supabase_state.js';

const DEFAULTS = () => ({
  meta: { createdAt: Date.now(), schema: 1, version: config.version },
  dev: {
    startText:
      '👋 أهلاً بك في بوت ربط أرقام واتساب\n\n' +
      '🔗 اربط رقمك عبر كود الاقتران (8 خانات)\n' +
      '🎛️ تحكم كامل من التليجرام والواتساب\n' +
      '❤️ تفاعل إيموجي على الحالات (ليس ضماناً للإعجاب الأصلي)\n' +
      '🪙 عملات وتفاعل تلقائي على منشورات قناتك\n' +
      '👥 50 عملة لكل شخص يدخل من رابط دعوتك\n\n' +
      'اختر من الأزرار أدناه 👇',
    startButtons: null,
    forceSub: [],
    maintenance: false,
    maintenanceText: '🛠️ البوت في صيانة مؤقتة، جرّب بعد قليل.',
    registrationOpen: true,
    welcomeNewUser: true,
    /* ★ البوابة المدفوعة: عدد الدعوات المطلوب لفتح الربط + الإعلان المميز */
    gateRequired: 5,
    gateDisabled: false,
    gatePromo: '',
    /* ★ الدعم الفني مفتوح للجميع — حدود الإرسال (يمكن تعديلها من المطور) */
    supportPerHour: 10,
    supportPerDay: 40,
    supportCooldownSec: 20,
    broadcastFooter: '📢 من إدارة البوت',
    defaultEmoji: config.defaultEmoji,
    maxSessionsPerUser: config.maxSessionsPerUser,
    /* ★ v7.0: النشر التلقائي للحالات محذوف — القيمة تبقى للتوافق فقط */
    statusAutoPublish: false,
    statusTemplate: '',
  },
  users: {},
  sessions: {},
  admins: [],
  customCommands: [],
  web: {},
  stats: { starts: 0, links: 0, statusReacts: 0, statusReplies: 0, commands: 0, startedAt: Date.now() },
  log: [],
});

let db = null;
let writeTimer = null;
let writeQueue = Promise.resolve();

function ensureDirs() {
  for (const d of [config.dataDir, config.sessionsDir, config.logsDir]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch { /* ignore */ }
  }
}

function migrate(d) {
  const base = DEFAULTS();
  for (const k of Object.keys(base)) if (d[k] === undefined) d[k] = base[k];
  for (const k of Object.keys(base.dev)) if (d.dev[k] === undefined) d.dev[k] = base.dev[k];
  for (const k of Object.keys(base.stats)) if (d.stats[k] === undefined) d.stats[k] = base.stats[k];
  if (!Array.isArray(d.admins)) d.admins = [];
  if (!Array.isArray(d.log)) d.log = [];
  return d;
}

export function get() {
  if (db) return db;
  ensureDirs();
  try {
    db = migrate(JSON.parse(fs.readFileSync(config.dbFile, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      // ★ سابقاً كان يرمي خطأً → حلقة انهيار لا نهائية عند تلف db.json.
      //   الآن: نُبعد الملف التالف (نسخة احتياطية) ونقلع بقاعدة جديدة.
      const bad = `${config.dbFile}.corrupt-${Date.now()}`;
      try { fs.renameSync(config.dbFile, bad); } catch { /* ignore */ }
      logger.error('db', `تعذّرت قراءة قاعدة البيانات (${e.message}) — نُقلت إلى ${bad} وبدأنا قاعدة جديدة`);
    } else {
      logger.info('db', 'قاعدة بيانات جديدة (أول تشغيل)');
    }
    db = DEFAULTS();
  }
  return db;
}

/** Debounced atomic save - reduces redundant writes; does not eliminate resource use. */
export function save(delay = 1500) {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void flush();
  }, delay);
  if (writeTimer.unref) writeTimer.unref();
}

export function flush({ strict = false } = {}) {
  // Serialize writes and let explicit settings saves await their own durable write.
  const current = writeQueue.then(async () => {
    const d = get();
    const tmp = `${config.dbFile}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(d), 'utf8');
    await fs.promises.rename(tmp, config.dbFile);
    void syncDbFile(config.dbFile);
  });
  writeQueue = current.catch((e) => { logger.error('db', `write failed: ${e.message}`); });
  return strict ? current : writeQueue;
}

export function user(tgId, seed = {}) {
  const d = get();
  const id = String(tgId);
  if (!d.users[id]) {
    d.users[id] = {
      id,
      name: seed.name || '',
      username: seed.username || '',
      joinedAt: Date.now(),
      lastSeen: Date.now(),
      banned: false,
      emoji: d.dev.defaultEmoji,
      emojiMode: 'joined',
      ghost: false,
      antidelete: false,
      antiViewOnce: false,
      welcome: false,
      goodbye: false,
      autoView: config.autoViewDefault,
      autoReact: config.autoReactDefault,
      autoReply: config.autoReplyDefault,
      replyText: config.defaultReplyText,
      prefix: config.prefix,
      sessions: [],
      addons: {},
      notes: '',
      lang: 'ar',
    };
    save();
  }
  const u = d.users[id];
  if (seed.name) u.name = seed.name;
  if (seed.username) u.username = seed.username;
  u.lastSeen = Date.now();
  return u;
}

export function isDev(tgId) {
  return config.devIds.includes(String(tgId)) || get().admins.includes(String(tgId));
}

export function isDevOnly(tgId) {
  return isDev(tgId);
}

export function session(record) {
  const d = get();
  if (record && !d.sessions[record.id]) {
    d.sessions[record.id] = record;
    save();
  }
  return d.sessions[record.id];
}

export function allSessions() {
  return Object.values(get().sessions);
}

export function sessionsOf(tgId) {
  const d = get();
  return Object.values(d.sessions).filter((s) => s.owner === String(tgId));
}

export function removeSession(id) {
  const d = get();
  const key = String(id);
  delete d.sessions[id];
  for (const u of Object.values(d.users || {})) {
    if (String(u?.activeSession || '') === key) delete u.activeSession;
    if (Array.isArray(u?.sessions)) {
      u.sessions = u.sessions.filter((session) => String(session?.id ?? session) !== key);
    }
  }
  save();
}

export function log(entry) {
  const d = get();
  d.log.unshift({ t: Date.now(), ...entry });
  if (d.log.length > 200) d.log.length = 200;
  save(3000);
}

export function stats() {
  const d = get();
  const list = Object.values(d.sessions);
  return {
    users: Object.keys(d.users).length,
    sessions: list.length,
    connected: list.filter((s) => s.status === 'connected').length,
    pending: list.filter((s) => s.status === 'pairing').length,
    ...d.stats,
  };
}
