// rq-store.js — 👤 سجل حساب المستخدم الموحّد (بديل asitha-client — نفس بنية التخزين)
// ─────────────────────────────────────────────────────────────────────────────
// 4.0 — نقل تخزين سجل القناة/الأتمتة من asitha-client إلى هنا بدون تغيير
//   بنية البيانات (نفس web.siteAccounts) حتى لا تُفقد بيانات المستخدمين القُدماء.
// ─────────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';

export const BUCKET = 'siteAccounts';

const DEFAULT_RECORD = () => ({
  /* قناة التفاعل */
  channel: '',            // رابط/معرف قناة التليجرام
  channelJid: '',
  channelName: '',
  channelCode: '',
  emojis: [],
  mode_react: 'rotate',
  cursor: 0,
  active: false,
  wantActive: false,
  jidVerified: false,
  verifiedAt: 0,
  pushState: '',
  pushError: '',

  /* إحصاءات */
  sent: 0,
  lastAt: 0,
  lastEmoji: '',
  lastKey: null,
  errors: 0,
  lastError: '',
});

function store() {
  const d = db.get();
  d.web ||= {};
  d.web[BUCKET] ||= {};
  return d.web[BUCKET];
}

/** سجل المستخدم الموحّد (قناة التفاعل + حالة الأتمتة) */
export function siteAccount(uid) {
  const s = store();
  const id = String(uid);
  const base = DEFAULT_RECORD();
  if (!s[id]) s[id] = base;
  const rec = s[id];
  for (const k of Object.keys(base)) if (rec[k] === undefined) rec[k] = base[k];
  if (!Array.isArray(rec.emojis)) rec.emojis = [];

  /* تنظيف بقايا النسخ القديمة (بريد/كلمة مرور/مفتاح API) */
  if (rec.passwordHash || rec.passwordSalt || rec.email || rec.apiKeyMasked) {
    delete rec.passwordHash;
    delete rec.passwordSalt;
    delete rec.passwordUpdatedAt;
    delete rec.email;
    delete rec.token;
    delete rec.cookie;
    delete rec.apiKeyMasked;
    delete rec.mode;
    delete rec.siteName;
    delete rec.siteCoins;
    delete rec.loggedInAt;
    delete rec.siteError;
  }
  return rec;
}

export const getAccount = siteAccount;

export function patchAccount(uid, patch = {}) {
  const rec = siteAccount(uid);
  Object.assign(rec, patch);
  db.save(80);
  return rec;
}

export default { siteAccount, getAccount, patchAccount, BUCKET };
