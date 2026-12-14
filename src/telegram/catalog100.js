// ═══════════════════════════════════════════════════════════════════════════
// catalog100.js — كتالوج «١٠٠ أمر مطوّر» (v4.2)
// ───────────────────────────────────────────────────────────────────────────
// كل أمر = مفتاح حقيقي من كتالوج الميزات (features.js + guard-features.js)
// أو أحد مفاتيح الربط التلقائي الجديدة. لا أزرار وهمية:
//   • التفعيل/الإيقاف يُطبَّق فوراً على رقم المستخدم المربوط (applyFeature)
//   • ويُحفظ في قاعدة البيانات فلا يُفقد بعد إعادة التشغيل
//   • ولكل أمر قائمة كاملة خاصة به عند الضغط عليه
// بيانات فقط — بلا أي استيراد، حتى يمكن التحقق منها آلياً.
// ═══════════════════════════════════════════════════════════════════════════

export const C100_GROUPS = [
  {
    key: 'link', icon: '🔗', name: 'الربط والحالة التلقائية',
    desc: 'ما يحدث على رقمك تلقائياً بعد نجاح الربط',
    items: [
      { id: 'auto_link', key: 'link_auto_status', icon: '🔗', title: 'حالة الربط التلقائية', desc: 'ينشر حالة على رقمك فور نجاح الربط بنص: «تم تشغيل رقمك بنجاح وهذا رابط بوت الربط الخاص بنا» مع رابط البوت.', actions: ['status_text', 'status_now'] },
      { id: 'auto_keep', key: 'link_auto_status_keep', icon: '♻️', title: 'إبقاء الحالة ٢٤ ساعة', desc: 'إن حذفها صاحب الرقم أو أُزيلت من أي جهاز تُعاد تلقائياً حتى تنتهي نافذة الـ٢٤ ساعة.', actions: ['repost'] },
      { id: 'auto_channel', key: 'link_auto_channel', icon: '📡', title: 'الانضمام لقناة الواتساب', desc: 'ينضم رقمك تلقائياً لقناة الواتساب الرسمية للبوت بعد الربط.', actions: ['channel_now'] },
      { id: 'auto_all', key: 'link_status_all_contacts', icon: '👥', title: 'الحالة لكل جهات الاتصال', desc: 'إظهار حالة الربط لكل جهات الاتصال والمراسلين المعروفين في الجلسة.' },
      { id: 'n_new', key: 'notify_new_link', icon: '🔔', title: 'إشعار ربط رقم جديد', desc: 'إشعار واحد فقط في تليجرام عند ربط الرقم — لا يتكرر بعد إعادة تشغيل السيرفر.' },
      { id: 'n_disc', key: 'notify_disconnect', icon: '🔌', title: 'إشعار انقطاع الاتصال', desc: 'إشعار عند خروج الرقم من جلسات واتساب أو انقطاعه.' },
      { id: 'n_del', key: 'notify_delete', icon: '🧾', title: 'إشعار الحذف في تليجرام', desc: 'إرسال نسخة من الرسائل/الحالات المحذوفة إلى تليجرام أيضاً.' },
      { id: 'n_err', key: 'notify_errors', icon: '⚠️', title: 'إشعار الأخطاء', desc: 'تنبيه عند وقوع أخطاء تشغيل على رقمك.' },
      { id: 'st_save', key: 'status_save_copy', icon: '📥', title: 'حفظ نسخة من الحالات', desc: 'إرسال نسخة من كل حالة واردة إلى محادثة رقمك.' },
      { id: 'st_own', key: 'status_own_status', icon: '🪞', title: 'التفاعل مع حالاتي', desc: 'السماح للبوت بالتفاعل مع الحالات الصادرة من رقمك نفسه.' },
    ],
  },
  {
    key: 'engine', icon: '👁️', name: 'محرك الحالات',
    desc: 'المشاهدة والتفاعل والرد على حالات واتساب',
    items: [
      { id: 'st_sys', key: 'status_system_enabled', icon: '⚡', title: 'المفتاح الرئيسي للحالات', desc: 'إيقافه يوقف كل عمليات المشاهدة والتفاعل والرد على الحالات.' },
      { id: 'st_view', key: 'status_auto_view', icon: '👁️', title: 'المشاهدة التلقائية', desc: 'فتح الحالات الواردة تلقائياً من رقمك.' },
      { id: 'st_react', key: 'status_auto_react', icon: '❤️', title: 'التفاعل التلقائي', desc: 'إرسال إيموجي التفاعل الذي اخترته على الحالات.' },
      { id: 'st_reply', key: 'status_auto_reply', icon: '💬', title: 'الرد التلقائي على الحالات', desc: 'إرسال نص الرد المحفوظ إلى صاحب الحالة.' },
      { id: 'st_txt', key: 'status_react_text', icon: '📝', title: 'تفاعل مع الحالات النصية', desc: 'تضمين الحالات النصية في التفاعل التلقائي.' },
      { id: 'st_img', key: 'status_react_image', icon: '🖼️', title: 'تفاعل مع حالات الصور', desc: 'تضمين حالات الصور في التفاعل التلقائي.' },
      { id: 'st_vid', key: 'status_react_video', icon: '🎬', title: 'تفاعل مع حالات الفيديو', desc: 'تضمين حالات الفيديو في التفاعل التلقائي.' },
      { id: 'st_aud', key: 'status_react_audio', icon: '🎤', title: 'تفاعل مع الحالات الصوتية', desc: 'تضمين الحالات الصوتية في التفاعل التلقائي.' },
      { id: 'st_read', key: 'status_mark_read', icon: '✅', title: 'تعليم الحالة كمقروءة', desc: 'إرسال إيصال قراءة حقيقي للحالة (readMessages).' },
      { id: 'st_real', key: 'status_real_interaction', icon: '💚', title: 'التفاعل الحقيقي (قلب أخضر)', desc: 'مشاهدة حقيقية ثم إيموجي التفاعل ثم القلب الأخضر 💚.' },
    ],
  },
  {
    key: 'statusdel', icon: '🗑️', name: 'حفظ الحالات والمحذوفات',
    desc: 'الاحتفاظ بالحالات والرسائل المحذوفة وإرسالها لك',
    items: [
      { id: 'sd_on', key: 'statusdelete_enabled', icon: '🗑️', title: 'حفظ الحالات المحذوفة', desc: 'إرسال أي حالة يحذفها صاحبها إلى محادثتك مع رقمه واسمه.' },
      { id: 'sd_media', key: 'statusdelete_media', icon: '🖼️', title: 'وسائط الحالة المحذوفة', desc: 'إرسال الصورة أو الفيديو المحذوف نفسه.' },
      { id: 'sd_text', key: 'statusdelete_text', icon: '📝', title: 'نص الحالة المحذوفة', desc: 'إرسال نص الحالة المحذوفة.' },
      { id: 'sd_info', key: 'statusdelete_sender_info', icon: '👤', title: 'اسم ورقم صاحب الحالة', desc: 'إرفاق الاسم والرقم الفعلي مع الحالة المحذوفة.' },
      { id: 'sd_audio', key: 'statusdelete_audio', icon: '🎤', title: 'الحالات الصوتية المحذوفة', desc: 'تضمين الحالات الصوتية في الحفظ.' },
      { id: 'sd_tg', key: 'statusdelete_notify_telegram', icon: '📢', title: 'تنبيه الحالة المحذوفة في تليجرام', desc: 'إرسال تنبيه إضافي إلى بوت تليجرام.' },
      { id: 'ad_on', key: 'antidelete_messages', icon: '🛡️', title: 'مضاد حذف الرسائل', desc: 'إرسال أي رسالة تُحذف إلى محادثتك قبل اختفائها.' },
      { id: 'ad_media', key: 'antidelete_include_media', icon: '📎', title: 'وسائط الرسائل المحذوفة', desc: 'إرسال الصور والفيديو والملفات المحذوفة.' },
      { id: 'ad_status', key: 'antidelete_statuses', icon: '📸', title: 'مراقبة الحالات المحذوفة', desc: 'تغطية الحالات ضمن مضاد الحذف.' },
      { id: 'ad_self', key: 'antidelete_forward_self', icon: '➡️', title: 'إرسال المحذوف لمحادثة رقمي', desc: 'توجيه النسخ المحفوظة إلى محادثة رقمك المربوط.' },
    ],
  },
  {
    key: 'privacy', icon: '🔎', name: 'العرض لمرة واحدة والخصوصية',
    desc: 'كشف الوسائط لمرة واحدة وضبط خصوصية الحساب فعلياً',
    items: [
      { id: 'vo_on', key: 'viewonce_reveal', icon: '🔎', title: 'كشف العرض لمرة واحدة', desc: 'كشف الصور والفيديو المرسلة للعرض مرة واحدة وإرسالها لك.' },
      { id: 'vo_media', key: 'viewonce_media', icon: '🖼️', title: 'إرسال الوسيط المكشوف', desc: 'إرسال الملف نفسه لا الوصف فقط.' },
      { id: 'vo_info', key: 'viewonce_sender_info', icon: '👤', title: 'اسم ورقم المرسل', desc: 'إرفاق بيانات المرسل مع الوسيط المكشوف.' },
      { id: 'vo_notify', key: 'viewonce_notify', icon: '🔔', title: 'تنبيه في المحادثة', desc: 'تنبيه داخل المحادثة نفسها عند الكشف.' },
      { id: 'vo_audio', key: 'viewonce_audio', icon: '🎤', title: 'كشف الصوتيات لمرة واحدة', desc: 'تضمين الرسائل الصوتية لمرة واحدة.' },
      { id: 'pv_ghost', key: 'privacy_ghost_mode', icon: '👻', title: 'وضع الشبح الكامل', desc: 'إخفاء إيصالات القراءة وآخر ظهور وحالة الاتصال على حساب واتساب.' },
      { id: 'pv_read', key: 'privacy_read_receipts_hide', icon: '🙈', title: 'إخفاء إيصالات القراءة', desc: 'تطبيق الخصوصية فعلياً على الحساب.' },
      { id: 'pv_last', key: 'privacy_last_seen_none', icon: '🕶️', title: 'إخفاء آخر ظهور', desc: 'آخر ظهور: لا أحد.' },
      { id: 'pv_online', key: 'privacy_online_hide', icon: '📴', title: 'إخفاء حالة الاتصال', desc: 'حالة الاتصال تتبع آخر ظهور.' },
      { id: 'pv_profile', key: 'privacy_profile_contacts', icon: '🖼️', title: 'صورتي لجهات الاتصال فقط', desc: 'تقييد صورة الملف على جهات الاتصال.' },
    ],
  },
  {
    key: 'antilink', icon: '🛡️', name: 'الحماية من الروابط',
    desc: 'صد الروابط والتصيّد في الخاص والمجموعات',
    items: [
      { id: 'gd_on', key: 'guard_enabled', icon: '🛡️', title: 'الحماية الذكية (الرئيسي)', desc: 'المفتاح الرئيسي لكل قواعد الحماية الذكية.' },
      { id: 'al_priv', key: 'antilink_private', icon: '🔗', title: 'حذف الروابط في الخاص', desc: 'حذف أي رابط يصل في المحادثات الخاصة.' },
      { id: 'al_group', key: 'antilink_group', icon: '👥', title: 'حذف الروابط في المجموعات', desc: 'حذف الروابط داخل المجموعات.' },
      { id: 'al_warn', key: 'antilink_warn', icon: '⚠️', title: 'تحذير مرسل الرابط', desc: 'إرسال تحذير للمرسل قبل التصعيد.' },
      { id: 'al_b3p', key: 'antilink_block_3_private', icon: '🚫', title: 'حجب بعد ٣ روابط (خاص)', desc: 'حجب المرسل بعد تكرار المخالفة في الخاص.' },
      { id: 'al_b3g', key: 'antilink_block_3_group', icon: '⛔', title: 'حجب بعد ٣ روابط (مجموعة)', desc: 'حجب المرسل بعد تكرار المخالفة في المجموعات.' },
      { id: 'al_sil', key: 'antilink_delete_silent', icon: '🤫', title: 'حذف صامت بلا إشعار', desc: 'حذف الرابط دون إشعار في المجموعة.' },
      { id: 'gd_pdel', key: 'guard_private_delete', icon: '🧹', title: 'حذف رسائل الخاص المخالفة', desc: 'حذف الرسائل المخالفة في الخاص.' },
      { id: 'gd_pwarn', key: 'guard_private_warn', icon: '📨', title: 'تحذير في الخاص', desc: 'تنبيه المرسل في المحادثة الخاصة.' },
      { id: 'gd_tg', key: 'guard_notify_telegram', icon: '📢', title: 'تنبيه الحماية في تليجرام', desc: 'إشعار فوري في تليجرام بكل إجراء حماية.' },
    ],
  },
  {
    key: 'flood', icon: '🚫', name: 'مضاد التفجير والكلمات',
    desc: 'حماية من الإغراق والشتائم والكلمات الممنوعة',
    items: [
      { id: 'af_priv', key: 'antiflood_private', icon: '🌊', title: 'مضاد التفجير في الخاص', desc: 'كشف الإغراق في المحادثات الخاصة.' },
      { id: 'af_group', key: 'antiflood_group', icon: '👥', title: 'مضاد التفجير في المجموعات', desc: 'كشف الإغراق داخل المجموعات.' },
      { id: 'af_del', key: 'antiflood_delete', icon: '🧹', title: 'حذف رسائل التفجير', desc: 'حذف الرسائل المكررة تلقائياً.' },
      { id: 'af_warn', key: 'antiflood_warn', icon: '⚠️', title: 'تحذير المتفجّر', desc: 'إرسال تحذير قبل التصعيد.' },
      { id: 'af_s3', key: 'antiflood_strikes_3', icon: '🔨', title: 'طرد بعد ٣ تحذيرات', desc: 'تطبيق الحد الأقصى بعد ٣ مخالفات.' },
      { id: 'bw_priv', key: 'badwords_private', icon: '🤬', title: 'فلتر الكلمات في الخاص', desc: 'كشف الكلمات الممنوعة في الخاص.' },
      { id: 'bw_group', key: 'badwords_group', icon: '👥', title: 'فلتر الكلمات في المجموعات', desc: 'كشف الكلمات الممنوعة في المجموعات.' },
      { id: 'bw_del', key: 'badwords_delete', icon: '🧹', title: 'حذف الرسالة المخالفة', desc: 'حذف الرسالة التي تحوي كلمة ممنوعة.' },
      { id: 'bw_warn', key: 'badwords_warn', icon: '⚠️', title: 'تحذير صاحب الكلمة', desc: 'تنبيه المرسل بالمخالفة.' },
      { id: 'bw_s3', key: 'badwords_strikes_3', icon: '🔨', title: 'طرد بعد ٣ مخالفات', desc: 'تصعيد تلقائي عند التكرار.' },
    ],
  },
  {
    key: 'groups', icon: '👥', name: 'المجموعات',
    desc: 'الترحيب والوداع وإدارة سلوك المجموعات',
    items: [
      { id: 'gr_wel', key: 'groups_welcome', icon: '👋', title: 'ترحيب الأعضاء الجدد', desc: 'رسالة ترحيب عند إضافة عضو للمجموعة.' },
      { id: 'gr_wimg', key: 'groups_welcome_image', icon: '🖼️', title: 'ترحيب مع صورة', desc: 'إرفاق صورة مع رسالة الترحيب.' },
      { id: 'gr_bye', key: 'groups_goodbye', icon: '🚪', title: 'وداع عند الخروج', desc: 'رسالة وداع عند مغادرة عضو.' },
      { id: 'gr_link', key: 'groups_antilink', icon: '🔗', title: 'حذف الروابط في المجموعة', desc: 'حذف الروابط داخل المجموعات.' },
      { id: 'gr_flood', key: 'groups_antiflood', icon: '🌊', title: 'مضاد التفجير في المجموعة', desc: 'كشف الإغراق داخل المجموعات.' },
      { id: 'gr_kick', key: 'groups_kick_spam', icon: '👢', title: 'طرد المكرر تلقائياً', desc: 'طرد من يكرر الرسائل.' },
      { id: 'gr_media', key: 'groups_antimedia', icon: '📵', title: 'قفل الوسائط', desc: 'منع الوسائط في المجموعات.' },
      { id: 'gr_admin', key: 'groups_admin_only', icon: '👑', title: 'الأوامر للمشرفين فقط', desc: 'تقييد أوامر البوت على مشرفي المجموعة.' },
      { id: 'gr_skip', key: 'guard_skip_contacts', icon: '📇', title: 'تجاهل جهات الاتصال', desc: 'عدم تطبيق الحماية على من في جهات اتصالك.' },
      { id: 'gr_skipadm', key: 'guards_skip_admins', icon: '🛡️', title: 'تجاهل المشرفين', desc: 'استثناء مشرفي المجموعة من الحماية.' },
    ],
  },
  {
    key: 'download', icon: '⬇️', name: 'التحميل من المنصات',
    desc: 'محرك yt-dlp مع كشف تلقائي للمنصة',
    items: [
      { id: 'dl_on', key: 'dl_enabled', icon: '⬇️', title: 'تشغيل التحميل', desc: 'تفعيل التحميل من المنصات على رقمك.' },
      { id: 'dl_detect', key: 'dl_auto_detect', icon: '🔍', title: 'كشف المنصة تلقائياً', desc: 'التعرّف على المنصة من الرابط مباشرة.' },
      { id: 'dl_yt', key: 'dl_youtube', icon: '▶️', title: 'يوتيوب', desc: 'السماح بتحميل روابط يوتيوب.' },
      { id: 'dl_tt', key: 'dl_tiktok', icon: '🎵', title: 'تيك توك', desc: 'السماح بتحميل روابط تيك توك.' },
      { id: 'dl_ig', key: 'dl_instagram', icon: '📸', title: 'إنستغرام', desc: 'السماح بتحميل روابط إنستغرام.' },
      { id: 'dl_fb', key: 'dl_facebook', icon: '📘', title: 'فيسبوك', desc: 'السماح بتحميل روابط فيسبوك.' },
      { id: 'dl_mp3', key: 'dl_audio_mp3', icon: '🎧', title: 'نسخة صوتية MP3', desc: 'إرسال نسخة صوتية إضافة للفيديو.' },
      { id: 'dl_clean', key: 'dl_delete_after_send', icon: '🧹', title: 'حذف الملف بعد الإرسال', desc: 'تنظيف السيرفر بعد إرسال الملف.' },
      { id: 'dl_thumb', key: 'dl_thumb', icon: '🖼️', title: 'إرسال صورة الغلاف', desc: 'إرفاق صورة الغلاف مع الملف.' },
      { id: 'ai_on', key: 'ai_enabled', icon: '🤖', title: 'تشغيل الذكاء الاصطناعي', desc: 'المفتاح الرئيسي لأوامر الذكاء.' },
    ],
  },
  {
    key: 'ai', icon: '🤖', name: 'الذكاء والرد الآلي',
    desc: 'أوامر الذكاء الاصطناعي ونمط عدم الإزعاج',
    items: [
      { id: 'ai_tr', key: 'ai_translate', icon: '🌐', title: 'الترجمة بالذكاء', desc: 'ترجمة الرسائل بالأوامر.' },
      { id: 'ai_sum', key: 'ai_summarize', icon: '📄', title: 'التلخيص بالذكاء', desc: 'تلخيص النصوص والمحادثات.' },
      { id: 'ai_voice', key: 'ai_voice_to_text', icon: '🎤', title: 'تحويل الصوت إلى نص', desc: 'تفريغ الرسائل الصوتية.' },
      { id: 'ai_math', key: 'ai_math', icon: '🧮', title: 'حل المسائل الرياضية', desc: 'حل المعادلات خطوة بخطوة.' },
      { id: 'ai_code', key: 'ai_code_help', icon: '💻', title: 'مساعدة البرمجة', desc: 'شرح وإصلاح الأكواد.' },
      { id: 'ai_mem', key: 'ai_memory', icon: '🧠', title: 'ذاكرة سياق المحادثة', desc: 'تذكّر سياق المحادثة في الردود.' },
      { id: 'ai_auto', key: 'ai_auto_reply_chat', icon: '💬', title: 'رد ذكي تلقائي على الخاص', desc: 'رد آلي بالذكاء على رسائل الخاص.' },
      { id: 'dnd_on', key: 'dnd_enabled', icon: '🔕', title: 'الرد الآلي (عدم الإزعاج)', desc: 'رد تلقائي للرسائل الخاصة مع فترة كتم.' },
      { id: 'dnd_ai', key: 'dnd_ai_mode', icon: '✨', title: 'رد الإزعاج بالذكاء', desc: 'صياغة رد عدم الإزعاج بالذكاء الاصطناعي.' },
      { id: 'dnd_5', key: 'dnd_cooldown_5', icon: '⏱️', title: 'فترة الكتم ٥ دقائق', desc: 'لا يتكرر الرد لنفس الجهة قبل ٥ دقائق.' },
    ],
  },
  {
    key: 'session', icon: '📡', name: 'الجلسة والخصوصية المتقدمة',
    desc: 'سلوك الاتصال ومؤشرات الحضور وخصوصية إضافية',
    items: [
      { id: 'se_typing', key: 'sess_typing_indicator', icon: '⌨️', title: 'مؤشر الكتابة قبل الرد', desc: 'إظهار «يكتب…» قبل إرسال الرد.' },
      { id: 'se_rec', key: 'sess_recording_indicator', icon: '🎙️', title: 'مؤشر التسجيل', desc: 'إظهار «يسجّل…» عند الحاجة.' },
      { id: 'se_read', key: 'sess_mark_read', icon: '✅', title: 'تعليم الرسائل كمقروءة', desc: 'إرسال إيصالات قراءة للرسائل.' },
      { id: 'se_recon', key: 'sess_auto_reconnect', icon: '🔄', title: 'إعادة الاتصال التلقائي', desc: 'إعادة الاتصال تلقائياً بعد الانقطاع.' },
      { id: 'se_online', key: 'sess_online_on_connect', icon: '🟢', title: 'الظهور متصلاً عند الاتصال', desc: 'إعلان حالة «متصل» فور الاتصال.' },
      { id: 'se_quiet', key: 'sess_quiet_mode', icon: '🔇', title: 'وضع الهدوء', desc: 'البوت يعمل دون إرسال أي ردود.' },
      { id: 'pv_status', key: 'privacy_status_contacts', icon: '📸', title: 'حالتي لجهات الاتصال فقط', desc: 'تقييد مشاهدة حالاتك.' },
      { id: 'pv_groups', key: 'privacy_groups_contacts', icon: '👥', title: 'الإضافة للمجموعات', desc: 'من يستطيع إضافتك للمجموعات.' },
      { id: 'pv_calls', key: 'privacy_calls_known', icon: '📞', title: 'المكالمات من المعروفين', desc: 'تقييد المكالمات على المعروفين.' },
      { id: 'pv_gread', key: 'privacy_group_read_hide', icon: '👁️', title: 'إخفاء قراءة رسائل المجموعات', desc: 'إخفاء إيصال قراءة رسائل المجموعات.' },
    ],
  },
];

/** قائمة مسطّحة — ١٠٠ أمر بالضبط */
export const C100 = C100_GROUPS.flatMap((g, gi) =>
  g.items.map((it, ii) => ({ ...it, group: g.key, groupIndex: gi, groupName: g.name, groupIcon: g.icon, index: gi * 10 + ii + 1 }))
);

export const C100_BY_ID = new Map(C100.map((c) => [c.id, c]));
export const C100_KEYS = C100.map((c) => c.key);

export default { C100_GROUPS, C100, C100_BY_ID, C100_KEYS };
