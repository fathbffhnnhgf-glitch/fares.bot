// كتالوج الميزات الحقيقية لكل رقم — كل مفتاح هنا مربوط بسلوك فعلي في runtime.js
// التخزين: rec.features = { key: true/false }  + مزامنة الحقول القديمة (autoView, antidelete…)
import * as db from './db_store.js';
import { applyOne } from './wa_privacy.js';
import logger from './utils_logger.js';
import { CATS } from './wa_commands_registry.js';
import { GUARD_GROUPS } from './wa_guard-features.js';

const LEGACY = {
  status_auto_view: 'autoView', status_auto_react: 'autoReact', status_auto_reply: 'autoReply',
  antidelete_messages: 'antidelete', viewonce_reveal: 'antiViewOnce',
  groups_welcome: 'welcome', groups_goodbye: 'goodbye',
  privacy_ghost_mode: 'ghost', sess_quiet_mode: 'quiet',
};
const VAL = (rec, key, def) => {
  if (Object.prototype.hasOwnProperty.call(rec?.features || {}, key)) return !!rec.features[key];
  const legacy = LEGACY[key];
  if (legacy && rec?.[legacy] !== undefined) return !!rec[legacy];
  return !!def;
};

/** قارئ موحّد داخل الواتساب: f(rec,'status_auto_view',true) */
export function f(rec, key, def = false) {
  if (!rec) return !!def;
  return VAL(rec, key, def);
}

/* ═══════════════ الكتالوج (شكل v9.5: [key, label, default]) ═══════════════ */
const G = [];
const grp = (key, icon, name, desc) => { const g = { key, icon, name, desc, features: [] }; G.push(g); return g; };

const STATUS = grp('status', '👁️', 'الحالات والتفاعل', 'مشاهدة وتفاعل ورد على حالات واتساب');
[
  ['status_system_enabled', 'المفتاح الرئيسي للمشاهدة والتفاعل والرد على الحالات', true],
  ['status_auto_view', 'المشاهدة التلقائية للحالات', true],
  ['status_auto_react', 'التفاعل التلقائي بالإيموجي', true],
  ['status_auto_reply', 'الرد النصي التلقائي على الحالات', false],
  ['status_react_text', 'تفاعل مع الحالات النصية', true],
  ['status_react_image', 'تفاعل مع حالات الصور', true],
  ['status_react_video', 'تفاعل مع حالات الفيديو', true],
  ['status_react_audio', 'تفاعل مع الحالات الصوتية', true],
  ['status_own_status', 'تفاعل مع حالاتي أنا', false],
  ['status_skip_blocked', 'تجاهل الأرقام المستثناة', true],
  ['status_delay_reply', 'تأخير الرد على الحالة ٣ ثوانٍ', false],
  ['status_mark_read', 'تعليم الحالة كمقروءة', true],
  ['status_real_interaction', 'التفعيل الحقيقي: مشاهدة + إيموجي + القلب الأخضر 💚', false],
  ['status_manual_auto_react', 'التفاعل التلقائي على كل حالة جديدة بدون رد (مفتاح .تفاعل-يدوي / .تفعيل-يدوي)', false],
  ['status_save_copy', 'حفظ نسخة من الحالات الواردة إلى محادثتي', false],
].forEach((x) => STATUS.features.push(x));

const STATUS_DEL = grp('statusdelete', '🗑️', 'حفظ الحالات المحذوفة', 'أي شخص يحذف حالته تُرسل لك مع رقمه واسمه والوسائط');
[
  ['statusdelete_enabled', 'حفظ الحالات المحذوفة وإرسالها لمحادثتي', true],
  ['statusdelete_media', 'إرسال الصور والفيديو المحذوفة', true],
  ['statusdelete_text', 'إرسال النص المحذوف', true],
  ['statusdelete_sender_info', 'إرسال الاسم والرقم الفعلي', true],
  ['statusdelete_audio', 'إرسال الحالات الصوتية المحذوفة', true],
  ['statusdelete_notify_telegram', 'تنبيه إضافي في تليجرام', false],
].forEach((x) => STATUS_DEL.features.push(x));

const ANTIDEL = grp('antidelete', '🛡️', 'مضاد حذف الرسائل', 'الرسائل المحذوفة تُرسل لك مع رقم صاحبها واسمه');
[
  ['antidelete_messages', 'مضاد حذف الرسائل', false],
  ['antidelete_include_media', 'إرسال الصور والفيديو المحذوفة', true],
  ['antidelete_include_sender_info', 'إرسال رقم واسم صاحب الرسالة', true],
  ['antidelete_private', 'مراقبة المحادثات الخاصة', true],
  ['antidelete_groups', 'مراقبة المجموعات', true],
  ['antidelete_statuses', 'مراقبة الحالات', true],
  ['antidelete_forward_self', 'الإرسال في محادثة رقمي المربوط', true],
  ['antidelete_notify_tg', 'تنبيه في تليجرام أيضاً', false],
].forEach((x) => ANTIDEL.features.push(x));

const VIEWONCE = grp('viewonce', '🔎', 'كشف العرض لمرة واحدة', 'كشف تلقائي وإرسال الوسائط في محادثة رقمك');
[
  ['viewonce_reveal', 'كشف رسائل العرض لمرة واحدة', false],
  ['viewonce_media', 'إرسال الصورة/الفيديو مكشوفة', true],
  ['viewonce_sender_info', 'إرسال الاسم والرقم الفعلي', true],
  ['viewonce_notify', 'تنبيه في المحادثة نفسها', true],
  ['viewonce_audio', 'كشف الرسائل الصوتية لمرة واحدة', true],
].forEach((x) => VIEWONCE.features.push(x));

const MEDIA_ONCE = grp('mediaonce', '🔎', 'وسائط العرض لمرة واحدة (أمر الواتساب)', 'كل صورة أو فيديو لعرض مرة واحدة في الخاص تُرسل نسخة كاملة إلى محادثة رقمك مع اسم المُرسل ورقمه الفعلي');
[
  ['media_once_enabled', 'تفعيل أمر .تفعيل_الوسائط (استقبال وسائط العرض لمرة واحدة)', false],
  ['media_once_include_info', 'إرسال اسم المُرسل ورقمه الفعلي ووقت الوصول', true],
  ['media_once_image', 'استقبال الصور لعرض مرة واحدة', true],
  ['media_once_video', 'استقبال الفيديو لعرض مرة واحدة', true],
].forEach((x) => MEDIA_ONCE.features.push(x));

const PRIV = grp('privacy', '🔐', 'الخصوصية ووضع الشبح', 'تُطبَّق على حساب واتساب فعلياً');
[
  ['privacy_read_receipts_hide', 'إخفاء إيصالات القراءة', false],
  ['privacy_last_seen_none', 'إخفاء آخر ظهور', false],
  ['privacy_online_hide', 'إخفاء حالة الاتصال', false],
  ['privacy_profile_contacts', 'صورة الملف لجهات الاتصال فقط', false],
  ['privacy_status_contacts', 'حالتي لجهات الاتصال فقط', false],
  ['privacy_groups_contacts', 'إضافة للمجموعات من جهات الاتصال', false],
  ['privacy_calls_known', 'المكالمات من المعروفين فقط', false],
  ['privacy_typing_hide', 'إخفاء مؤشر الكتابة', false],
  ['privacy_recording_hide', 'إخفاء مؤشر التسجيل', false],
  ['privacy_group_read_hide', 'إخفاء قراءة رسائل المجموعات', false],
  ['privacy_ghost_mode', 'وضع الشبح الكامل (قراءة + ظهور + اتصال)', false],
].forEach((x) => PRIV.features.push(x));

const DND = grp('dnd', '🔕', 'الرد الآلي وعدم الإزعاج', 'رد تلقائي للرسائل الخاصة مع فترة كتم قابلة للتخصيص');
[
  ['dnd_enabled', 'تفعيل الرد الآلي', false],
  ['dnd_ai_mode', 'نمط الذكاء الاصطناعي', false],
  ['dnd_cooldown_1', 'فترة الكتم: دقيقة واحدة', false],
  ['dnd_cooldown_5', 'فترة الكتم: ٥ دقائق', true],
  ['dnd_cooldown_15', 'فترة الكتم: ١٥ دقيقة', false],
  ['dnd_cooldown_60', 'فترة الكتم: ساعة', false],
  ['dnd_cooldown_360', 'فترة الكتم: ٦ ساعات', false],
  ['dnd_cooldown_1440', 'فترة الكتم: يوم كامل', false],
].forEach((x) => DND.features.push(x));

const DL = grp('download', '⬇️', 'التحميل من المنصات', 'محرك yt-dlp الحديث مع كشف تلقائي للمنصة');
[
  ['dl_enabled', 'تفعيل التحميل من المنصات', true],
  ['dl_auto_detect', 'كشف المنصة تلقائياً من الرابط', true],
  ['dl_audio_mp3', 'إرسال نسخة صوتية MP3', true],
  ['dl_picker_enabled', 'قائمة الجودة التفاعلية عند إرسال رابط', true],
  ['dl_thumb', 'إرسال صورة الغلاف', false],
  ['dl_delete_after_send', 'حذف الملف من السيرفر بعد الإرسال', true],
  ['dl_youtube', 'يوتيوب', true],
  ['dl_tiktok', 'تيك توك', true],
  ['dl_instagram', 'إنستغرام', true],
  ['dl_facebook', 'فيسبوك', true],
  ['dl_twitter', 'تويتر / X', true],
  ['dl_snapchat', 'سناب شات', true],
  ['dl_soundcloud', 'ساوند كلاود', true],
  ['dl_pinterest', 'بنترست', true],
  ['dl_reddit', 'ريديت', true],
  ['dl_threads', 'ثريدز', true],
  ['dl_other', 'أي رابط آخر', true],
].forEach((x) => DL.features.push(x));

const AI = grp('ai', '🤖', 'الذكاء الاصطناعي', 'أوامر ذكاء كاملة بنفس المفتاح المربوط');
[
  ['ai_enabled', 'تفعيل أوامر الذكاء الاصطناعي', true],
  ['ai_auto_reply_chat', 'رد ذكي تلقائي على رسائل الخاص', false],
  ['ai_translate', 'الترجمة بالذكاء', true],
  ['ai_summarize', 'التلخيص بالذكاء', true],
  ['ai_news_yemen', 'أخبار اليمن بالذكاء', true],
  ['ai_news_world', 'أخبار العالم', true],
  ['ai_voice_to_text', 'تحويل الصوت إلى نص', true],
  ['ai_image_prompt', 'توليد برومبت احترافي للصور', true],
  ['ai_code_help', 'مساعدة في البرمجة', true],
  ['ai_math', 'حل المسائل الرياضية', true],
  ['ai_style_formal', 'أسلوب رسمي في الردود', false],
  ['ai_memory', 'ذاكرة سياق المحادثة', true],
].forEach((x) => AI.features.push(x));

const GROUPS = grp('groups', '👥', 'المجموعات والمعرض', 'ترحيب ووداع وحماية المجموعات');
[
  ['groups_welcome', 'ترحيب بالأعضاء الجدد', false],
  ['groups_welcome_image', 'ترحيب مع صورة', false],
  ['groups_goodbye', 'وداع عند الخروج', false],
  ['groups_antilink', 'حذف الروابط تلقائياً', false],
  ['groups_antiflood', 'مضاد التفجير', false],
  ['groups_kick_spam', 'طرد المكرر تلقائياً', false],
  ['groups_antimedia', 'قفل الوسائط', false],
  ['groups_admin_only', 'الأوامر للمشرفين فقط', false],
].forEach((x) => GROUPS.features.push(x));

const SESS = grp('session', '📡', 'الجلسة والحضور', 'سلوك الاتصال وعلامات الحضور');
[
  ['sess_typing_indicator', 'إظهار مؤشر الكتابة قبل الرد', false],
  ['sess_recording_indicator', 'إظهار مؤشر التسجيل', false],
  ['sess_online_on_connect', 'الظهور متصلاً عند الاتصال', false],
  ['sess_mark_read', 'تعليم الرسائل كمقروءة', true],
  ['sess_auto_reconnect', 'إعادة الاتصال التلقائي', true],
  ['sess_quiet_mode', 'وضع الهدوء — بلا ردود', false],
  ['sess_owner_private', 'الوضع الخاص — الأوامر للمالك فقط', true],
  ['sess_owner_public', 'الوضع العام — الأوامر للجميع', false],
].forEach((x) => SESS.features.push(x));

const NOTIFY = grp('notify', '🔔', 'الإشعارات', 'ما يُرسل إليك في تليجرام');
[
  ['notify_new_link', 'إشعار ربط رقم جديد', true],
  ['notify_disconnect', 'إشعار انقطاع الاتصال', true],
  ['notify_delete', 'إشعار رسالة محذوفة', true],
  ['notify_errors', 'إشعار الأخطاء', true],
  ['notify_ai_fail', 'إشعار فشل الذكاء', false],
].forEach((x) => NOTIFY.features.push(x));

/* ── مجموعات الحماية الذكية (~160 مفتاحاً) ── */
for (const gg of GUARD_GROUPS) G.push(gg);

/* ── ★ تبويب «الأوامر الشاملة» v9.5 — مفاتيح حقيقية تُطبَّق على الرقم فوراً ──
   هذه المفاتيح كانت تُستخدم في موقع الإعدادات دون وجودها في الكتالوج،
   فتبدو القائمة فارغة والمفاتيح لا تتحول للأخضر. الآن كل مفتاح مسجّل فعلياً. */
const V95 = grp('v95', '⚡', 'الأوامر الشاملة (v9.5)', 'تحكم فوري بالردود والخصوصية والتنبيهات على رسائل الخاص والحالات');
[
  ['v95_rs_text', 'رد تلقائي: الحالات النصية', false],
  ['v95_rs_image', 'رد تلقائي: حالات الصور', false],
  ['v95_rs_video', 'رد تلقائي: حالات الفيديو', false],
  ['v95_rs_voice', 'رد تلقائي: الحالات الصوتية', false],
  ['v95_rd_text', 'تفاعل تلقائي: الرسائل النصية', false],
  ['v95_rd_voice', 'تفاعل تلقائي: الرسائل الصوتية', false],
  ['v95_rd_video', 'تفاعل تلقائي: الفيديوهات', false],
  ['v95_rd_image', 'تفاعل تلقائي: الصور', false],
  ['v95_rd_sticker', 'تفاعل تلقائي: الملصقات', false],
  ['v95_rd_any', 'تفاعل تلقائي: كل الرسائل', false],
  ['v95_rdr_text', 'قراءة تلقائية لرسائل الخاص', false],
  ['v95_md_text', 'تحميل تلقائي: النصوص والروابط', false],
  ['v95_md_voice', 'تحميل تلقائي: الصوتيات', false],
  ['v95_ad_text', 'تنبيه الحذف: النصوص المحذوفة', false],
  ['v95_wc_text', 'رسالة ترحيب نصية للخاص', false],
  ['v95_pr_typing_dm', 'إظهار مؤشر الكتابة في الخاص', false],
  ['v95_pr_available', 'الظهور متصلاً دائماً', false],
  ['v95_pr_unavailable', 'الظهور غير متصل', false],
  ['v95_pr_silent_all', 'وضع صامت كامل', false],
  ['v95_pv_lastseen_contacts', 'آخر ظهور لجهات الاتصال', false],
  ['v95_pv_lastseen_nobody', 'إخفاء آخر الظهور عن الجميع', false],
  ['v95_pv_profile_contacts', 'صورة الملف لجهات الاتصال', false],
  ['v95_pv_profile_nobody', 'إخفاء صورة الملف عن الجميع', false],
  ['v95_pv_read_hide', 'إخفاء إيصالات القراءة', false],
  ['v95_se_phishing', 'كشف وصد روابط التصيّد', false],
  ['v95_se_toxic', 'كشف السلوك السام والشتائم', false],
  ['v95_sy_health', 'تقرير صحة الجلسة اليومي', false],
].forEach((x) => V95.features.push(x));
const V95_KEYS = new Set(V95.features.map(([k]) => k));

/* ── 🔗 الربط التلقائي (v4.2): حالة واتساب عند الربط + الإبقاء ٢٤ ساعة + قناة الواتساب ── */
const LINK = grp('link', '🔗', 'الربط التلقائي', 'ما ينفّذه البوت تلقائياً على رقمك فور نجاح الربط');
[
  ['link_auto_status', 'نشر حالة «تم تشغيل رقمك بنجاح» مع رابط البوت عند الربط', true],
  ['link_auto_status_keep', 'إبقاء حالة الربط ٢٤ ساعة وإعادتها تلقائياً إن حُذفت', true],
  ['link_auto_channel', 'الانضمام التلقائي لقناة الواتساب بعد الربط', true],
  ['link_status_all_contacts', 'إرسال حالة الربط لكل جهات الاتصال المعروفة', true],
].forEach((x) => LINK.features.push(x));

/* أوامر الأقسام: كل قسم في سجل أوامر الواتساب له مفتاح حقيقي يوقف/يشغّل أوامره */
const CMDS = grp('cmds', '🧩', 'أقسام أوامر الواتساب', 'تفعيل/إيقاف كل قسم من أقسام الأوامر على الرقم');
export function categoryKey(name) { return `cmd_cat_${Buffer.from(String(name)).toString('hex').slice(0, 24)}`; }
function buildCmdCats() {
  CMDS.features = CATS.map((c) => [categoryKey(c.name), `${c.name} (${c.commands.length} أمر)`, true]);
  CMDS._cats = CATS.map((c) => ({ name: c.name, key: categoryKey(c.name), commands: [...c.commands] }));
}
buildCmdCats();

export const LINK_GROUP = LINK;
export const GROUPS_CATALOG = G;
export const ALL_FEATURES = G.flatMap((g) => g.features);

export function catalogFor(rec) {
  const groups = G.map((g) => ({ key: g.key, icon: g.icon, name: g.name, desc: g.desc, features: g.features }));
  const options = ALL_FEATURES.map(([key, label, def]) => ({ key, name: label, def: !!def }));
  return { groups, options };
}

export function valuesOf(rec) {
  const out = {};
  for (const [key, , def] of ALL_FEATURES) out[key] = VAL(rec, key, def);
  if (rec && !Object.prototype.hasOwnProperty.call(rec.features || {}, 'sess_owner_private')) out.sess_owner_private = (rec.mode || 'private') === 'private';
  if (rec && !Object.prototype.hasOwnProperty.call(rec.features || {}, 'sess_owner_public')) out.sess_owner_public = (rec.mode || 'private') === 'public';
  return out;
}

/** إيقاف/تشغيل كل أوامر قسم معيّن على الرقم */
function toggleCategory(rec, catName, on) {
  const cat = (CMDS._cats || []).find((c) => c.name === catName);
  if (!cat) return;
  rec.disabledCmds ||= [];
  if (on) rec.disabledCmds = rec.disabledCmds.filter((n) => !cat.commands.includes(n));
  else rec.disabledCmds = [...new Set([...rec.disabledCmds, ...cat.commands])].slice(0, 4000);
}

/** تطبيق مفتاح واحد على الرقم + الحساب الحيّ إن أمكن */
export async function applyFeature(rec, key, value, rt = null) {
  if (!rec) return { ok: false, error: 'لا رقم مربوط' };
  if (rt?.remote && global.__linkerManager?.setRemoteFeature) {
    return global.__linkerManager.setRemoteFeature(rec.id, key, !!value);
  }
  const v = !!value;
  rec.features ||= {};
  const prev = rec.features[key];
  rec.features[key] = v;

  /* ★ مفاتيح v9.5 الشاملة: قيم متعارضة (متصل/غير متصل) تُبقي مفتاحاً واحداً فعّالاً */
  if (V95_KEYS.has(key)) {
    if (v && (key === 'v95_pr_available' || key === 'v95_pr_unavailable')) {
      rec.features[key === 'v95_pr_available' ? 'v95_pr_unavailable' : 'v95_pr_available'] = false;
    }
    if (v && (key === 'v95_pv_lastseen_contacts' || key === 'v95_pv_lastseen_nobody')) {
      rec.features[key === 'v95_pv_lastseen_contacts' ? 'v95_pv_lastseen_nobody' : 'v95_pv_lastseen_contacts'] = false;
    }
    if (v && (key === 'v95_pv_profile_contacts' || key === 'v95_pv_profile_nobody')) {
      rec.features[key === 'v95_pv_profile_contacts' ? 'v95_pv_profile_nobody' : 'v95_pv_profile_contacts'] = false;
    }
    if (key === 'v95_pr_available' || key === 'v95_pr_unavailable') {
      try { await rt?.sock?.sendPresenceUpdate(v && key === 'v95_pr_available' ? 'available' : 'unavailable'); } catch { /* تجاهل */ }
    }
    if (key === 'v95_pv_read_hide' && rt?.sock && rt.status === 'connected') {
      try { const { applyOne } = await import('./wa_privacy.js'); await applyOne(rt.sock, 'readreceipts', v ? 'none' : 'all'); } catch { /* تجاهل */ }
    }
    if (prev !== v) db.save(300);
    return { ok: true, key, value: v };
  }

  const catPrefix = 'cmd_cat_';
  if (key.startsWith(catPrefix)) {
    const cat = (CMDS._cats || []).find((c) => c.key === key);
    if (cat) toggleCategory(rec, cat.name, v);
    return { ok: true, key, value: v };
  }

  const sync = {
    status_auto_view: 'autoView', status_auto_react: 'autoReact', status_auto_reply: 'autoReply',
    antidelete_messages: 'antidelete', viewonce_reveal: 'antiViewOnce',
    groups_welcome: 'welcome', groups_goodbye: 'goodbye', sess_quiet_mode: 'quiet',
  };
  if (sync[key]) rec[sync[key]] = v;
  if (key === 'media_once_enabled') rec.antiViewOnceMedia = v;
  if (key === 'privacy_ghost_mode') rec.ghost = v;
  // إيموجي التفاعل التلقائي: مفتاح react_emoji_<hex> يحدد إيموجي التفاعل الافتراضي على الرسائل
  if (key.startsWith('react_emoji_')) {
    if (v) {
      rec.reactEmojis ||= {};
      rec.reactEmojis.default = String.fromCodePoint(parseInt(key.replace('react_emoji_', ''), 16));
      // مفتاح واحد مُفعّل في كل وقت
      for (const k of Object.keys(rec.features)) if (k.startsWith('react_emoji_') && k !== key) rec.features[k] = false;
    }
    return { ok: true, key, value: v };
  }

  if (key === 'sess_owner_private') { if (v) rec.mode = 'private'; }
  if (key === 'sess_owner_public') { if (v) rec.mode = 'public'; }

  // خيارات فترة الكتم: واحد فقط يكون مُفعّلاً
  if (key.startsWith('dnd_cooldown_') && v) {
    for (const [k] of DND.features) if (k !== key) rec.features[k] = false;
    rec.dndCooldownMin = Number(key.split('_').pop()) || 60;
  }
  if (key === 'dnd_ai_mode' && v) rec.features.dnd_ai_mode = true;

  // خصوصية فعلية على حساب واتساب
  if (rt?.sock && rt.status === 'connected') {
    try {
      const pairs = {
        privacy_read_receipts_hide: ['readreceipts', v ? 'none' : 'all'],
        privacy_last_seen_none: ['last', v ? 'none' : 'all'],
        privacy_online_hide: ['online', v ? 'match_last_seen' : 'all'],
        privacy_profile_contacts: ['profile', v ? 'contacts' : 'all'],
        privacy_status_contacts: ['status', v ? 'contacts' : 'all'],
        privacy_groups_contacts: ['groupadd', v ? 'contacts' : 'all'],
        privacy_calls_known: ['calladd', v ? 'known' : 'all'],
      };
      if (pairs[key]) await applyOne(rt.sock, pairs[key][0], pairs[key][1]);
      if (key === 'privacy_ghost_mode') {
        const { applyGhost } = await import('./wa_privacy.js');
        await applyGhost(rt.sock, v);
        rec.ghost = v;
      }
    } catch (e) { logger.warn('features', `${key}: ${e.message}`); }
  }
  if (key === 'sess_online_on_connect' && rt?.sock) {
    try { await rt.sock.sendPresenceUpdate(v ? 'available' : 'unavailable'); } catch { /* ignore */ }
  }
  rec.dirty = true;
  if (prev !== v) db.save(300);
  return { ok: true, key, value: v };
}

export async function applyPatch(rec, patch, rt = null) {
  const results = [];
  for (const [key, value] of Object.entries(patch || {})) {
    if (!ALL_FEATURES.some(([k]) => k === key)) continue;
    results.push(await applyFeature(rec, key, value, rt));
  }
  db.save(200);
  return { ok: true, applied: results.length, values: valuesOf(rec) };
}

/** فترة الكتم الفعلية بالدقائق (من الخيارات المفعّلة) */
export function dndCooldown(rec) {
  if (!rec) return 60;
  if (rec.dndCooldownMin) return rec.dndCooldownMin;
  for (const [k] of DND.features) if (k.startsWith('dnd_cooldown_') && f(rec, k)) return Number(k.split('_').pop()) || 60;
  return 60;
}

export { CMDS };
export default { GROUPS_CATALOG, ALL_FEATURES, catalogFor, valuesOf, applyFeature, applyPatch, f, dndCooldown, categoryKey };
