// خصوصية الحساب عبر واجهات Baileys الرسمية — منقول بمنطق wa-bot-v9.3/utils/waPrivacy.js
// كل الدوال تستخدم واجهات موجودة فعلاً في Baileys 7 (updateReadReceiptsPrivacy وغيرها)
// والتغيير يُطبَّق على مستوى الحساب على سيرفر واتساب — يبقى بعد إعادة التشغيل.

const PRIVACY_VALUES = {
  readreceipts: ['all', 'none'],
  last: ['all', 'contacts', 'contact_blacklist', 'none'],
  online: ['all', 'match_last_seen'],
  profile: ['all', 'contacts', 'contact_blacklist', 'none'],
  status: ['all', 'contacts', 'contact_blacklist', 'none'],
  messages: ['all', 'contacts'],
  calladd: ['all', 'known'],
  groupadd: ['all', 'contacts', 'contact_blacklist'],
};

const NAMES = {
  readreceipts: 'إيصالات القراءة', last: 'آخر ظهور', online: 'حالة الاتصال',
  profile: 'صورة الملف', status: 'من يشاهد حالتي', messages: 'من يراسلني', calladd: 'إضافة للمكالمات', groupadd: 'إضافة للمجموعات',
};

const has = (sock, fn) => !!sock && typeof sock[fn] === 'function';

function fnOf(category) {
  return {
    readreceipts: 'updateReadReceiptsPrivacy',
    last: 'updateLastSeenPrivacy',
    online: 'updateOnlinePrivacy',
    profile: 'updateProfilePicturePrivacy',
    status: 'updateStatusPrivacy',
    messages: 'updateMessagesPrivacy',
    calladd: 'updateCallPrivacy',
    groupadd: 'updateGroupsAddPrivacy',
  }[category];
}

export async function readPrivacy(sock) {
  if (!has(sock, 'fetchPrivacySettings')) return { ok: false, error: 'fetchPrivacySettings غير متاح', settings: null };
  try {
    const settings = await sock.fetchPrivacySettings(true);
    return { ok: true, settings: settings || {} };
  } catch (err) { return { ok: false, error: String(err?.message || err), settings: null }; }
}

export async function applyOne(sock, category, value) {
  const fn = fnOf(category);
  if (!fn || !has(sock, fn)) return { category, ok: false, error: `${fn || category} غير متاح في هذه النسخة` };
  const allowed = PRIVACY_VALUES[category] || [];
  if (allowed.length && !allowed.includes(value)) return { category, ok: false, error: `قيمة غير مسموحة: ${value}` };
  try {
    await sock[fn](value);
    return { category, ok: true, value };
  } catch (err) { return { category, ok: false, error: String(err?.description || err?.message || err), value }; }
}

/** تطبيق وضع الشبح: قراءة معطلة + آخر ظهور لا أحد + الاتصال مطابق آخر ظهور */
export async function applyGhost(sock, enabled) {
  const plan = enabled
    ? { readreceipts: 'none', last: 'none', online: 'match_last_seen' }
    : { readreceipts: 'all', last: 'all', online: 'all' };
  const results = [];
  for (const [cat, val] of Object.entries(plan)) results.push(await applyOne(sock, cat, val));
  return {
    ok: results.some((r) => r.ok),
    results,
    errors: results.filter((r) => !r.ok).map((r) => r.error),
  };
}

export const privacyNames = NAMES;
export const privacyValues = PRIVACY_VALUES;
