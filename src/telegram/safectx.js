// safectx.js — طبقة إرسال آمنة موحدة (إصلاح جذري لخطأ «Missing information for API call to sendMessage»)
// السبب: بعض السياقات (callback_query أو سياقات افتراضية من أزرار القائمة) لا تحمل chat
// أو يُرسل نص فارغ/Markdown مكسور. هذه الطبقة تضمن: chat id بديل + نص بديل دائماً.

/** يضمن وجود ctx.chat ويغلّف ctx.reply بنص بديل آمن — يُستخدم داخل كل أوامر المطور والمستخدم */
export function withSafeReply(ctx) {
  try {
    if (!ctx.chat && ctx.from) {
      Object.defineProperty(ctx, 'chat', {
        value: { id: ctx.from.id, type: 'private', first_name: ctx.from.first_name },
        configurable: true,
      });
    }
    const orig = ctx.reply.bind(ctx);
    ctx.reply = (text, opts) => orig(String(text ?? '').trim() || '•', opts);
  } catch { /* لا نرمي أبداً داخل التغليف */ }
  return ctx;
}

/** سياق افتراضي آمن لتنفيذ أوامر القائمة (menu_run) — يمدّد السياق الأصلي ويضمن chat + رد آمن */
export function safeVirtualCtx(ctx, name, args = '') {
  const virtual = Object.create(ctx);
  Object.defineProperty(virtual, 'message', {
    value: { ...(ctx.message || {}), chat: ctx.chat, from: ctx.from, text: `/${name} ${args}`.trim() },
  });
  Object.defineProperty(virtual, 'match', { value: args });
  try {
    const chatId = ctx.chat?.id || ctx.callbackQuery?.message?.chat?.id || ctx.from?.id;
    if (chatId && !ctx.chat) {
      Object.defineProperty(virtual, 'chat', {
        value: { id: chatId, type: 'private', first_name: ctx.from?.first_name },
        configurable: true,
      });
    }
    virtual.reply = (text, opts) =>
      ctx.api.sendMessage(chatId, String(text ?? '').trim() || '•', opts);
    virtual.replyWithDocument = (doc, opts) => ctx.api.sendDocument(chatId, doc, opts);
    virtual.replyWithPhoto = (photo, opts) => ctx.api.sendPhoto(chatId, photo, opts);
    virtual.replyWithVideo = (video, opts) => ctx.api.sendVideo(chatId, video, opts);
  } catch { /* ignore */ }
  return virtual;
}
