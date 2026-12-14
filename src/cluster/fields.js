// cluster/fields.js — حقول الجلسة القابلة للمزامنة بين العُقد
// ─────────────────────────────────────────────────────────────────────────────
// قائمة واحدة يستخدمها الطرفان: العامل يرسل منها، والرئيسي يدمج منها فقط.
// أي حقل غير مذكور هنا لا يُنقل بين السيرفرات (حماية من تسريب حقول حساسة
// مثل salt/hash لكلمة مرور الموقع أو بيانات اعتماد واتساب).
// ─────────────────────────────────────────────────────────────────────────────

/** إعدادات/خصائص تُطبَّق لحظياً وتُزامن فوراً. */
export const SYNC_FIELDS = Object.freeze([
  'statusReactionMode', 'statusReactionText', 'autoSavePrivate',
  'ntechSettings', 'deleteAfterRead', 'alwaysOnline', 'linkMode', 'linkChat', 'statusDeleteTarget', 'commandAccess',
  'id', 'owner', 'phone', 'name', 'nodeId', 'jid',
  'status', 'createdAt', 'connectedAt', 'lastStatusAt', 'rev',
  'emoji', 'emojiMode', 'autoView', 'autoReact', 'autoReply', 'replyText', 'prefix',
  'ghost', 'antidelete', 'antiViewOnce', 'paused', 'quiet', 'mode',
  'features', 'disabledCmds', 'welcome', 'goodbye', 'welcomeText', 'goodbyeText',
  'mode_pin', 'dndCooldownMin', 'dndText', 'autoReplies', 'reactEmojis',
  'guardAllow', 'badwords', 'statusBlock', 'stats', 'events', 'usage', 'pendingPasswordNotify',
]);

/** الحقول التي يجوز للرئيسي تعديلها على العامل (patch). */
export const PATCH_FIELDS = Object.freeze([
  'statusReactionMode', 'statusReactionText', 'autoSavePrivate',
  'ntechSettings', 'deleteAfterRead', 'alwaysOnline', 'linkMode', 'linkChat', 'statusDeleteTarget', 'commandAccess',
  'emoji', 'emojiMode', 'autoView', 'autoReact', 'autoReply', 'replyText', 'prefix',
  'ghost', 'antidelete', 'antiViewOnce', 'paused', 'quiet', 'mode',
  'features',
  'disabledCmds', 'welcome', 'goodbye', 'welcomeText', 'goodbyeText',
  'dndCooldownMin', 'dndText', 'autoReplies', 'reactEmojis', 'guardAllow', 'badwords', 'statusBlock',
]);

/** الحقول الثقيلة أو الحساسة التي لا تُرسل أبداً. */
export const NEVER_SYNC = Object.freeze([
  'salt', 'hash', 'creds', 'keys', 'authState', 'password', 'sock',
]);

export function pickSync(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const out = { id: rec.id };
  for (const key of SYNC_FIELDS) {
    if (key === 'id') continue;
    if (rec[key] === undefined) continue;
    out[key] = rec[key];
  }
  return out;
}

/** بصمة خفيفة لكشف تغيّر الإعدادات على العامل (بدون إرسال كل شيء). */
export function settingsFingerprint(rec) {
  const parts = [
    rec.statusReactionMode, rec.statusReactionText, rec.autoSavePrivate,
    rec.status, rec.emoji, rec.emojiMode, rec.autoView, rec.autoReact, rec.autoReply,
    rec.replyText, rec.prefix, rec.ghost, rec.antidelete, rec.antiViewOnce,
    rec.paused, rec.quiet, rec.mode, rec.welcome, rec.goodbye, rec.name,
    JSON.stringify(rec.features || {}), JSON.stringify(rec.disabledCmds || []),
    JSON.stringify(rec.autoReplies || []), JSON.stringify(rec.reactEmojis || {}),
    rec.dndCooldownMin, rec.pendingPasswordNotify,
    rec.deleteAfterRead, rec.alwaysOnline, rec.linkMode, rec.linkChat, rec.statusDeleteTarget,
    JSON.stringify(rec.ntechSettings || {}), JSON.stringify(rec.commandAccess || {}),
    JSON.stringify(rec.stats || {}),
  ];
  return parts.map((x) => (x === undefined || x === null ? '' : String(x))).join('|');
}

export default { SYNC_FIELDS, PATCH_FIELDS, NEVER_SYNC, pickSync, settingsFingerprint };
