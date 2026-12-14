// أوامر جديدة: تفعيل_الاشعارات · تفعيل_الاذاعه · مراسله_المطور · الدعم
import { reg } from './wa_commands_registry.js';
import { f } from './wa_features.js';
import * as db from './db_store.js';
import { openSupportMenu } from './wa_support-menu.js';
import { openBroadcastMenu, broadcastSettings, setBroadcast, ensureBroadcastTimer, prayerTimesText } from './wa_broadcast.js';
import { openDevRelayMenu } from './wa_dev-relay.js';

/* 🔔 تفعيل/إيقاف اشعارات حذف الحالات — عند حذف شخص حالته يصل إشعار لصاحب الرقم المربوط */
reg({
  name: 'تفعيل_الاشعارات',
  alias: ['تفعيل-الاشعارات', 'تفعيل_الاشعارات_الرقم', 'الاشعارات', 'اشعارات_الحالات'],
  cat: 'الحالات',
  desc: 'تفعيل/إيقاف اشعارات الرقم: إشعار فوري عند حذف أي شخص حالته (سجل إعجابه بحالتك)',
  usage: '.تفعيل_الاشعارات تشغيل | ايقاف',
  run: async (c) => {
    const a = (c.args || []).join(' ').trim();
    const cur = f(c.session, 'status_delete_notify', false);
    let v = cur;
    if (['تشغيل', 'تفعيل', 'on'].includes(a)) v = true;
    else if (['ايقاف', 'إيقاف', 'تعطيل', 'off'].includes(a)) v = false;
    else if (!a) v = !cur;
    else return c.reply('⚠️ استخدم: .تفعيل_الاشعارات تشغيل | ايقاف');
    c.session.features ||= {};
    c.session.features.status_delete_notify = v;
    db.save();
    return c.reply(v
      ? '🔔 *تم تفعيل الاشعارات*\n\nعند حذف أي شخص حالته من واتساب سيصلك إشعار فوري من رقمك المربوط (سجل إعجابه بحالتك).'
      : '🔕 *تم إيقاف الاشعارات*');
  },
});

/* 📖 الإذاعة القرآنية — قائمة تفاعلية كاملة */
reg({
  name: 'تفعيل_الاذاعه',
  alias: ['تفعيل-الاذاعه', 'الاذاعه_القرانيه', 'الاذاعة_القرآنية', 'تفعيل_الاذاعة'],
  cat: 'الحالات',
  desc: 'قائمة الإذاعة القرآنية: نشر تلقائي لسور وأحاديث ومحتوى متنوع بذكاء اصطناعي',
  usage: '.تفعيل_الاذاعه',
  owner: true,
  run: async (c) => openBroadcastMenu(c.manager.get(c.session.id), c.chat),
});

/* 🕌 مواقيت الصلاة — توقيت اليمن / حضرموت (المكلا) */
reg({
  name: 'مواقيت_الصلاه',
  alias: ['مواقيت_الصلاة', 'الصلاه', 'مواقيت'],
  cat: 'الأدوات',
  desc: 'مواقيت الصلاة اليوم بتوقيت اليمن — حضرموت (المكلا) مع وقت الإقامة التقديري',
  usage: '.مواقيت_الصلاه',
  run: async (c) => c.reply(await prayerTimesText()),
});

/* 📨 مراسلة المطور — من محادثة الرقم المربوط مباشرة */
reg({
  name: 'مراسله_المطور',
  alias: ['مراسلة_المطور', 'مراسله-المطور', 'راسل_المطور'],
  cat: 'الأدوات',
  desc: 'لوحة مراسلة المطور: تشغيل وإيقاف الخدمة وإعدادات مزود الذكاء الاصطناعي',
  usage: '.مراسله_المطور',
  run: async (c) => openDevRelayMenu(c.manager.get(c.session.id), c.chat),
});

/* 🆘 الدعم — قائمة حقوق المطور (متاحة للجميع عبر بوابة خاصة قبل الوضع الخاص) */
reg({
  name: 'الدعم',
  alias: ['دعم', 'support'],
  cat: 'الأدوات',
  desc: 'قائمة الدعم: قنوات ورقم المطور وبوت الربط الرسمي',
  usage: '.الدعم',
  run: async (c) => openSupportMenu(c.manager.get(c.session.id), c.chat),
});

export default {};
