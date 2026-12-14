// telegram/cluster-commands.js — أوامر التحكم بالسيرفرات المتعددة (Master ⇄ Workers)
// ─────────────────────────────────────────────────────────────────────────────
// /servers  لوحة السيرفرات: حالة كل عامل، عدد جلساته، زمن الاستجابة، وإعادة الاتصال
// /route    أين يعمل رقمي؟ (توجيه الجلسة: الرئيسي أو اسم العامل)
// /cluster  تقرير تفصيلي للمطور (اتصالات، أخطاء، أزمنة، سعة كل عقدة)
// ─────────────────────────────────────────────────────────────────────────────
import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { config } from '../config.js';
import logger from '../utils/logger.js';

const BACK = () => new InlineKeyboard().text('⬅️ القائمة الرئيسية', 'home');

const iconOf = (s) => (s === 'connected' ? '🟢' : s === 'pairing' ? '🟡' : s === 'reconnecting' || s === 'connecting' ? '🟠' : '🔴');

export function installClusterCommands(bot, manager) {
  const isFederated = () => typeof manager?.serversReport === 'function';
  const servers = () => (isFederated() ? manager.serversReport() : []);

  async function serversText() {
    const rows = servers();
    if (!rows.length) {
      return '📡 *السيرفرات*\n\nهذا السيرفر يعمل منفرداً (بلا Workers).\nأضف `WORKER_NODES` و`CLUSTER_SECRET` لتفعيل وضع Master-Worker.';
    }
    const all = db.allSessions();
    const lines = rows.map((r) => {
      const dot = r.alive ? '🟢' : '🔴';
      const mine = all.filter((s) => (s.nodeId || config.nodeId) === r.nodeId);
      const connected = mine.filter((s) => s.status === 'connected').length;
      const rtt = r.rtt ? ` • ${r.rtt}ms` : '';
      const tag = r.isLocal ? ' ⭐' : '';
      return `${dot} *${r.name}*${tag}\n│ جلسات: ${mine.length}/${r.maxSessions} — متصلة: ${connected}${rtt}`;
    });
    return `📡 *السيرفرات (Master ⇄ Worker)*\n\n${lines.join('\n\n')}\n\nالإجمالي: ${all.length} رقم موزّع على ${rows.length} سيرفر`;
  }

  async function routeText(userId) {
    const list = db.sessionsOf(userId);
    if (!list.length) return 'لا أرقام مربوطة. استخدم /link أولاً.';
    const rows = list.map((s) => {
      const where = !s.nodeId || s.nodeId === config.nodeId ? '⭐ الرئيسي' : `🛰️ ${s.nodeId}`;
      return `${iconOf(s.status)} +${s.phone}\n│ ${where} — ${s.status}`;
    });
    return `🧭 *أين يعمل كل رقم؟*\n\n${rows.join('\n\n')}\n\nالتوجيه تلقائي: كل أمر يذهب للسيرفر الذي يحمل الرقم، والنتيجة تعود فوراً.`;
  }

  bot.command(['servers', 'سيرفرات'], async (ctx) => {
    try {
      const kb = new InlineKeyboard();
      if (isFederated() && manager.aliveWorkers().length) kb.text('🔄 تحديث الحالات', 'cluster:refresh');
      kb.text('⬅️ الرئيسية', 'home');
      await ctx.reply(await serversText(), { parse_mode: 'Markdown', reply_markup: kb });
    } catch (e) {
      logger.warn('cluster', `servers cmd: ${e.message}`);
      await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
    }
  });

  bot.command(['route', 'توجيه'], async (ctx) => {
    try {
      await ctx.reply(await routeText(ctx.from.id), { parse_mode: 'Markdown', reply_markup: BACK() });
    } catch (e) {
      await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
    }
  });

  bot.callbackQuery('cluster:refresh', async (ctx) => {
    try {
      await ctx.answerCallbackQuery({ text: 'تحديث…' });
      if (isFederated()) await manager.sync().catch(() => {});
      await ctx.editMessageText(await serversText(), { parse_mode: 'Markdown' }).catch(() => {});
    } catch { /* تجاهل */ }
  });

  bot.command('cluster', async (ctx) => {
    if (!db.isDev(ctx.from.id)) return ctx.reply('👑 هذا الأمر للمطور فقط.').catch(() => {});
    try {
      if (!isFederated()) return ctx.reply('وضع السيرفر المنفرد — لا Workers.').catch(() => {});
      const rows = manager.serversReport();
      const errors = (manager.lastErrors || []).slice(0, 5).map((e) => `│ ${new Date(e.t).toLocaleTimeString('ar-EG')} — ${e.text}`).join('\n');
      const lines = rows.map((r) => {
        const st = r.isLocal ? 'local' : (r.state || 'offline');
        return `│ ${r.alive ? '🟢' : '🔴'} ${r.name} [${st}] — ${r.sessionCount}/${r.maxSessions} • ${r.rtt || 0}ms • ${r.url || 'محلي'}`;
      });
      await ctx.reply(
        `📡 *تقرير الكلاستر*\n\n${lines.join('\n')}\n\n` +
        `👷 Workers متصلة: ${manager.aliveWorkers().length}/${manager.workerState.size}\n` +
        `⚙️ حلقة المزامنة: ${config.clusterSyncMs}ms • النبضة: ${config.clusterHeartbeatMs}ms\n` +
        `${errors ? `\n⚠️ آخر الأخطاء:\n${errors}` : ''}`,
        { parse_mode: 'Markdown' },
      );
    } catch (e) {
      await ctx.reply(`⚠️ ${e.message}`).catch(() => {});
    }
  });

  /** لوحة أزرار للجلسة البعيدة (تُستخدم من الأزرار إن أراد المطور). */
  bot.callbackQuery(/^route:([a-z0-9]+)$/i, async (ctx) => {
    const id = ctx.match[1];
    try {
      const rec = db.get().sessions[id];
      if (!rec || rec.owner !== String(ctx.from.id)) return ctx.answerCallbackQuery({ text: 'غير متاح' });
      const info = isFederated() ? manager.locate(id) : { where: 'local' };
      await ctx.answerCallbackQuery({ text: info.where === 'local' ? 'على الرئيسي' : `على ${info.where}` });
    } catch { await ctx.answerCallbackQuery({ text: 'تعذر التحديد' }).catch(() => {}); }
  });
}

export default installClusterCommands;
