import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import { statusEntries, readActualViews } from '../wa/status-center.js';
const back = () => new InlineKeyboard().text('⬅️ الرئيسية', 'home');
async function render(ctx, text, kb = back()) {
  if (ctx.callbackQuery) return ctx.editMessageText(text, { reply_markup: kb }).catch(() => ctx.reply(text, { reply_markup: kb }));
  return ctx.reply(text, { reply_markup: kb });
}
export async function showStatusViewsPanel(ctx, manager) {
  if (!db.isDev(ctx.from?.id)) return render(ctx, '👑 لوحة مشاهدات الحالات متاحة لمطور البوت فقط');
  const sessions = manager.all().filter((rt) => !rt.remote && rt.status === 'connected' && String(rt.rec.owner) === String(ctx.from.id));
  const kb = new InlineKeyboard();
  for (const rt of sessions) kb.text(`📱 +${rt.rec.phone}`, `sv_session:${rt.id}`).row();
  kb.text('⬅️ الرئيسية', 'home');
  return render(ctx, '👁️ مشاهدات حالتك الفعلية\n\nاختر رقمك المربوط ثم الحالة لقراءة إيصالات المشاهدات المستلمة منذ اتصال البوت فقط.\nلا يضيف البوت مشاهدات وهمية ولا يضمن 50–100 مشاهدة. لا عملات ولا خصم رصيد في هذه اللوحة.\nتُعرض الجلسات المحلية المملوكة لك فقط؛ على خادم عامل استخدم .مشاهدات_حالتي داخل واتساب.' + (sessions.length ? '' : '\n\nلا توجد جلسات محلية متصلة تخصك.'), kb);
}
export function installStatusViewsPanel(bot, manager) {
  bot.callbackQuery('statusviews', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    return showStatusViewsPanel(ctx, manager);
  });
  bot.callbackQuery(/^sv_session:([a-zA-Z0-9_-]{1,64})$/, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    if (!db.isDev(ctx.from.id)) return render(ctx, '👑 للمطور فقط');
    const rt = manager.get(ctx.match[1]);
    if (!rt || rt.remote || rt.status !== 'connected' || String(rt.rec.owner) !== String(ctx.from.id)) return render(ctx, 'الجلسة غير متاحة أو ليست مملوكة لك');
    const entries = statusEntries(rt, { own: true }).slice(0, 30);
    const kb = new InlineKeyboard();
    entries.forEach((e, index) => kb.text(`${index + 1}) ${e.kind} — ${new Date(e.at).toLocaleTimeString('ar-EG')}`, `sv_read:${rt.id}:${e.message.key.id}`).row());
    kb.text('⬅️ الأرقام', 'statusviews');
    return render(ctx, entries.length ? 'اختر حالة لقراءة عدد المشاهدات الفعلية (أحدث 30 حالة):' : 'لا حالات مرصودة. انشر حالة بالأمر .ارسال_حاله من رقمك المربوط أولاً.', kb);
  });
  bot.callbackQuery(/^sv_read:([a-zA-Z0-9_-]{1,64}):([a-zA-Z0-9_-]{1,64})$/, async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    if (!db.isDev(ctx.from.id)) return render(ctx, '👑 للمطور فقط');
    const rt = manager.get(ctx.match[1]);
    if (!rt || rt.remote || rt.status !== 'connected' || String(rt.rec.owner) !== String(ctx.from.id)) return render(ctx, 'الجلسة غير متاحة أو ليست مملوكة لك');
    const entry = statusEntries(rt, { own: true }).find((e) => e.message.key.id === ctx.match[2]);
    if (!entry) return render(ctx, 'الحالة انتهت أو حُذفت');
    try {
      const result = await readActualViews(rt, entry.message.key);
      return render(ctx, `👁️ إيصالات المشاهدات الفعلية المتاحة: ${result.views}\nهذا ليس الإجمالي التاريخي؛ يُعدّ فقط ما وصل منذ الاتصال، ولا يشمل من أخفى القراءة. لم تُولَّد مشاهدات.`, new InlineKeyboard().text('🔄 تحديث', ctx.callbackQuery.data).row().text('⬅️ الأرقام', 'statusviews'));
    } catch (e) { return render(ctx, `⚠️ تعذر قراءة المشاهدات: ${String(e.message).slice(0, 250)}`); }
  });
}
