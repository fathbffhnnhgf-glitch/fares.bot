// status-recovery.js — ★ مشاهدة وتفاعل تلقائي على كل حالة لم تُعالج بعد إعادة التشغيل
// ─────────────────────────────────────────────────────────────────────────────
// المشكلة: خلال إعادة تشغيل السيرفر تصل حالات جديدة، أو تصل حالة ويُقطع الاتصال
// قبل مشاهدة/تفاعل البوت عليها ⇒ تبقى بلا مشاهدة ولا إيموجي.
// الحل:
//  1) كل حالة تصل (notify أو append/replay) تُسجَّل في jobs.json كـ pending
//     (مفتاح الحالة + صاحبها + وقتها) قبل أي معالجة.
//  2) عند «تمّت المعالجة» تُعلَّم done فلا تتكرر أبداً.
//  3) بعد فتح الاتصال (وبعد كل إعادة تشغيل) يُعاد تشغيل كل pending عمره < ٢٤ ساعة:
//     readMessages ← تفاعل الإيموجي (أو التفعيل الحقيقي) بفاصل زمني بين كل حالة.
import * as jobs from './db_jobs.js';
import logger from './utils_logger.js';
import { f } from './wa_features.js';
import { parseEmojiList } from './utils_emojis.js';
import { sendStatusReaction, sendStatusReactionGroup, readStatusViewed } from './wa_status-reactions.js';
import { resolveHeartEmoji } from './wa_heart-color.js';
import { statusSystemEnabled } from './wa_status-settings.js';
import { realInteractionEnabled, realInteract } from './wa_status-own.js';

export const STATUS_JID = 'status@broadcast';
const STATUS_TTL = 24 * 60 * 60 * 1000;
const GAP_MS = 350;   // ★ v8.2: فاصل أقصر — الحالات المتراكمة تُشاهد أسرع

const wait = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const normJid = (j) => String(j || '').replace(/:\d+(?=@)/, '');

/** يُستدعى عند وصول أي حالة: يحفظها كـ pending (بلا تكرار) */
export function noteStatus(rt, msg) {
  try {
    const key = msg?.key;
    if (!rt?.rec || key?.remoteJid !== STATUS_JID || !key?.id) return null;
    const ts = Number(msg.messageTimestamp || 0) * 1000 || Date.now();
    if (Date.now() - ts > STATUS_TTL) return null;
    return jobs.queueStatus(rt.id, {
      id: key.id,
      participant: normJid(key.participant || ''),
      participantAlt: normJid(key.participantAlt || ''),
      fromMe: !!key.fromMe,
      ts,
    });
  } catch (e) {
    logger.warn('status-recovery', `note: ${e.message}`);
    return null;
  }
}

/** بعد نجاح المشاهدة/التفاعل: علّمها done حتى لا تتكرر */
export function markStatusHandled(rt, msg) {
  try {
    const id = msg?.key?.id;
    if (!rt?.rec || !id) return;
    jobs.setStatusState(rt.id, id, 'done');
  } catch { /* معزول */ }
}

/** يبني رسالة وهمية كافية للتفاعل (المفتاح فقط هو ما يحتاجه واتساب) */
function pseudoMessage(entry) {
  return {
    key: {
      remoteJid: STATUS_JID,
      id: entry.id,
      fromMe: false,
      participant: entry.participant || undefined,
      participantAlt: entry.participantAlt || undefined,
    },
    message: { conversation: '' },
    messageTimestamp: Math.floor(Number(entry.ts || Date.now()) / 1000),
  };
}

/**
 * يعالج حالة واحدة: مشاهدة + تفاعل. يُرجع { ok, viewed, reacted }.
 */
async function actOnStatus(rt, msg) {
  const s = rt.rec;
  const out = { ok: false, viewed: false, reacted: false };
  if (!rt?.sock || !statusSystemEnabled(s)) return out;

  const participant = msg.key.participant || msg.key.participantAlt || '';
  if (f(s, 'privacy_ghost_mode', false)) return out;
  const phone = String(participant).split('@')[0];
  if ((s.statusBlock || []).map(String).includes(phone)) return out;

  /* ★ v8.2: المشاهدة لا تتوقف على status_mark_read — الشرط الفرعي كان يُسقط الإيصال كلياً */
  if (f(s, 'status_auto_view', true) || f(s, 'status_manual_auto_react', false) || realInteractionEnabled(s)) {
    /* ★ v7.3: مشاهدة بصيغتي المفتاح (LID + PN) */
    try { out.viewed = await readStatusViewed(rt.sock, msg); } catch (e) { logger.warn('status-recovery', `read: ${e.message}`); }
  }

  const manualAuto = f(s, 'status_manual_auto_react', false);
  const useReal = realInteractionEnabled(s);
  const emojis = parseEmojiList(s.emoji, ['❤️']);
  const canReact = (f(s, 'status_auto_react', true) || manualAuto || useReal) && emojis.length > 0;
  if (!canReact && !useReal) return out;

  if (useReal) {
    const res = await realInteract(rt, msg, { emoji: emojis.join('') || '❤️', heart: '💚', delay: 300 }).catch((e) => ({ ok: false, error: e.message }));
    out.reacted = !!res?.ok;
    out.ok = out.reacted;
    return out;
  }

  const heart = resolveHeartEmoji(participant, emojis, s);
  const list = heart.emojis || emojis;
  if (!list.length) return out;
  try {
    const res = s.statusReactionMode === 'text'
      ? await sendStatusReaction(rt.sock, msg, s.statusReactionText || 'الحمدلله')
      : await sendStatusReactionGroup(rt.sock, msg, list, {
        mode: list.length > 1 ? 'joined' : (s.statusReactionMode || s.emojiMode || 'joined'),
      });
    out.reacted = !!res?.ok;
    out.ok = out.reacted;
    if (res?.ok) {
      s.stats ||= {};
      s.stats.reacts = (s.stats.reacts || 0) + 1;
    }
  } catch (e) {
    logger.warn('status-recovery', `react: ${e.message}`);
  }
  return out;
}

/**
 * يستأنف كل الحالات المعلّقة لهذه الجلسة (بعد إعادة تشغيل السيرفر أو انقطاع).
 * @returns {Promise<{ total:number, done:number, failed:number }>}
 */
export async function resumeStatuses(rt, { limit = 40 } = {}) {
  const stats = { total: 0, done: 0, failed: 0 };
  if (!rt?.rec || rt.stopped) return stats;
  const pending = jobs.pendingStatuses(rt.id).slice(-limit);
  stats.total = pending.length;
  if (!pending.length) return stats;

  logger.info?.('status-recovery', `استئناف ${pending.length} حالة لم تُشاهد/تُتفاعل`);
  for (const entry of pending) {
    if (rt.stopped || !rt.sock) break;
    const msg = pseudoMessage(entry);
    try {
      const res = await actOnStatus(rt, msg);
      /* نعتبرها منتهية بمجرد التعامل معها (حتى لو رفض الخادم) — لا نكرّر للأبد */
      jobs.setStatusState(rt.id, entry.id, res.ok || res.viewed ? 'done' : 'done-skip');
      if (res.ok) stats.done++; else stats.failed++;
    } catch (e) {
      logger.warn('status-recovery', `resume: ${e.message}`);
      stats.failed++;
    }
    await wait(GAP_MS + Math.floor(Math.random() * 800));
  }
  void jobs.flush();
  return stats;
}

export default { noteStatus, markStatusHandled, resumeStatuses };
