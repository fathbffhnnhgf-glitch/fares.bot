// كتالوج مفاتيح الحماية والحمايات الذكية — يُدمج داخل GROUPS_CATALOG من features.js
// كل مفتاح هنا يُقرأ مباشرة من rec.features في كل رسالة (src/wa/guards.js) فيسري التغيير فوراً
// من بوت التليجرام (إعدادات الرقم) أو من موقع الويب دون إعادة تشغيل.

const TYPES = ['text', 'image', 'video', 'audio', 'ptt', 'sticker', 'gif', 'document', 'contact', 'location', 'poll'];
const TL = {
  text: 'النصوص', image: 'الصور', video: 'الفيديوهات', audio: 'الملفات الصوتية', ptt: 'الرسائل الصوتية',
  sticker: 'الملصقات', gif: 'المتحركة GIF', document: 'الملفات', contact: 'جهات الاتصال', location: 'المواقع', poll: 'الاستفتاءات',
};
const EMOJIS = ['❤️', '🔥', '👍', '😍', '😂', '🎉', '💯', '🌟', '🙏', '⚡', '🌹', '😮'];
const PLATFORM_AUTO = ['youtube', 'tiktok', 'instagram', 'facebook', 'twitter', 'snapchat', 'soundcloud', 'pinterest', 'reddit', 'threads', 'other'];
const PL_LABELS = {
  youtube: 'يوتيوب', tiktok: 'تيك توك', instagram: 'إنستغرام', facebook: 'فيسبوك', twitter: 'تويتر/X',
  snapchat: 'سناب شات', soundcloud: 'ساوند كلاود', pinterest: 'بنترست', reddit: 'ريديت', threads: 'ثريدز', other: 'أي رابط آخر',
};

const GUARD_ENABLE = g => g;
const groups = [];

/* ── المفتاح الرئيسي ── */
groups.push({
  key: 'guard_enable', icon: '🛡️', name: 'الحماية الذكية (المفتاح الرئيسي)',
  desc: 'المفتاح الرئيسي لكل أنظمة الحماية — يجب تفعيله أولاً حتى تعمل بقية الحمايات على الرقم المربوط.',
  features: [
    ['guard_enabled', '🛡️ تفعيل نظام الحماية بالكامل', false],
    ['guard_skip_contacts', 'تجاهل أرقام قائمة الاستثناء', true],
    ['guards_skip_admins', 'تجاهل رسائل مشرفي المجموعة', true],
  ],
});

/* ── الاستثناءات ── */
groups.push({
  key: 'guard_allow', icon: '📋', name: 'قائمة الاستثناء من الحماية',
  desc: 'أرقام تُستثنى من كل أنظمة الحماية (لا تُحذف رسائلها ولا تُحظر). تُدار أيضاً من لوحة 🛡️ في تليجرام.',
  features: [
    ['guard_allow_owner', 'استثناء رسائلي أنا (الرقم المربوط)', true],
    ['guard_allow_bot_self', 'استثناء محادثة الرقم نفسه', true],
  ],
});

/* ── الحماية من الروابط ── */
groups.push({
  key: 'antilink', icon: '🚫', name: 'الحماية من الروابط',
  desc: 'حذف الروابط + تحذير المرسل، وبعد ٣ مخالفات يُحظر الرقم تلقائياً (حظر واتساب فعلي).',
  features: [
    ['antilink_private', 'حماية الخاص من الروابط', false],
    ['antilink_group', 'حماية المجموعات من الروابط', false],
    ['antilink_warn', 'تحذير المرسل مع الحذف', true],
    ['antilink_block_3_private', 'حظر المرسل بعد ٣ روابط (خاص)', false],
    ['antilink_block_3_group', 'حظر المرسل بعد ٣ روابط (مجموعات)', false],
    ['antilink_allow_owner', 'السماح لي (الرقم المربوط) بالروابط', true],
    ['antilink_delete_silent', 'حذف الرابط بصمت بلا تحذير', false],
    ['antilink_count_channel_links', 'حذف روابط قنوات واتساب أيضاً', true],
  ],
});

/* ── منع الوسائط: خاص ── */
groups.push({
  key: 'guard_priv', icon: '🔒', name: 'منع الوسائط في الخاص',
  desc: 'حذف أي نوع وسائط يُرسل في الخاص مع تحذير — فعّل ما تريد منعه فقط.',
  features: [
    ...TYPES.map(t => [`guard_priv_${t}`, `منع ${TL[t]} في الخاص`, false]),
    ['guard_private_delete', 'حذف رسائل الخاص نهائياً (كل الأنواع)', false],
    ['guard_private_warn', 'تحذير مرسل الرسائل الخاصة', true],
    ['guard_private_block_3', 'حظر مرسل الخاص بعد ٣ رسائل', false],
  ],
});

/* ── منع الوسائط: مجموعات ── */
groups.push({
  key: 'guard_grp', icon: '👥', name: 'منع الوسائط في المجموعات',
  desc: 'حذف نوع وسائط محدد من المجموعات عندما يكون رقمك مشرفاً.',
  features: TYPES.map(t => [`guard_grp_${t}`, `منع ${TL[t]} في المجموعات`, false]),
});

/* ── التفاعل التلقائي على الرسائل: الخاص ── */
groups.push({
  key: 'autoreact_priv', icon: '❤️', name: 'تفاعل تلقائي على رسائل الخاص',
  desc: 'أرسل تفاعل إيموجي تلقائي على كل رسالة واردة حسب نوعها. الإيموجي يُحدد من قسم إيموجيات التفاعل.',
  features: TYPES.map(t => [`autoreact_priv_${t}`, `تفاعل على ${TL[t]} في الخاص`, false]),
});

/* ── التفاعل التلقائي: المجموعات ── */
groups.push({
  key: 'autoreact_grp', icon: '👥', name: 'تفاعل تلقائي على رسائل المجموعات',
  desc: 'تفاعل إيموجي تلقائي على رسائل المجموعات حسب نوعها.',
  features: TYPES.map(t => [`autoreact_grp_${t}`, `تفاعل على ${TL[t]} في المجموعات`, false]),
});

/* ── التفاعل التلقائي: القنوات ── */
groups.push({
  key: 'autoreact_nl', icon: '📢', name: 'تفاعل تلقائي على منشورات القنوات',
  desc: 'تفاعل إيموجي تلقائي على منشورات قنوات واتساب حسب نوعها.',
  features: TYPES.map(t => [`autoreact_nl_${t}`, `تفاعل على ${TL[t]} في القنوات`, false]),
});

/* ── إيموجيات التفاعل ── */
groups.push({
  key: 'react_emojis', icon: '🎨', name: 'إيموجيات التفاعل التلقائي',
  desc: 'اختر الإيموجي المستخدم في كل نوع رسالة. مفتاح واحد لكل إيموجي — الآخر الافتراضي هو ❤️. يمكن تغييرها أيضاً من لوحة 🛡️ في تليجرام.',
  features: EMOJIS.map(e => [`react_emoji_${e.codePointAt(0).toString(16)}`, `الإيموجي: ${e}`, false]),
});

/* ── القراءة التلقائية ── */
groups.push({
  key: 'autoread', icon: '✅', name: 'القراءة التلقائية',
  desc: 'تعليم الرسائل الواردة كمقروءة تلقائياً حسب نوع المحادثة.',
  features: [
    ['autoread_private', 'قراءة رسائل الخاص تلقائياً', false],
    ['autoread_group', 'قراءة رسائل المجموعات تلقائياً', false],
    ['autoread_newsletter', 'قراءة منشورات القنوات تلقائياً', false],
  ],
});

/* ── القنوات ── */
groups.push({
  key: 'newsletter', icon: '📢', name: 'أدوات قنوات واتساب',
  desc: 'تفاعل وحفظ منشورات القنوات التي يتابعها رقمك المربوط.',
  features: [
    ['newsletter_react', 'تفاعل تلقائي على منشورات القنوات', false],
    ['newsletter_save_text', 'حفظ المنشورات النصية في محادثتي', false],
    ['newsletter_save_media', 'حفظ صور/فيديو القنوات في محادثتي', false],
    ['newsletter_save_poll', 'حفظ الاستفتاءات', false],
    ['newsletter_save_contact', 'حفظ جهات الاتصال المنشورة', false],
    ['newsletter_save_location', 'حفظ المواقع المنشورة', false],
    ['newsletter_save_links', 'حفظ المنشورات التي تحوي روابط', false],
  ],
});

/* ── حفظ الرسائل: خاص ── */
groups.push({
  key: 'save_priv', icon: '📥', name: 'حفظ رسائل الخاص في محادثتي',
  desc: 'إرسال نسخة من كل رسالة خاصة واردة (حسب نوعها) إلى محادثة الرقم المربوط نفسها.',
  features: TYPES.map(t => [`save_priv_${t}`, `حفظ ${TL[t]} في الخاص`, false]),
});

/* ── حفظ الرسائل: مجموعات ── */
groups.push({
  key: 'save_grp', icon: '📥', name: 'حفظ رسائل المجموعات في محادثتي',
  desc: 'إرسال نسخة من رسائل المجموعات (حسب النوع) إلى محادثة الرقم المربوط.',
  features: TYPES.map(t => [`save_grp_${t}`, `حفظ ${TL[t]} في المجموعات`, false]),
});

/* ── حفظ منشورات القنوات حسب النوع ── */
groups.push({
  key: 'save_nl', icon: '📢', name: 'حفظ منشورات القنوات حسب النوع',
  desc: 'نسخة من منشورات القنوات إلى محادثتي حسب نوع المنشور.',
  features: TYPES.map(t => [`save_nl_${t}`, `حفظ ${TL[t]} من القنوات`, false]),
});

/* ── مضاد التفجير ── */
groups.push({
  key: 'antiflood', icon: '⚡', name: 'مضاد التفجير (الفلود)',
  desc: 'منع إغراق المحادثات بالرسائل المتكررة — أكثر من ٨ رسائل خلال ١٠ ثوانٍ تعتبر تفجيراً.',
  features: [
    ['antiflood_private', 'مضاد التفجير في الخاص', false],
    ['antiflood_group', 'مضاد التفجير في المجموعات', false],
    ['antiflood_delete', 'حذف رسائل المتفجر', true],
    ['antiflood_warn', 'تحذير المتفجر', false],
    ['antiflood_strikes_3', 'حظر المتفجر بعد ٣ مرات', false],
    ['antiflood_skip_me', 'استثنائي من مضاد التفجير', true],
    ['antiflood_cooldown_reply', 'رد صامت بدل الحذف', false],
  ],
});

/* ── فلتر الكلمات ── */
groups.push({
  key: 'badwords', icon: '🤬', name: 'فلتر الكلمات الممنوعة',
  desc: 'حذف الرسائل التي تحوي كلمات ممنوعة. أضف الكلمات من لوحة 🛡️ في تليجرام (سطر لكل كلمة).',
  features: [
    ['badwords_private', 'فلتر الكلمات في الخاص', false],
    ['badwords_group', 'فلتر الكلمات في المجموعات', false],
    ['badwords_delete', 'حذف الرسالة المخالفة', true],
    ['badwords_warn', 'تحذير المرسل', true],
    ['badwords_strikes_3', 'حظر المرسل بعد ٣ مخالفات', false],
    ['badwords_ignore_caption', 'تجاهل التعليقات (الكابشن)', false],
  ],
});

/* ── مكالمات ── */
groups.push({
  key: 'calls', icon: '📞', name: 'المكالمات',
  desc: 'التعامل التلقائي مع مكالمات واتساب الواردة إلى رقمك المربوط.',
  features: [
    ['calls_reject', 'رفض المكالمات تلقائياً', false],
    ['calls_notify', 'إشعاري بالمكالمات الفائتة', false],
    ['calls_notify_group_only', 'إشعار مكالمات المجموعات فقط', false],
    ['calls_block_repeat', 'حظر المكالمات المتكررة (أكثر من ٥)', false],
  ],
});

/* ── إعدادات الحماية المتقدمة ── */
groups.push({
  key: 'guard_adv', icon: '⚙️', name: 'إعدادات الحماية المتقدمة',
  desc: 'تحكم دقيق بسلوك أنظمة الحماية والإشعارات المرافقة لها.',
  features: [
    ['guard_notify_self', 'إشعاري في محادثتي عند كل إجراء حماية', false],
    ['guard_notify_telegram', 'تنبيه في تليجرام عند إجراء الحماية', false],
    ['guard_strikes_reset', 'تصفير تحذيرات المرسل بعد ٢٤ ساعة', true],
    ['guard_log_actions', 'تسجيل إجراءات الحماية في سجل البوت', true],
    ['guard_delete_silent_all', 'حذف صامت لكل المخالفات بلا تحذيرات', false],
    ['guard_warn_mentions', 'التحذير يذكر المرسل @', true],
    ['guard_reply_quoted', 'التحذير يكون اقتباساً لرسالته', false],
  ],
});

/* ── التحميل التلقائي للروابط ── */
groups.push({
  key: 'dl_auto', icon: '⬇️', name: 'التحميل التلقائي للروابط',
  desc: 'عند وصول رابط فيديو إلى محادثات رقمك يُحمّل ويُرسل تلقائياً — بدون أي أمر. فعّل حسب المنصة أو لكل المحادثات.',
  features: [
    ['dl_auto_private', 'تحميل تلقائي في الخاص', false],
    ['dl_auto_group', 'تحميل تلقائي في المجموعات', false],
    ...PLATFORM_AUTO.map(p => [`dl_auto_${p}_priv`, `تحميل تلقائي ${PL_LABELS[p]} في الخاص`, false]),
    ...PLATFORM_AUTO.map(p => [`dl_auto_${p}_grp`, `تحميل تلقائي ${PL_LABELS[p]} في المجموعات`, false]),
  ],
});

export const GUARD_GROUPS = groups;
export const GUARD_FEATURE_COUNT = groups.reduce((n, g) => n + g.features.length, 0);
export { TYPES, TL, EMOJIS };
