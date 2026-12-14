// status-broadcast.js — نشر/حذف الحالات على كل الأرقام المربوطة دفعة واحدة
// ─────────────────────────────────────────────────────────────────────────────
// • إعدادات عامة في قاعدة البيانات: نشر الحالات التلقائي عند الربط + نص المنشور.
// • نشر حالة واحدة (نص/صورة/فيديو) على كل الأرقام المتصلة، مع تأخير صغير بين
//   الأرقام وتجميع النتائج في ملخّص واحد (نجح / فشل لكل رقم).
// • حذف حالات كل الأرقام المربوطة فعلياً من واتساب (بتأكيد الحذف من واتساب).
import * as db from './db_store.js';
import logger from './utils_logger.js';
import {
  linkStatusText, DEFAULT_LINK_STATUS, autoStatusPublishEnabled,
  setAutoStatusPublish, statusTemplateText, setStatusTemplate,
} from './wa_link-bootstrap.js';
import { postStatus, deleteStatus, liveStatuses } from './telegram_status-admin.js';

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

export { autoStatusPublishEnabled, setAutoStatusPublish, statusTemplateText, setStatusTemplate, DEFAULT_LINK_STATUS };
export const AUTO_KEY = 'autoStatusPublish';
export const TEMPLATE_KEY = 'statusTemplate';

/** النص الحالي الفعلي (قالب المطور ← نص الرقم ← الافتراضي) */
export const currentStatusText = (rec = null) => linkStatusText(rec);

/** حالة كل رقم: متصل / حالات منشورة */
export function sessionsOverview(manager) {
  return db.allSessions().map((rec) => {
    const rt = manager?.get?.(rec.id) || null;
    return {
      id: rec.id,
      phone: rec.phone || '',
      owner: rec.owner || '',
      connected: rt?.status === 'connected',
      status: rt?.status || rec.status || 'offline',
      live: liveStatuses(rt || { rec }).length,
    };
  });
}

const tag = () => `batch_${Date.now().toString(36)}`;

/**
 * نشر حالة على كل الأرقام المربوطة.
 * @returns {{ok:number, fail:number, skipped:number, batch:string, text:string, results:Array}}
 */
export async function bulkPublish(manager, {
  kind = 'text', buffer = null, text = '', mimetype = '', onProgress = null, delayMs = 1200,
} = {}) {
  const sessions = db.allSessions();
  const batch = tag();
  const body = String(text || '').trim() || (kind === 'text' ? currentStatusText() : '');
  if (!sessions.length) throw new Error('لا توجد أرقام مربوطة في البوت بعد');
  if (kind === 'text' && !body) throw new Error('أرسل نص الحالة');
  if (kind !== 'text' && !buffer?.length) throw new Error('لم يصل ملف الحالة');

  const results = [];
  let done = 0;
  for (const rec of sessions) {
    const rt = manager?.get?.(rec.id) || null;
    if (!rt || rt.status !== 'connected') {
      results.push({ phone: rec.phone, id: rec.id, ok: false, error: 'غير متصل الآن' });
    } else {
      try {
        const r = await postStatus(rt, { kind, buffer, text: body, mimetype });
        const entry = (rt.rec.ownStatuses || []).find((x) => x?.id === r.id);
        if (entry) { entry.batch = batch; entry.source = 'dev-bulk'; }
        db.save(200);
        results.push({ phone: rec.phone, id: rec.id, ok: true, audience: r.audience });
      } catch (e) {
        logger.warn('status-broadcast', `bulk publish ${rec.phone}: ${e.message}`);
        results.push({ phone: rec.phone, id: rec.id, ok: false, error: String(e.message || e).slice(0, 160) });
      }
    }
    done++;
    if (onProgress) await onProgress({ done, total: sessions.length, last: results[results.length - 1] }).catch(() => {});
    if (delayMs && done < sessions.length) await sleep(delayMs);
  }
  const ok = results.filter((r) => r.ok).length;
  return { ok, fail: results.length - ok, total: results.length, batch, text: body, results };
}

/**
 * حذف حالات كل الأرقام المربوطة.
 * @param {{batch?:string, all?:boolean}} opts — batch محدد، أو all = كل الحالات الحيّة
 */
export async function bulkDelete(manager, { batch = '', onProgress = null, delayMs = 1000 } = {}) {
  const sessions = db.allSessions();
  if (!sessions.length) throw new Error('لا توجد أرقام مربوطة في البوت بعد');
  const results = [];
  let done = 0;
  let deletedTotal = 0;
  for (const rec of sessions) {
    const rt = manager?.get?.(rec.id) || null;
    if (!rt || rt.status !== 'connected') {
      results.push({ phone: rec.phone, ok: false, deleted: 0, error: 'غير متصل الآن' });
    } else {
      const list = liveStatuses(rt).filter((x) => (batch ? x.batch === batch : true));
      let deleted = 0;
      const errors = [];
      for (const entry of list) {
        try { await deleteStatus(rt, entry.id); deleted++; }
        catch (e) { errors.push(String(e.message || e).slice(0, 90)); }
      }
      deletedTotal += deleted;
      results.push({
        phone: rec.phone, ok: errors.length === 0, deleted,
        total: list.length, error: errors[0] || '',
      });
    }
    done++;
    if (onProgress) await onProgress({ done, total: sessions.length, last: results[results.length - 1], deletedTotal }).catch(() => {});
    if (delayMs && done < sessions.length) await sleep(delayMs);
  }
  return { deleted: deletedTotal, numbers: results.length, results };
}

/** ملخّص عربي جاهز لرسالة تليجرام */
export function bulkSummary(out, { action = 'نشر', kind = 'text' } = {}) {
  const icon = { image: '🖼️', video: '🎬', text: '📝' }[kind] || '📝';
  const lines = [`${action === 'نشر' ? '📤' : '🗑️'} *${action} ${icon} — ${out.total ?? out.numbers} رقم*`, ''];
  if (action === 'نشر') lines.push(`✅ نجح: ${out.ok} · ⚠️ فشل: ${out.fail}`, '');
  else lines.push(`🗑️ حُذفت: ${out.deleted} حالة من ${out.numbers} رقم`, '');
  for (const r of (out.results || []).slice(0, 40)) {
    lines.push(r.ok
      ? `✅ +${r.phone}${action === 'نشر' ? ` — 👥 ${r.audience}` : ` — 🗑️ ${r.deleted}/${r.total ?? r.deleted}`}`
      : `⚠️ +${r.phone} — ${String(r.error || 'خطأ').slice(0, 80)}`);
  }
  if (out.text) lines.push('', `📝 النص: ${String(out.text).slice(0, 160)}`);
  return lines.join('\n');
}

export default {
  autoStatusPublishEnabled, setAutoStatusPublish, statusTemplateText, setStatusTemplate,
  currentStatusText, sessionsOverview, bulkPublish, bulkDelete, bulkSummary,
};
