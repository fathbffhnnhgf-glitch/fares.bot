// referral-flow.js — 👥 صرف مكافأة الدعوة (50 عملة) بعد تأكيد الاشتراك الإجباري
// ─────────────────────────────────────────────────────────────────────────────
// التدفّق:
//   شخص يفتح رابط الدعوة  https://t.me/Faresw_bot?start=ref_<id>
//     → يضغط START  → يمرّ على الاشتراك الإجباري (middleware في bot.js)
//     → بعد التأكد من الاشتراك (أو ضغط زر «تحققت من الاشتراك»)
//     → تُصرف 50 عملة لصاحب الرابط مرة واحدة فقط لهذا الشخص
//     → يصل إشعار لصاحب الرابط في البوت، ورسالة ترحيب للشخص الجديد.
// كل الحالات محفوظة في db.web.referrals (لا تتكرر بعد إعادة التشغيل).
// ─────────────────────────────────────────────────────────────────────────────
import { config } from '../config.js';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';
import { wallet } from '../wa/channel-likes.js';
import {
  parseRefPayload, setPending, getPending, clearPending, creditReferral, referredAs,
} from '../db/referrals.js';

const nfmt = (n) => Number(n || 0).toLocaleString('en-US');

/** إضافة عملات لمحفظة مستخدم (تُستخدم كدالة credit في creditReferral) */
function creditCoins(uid, amount) {
  const w = wallet(uid);
  w.coins = Math.max(0, Math.round(Number(w.coins || 0) + Number(amount || 0)));
  w.earned = Math.round(Number(w.earned || 0) + Number(amount || 0));
  db.save(80);
  return w.coins;
}

/**
 * يقرأ حمولة /start ويحفظ الداعي كـ«معلّق» لهذا المستخدم.
 * يُستدعى من middleware قبل فحص الاشتراك (لأنه قد لا يصل إلى معالج /start).
 */
export function rememberInvite(ctx) {
  try {
    const text = String(ctx?.message?.text || '');
    const m = text.match(/^\/start(?:@\w+)?(?:\s+(.+))?$/);
    if (!m) return '';
    const ref = parseRefPayload(m[1]);
    if (!ref) return '';
    if (String(ref) === String(ctx.from?.id || '')) return ''; // دعوة النفس
    setPending(ctx.from.id, ref);
    return ref;
  } catch {
    return '';
  }
}

/**
 * يصرف المكافأة إن كان هناك دعوة معلّقة لهذا المستخدم.
 * @returns {Promise<{ok:boolean, code?:string, refId?:string, coins?:number}>}
 */
export async function creditPendingInvite(ctx) {
  if (!config.referralEnabled) return { ok: false, code: 'DISABLED' };
  const uid = String(ctx.from?.id || '');
  if (!uid) return { ok: false, code: 'NO_USER' };
  const refId = getPending(uid);
  if (!refId) return { ok: false, code: 'NO_PENDING' };

  const res = creditReferral({
    newUid: uid,
    refId,
    reward: config.referralReward,
    credit: creditCoins,
  });

  if (!res.ok) {
    /* حالات نهائية: لا داعي لتكرار المحاولة في كل رسالة */
    if (['ALREADY', 'SELF', 'REF_BANNED', 'USER_BANNED', 'ZERO'].includes(res.code)) clearPending(uid);
    logger.info('referral', `skip uid=${uid} ref=${refId} code=${res.code}`);
    return res;
  }

  logger.info('referral', `credited uid=${uid} ref=${refId} +${res.coins}`);

  /* إشعار صاحب رابط الدعوة */
  const newName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || 'مستخدم جديد';
  const newUser = ctx.from?.username ? `@${ctx.from.username}` : `\`${uid}\``;
  try {
    await ctx.api.sendMessage(refId,
      '🎉 <b>دعوة ناجحة — وصلك رصيد!</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━\n' +
      `👤 المستخدم الجديد: ${escapeHtml(newName)} (${newUser})\n` +
      `🪙 مكافأتك: <b>+${nfmt(res.coins)}</b> عملة\n` +
      `◈ رصيدك الآن: <b>${nfmt(res.balance)}</b> عملة\n` +
      '━━━━━━━━━━━━━━━━━━━━━━\n' +
      '💡 كل شخص جديد يدخل من رابطك و يشترك في قناة الاشتراك الإجباري = 50 عملة لك.\n' +
      'استخدم عملاتك لتفاعلات قناتك أو لخدمات البوت.',
      { parse_mode: 'HTML' },
    );
  } catch (e) {
    logger.warn('referral', `notify referrer failed: ${e?.message || e}`);
  }

  /* رسالة للشخص الجديد */
  try {
    if (ctx.chat) {
      await ctx.api.sendMessage(ctx.chat.id,
        '🎁 <b>تم قبول دعوتك</b>\n\n' +
        'أهلاً بك 👋 تم تسجيلك بنجاح عبر رابط دعوة.\n' +
        '🔗 يمكنك الآن إنشاء رابط دعوتك الخاص وربح <b>50 عملة</b> عن كل شخص جديد يدخل منه.\n\n' +
        'افتح «🪙 العملات والتفاعلات» ← «👥 رابط دعوتي».',
        { parse_mode: 'HTML' },
      );
    }
  } catch { /* قد يكون المستخدم حظر البوت */ }

  return res;
}

/** إحصاء دعوات مستخدم + هل دُعي هو نفسه من أحد */
export function inviteStats(uid) {
  return { ...referredAs(uid) };
}

export function escapeHtml(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * فحص جاهزية قنوات الاشتراك الإجباري: البوت يجب أن يكون مشرفاً فيها.
 * @returns {Promise<Array<{id:string,title:string,ok:boolean,error?:string}>>}
 */
export async function checkForceSubChannels(api) {
  const subs = db.get().dev.forceSub || [];
  const out = [];
  for (const ch of subs) {
    try {
      const me = await api.getMe();
      const member = await api.getChatMember(ch.id, me.id);
      const ok = ['administrator', 'creator'].includes(member.status);
      out.push({ id: ch.id, title: ch.title || ch.link || ch.id, ok, status: member.status });
    } catch (e) {
      out.push({ id: ch.id, title: ch.title || ch.link || ch.id, ok: false, error: String(e?.message || e).slice(0, 80) });
    }
  }
  return out;
}

/** هل اشترك المستخدم فعلاً في كل القنوات؟ */
export async function missingSubscriptions(api, userId) {
  const subs = db.get().dev.forceSub || [];
  const missing = [];
  for (const ch of subs) {
    try {
      const m = await api.getChatMember(ch.id, userId);
      const bad = ['left', 'kicked'].includes(m.status) || (m.status === 'restricted' && !m.is_member);
      if (bad) missing.push(ch);
    } catch {
      missing.push(ch);
    }
  }
  return missing;
}

export default {
  rememberInvite, creditPendingInvite, inviteStats, checkForceSubChannels, missingSubscriptions, escapeHtml,
};
