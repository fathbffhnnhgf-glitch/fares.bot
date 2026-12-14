// channel-likes.js — 🪙 محفظة العملات + هدية يومية + تفاعل أصلي عبر أرقام البوت
// ─────────────────────────────────────────────────────────────────────────────
// 6.0 — إعادة كتابة كاملة:
//  • ✅ لا مواقع خارجية ولا كوكيز ولا مفاتيح API — التفاعل يُنفَّذ فعلياً من
//    أرقام واتساب الحقيقية المربوطة في البوت عبر Baileys (newsletterReactMessage).
//  • 💰 التسعير: كل 3 تفاعلات = 8 عملات (العدد من مضاعفات 3).
//  • 🎁 هدية يومية: 10 عملات كل 24 ساعة لكل مستخدم.
//  • 🛡️ لا تُخصم عملة إلا عند نجاح التفاعل، والفاشل يُسترد بالتناسب.
// ─────────────────────────────────────────────────────────────────────────────
import { config } from './config.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';

export const WALLET_BUCKET = 'emojiLikes';

/* ═══════════════ التخزين ═══════════════ */
function store() {
  const d = db.get();
  d.web ||= {};
  d.web[WALLET_BUCKET] ||= {};
  return d.web[WALLET_BUCKET];
}

/** محفظة المستخدم (تُنشأ عند أول استخدام) */
export function wallet(uid) {
  const s = store();
  const id = String(uid);
  if (!s[id]) {
    s[id] = { coins: 0, earned: 0, spent: 0, bought: 0, orders: [], channel: '', channelName: '', lastGiftAt: 0 };
  }
  const w = s[id];
  if (!Array.isArray(w.orders)) w.orders = [];
  if (typeof w.coins !== 'number' || !Number.isFinite(w.coins)) w.coins = 0;
  if (typeof w.earned !== 'number' || !Number.isFinite(w.earned)) w.earned = 0;
  if (typeof w.lastGiftAt !== 'number') w.lastGiftAt = 0;
  return w;
}

export const balance = (uid) => wallet(uid).coins;

/** إضافة/خصم عملات (يُستخدم أيضاً من نظام الإحالة) */
export function addCoins(uid, n, reason = '') {
  const w = wallet(uid);
  const delta = Math.round(Number(n) || 0);
  w.coins = Math.max(0, Math.round(w.coins + delta));
  if (delta > 0) w.earned = Math.round(Number(w.earned || 0) + delta);
  db.save(80);
  logger.info('coins', `${uid} ${delta >= 0 ? '+' : ''}${delta} (${reason}) → ${w.coins}`);
  return w.coins;
}

/** استرداد مبلغ (يُستخدم عند فشل تفاعلات بعد الخصم) */
export function refund(uid, n, reason = 'استرداد تفاعلات فاشلة') {
  return addCoins(uid, Math.abs(Number(n) || 0), `refund: ${reason}`);
}

/** صياغة عربية مقروءة لمدة الانتظار (مشتركة) */
export function formatWait(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (h) parts.push(`${h} ساعة`);
  if (m) parts.push(`${m} دقيقة`);
  if (!h && !m) parts.push(`${s} ثانية`);
  return parts.join(' و ');
}

/* ═══════════════ 🎁 الهدية اليومية (10 عملات كل 24 ساعة) ═══════════════ */
export function giftStatus(uid) {
  const w = wallet(uid);
  const last = Number(w.lastGiftAt || 0);
  const cd = config.giftCooldownMs;
  const remainingMs = Math.max(0, cd - (Date.now() - last));
  return { available: remainingMs === 0, remainingMs, gift: config.giftCoins };
}

export function claimGift(uid) {
  const st = giftStatus(uid);
  if (!st.available) return { ok: false, remainingMs: st.remainingMs, gift: st.gift };
  const w = wallet(uid);
  w.lastGiftAt = Date.now();
  w.coins = Math.round(w.coins + config.giftCoins);
  w.earned = Math.round(Number(w.earned || 0) + config.giftCoins);
  db.save(80);
  logger.info('coins', `${uid} +${config.giftCoins} (gift) → ${w.coins}`);
  return { ok: true, gift: config.giftCoins, coins: w.coins, nextAt: w.lastGiftAt + config.giftCooldownMs };
}

/* ═══════════════ رابط قناة واتساب ═══════════════ */
export function parseChannelLink(input) {
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, error: 'أرسل رابط قناتك على واتساب.' };

  /* ① ✅ رابط منشور قناة واتساب مع رقم المنشور */
  let m = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]{8,64})\/(\d{1,20})/i);
  if (m) return { ok: true, kind: 'wa_post', code: m[1], postId: Number(m[2]), url: `https://whatsapp.com/channel/${m[1]}/${m[2]}` };
  /* ② ✅ رابط قناة واتساب (بدون رقم منشور) — المطلوب في هذا المسار */
  m = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]{8,64})\/?(?:\?.*)?$/i);
  if (m) return { ok: true, kind: 'wa_channel', code: m[1], postId: 0, url: `https://whatsapp.com/channel/${m[1]}` };
  /* كود القناة وحده (بدون الدومين) */
  m = raw.match(/^([A-Za-z0-9_-]{8,64})\/(\d{1,20})$/);
  if (m) return { ok: true, kind: 'wa_post', code: m[1], postId: Number(m[2]), url: `https://whatsapp.com/channel/${m[1]}/${m[2]}` };
  if (/^[A-Za-z0-9_-]{8,64}$/.test(raw) && !raw.includes('@') && !raw.includes('t.me')) return { ok: true, kind: 'wa_channel', code: raw, postId: 0, url: `https://whatsapp.com/channel/${raw}` };

  /* صيغ غير مدعومة — للتمييز في رسالة الخطأ فقط */
  if (/t\.me\//i.test(raw) || /^@?[A-Za-z0-9_]{4,64}$/.test(raw)) return { ok: true, kind: 'telegram', url: raw };
  return { ok: false, error: 'الرابط غير مفهوم. الصيغة الصحيحة: https://whatsapp.com/channel/الكود' };
}

export function saveChannel(uid, link) {
  const p = parseChannelLink(link);
  if (!p.ok) return p;
  if (p.kind === 'telegram') return { ok: false, error: 'هذه الخدمة لقنوات واتساب فقط — أرسل رابط قناتك من واتساب (القناة ← مشاركة ← نسخ الرابط).' };
  const w = wallet(uid);
  w.channel = p.url;
  db.save(150);
  return p;
}

/* ═══════════════ حساب الطلب (كل 3 تفاعلات = 8 عملات) ═══════════════ */
export function costOf(count) {
  const packs = Math.ceil(Number(count || 0) / config.likesPerPack);
  return packs * config.coinsPerPack;
}

export function validateCount(input) {
  const n = Number(String(input ?? '').replace(/[٫,\s]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'أرسل عدداً صحيحاً من التفاعلات.' };
  const count = Math.floor(n);
  if (count < config.likesPerPack) return { ok: false, error: `أقل عدد ممكن هو ${config.likesPerPack} تفاعلات (${config.coinsPerPack} عملة).` };
  if (count % config.likesPerPack !== 0) {
    const down = Math.floor(count / config.likesPerPack) * config.likesPerPack;
    const up = down + config.likesPerPack;
    return { ok: false, error: `العدد يجب أن يكون من مضاعفات ${config.likesPerPack}.\nأقرب خيارين: ${down || config.likesPerPack} أو ${up}.` };
  }
  if (count > config.maxLikesPerOrder) {
    return { ok: false, error: `الحد الأقصى للطلب الواحد ${config.maxLikesPerOrder.toLocaleString('en-US')} تفاعلاً.` };
  }
  return { ok: true, count, cost: costOf(count) };
}

/* ═══════════════ ⚙️ التفاعل الأصلي عبر أرقام البوت (Baileys) ═══════════════ */

/** كل جلسات واتساب المتصلة للمستخدم (محلياً + عبر الكلاستر إن وُجدت) */
export function connectedSessions(manager, uid) {
  const out = new Map();
  try {
    for (const s of db.sessionsOf(uid)) {
      if (s.status !== 'connected') continue;
      const rt = manager?.get?.(s.id);
      if (rt?.sock) out.set(s.id, rt);
    }
  } catch { /* noop */ }
  const all = typeof manager?.all === 'function' ? manager.all() : [];
  for (const rt of all) {
    if (!rt?.sock) continue;
    if (String(rt?.rec?.owner) !== String(uid)) continue;
    if (!out.has(rt.rec?.id)) out.set(rt.rec?.id, rt);
  }
  return [...out.values()];
}

/** اجتياز شجرة عقد Baileys بأي عمق (بدون الاعتماد على أدوات داخلية) */
function walkNodes(node, visit, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      if (!child || typeof child !== 'object') continue;
      if (child.tag) visit(child);
      walkNodes(child, visit, depth + 1);
    }
  }
}

/**
 * ذاكرة آخر منشورات القنوات التي مرّت على الجلسة (من الرسائل الواردة).
 * تُستخدم كخطة احتياطية عندما يرفض سيرفر واتساب طلب message_updates.
 */
export function rememberChannelPost(rt, msg) {
  const jid = String(msg?.key?.remoteJid || '');
  if (!jid.endsWith('@newsletter') || !msg?.key?.id || msg?.key?.fromMe) return;
  rt.channelPosts ||= new Map();
  const list = rt.channelPosts.get(jid) || [];
  /* في منشورات القنوات: key.id هو نفسه server_id في أغلب الحالات،
     وأي حقل صريح (server_id / serverId) أولى بالاستخدام إن وُجد. */
  const serverId = String(msg.key.serverId || msg.key.server_id || msg.serverId || '');
  if (!list.some((p) => p.id === String(msg.key.id))) {
    list.unshift({ id: String(msg.key.id), serverId: serverId || String(msg.key.id), at: Date.now() });
    if (list.length > 20) list.length = 20;
    rt.channelPosts.set(jid, list);
  }
}

/** تحويل رابط/كود القناة إلى JID حقيقي عبر جلسة واتساب متصلة */
export async function resolveChannelJid(rt, code) {
  const raw = String(code || '').trim();
  const guess = raw.endsWith('@newsletter') ? raw : `${raw}@newsletter`;
  try {
    const m = await rt.sock.newsletterMetadata('jid', guess);
    if (m?.id) return { ok: true, jid: m.id, name: m?.thread_metadata?.name?.text || m?.name || '' };
  } catch { /* جرّب الدعوة */ }
  try {
    const m = await rt.sock.newsletterMetadata('invite', raw.replace(/@newsletter$/i, ''));
    if (m?.id) return { ok: true, jid: m.id, name: m?.thread_metadata?.name?.text || m?.name || '' };
  } catch { /* لا ميتاداتا */ }
  return { ok: true, jid: guess, name: '', unverified: true };
}

/** استخلاص المنشورات من استجابة حفظية بأي شكل كانت بنيتها */
function collectPosts(res) {
  const found = new Map();
  walkNodes(res, (n) => {
    const a = n.attrs || {};
    /* عقدة رسالة قناة: تحمل id (وأحياناً server_id) */
    if (n.tag === 'message' && a.id) {
      const id = String(a.id);
      const serverId = String(a.server_id || a.serverId || '');
      if (!found.has(id) || (!found.get(id).serverId && serverId)) {
        found.set(id, { id, serverId: serverId || '', ts: Number(a.t || a.timestamp || 0) || 0 });
      }
      return;
    }
    /* عقدة تحديث تحمل server_id فقط */
    if (a.server_id && !n.tag?.startsWith?.('message_updates')) {
      const id = String(a.id || a.server_id);
      if (!found.has(id)) found.set(id, { id, serverId: String(a.server_id), ts: Number(a.t || 0) || 0 });
    }
  });
  return [...found.values()];
}

/** آخر منشور (أو عدة منشورات) من القناة عبر جلسة متصلة — بثلاث خطط متتالية */
export async function fetchChannelPosts(rt, jid, limit = 10) {
  const cleanJid = String(jid || '').trim();
  if (!cleanJid.endsWith('@newsletter')) {
    return { ok: false, error: 'معرّف القناة غير صالح (يجب أن ينتهي بـ @newsletter)' };
  }
  if (typeof rt?.sock?.newsletterFetchMessages !== 'function') {
    return { ok: false, error: 'إصدار Baileys مثبّت لا يدعم قراءة منشورات القنوات (newsletterFetchMessages غير متاح)' };
  }

  const errors = [];

  /* الخطة ١: الطلب القياسي (count + since=0) */
  try {
    const res = await rt.sock.newsletterFetchMessages(cleanJid, Math.max(1, Number(limit) || 10), 0);
    const posts = collectPosts(res);
    if (posts.length) return finishPosts(rt, cleanJid, posts);
  } catch (e) { errors.push(`request#1: ${String(e?.message || e).slice(0, 90)}`); }

  /* الخطة ٢: بلا since/after — بعض إصدارات السيرفر ترفض since=0 */
  try {
    const res = await rt.sock.newsletterFetchMessages(cleanJid, Math.max(1, Number(limit) || 10));
    const posts = collectPosts(res);
    if (posts.length) return finishPosts(rt, cleanJid, posts);
    errors.push('request#2: استجابة السيرفر بلا منشورات');
  } catch (e) { errors.push(`request#2: ${String(e?.message || e).slice(0, 90)}`); }

  /* الخطة ٣: ذاكرة المنشورات الواردة على هذه الجلسة */
  const cached = (rt.channelPosts?.get?.(cleanJid) || []).map((p) => ({ ...p }));
  if (cached.length) return { ok: true, posts: cached, source: 'cache' };

  return {
    ok: false,
    error: (errors.filter(Boolean).join(' · ') || 'لم يُرجع السيرفر أي منشور').slice(0, 220),
  };
}

/** ترتيب/تنقية المنشورات: نُكمل server_id من id عند غيابه (واتساب يقبل id كـ server_id في القنوات) */
function finishPosts(rt, jid, posts) {
  const cleaned = posts
    .map((p) => ({ id: String(p.id || ''), serverId: String(p.serverId || p.id || ''), ts: Number(p.ts) || 0 }))
    .filter((p) => p.id && p.serverId);
  if (cleaned.length && rt) {
    rt.channelPosts ||= new Map();
    const prev = rt.channelPosts.get(jid) || [];
    const merged = [...cleaned];
    for (const p of prev) if (!merged.some((x) => x.id === p.id)) merged.push(p);
    rt.channelPosts.set(jid, merged.slice(0, 20));
  }
  return { ok: cleaned.length > 0, posts: cleaned, source: 'network' };
}

/** تفاعل فعلي من رقم متصل على منشور القناة */
export async function reactOnChannelPost(rt, jid, serverId, emoji) {
  try {
    await rt.sock.newsletterReactMessage(jid, serverId, emoji);
    return { ok: true, emoji };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 160) };
  }
}

/**
 * تنفيذ الطلب بالكامل من أرقام البوت — بلا مواقع ولا كوكيز.
 * @param {string} uid معرف مستخدم تليجرام
 * @param {object} manager مدير الجلسات
 * @param {{link:string, count:number, emojis?:string[]}} opts
 */
export async function runReactionOrder(uid, manager, { link, count, emojis } = {}) {
  const v = validateCount(count);
  if (!v.ok) return { ok: false, code: 'BAD_COUNT', error: v.error };

  const parsed = saveChannel(uid, link);
  if (!parsed.ok) return { ok: false, code: 'BAD_LINK', error: parsed.error };

  const sessions = connectedSessions(manager, uid);
  if (!sessions.length) {
    return {
      ok: false, code: 'NO_SESSION',
      error: 'لا يوجد رقم واتساب متصل الآن لتنفيذ التفاعل — اربط رقماً بالبوت أو أعد الاتصال ثم جرّب. لم تُخصم أي عملة.',
    };
  }

  const w = wallet(uid);
  if (w.coins < v.cost) {
    return {
      ok: false, code: 'NO_BALANCE',
      error: `رصيدك ${w.coins} عملة والمطلوب ${v.cost} عملة.\nتحتاج ${v.cost - w.coins} عملة إضافية — احصل على 🎁 الهدية اليومية (10 عملات) أو ادعُ أصدقاءك من «👥 رابط دعوتي». لم تُخصم أي عملة.`,
      balance: w.coins,
    };
  }

  /* حلّ القناة إلى JID حقيقي من أول جلسة */
  const first = sessions[0];
  const ch = await resolveChannelJid(first, parsed.code);
  const jid = ch.jid;

  /* اجلب منشورات القناة واختر آخرها ذا معرّف سيرفر صالح */
  const fp = await fetchChannelPosts(first, jid, 10);
  if (!fp.ok) {
    return { ok: false, code: 'NO_POSTS', error: `تعذّر جلب منشورات قناتك: ${fp.error}. تأكد أن القناة عامة وأن رقمك مشترك فيها. لم تُخصم أي عملة.` };
  }
  const posts = fp.posts.filter((p) => p.id && p.serverId);
  if (!posts.length) {
    return { ok: false, code: 'NO_POSTS', error: 'لا يوجد منشور قابل للتفاعل في قناتك الآن — انشر منشوراً ثم أعد المحاولة. لم تُخصم أي عملة.' };
  }

  /* 💰 خصم ذري قبل التنفيذ */
  w.coins -= v.cost;
  w.spent = (Number(w.spent) || 0) + v.cost;
  db.save(80);

  /* نفّذ: كل رقم متصل يتفاعل تفاعلاً واحداً، والإيموجيات تتناوب.
     إن كان الطلب أكبر من عدد الأرقام المتاحة يُنفَّث ما يمكن ويُسترد الباقي تلقائياً. */
  const emojiList = (Array.isArray(emojis) && emojis.length) ? emojis : [config.defaultEmoji || '❤️'];
  const targets = sessions.slice(0, v.count);
  const shortfall = v.count - targets.length; /* تفاعلات لن تُنفّذ لعدم توفر أرقام */
  let success = 0;
  let failed = 0;
  const usedEmojis = [];
  const errors = [];
  for (let i = 0; i < targets.length; i++) {
    const emoji = emojiList[i % emojiList.length];
    const r = await reactOnChannelPost(targets[i], jid, posts[0].serverId, emoji);
    if (r.ok) { success++; usedEmojis.push(emoji); }
    else { failed++; errors.push(r.error); }
  }

  /* استرداد بالتناسب: للفاشل + للفارق الذي لم تُنفّذه الأرقام */
  const unit = v.cost / v.count;
  const refundAmt = Math.round(unit * (failed + shortfall));
  if (refundAmt > 0) refund(uid, refundAmt, `${failed + shortfall} تفاعلات لم تُنفّذ`);

  const netCost = v.cost - refundAmt;
  w.bought = (Number(w.bought) || 0) + success;
  w.orders.unshift({
    at: Date.now(),
    link: parsed.url,
    count: success,
    cost: netCost,
    emoji: [...new Set(usedEmojis)].join(''),
    source: 'bot-numbers',
    status: success ? 'done' : 'failed',
  });
  if (w.orders.length > 25) w.orders.length = 25;
  db.save(80);

  if (!success) {
    return {
      ok: false, code: 'REACT_FAILED',
      error: `فشل إرسال التفاعلات من أرقامك: ${errors[0] || 'سبب غير معروف'}. استُردت كامل المبلغ (${v.cost} عملة).`,
      balance: wallet(uid).coins,
    };
  }

  return {
    ok: true,
    delivered: success,
    failed,
    refunded: refundAmt,
    cost: netCost,
    emojis: [...new Set(usedEmojis)],
    balance: wallet(uid).coins,
    link: parsed.url,
    jid,
    channelName: ch.name || '',
    source: 'bot-numbers',
  };
}

export function history(uid, limit = 5) {
  const w = wallet(uid);
  return (w.orders || []).slice(0, Math.max(1, limit));
}

export function lastOrder(uid) {
  const list = history(uid, 1);
  return list[0] || null;
}

export default {
  wallet, balance, addCoins, refund, parseChannelLink, saveChannel, runReactionOrder,
  costOf, validateCount, claimGift, giftStatus, connectedSessions,
  resolveChannelJid, fetchChannelPosts, reactOnChannelPost, history, lastOrder, formatWait,
};
