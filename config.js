import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

/** Minimal .env loader (no external dependency, silent on missing file). */
function loadEnvFile(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq < 0) continue;
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch { /* no .env file - use real environment variables */ }
}
loadEnvFile(path.join(ROOT, '.env'));

const env = process.env;
const toList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const workerNodes = String(env.WORKER_NODES || '').split(',').map((entry) => {
  const splitAt = entry.indexOf('=');
  if (splitAt < 1) return null;
  const id = entry.slice(0, splitAt).trim();
  const url = entry.slice(splitAt + 1).trim().replace(/\/$/, '');
  if (!id || !/^https?:\/\//i.test(url)) return null;
  return { id, url };
}).filter(Boolean);
const nodeType = String(env.NODE_TYPE || 'master').toLowerCase();
const nodeId = String(env.NODE_ID || (nodeType === 'worker' ? 'worker-1' : 'master')).trim();
// Render Native Node يستخدم نظام ملفات مؤقتاً خارج القرص المربوط.
// يجب أن يكون القرص الدائم مركباً على /var/data؛ ويمكن override عبر DATA_DIR.
const dataDir = path.resolve(env.DATA_DIR || '/var/data');

export const config = {
  nodeType,
  nodeId,
  workerNodes,
  clusterSecret: env.CLUSTER_SECRET || '',
  clusterPort: Number(env.CLUSTER_PORT || 3101),
  clusterHost: env.CLUSTER_HOST || '0.0.0.0',
  clusterRequestTimeoutMs: Number(env.CLUSTER_REQUEST_TIMEOUT_MS || 8000),
  // ★ مزامنة متعددة السيرفرات: نبضة القناة، حلقة الفرق (تطبيق فوري)، وسقف انحراف الوقت
  clusterHeartbeatMs: Number(env.CLUSTER_HEARTBEAT_MS || 15000),
  clusterSyncMs: Number(env.CLUSTER_SYNC_MS || 1000),
  clusterClockSkewMs: Number(env.CLUSTER_CLOCK_SKEW_MS || 300000),
  clusterReconnectMaxMs: Number(env.CLUSTER_RECONNECT_MAX_MS || 30000),
  clusterEnabled: String(env.CLUSTER_ENABLED || 'true').toLowerCase() !== 'false',
  clusterPublicUrl: env.CLUSTER_PUBLIC_URL || '',
  botToken: env.BOT_TOKEN || '',
  devIds: toList(env.DEV_IDS),
  prefix: env.PREFIX || '.',
  dataDir,
  sessionsDir: path.join(dataDir, 'sessions'),
  dbFile: path.join(dataDir, 'db.json'),
  logsDir: path.join(dataDir, 'logs'),
  defaultEmoji: env.DEFAULT_REACT_EMOJI || '❤️',
  autoViewDefault: env.DEFAULT_AUTO_VIEW !== 'false',
  autoReactDefault: env.DEFAULT_AUTO_REACT !== 'false',
  autoReplyDefault: env.DEFAULT_AUTO_REPLY === 'true',
  defaultReplyText: env.DEFAULT_REPLY_TEXT || 'شكراً على الحالة 🌿',
  logLevel: env.LOG_LEVEL || 'silent',
  maxSessionsPerUser: Number(env.MAX_SESSIONS_PER_USER || 1),
  maxTotalSessions: Number(env.MAX_TOTAL_SESSIONS || 100),
  pairingCodeTtlMs: Number(env.PAIRING_TTL_MS || 60000),
  /* ═══════ 📞 الدعم الفني — مفتوح للجميع (بلا رقم مربوط وبلا دعوات) ═══════ */
  supportPerHour: Number(env.SUPPORT_PER_HOUR || 10),
  supportPerDay: Number(env.SUPPORT_PER_DAY || 40),
  supportCooldownSec: Number(env.SUPPORT_COOLDOWN_SEC || 20),
  reconnectBaseMs: Number(env.RECONNECT_BASE_MS || 3000),
  reconnectMaxMs: Number(env.RECONNECT_MAX_MS || 120000),
  version: '7.4.0',
  /* ═══════ 🪙 العملات (3 تفاعلات = 8 عملات) + 🎁 هدية يومية 10 عملات ═══════ */
  coinsPerPack: Number(env.COINS_PER_PACK || 8),
  likesPerPack: Number(env.LIKES_PER_PACK || 3),
  maxLikesPerOrder: Number(env.MAX_LIKES_PER_ORDER || 100000),
  giftCoins: Number(env.GIFT_COINS || 10),
  giftCooldownMs: Number(env.GIFT_COOLDOWN_MS || 24 * 60 * 60 * 1000),
  /* ═══════ 📡 لوحة التفاعلات (SMM اختيارية — غير مستخدمة في المسار الافتراضي) ═══════ */
  smmUrl: String(env.SMM_PANEL_URL || '').trim(),
  smmKey: String(env.SMM_PANEL_API_KEY || '').trim(),
  smmServiceId: String(env.SMM_SERVICE_ID || '').trim(),
  smmServices: String(env.SMM_REACT_SERVICES || '').trim(),
  smmSplitEmojis: String(env.SMM_SPLIT_EMOJIS || 'true').toLowerCase() !== 'false',
  smmTimeoutMs: Number(env.SMM_TIMEOUT_MS || 20000),
  /* ═══════ (أُزيل) موقع Red Queen — التفاعل الآن أصلي من أرقام البوت بلا مواقع ولا كوكيز ═══════ */
  rqApiBase: '',
  rqServicePath: '',
  rqCookies: '',
  rqTimeoutMs: Number(env.RQ_TIMEOUT_MS || 20000),
  rqOrderPaths: '',
  rqBalancePaths: '',
  /* ═══════ 🔗 الدعوات: 50 عملة لصاحب رابط الدعوة عند كل مشترك جديد ═══════ */
  referralReward: Number(env.REFERRAL_REWARD_COINS || 50),
  referralEnabled: String(env.REFERRAL_ENABLED || 'true').toLowerCase() !== 'false',
  botUsername: String(env.BOT_USERNAME || 'Swtory_Bot').replace(/^@/, ''),
  inviteBaseUrl: String(env.INVITE_BASE_URL || '').trim() || 'https://t.me/Swtory_Bot',
  /* ═══════ 🔒 بوابة الدعوات: البوت مدفوع — لا ربط رقم قبل دعوة 5 أشخاص ═══════ */
  gateEnabled: String(env.PAID_GATE_ENABLED || 'true').toLowerCase() !== 'false',
  gateRequiredInvites: Number(env.PAID_GATE_REQUIRED || 5),
  /* ═══════ ❤️⟶💚 لون القلب عند تفاعل الرقم مع الحالات ═══════ */
  heartGreenEnabled: String(env.HEART_GREEN_ENABLED || 'true').toLowerCase() !== 'false',
  // قائمة الحالات (أرقام أو أنماط): 966501234567, 9665*, *777, all
  heartGreenCases: env.HEART_GREEN_CASES || '',
  heartGreenMatch: String(env.HEART_GREEN_MATCH || 'auto').toLowerCase(),
  heartGreenMode: String(env.HEART_GREEN_MODE || 'replace').toLowerCase(), // replace | append | off
  heartGreenEmoji: env.HEART_GREEN_EMOJI || '💚',
  heartRedEmoji: env.HEART_RED_EMOJI || env.DEFAULT_REACT_EMOJI || '❤️',
};

/** رابط دعوة المستخدم: https://t.me/<bot>?start=ref_<uid> */
export function inviteLinkFor(uid) {
  const id = String(uid || '').trim();
  const base = config.inviteBaseUrl || `https://t.me/${config.botUsername}`;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}start=ref_${id}`;
}

export function assertConfig() {
  const missing = [];
  if (!['master', 'worker'].includes(config.nodeType)) missing.push('NODE_TYPE must be master or worker');
  if (config.nodeType === 'master' && !config.botToken) missing.push('BOT_TOKEN');
  if (config.nodeType === 'master' && config.devIds.length === 0) missing.push('DEV_IDS');
  if (config.nodeType === 'worker' && !config.clusterSecret) missing.push('CLUSTER_SECRET');
  if (config.nodeType === 'master' && config.workerNodes.length && !config.clusterSecret) missing.push('CLUSTER_SECRET (required when WORKER_NODES is configured)');
  if ((config.nodeType === 'worker' || config.workerNodes.length) && config.clusterSecret.length < 32) missing.push('CLUSTER_SECRET must be at least 32 characters');
  if (!config.nodeId || config.nodeId === 'undefined') missing.push('NODE_ID must not be empty');
  const workerIds = config.workerNodes.map((w) => w.id);
  if (new Set(workerIds).size !== workerIds.length) missing.push('WORKER_NODES must not contain duplicate ids');
  if (workerIds.includes(config.nodeId)) missing.push('NODE_ID must be different from every WORKER_NODES id');
  if (!Number.isInteger(config.maxTotalSessions) || config.maxTotalSessions < 1) missing.push('MAX_TOTAL_SESSIONS must be a positive integer');
  if (!Number.isInteger(config.maxSessionsPerUser) || config.maxSessionsPerUser < 1) missing.push('MAX_SESSIONS_PER_USER must be a positive integer');
  return missing;
}
