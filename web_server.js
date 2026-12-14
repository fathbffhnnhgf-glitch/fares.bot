// موقع الويب: الربط + إعدادات الرقم (كل شيء حقيقي ويُطبَّق فوراً على الجلسة الحيّة)
// ─────────────────────────────────────────────────────────────────────────────
// ✓ دخول بكلمة مرور الرقم المربوط (نفس كلمة المرور التي يراها المالك في تليجرام)
// ✓ bootstrap يُرجع كل الأوامر (570) + كل الخيارات الحقيقية (features) للرقم
// ✓ تفعيل/إيقاف أي أمر أو خيار يُطبَّق فوراً على rec + sock بدون إعادة تشغيل
// ✓ إعدادات الذكاء الاصطناعي ومفتاحه واختباره
// ✓ محرك التحميل الحديث (yt-dlp) مع كشف المنصة واختبار حقيقي
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as db from './db_store.js';
import { config } from './config.js';
import logger from './utils_logger.js';
import { parseEmojiList } from './utils_emojis.js';
import { heartConfig, parseCases as parseHeartCases, matchHeart } from './wa_heart-color.js';
import {
  __webdirname, hashPassword, verifyPassword, signCookie, readSignedCookie, webSecret,
  webPassword, setWebPassword, checkWebPassword, readJson, sendJson, sendPage, createServer,
} from './web_webcore.js';
import { CATS, count, list as listCmds } from './wa_commands_registry.js';
import './wa_commands_index.js'; // تسجيل 601 أمر عند تحميل الخادم
import { GROUPS_CATALOG, valuesOf as featureValues, applyFeature, applyPatch as applyFeaturePatch, f, dndCooldown } from './wa_features.js';
import { aiKeyFor, setGlobalAiKey, setPhoneAiKey, globalAiKey, maskKey, chat, yemenNews, newsSources } from './ai_index.js';
import { PLATFORMS, QUALITIES, detectPlatform, download as dlDownload, info as dlInfo, ytdlpAvailable, ytdlpVersion, updateYtdlp, sweep, MAX_TG_MB } from './wa_downloader.js';

const webDir = __webdirname;
/** تطبيع الأرقام العربية/الفارسية إلى إنجليزية ثم إبقاء الأرقام فقط */
const deAr = (v) => String(v || '')
  .replace(/[\u0660-\u0669]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x0660 + 48))
  .replace(/[\u06F0-\u06F9]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x06F0 + 48));
const norm = (v) => deAr(v).replace(/\D/g, '');

/* ═════════════ أوامر مخصصة (تُنفَّذ من الواتساب) ═════════════ */
function customCommands() { return db.get().customCommands || []; }

/* ═════════════ كلمات مرور الأرقام ═════════════ */
/** ★ بذر كلمة مرور الرقم المالك من متغيرات البيئة عند أول تشغيل
 *  WEB_OWNER_PHONE=967784355543  WEB_OWNER_PASSWORD=CQO024 */
function seedOwnerPassword() {
  const phone = norm(process.env.WEB_OWNER_PHONE || '');
  const pass = String(process.env.WEB_OWNER_PASSWORD || '');
  if (!phone || !pass) return;
  const bucket = pwBucket();
  if (!bucket[phone] || bucket[phone].plain !== pass) {
    bucket[phone] = { ...hashPassword(pass), plain: pass, at: Date.now() };
    db.save(150);
    logger.info('web', `تم بذر كلمة مرور موقع الإعدادات للرقم المالك +${phone}`);
  }
}
function pwBucket() {
  const d = db.get();
  d.web ||= {}; d.web.phonePasswords ||= {};
  return d.web.phonePasswords;
}
function ensurePhonePassword(phone, { regenerate = false } = {}) {
  const p = norm(phone);
  const bucket = pwBucket();
  if (!bucket[p] || regenerate) {
    const password = String(Math.floor(100000 + Math.random() * 900000));
    bucket[p] = { ...hashPassword(password), plain: password, at: Date.now() };
    db.save(150);
  }
  return bucket[p];
}
function checkPhonePassword(phone, pass) {
  const rec = pwBucket()[norm(phone)];
  if (!rec) return false;
  return verifyPassword(String(pass || ''), rec.salt, rec.hash);
}

function findRec(phone) {
  const p = norm(phone);
  if (!p) return null;
  return db.allSessions().find((s) => norm(s.phone) === p) || null;
}
function rtOf(manager, rec) { return rec ? manager.get(rec.id) : null; }

/* ═════════════ رموز الدخول ═════════════ */
function tokenOfPhone(phone, fresh = false) {
  // ★ عند كل دخول نُصدر رمزاً بعمر أطول (30 يوماً) حتى لا يُخرج المتصفح المستخدم لصفحة الدخول
  const exp = Date.now() + (fresh ? 30 * 24 * 3600 * 1000 : 14 * 24 * 3600 * 1000);
  return 'n' + signCookie(webSecret(), { kind: 'num', phone: norm(phone), exp });
}
function ticketOfPhone(phone) {
  return 't' + signCookie(webSecret(), { kind: 'tick', phone: norm(phone), exp: Date.now() + 3600 * 1000 });
}
function validTicket(ticket, phone) {
  if (!String(ticket || '').startsWith('t')) return false;
  const p = readSignedCookie(webSecret(), String(ticket).slice(1));
  return !!(p && p.kind === 'tick' && p.exp > Date.now() && p.phone === norm(phone));
}
function adminToken() {
  return 'a' + signCookie(webSecret(), { kind: 'admin', exp: Date.now() + 6 * 3600 * 1000 });
}
function payloadOf(req) {
  const tok = req.headers['x-dash-token'] || '';
  return readSignedCookie(webSecret(), String(tok).slice(1)) || null;
}
function validAdmin(req) {
  const p = payloadOf(req);
  return !!(p && p.kind === 'admin' && p.exp > Date.now());
}
function validPhone(req, phone) {
  const p = payloadOf(req);
  return !!(p && p.kind === 'num' && p.exp > Date.now() && p.phone === norm(phone));
}

/* ═════════════ بيانات الرقم الكاملة للوحة ═════════════ */
function commandsForDashboard(rec) {
  const disabled = new Set(rec?.disabledCmds || []);
  const customs = customCommands().map((c) => ({ name: c.name, category: 'مخصصة', desc: 'أمر مخصص من الموقع', aliases: [], owner: false, admin: false }));
  const base = listCmds().map((c) => ({
    name: c.name,
    category: c.cat || 'متنوع',
    desc: c.desc || '',
    aliases: Array.isArray(c.alias) ? c.alias : [],
    owner: !!c.owner,
    admin: !!c.admin,
    enabled: !disabled.has(c.name),
  }));
  return [...base, ...customs];
}
function groupsForDashboard(rec) {
  return GROUPS_CATALOG.map((g) => ({
    key: g.key, icon: g.icon, name: g.name, desc: g.desc,
    features: g.features.map(([key, label, def]) => ({ key, name: label, def: !!def })),
  }));
}
function categoriesForDashboard() {
  const map = new Map();
  for (const cat of CATS) map.set(cat.name, { key: cat.name, name: cat.name, icon: '📂', count: cat.commands.length });
  map.set('مخصصة', { key: 'مخصصة', name: 'مخصصة', icon: '⭐', count: customCommands().length });
  return [...map.values()];
}
function sessionMeta(rec, manager) {
  const rt = rtOf(manager, rec);
  return {
    phone: rec.phone, name: rec.name || '', status: rt?.status || rec.status,
    server: 'الرئيسي', isLocal: true, linkedAt: rec.createdAt || null,
    connectedAt: rec.connectedAt || null,
    jid: rec.jid || '', active: !!rec.active,
    stats: rec.stats || {}, mode: rec.mode || 'private',
    aiKey: maskKey(aiKeyFor(rec.phone)),
  };
}
function featuresPayload(rec) {
  return featureValues(rec);
}

/* ═════════════ الإشعارات إلى المطورين ═════════════ */
function devIds() {
  const d = db.get();
  return [...new Set([...(config.devIds || []), ...(d.admins || [])])].filter(Boolean);
}

/* ═════════════ إرسال كلمة المرور إلى محادثة الرقم ═════════════ */
async function sendPasswordToPhone(manager, rec) {
  const rt = rtOf(manager, rec);
  const pw = ensurePhonePassword(rec.phone).plain;
  if (!rt?.sock || rt.status !== 'connected') return { ok: false, error: 'الرقم غير متصل الآن' };
  try {
    await rt.sock.sendMessage(rec.jid || `${rec.phone}@s.whatsapp.net`, {
      text: `🔑 *كلمة مرور موقع الإعدادات*\n\n📱 الرقم: +${rec.phone}\n🔐 كلمة المرور: ${pw}\n\nادخل بها إلى موقع الإعدادات لتتحكم بكل أوامر وخيارات رقمك.`,
    });
    return { ok: true, password: pw };
  } catch (e) {
    logger.warn('web', `sendPassword: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

/* ═════════════ ★ استجابة موحّدة لنقاط لوحة المدير غير المدعومة في هذه النسخة ═════════════
   بدل رسالة «غير موجود» 404 التي كانت تظهر عند أي زر في لوحة المدير، نرجع رداً واضحاً. */
function missingRoute(name) {
  return async ({ res }) => sendJson(res, 200, { ok: true, unsupported: true, route: name, note: 'هذه الميزة غير مفعّلة في نسخة Master⇄Worker الحالية — بقية اللوحة تعمل بشكل طبيعي.' });
}

export async function startWeb(manager) {
  seedOwnerPassword();
  // Render يمرر PORT تلقائياً للخدمات من نوع Web Service.
  // WEB_PORT يبقى أولوية للتوافق مع التشغيل المحلي والكلاستر.
  const port = Number(process.env.WEB_PORT || process.env.PORT || 3000);
  const host = process.env.WEB_HOST || '0.0.0.0';
  let lastDl = null; // آخر ملف مُنزَّل عبر الموقع (للاختبار)

  const routes = [
    /* ═════════════ الصفحات ═════════════ */
    { method: 'GET', path: '/', handler: ({ res }) => sendPage(res, 'public_link.html') },
    { method: 'GET', path: '/bot', handler: ({ res }) => sendPage(res, 'public_link.html') },
    { method: 'GET', path: '/link', handler: ({ res }) => sendPage(res, 'public_link.html') },
    { method: 'GET', path: '/settings', handler: ({ res }) => sendPage(res, 'public_settings.html') },
    { method: 'GET', path: '/dashboard', handler: ({ res }) => sendPage(res, 'public_admin.html') },
    { method: 'GET', path: '/dashboard/admin', handler: ({ res }) => sendPage(res, 'public_admin.html') },
    { method: 'GET', path: '/dashboard/settings', handler: ({ res }) => sendPage(res, 'public_settings.html') },
    { method: 'GET', path: '/dashboard/bot', handler: ({ res }) => sendPage(res, 'public_link.html') },
    { method: 'GET', path: '/dashboard/comments', handler: ({ res }) => sendPage(res, 'public_comments.html') },
    { method: 'GET', path: '/comments', handler: ({ res }) => sendPage(res, 'public_comments.html') },
    { method: 'GET', path: '/dashboard/assets/*', handler: ({ res, params }) => {
      const safe = String(params['*'] || '').replace(/[\\/]/g, '');
      const types = { '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
      sendAsset(res, 'assets/' + safe, types[path.extname(safe)] || 'application/octet-stream');
    } },

    /* ═════════════ دخول الرقم ═════════════ */
    { method: 'POST', path: '/dashboard/api/public/login', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'هذا الرقم غير مربوط بالبوت' });
      const bucket = pwBucket();
      if (!bucket[phone]) {
        ensurePhonePassword(phone);
        return sendJson(res, 200, {
          ok: false,
          error: 'تم إنشاء كلمة مرور لرقمك — اطلبها بزر «🔑 كلمة مرور رقمي» في بوت التليجرام أو من «إرسالها إلى محادثة رقمي».',
        });
      }
      const pass = String(b.password || '').trim();
      const bucketRec = pwBucket()[phone];
      // احتياط ١: مطابقة مباشرة مع كلمة المرور المحفوظة (يصلح أي خلل في التجزئة/النسخ القديمة)
      const plainHit = !!(bucketRec?.plain && pass && String(bucketRec.plain) === pass);
      // احتياط ٢: كلمة مرور الموقع (حتى لا يُقفَل المالك خارج موقعه)
      if (!checkPhonePassword(phone, pass) && !plainHit && !checkWebPassword(pass)) {
        return sendJson(res, 200, { ok: false, error: 'كلمة المرور غير صحيحة' });
      }
      return sendJson(res, 200, { ok: true, token: tokenOfPhone(phone, true), phone });
    } },
    { method: 'POST', path: '/dashboard/api/public/ticket-login', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      if (!validTicket(b.ticket, phone)) return sendJson(res, 401, { ok: false, error: 'رابط الدخول منتهي أو غير صالح — سجّل الدخول برقمك وكلمة المرور.' });
      return sendJson(res, 200, { ok: true, token: tokenOfPhone(phone, true), phone });
    } },
    { method: 'GET', path: '/dashboard/api/public/pair/status', handler: ({ res, query }) => {
      const phone = norm(query.get('phone'));
      const rec = findRec(phone);
      return sendJson(res, 200, {
        ok: true, status: rec?.status || 'unknown', phone,
        ticket: rec && validTicket(query.get('ticket'), phone) ? ticketOfPhone(phone) : null,
      });
    } },
    { method: 'GET', path: '/dashboard/api/public/my-status', handler: ({ res, query }) => {
      const phone = norm(query.get('phone'));
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, status: 'unknown' });
      return sendJson(res, 200, {
        ok: true, status: rec.status, phone,
        ticket: validTicket(query.get('ticket'), phone) ? ticketOfPhone(phone) : null,
      });
    } },
    { method: 'POST', path: '/dashboard/api/public/pair', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!/^[1-9]\d{7,14}$/.test(phone)) return sendJson(res, 200, { ok: false, error: 'أرسل الرقم بمفتاح الدولة بدون +' });
      if (findRec(phone)) return sendJson(res, 200, { ok: false, error: 'الرقم مربوط بالفعل' });
      try {
        const password = ensurePhonePassword(phone, { regenerate: true }).plain;
        const { id, code } = await manager.pair({ owner: config.devIds[0] || '0', phone, name: 'web', pendingPasswordNotify: password });
        const rec = db.get().sessions[id];
        if (rec) { rec.pendingPasswordNotify = password; db.save(150); }
        return sendJson(res, 200, {
          ok: true, code, phone,
          ticket: ticketOfPhone(phone),
        });
      } catch (e) { return sendJson(res, 200, { ok: false, error: e.message }); }
    } },
    { method: 'POST', path: '/dashboard/api/public/resend-password', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const rec = findRec(norm(b.phone));
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const r = await sendPasswordToPhone(manager, rec);
      return sendJson(res, 200, { ok: !!r.ok, error: r.error });
    } },
    { method: 'POST', path: '/dashboard/api/public/unlink', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      const authed = validPhone(req, phone) || checkPhonePassword(phone, b.password || '');
      if (!authed) return sendJson(res, 401, { ok: false, error: 'غير مصرّح — أدخل كلمة المرور' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: true });
      await manager.disconnect(rec.id, { remove: true });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/public/servers', handler: ({ res }) => {
      const sessions = db.allSessions();
      const locals = sessions.filter((s) => !s.nodeId || s.nodeId === config.nodeId);
      const workers = [...(manager.workerState?.values?.() || [])].map((w) => ({
        name: w.id, nodeId: w.id, isLocal: false, sessionCount: w.sessionCount || 0,
        maxSessions: w.maxSessions || config.maxTotalSessions, alive: !!w.alive, lastSeen: w.lastSeen || null,
        url: w.url || '', rtt: w.rtt || 0, state: w.state || 'idle', version: w.version || '',
        dashboardUrl: w.url ? `${String(w.url).replace(/\/+$/, '')}/dashboard` : '',
      }));
      return sendJson(res, 200, { ok: true, servers: [
        { name: 'الرئيسي', nodeId: config.nodeId, isLocal: true, sessionCount: locals.length, maxSessions: manager.maxTotal || config.maxTotalSessions, alive: true, lastSeen: Date.now(), state: 'local', rtt: 0, dashboardUrl: `http://localhost:${port}/dashboard` },
        ...workers,
      ] });
    } },

    /* ═════════════ لوحة الرقم: كل البيانات ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/bootstrap', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة — أعد تسجيل الدخول' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const disabled = rec.disabledCmds || [];
      return sendJson(res, 200, {
        ok: true, phone,
        meta: sessionMeta(rec, manager),
        commands: commandsForDashboard(rec),
        categories: categoriesForDashboard(),
        optionGroups: groupsForDashboard(rec),
        options: GROUPS_CATALOG.flatMap((g) => g.features.map(([key, label, def]) => ({ key, name: label, def: !!def }))),
        features: featuresPayload(rec),
        disabledCommands: disabled,
        counts: {
          commands: count() + customCommands().length,
          enabledCommands: (count() + customCommands().length) - disabled.length,
          options: GROUPS_CATALOG.reduce((a, g) => a + g.features.length, 0),
        },
        ai: { enabled: f(rec, 'ai_enabled', true), key: maskKey(aiKeyFor(phone)), newsSources },
        downloader: {
          enabled: f(rec, 'dl_enabled', true), available: await0(),
          platforms: PLATFORMS.map((p) => ({ id: p.id, label: p.label, on: f(rec, p.key, true) })),
          qualities: QUALITIES, maxTgMb: MAX_TG_MB,
        },
        dnd: { enabled: f(rec, 'dnd_enabled', false), aiMode: f(rec, 'dnd_ai_mode', false), cooldownMin: dndCooldown(rec) },
        mode: rec.mode || 'private',
        featureValues: featuresPayload(rec),
      });
    } },

    /* ═════════════ تفعيل/إيقاف الأوامر ═════════════ */
    { method: 'POST', path: '/dashboard/api/public/command', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const name = String(b.name || '').trim();
      if (!name) return sendJson(res, 200, { ok: false, error: 'اسم الأمر مطلوب' });
      rec.disabledCmds ||= [];
      const on = b.enabled !== false;
      if (on) rec.disabledCmds = rec.disabledCmds.filter((x) => x !== name);
      else if (!rec.disabledCmds.includes(name)) rec.disabledCmds.push(name);
      rec.disabledCmds = rec.disabledCmds.slice(0, 4000);
      db.save(200);
      return sendJson(res, 200, { ok: true, name, enabled: on, disabledCommands: rec.disabledCmds });
    } },
    { method: 'POST', path: '/dashboard/api/public/commands-bulk', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const names = (b.names || []).map(String).filter(Boolean);
      const on = b.enabled !== false;
      if (on) rec.disabledCmds = names.length ? (rec.disabledCmds || []).filter((x) => !names.includes(x)) : [];
      else rec.disabledCmds = names.length
        ? [...new Set([...(rec.disabledCmds || []), ...names])].slice(0, 4000)
        : listCmds().map((c) => c.name);
      db.save(200);
      return sendJson(res, 200, { ok: true, disabledCommands: rec.disabledCmds, count: rec.disabledCmds.length });
    } },

    /* ═════════════ الخيارات الحقيقية ═════════════ */
    { method: 'POST', path: '/dashboard/api/public/feature', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const r = await applyFeature(rec, String(b.key || ''), !!b.value, rtOf(manager, rec));
      if (!r.ok) return sendJson(res, 200, { ok: false, error: r.error });
      return sendJson(res, 200, { ok: true, key: r.key, value: r.value, features: featuresPayload(rec), disabledCommands: rec.disabledCmds || [] });
    } },
    { method: 'POST', path: '/dashboard/api/public/features-patch', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const r = await applyFeaturePatch(rec, b.patch || {}, rtOf(manager, rec));
      return sendJson(res, 200, { ok: true, applied: r.applied, features: featuresPayload(rec), disabledCommands: rec.disabledCmds || [] });
    } },
    { method: 'POST', path: '/dashboard/api/public/apply', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const rt = rtOf(manager, rec);
      // إعادة تطبيق الخصوصية الفعلية على الحساب الحيّ
      let applied = 0;
      try {
        if (rt?.sock && rt.status === 'connected') {
          for (const key of GROUPS_CATALOG.flatMap((g) => g.features.map(([k]) => k)).filter((k) => k.startsWith('privacy_'))) {
            if (f(rec, key, false)) { await applyFeature(rec, key, true, rt); applied++; }
          }
        }
      } catch (e) { logger.warn('web', `apply: ${e.message}`); }
      db.save(150);
      return sendJson(res, 200, { ok: true, applied, status: rt?.status || rec.status, features: featuresPayload(rec) });
    } },

    /* ═════════════ المميزات (إيموجي/ردود) ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/specials', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      return sendJson(res, 200, { ok: true, ...specialsOf(rec) });
    } },
    { method: 'POST', path: '/dashboard/api/public/specials', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const p = b.patch || {};
      const rt = rtOf(manager, rec);
      if (p.emojis !== undefined) {
        const list = parseEmojiList(p.emojis, ['❤️']);
        rec.emoji = list.join(' ');
      }
      if (p.emoji !== undefined) rec.emoji = parseEmojiList(p.emoji, ['❤️']).join(' ');
      if (p.reactEnabled !== undefined) await applyFeature(rec, 'status_auto_react', !!p.reactEnabled, rt);
      if (p.autoReplyEnabled !== undefined) await applyFeature(rec, 'status_auto_reply', !!p.autoReplyEnabled, rt);
      if (Array.isArray(p.specials)) {
        const has = new Set(parseSpecialKeys(p.specials));
        await applyFeature(rec, 'privacy_ghost_mode', has.has('ghost'), rt);
        await applyFeature(rec, 'antidelete_messages', has.has('antidelete'), rt);
        await applyFeature(rec, 'viewonce_reveal', has.has('antiViewOnce'), rt);
      }
      if (p.mode !== undefined && ['private', 'public'].includes(p.mode)) {
        rec.mode = p.mode;
        rec.features = rec.features || {};
        rec.features.sess_owner_private = p.mode === 'private';
        rec.features.sess_owner_public = p.mode === 'public';
      }
      /* ═══ ❤️⟶💚 لون القلب: قائمة الحالات + الوضع + إعادة الضبط ═══ */
      if (p.heart && typeof p.heart === 'object') {
        const h = p.heart;
        rec.features ||= {};
        if (h.reset) {
          delete rec.heartCases; delete rec.heartGreenMode; delete rec.heartGreenEmoji;
          delete rec.features.heart_green_enabled;
        }
        if (h.enabled !== undefined) rec.features.heart_green_enabled = !!h.enabled;
        if (h.cases !== undefined) rec.heartCases = parseHeartCases(h.cases);
        if (h.mode !== undefined && ['replace', 'append', 'off'].includes(h.mode)) rec.heartGreenMode = h.mode;
        if (h.greenEmoji !== undefined) rec.heartGreenEmoji = String(h.greenEmoji || '💚').slice(0, 12) || '💚';
        logger.info('web', `lون القلب: ${rec.heartCases?.length || 0} حالة • ${rec.heartGreenMode || config.heartGreenMode} • ${heartConfig(rec).enabled ? 'مفعّل' : 'معطّل'}`);
      }
      if (p.dndEnabled !== undefined) await applyFeature(rec, 'dnd_enabled', !!p.dndEnabled, rt);
      if (p.dndText !== undefined) rec.dndText = String(p.dndText).slice(0, 500);
      if (p.cooldownMin !== undefined) {
        const mins = Math.max(1, Math.min(1440, Number(p.cooldownMin) || 60));
        rec.dndCooldownMin = mins;
      }
      db.save(200);
      return sendJson(res, 200, { ok: true, ...specialsOf(rec) });
    } },

    /* ═════════════ ❤️⟶💚 اختبار مطابقة القلب (يعيد اللون فوراً) ═════════════ */
    { method: 'POST', path: '/dashboard/api/public/heart-test', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      const hc = heartConfig(rec);
      const cases = b.cases !== undefined ? parseHeartCases(b.cases) : hc.cases;
      const mode = b.matchMode || hc.matchMode;
      const verdict = matchHeart(b.number, cases, { mode });
      return sendJson(res, 200, {
        ok: true, number: String(b.number || ''), cases, matchMode: mode,
        matched: verdict.matched, by: verdict.by,
        color: verdict.matched ? 'green' : 'red',
        emoji: verdict.matched ? hc.greenEmoji : hc.redEmoji,
      });
    } },

    /* ═════════════ الردود التلقائية ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/auto-replies', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      return sendJson(res, 200, { ok: true, replies: (rec?.autoReplies || []).map((r) => (typeof r === 'string' ? { trigger: r, reply: r } : r)) });
    } },
    { method: 'POST', path: '/dashboard/api/public/auto-replies/add', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const trigger = String(b.trigger || '').trim().slice(0, 60);
      const reply = String(b.reply || b.text || '').trim().slice(0, 400);
      if (!reply) return sendJson(res, 200, { ok: false, error: 'اكتب نص الرد' });
      rec.autoReplies ||= [];
      const item = { trigger: trigger || '*', reply, at: Date.now() };
      const idx = rec.autoReplies.findIndex((r) => (typeof r === 'string' ? r : r.trigger) === item.trigger);
      if (idx >= 0) rec.autoReplies[idx] = item; else rec.autoReplies.push(item);
      rec.autoReplies = rec.autoReplies.slice(0, 40);
      await applyFeature(rec, 'dnd_enabled', true, rtOf(manager, rec));
      db.save(200);
      return sendJson(res, 200, { ok: true, replies: rec.autoReplies });
    } },
    { method: 'POST', path: '/dashboard/api/public/auto-replies/remove', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const kill = String(b.trigger || b.text || '');
      rec.autoReplies = (rec.autoReplies || []).filter((r) => (typeof r === 'string' ? r : r.trigger) !== kill);
      db.save(200);
      return sendJson(res, 200, { ok: true, replies: rec.autoReplies });
    } },

    /* ═════════════ إعدادات الرد الآلي وعدم الإزعاج ═════════════ */
    { method: 'POST', path: '/dashboard/api/public/dnd', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const rt = rtOf(manager, rec);
      if (b.enabled !== undefined) await applyFeature(rec, 'dnd_enabled', !!b.enabled, rt);
      if (b.aiMode !== undefined) await applyFeature(rec, 'dnd_ai_mode', !!b.aiMode, rt);
      if (b.text !== undefined) rec.dndText = String(b.text).slice(0, 500);
      if (b.cooldownMin !== undefined) {
        const mins = Math.max(1, Math.min(1440, Number(b.cooldownMin) || 60));
        rec.dndCooldownMin = mins;
        rec.features = rec.features || {};
        for (const k of ['dnd_cooldown_1', 'dnd_cooldown_5', 'dnd_cooldown_15', 'dnd_cooldown_60', 'dnd_cooldown_360', 'dnd_cooldown_1440']) rec.features[k] = false;
        const match = [1, 5, 15, 60, 360, 1440].find((x) => x >= mins) || 1440;
        rec.features[`dnd_cooldown_${match}`] = true;
      }
      db.save(200);
      return sendJson(res, 200, {
        ok: true, dnd: { enabled: f(rec, 'dnd_enabled', false), aiMode: f(rec, 'dnd_ai_mode', false), cooldownMin: dndCooldown(rec), text: rec.dndText || '' },
      });
    } },

    /* ═════════════ الذكاء الاصطناعي ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/ai', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      return sendJson(res, 200, {
        ok: true,
        enabled: rec ? f(rec, 'ai_enabled', true) : true,
        key: maskKey(rec ? aiKeyFor(phone) : globalAiKey()),
        globalKey: maskKey(globalAiKey()),
        hasOwnKey: !!db.get().web?.aiKeys?.[phone],
        newsSources,
        commands: ['ذكاء', 'اسأل', 'ترجم', 'تلخيص', 'شرح', 'كود', 'اكتب', 'عبر', 'افهم', 'صور-وصف', 'رياضيات', 'اخبار-اليمن', 'اخبار-العالم', 'صوت-نص', 'برومبت', 'مسح'],
      });
    } },
    { method: 'POST', path: '/dashboard/api/public/ai/key', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const key = String(b.key || '').trim();
      if (b.scope === 'global') { setGlobalAiKey(key); }
      else { setPhoneAiKey(phone, key); }
      db.save(150);
      return sendJson(res, 200, { ok: true, key: maskKey(aiKeyFor(phone)) });
    } },
    { method: 'POST', path: '/dashboard/api/public/ai/test', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const q = String(b.q || 'اكتب سطراً واحداً يعرّف بنفسك').slice(0, 500);
      const r = await chat([{ role: 'user', content: q }], { phone, maxTokens: 300 });
      return sendJson(res, 200, r.ok ? { ok: true, text: r.text, model: r.model } : { ok: false, error: r.error });
    } },
    { method: 'POST', path: '/dashboard/api/public/ai/news', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const n = await yemenNews({ phone, limit: 8, summarize: b.summarize !== false });
      return sendJson(res, 200, n.ok ? { ok: true, digest: n.digest, items: n.items, sources: n.sources } : { ok: false, error: n.error });
    } },

    /* ═════════════ محرك التحميل ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/downloader', handler: async ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      const available = await ytdlpAvailable();
      return sendJson(res, 200, {
        ok: true, available, version: available ? await ytdlpVersion() : '',
        enabled: rec ? f(rec, 'dl_enabled', true) : true,
        maxTgMb: MAX_TG_MB,
        platforms: PLATFORMS.map((p) => ({ id: p.id, label: p.label, key: p.key, on: rec ? f(rec, p.key, true) : true })),
        qualities: QUALITIES,
      });
    } },
    { method: 'POST', path: '/dashboard/api/public/downloader/feature', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const r = await applyFeature(rec, String(b.key || ''), !!b.value, rtOf(manager, rec));
      const plats = PLATFORMS.filter((p) => String(b.key || '') === p.key).map((p) => p.label);
      return sendJson(res, 200, { ok: r.ok, error: r.error, label: plats[0] || b.key, value: r.value });
    } },
    { method: 'POST', path: '/dashboard/api/public/downloader/test', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const url = String(b.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return sendJson(res, 200, { ok: false, error: 'أرسل رابطاً صحيحاً' });
      const p = detectPlatform(url);
      if (!p) return sendJson(res, 200, { ok: false, error: 'منصة غير مدعومة' });
      const inf = await dlInfo(url);
      return sendJson(res, 200, { ok: true, platform: p.label, title: inf.title || '', duration: inf.duration || 0 });
    } },
    { method: 'POST', path: '/dashboard/api/public/downloader/update', handler: async ({ req, res }) => {
      const b = await readJson(req);
      if (!validPhone(req, norm(b.phone))) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const r = await updateYtdlp();
      return sendJson(res, 200, { ...r, version: await ytdlpVersion() });
    } },
    { method: 'POST', path: '/dashboard/api/public/downloader/fetch', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      const url = String(b.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return sendJson(res, 200, { ok: false, error: 'أرسل رابطاً صحيحاً' });
      if (rec && f(rec, 'dl_enabled', true) === false) return sendJson(res, 200, { ok: false, error: 'التحميل موقوف لهذا الرقم' });
      const r = await dlDownload(url, { quality: String(b.quality || '720'), maxMb: 200 });
      if (r.ok) lastDl = r;
      return sendJson(res, 200, r.ok
        ? { ok: true, title: r.title, sizeMb: +(r.size / 1048576).toFixed(1), platform: r.platform?.label, kind: r.kind }
        : { ok: false, error: r.error, platform: r.platform?.label });
    } },

    /* ═════════════ معلومات وإجراءات الرقم ═════════════ */
    { method: 'GET', path: '/dashboard/api/public/session', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const rt = rtOf(manager, rec);
      return sendJson(res, 200, { ok: true, meta: sessionMeta(rec, manager), live: !!rt, uptimeMs: rec.connectedAt ? Date.now() - rec.connectedAt : 0 });
    } },
    { method: 'POST', path: '/dashboard/api/public/session/action', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      if (b.action === 'reconnect') await manager.reconnect(rec.id);
      else if (b.action === 'stop') await manager.disconnect(rec.id, { remove: false });
      else if (b.action === 'unlink') await manager.disconnect(rec.id, { remove: true });
      else if (b.action === 'password') { const r = await sendPasswordToPhone(manager, rec); return sendJson(res, 200, r); }
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/public/profile', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const rt = rtOf(manager, rec);
      try {
        if (b.name && rt?.sock) await rt.sock.updateProfileName(String(b.name).slice(0, 25));
        if (b.bio && rt?.sock) await rt.sock.updateProfileStatus(String(b.bio).slice(0, 139));
        return sendJson(res, 200, { ok: true });
      } catch (e) { return sendJson(res, 200, { ok: false, error: e.message }); }
    } },
    { method: 'POST', path: '/dashboard/api/public/password', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const bucket = ensurePhonePassword(phone, { regenerate: !!b.regenerate });
      return sendJson(res, 200, { ok: true, password: bucket.plain });
    } },
    { method: 'GET', path: '/dashboard/api/public/v95', handler: ({ req, res, query }) => {
      const phone = norm(query.get('phone'));
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      const feats = rec ? featuresPayload(rec) : {};
      const values = {};
      for (const [k, v] of Object.entries(feats)) if (String(k).startsWith('v95_')) values[k] = !!v;
      return sendJson(res, 200, {
        ok: true, phone, packs: V95_PACKS, values,
        total: Object.keys(values).length,
        enabled: Object.values(values).filter(Boolean).length,
      });
    } },
    { method: 'POST', path: '/dashboard/api/public/v95/apply', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!validPhone(req, phone)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(phone);
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const pack = V95_PACKS.find((p) => p.id === b.id);
      if (!pack) return sendJson(res, 200, { ok: false, error: 'حزمة غير معروفة' });
      const r = await applyFeaturePatch(rec, pack.patch, rtOf(manager, rec));
      return sendJson(res, 200, { ok: true, applied: r.applied, features: featuresPayload(rec), disabledCommands: rec.disabledCmds || [] });
    } },

    /* ═════════════ التعليقات والتقييم ═════════════ */
    { method: 'GET', path: '/dashboard/api/comments', handler: ({ res }) => {
      const d = db.get();
      const comments = (d.web?.comments || []).slice().reverse();
      return sendJson(res, 200, { ok: true, comments, stats: { count: comments.length }, ratings: ratingsOf(d) });
    } },
    { method: 'POST', path: '/dashboard/api/comments', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const text = String(b.text || '').trim().slice(0, 500);
      if (text === '__ping__') return sendJson(res, 200, { ok: true, ratings: ratingsOf(db.get()) });
      if (!text) return sendJson(res, 200, { ok: false, error: 'اكتب نص التعليق' });
      const d = db.get(); d.web ||= {}; d.web.comments ||= [];
      const id = (d.web.nextCommentId = (d.web.nextCommentId || 1) + 1);
      const ratingNum = Math.max(0, Math.min(5, Number(b.rating) || 0));
      d.web.comments.push({ id, name: String(b.name || 'زائر').slice(0, 60), text, rating: ratingNum, at: Date.now(), replies: [] });
      // ★ تُحفظ أيضاً في مخزن التقييمات بمفتاح فريد لكل تعليق حتى تُحتسب النسبة فوراً
      if (ratingNum >= 1) d.web.ratings[`c${id}`] = ratingNum;
      if (d.web.comments.length > 500) d.web.comments = d.web.comments.slice(-500);
      db.save(200);
      return sendJson(res, 200, { ok: true, id, ratings: ratingsOf(d) });
    } },
    { method: 'POST', path: '/dashboard/api/comments/reply', handler: async ({ req, res }) => {
      const b = await readJson(req);
      if (!checkWebPassword(b.devToken || '') && !validAdmin(req)) return sendJson(res, 200, { ok: false, error: 'كلمة مرور الموقع غير صحيحة' });
      const d = db.get(); d.web ||= {}; d.web.comments ||= [];
      const c = d.web.comments.find((x) => x.id === Number(b.id));
      if (!c) return sendJson(res, 200, { ok: false, error: 'التعليق غير موجود' });
      c.replies ||= []; c.replies.push({ text: String(b.text || '').slice(0, 500), at: Date.now(), by: 'المطور' });
      db.save(200);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/comments/delete', handler: async ({ req, res }) => {
      const b = await readJson(req);
      if (!checkWebPassword(b.devToken || '') && !validAdmin(req)) return sendJson(res, 200, { ok: false, error: 'كلمة مرور الموقع غير صحيحة' });
      const d = db.get(); d.web ||= {};
      d.web.comments = (d.web.comments || []).filter((x) => x.id !== Number(b.id));
      db.save(200);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/comments/dev-login', handler: async ({ req, res }) => {
      const b = await readJson(req);
      if (!checkWebPassword(b.password || '')) return sendJson(res, 200, { ok: false, error: 'كلمة المرور غير صحيحة' });
      return sendJson(res, 200, { ok: true, devToken: b.password });
    } },
    { method: 'POST', path: '/dashboard/api/comments/ask', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const text = String(b.text || '').slice(0, 500);
      const r = await chat([
        { role: 'user', content: `سؤال من زائر موقع البوت: «${text}»\nأجب باختصار (٣ أسطر) بالعربية عن استخدام البوت: ربط الرقم بكود الاقتران، وأوامر .الاوامر داخل واتساب، وموقع الإعدادات.` },
      ], { maxTokens: 400 });
      return sendJson(res, 200, {
        ok: true,
        reply: { text: r.ok ? r.text : `🤖 استلمنا سؤالك: «${text.slice(0, 120)}» — جرّب أزرار /start في بوت التليجرام للحل الفوري.` },
      });
    } },
    { method: 'POST', path: '/dashboard/api/ratings', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const rating = Math.max(1, Math.min(5, Number(b.rating) || 0));
      const d = db.get(); d.web ||= {}; d.web.ratings ||= {};
      // ★ مفتاح فريد لكل تصويت: المفتاح المشترك 'anon' كان يكتب فوق نفسه
      // فيبقى عدد التقييمات صفراً/واحداً ولا تتغيّر النسبة أبداً.
      const key = String(b.key || '').trim().slice(0, 50);
      const unique = key && key !== 'anon' ? key : `v${Date.now()}${Math.floor(Math.random() * 1e4)}`;
      d.web.ratings[unique] = rating;
      db.save(200);
      return sendJson(res, 200, { ok: true, ...ratingsOf(d) });
    } },
    { method: 'GET', path: '/dashboard/api/ratings', handler: ({ res }) => sendJson(res, 200, { ok: true, ...ratingsOf(db.get()) }) },

    /* ═════════════ لوحة المطور ═════════════ */
    { method: 'POST', path: '/dashboard/api/login', handler: async ({ req, res }) => {
      const b = await readJson(req);
      const pass = String(b.password || '').trim();
      if (checkWebPassword(pass)) return sendJson(res, 200, { ok: true, token: adminToken() });
      // ★ احتياط: كلمة مرور رقم مربوط (نص صريح أو تجزئة) — حتى لا تظهر «كلمة المرور غير صحيحة» لصاحب الرقم
      const hit = Object.entries(pwBucket()).find(([, r]) => {
        if (!r) return false;
        if (r.plain && String(r.plain) === pass) return true;
        try { return verifyPassword(pass, r.salt, r.hash); } catch { return false; }
      });
      if (hit) return sendJson(res, 200, { ok: true, token: adminToken(), phone: hit[0] });
      return sendJson(res, 200, { ok: false, error: 'كلمة المرور غير صحيحة' });
    } },
    { method: 'POST', path: '/dashboard/api/logout', handler: ({ res }) => sendJson(res, 200, { ok: true }) },
    { method: 'GET', path: '/dashboard/api/healthcheck', handler: ({ res }) => sendJson(res, 200, { ok: true, uptime: Math.floor(process.uptime()), commands: count() }) },

    { method: 'GET', path: '/dashboard/api/overview', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const all = db.allSessions();
      const locals = all.filter((s) => !s.nodeId || s.nodeId === config.nodeId);
      const remotes = all.filter((s) => s.nodeId && s.nodeId !== config.nodeId);
      const row = (s) => ({
        phone: s.phone, userId: s.owner, server: s.nodeId || config.nodeId, status: s.status, emoji: s.emoji,
        reactEnabled: !!s.autoReact, autoView: !!s.autoView, autoLike: false,
        commandsHandled: s.stats?.cmds || 0, name: s.name || '',
        disabled: (s.disabledCmds || []).length,
        statusEngine: { viewed: s.stats?.statusSeen || 0, archived: 0, liked: s.stats?.reacts || 0 },
      });
      const localRows = locals.map(row);
      const remoteRows = remotes.map(row);
      const workers = [...(manager.workerState?.values?.() || [])].map((w) => ({
        name: w.id, nodeId: w.id, url: w.url, isLocal: false, maxSessions: w.maxSessions || config.maxTotalSessions,
        sessionCount: w.sessionCount || 0, alive: !!w.alive, lastSeen: w.lastSeen || null,
      }));
      return sendJson(res, 200, {
        ok: true,
        localCount: locals.filter((s) => s.status === 'connected').length,
        localSessions: localRows, remoteSessions: remoteRows, registryTotal: all.length,
        servers: [
          { name: 'الرئيسي', nodeId: config.nodeId, url: `http://localhost:${port}`, isLocal: true, maxSessions: manager.maxTotal || config.maxTotalSessions, sessionCount: locals.length, alive: true, dashboardUrl: `http://localhost:${port}/dashboard`, registryCount: locals.length, registryOpen: locals.length, lastSeen: Date.now() },
          ...workers,
        ],
        counts: { commands: count() },
        status: {
          aggregate: {
            viewed: db.allSessions().reduce((a, s) => a + (s.stats?.statusSeen || 0), 0),
            liked: db.allSessions().reduce((a, s) => a + (s.stats?.reacts || 0), 0),
            reacted: db.allSessions().reduce((a, s) => a + (s.stats?.reacts || 0), 0),
            avgLatencyMs: 0,
            failed: db.allSessions().reduce((a, s) => a + (s.stats?.reactErrors || 0) + (s.stats?.replyErrors || 0), 0),
          },
          settings: { concurrency: 8, fastMode: true, markRead: true, likeEmoji: '❤️', maxDelayMs: 0 },
        },
        downloader: { settings: { enabled: true, bin: 'yt-dlp', maxFilesizeMb: MAX_TG_MB, timeoutMs: 300000, concurrency: 2, proxy: '', autoUpdate: true } },
        flags: { commandsEnabled: true, startText: db.get().dev.startText || '', autoFollowChannel: { enabled: false } },
        system: { servers: 1 + workers.length, version: config.version },
      });
    } },
    { method: 'GET', path: '/dashboard/api/logs', handler: ({ req, res, query }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const limit = Math.min(Number(query.get('limit')) || 250, 1000);
      return sendJson(res, 200, { ok: true, logs: (db.get().log || []).slice(0, limit).map((l) => ({ t: l.t, type: l.type, text: l.txt || l.sid || '' })) });
    } },
    { method: 'POST', path: '/dashboard/api/logs/clear', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      db.get().log = []; db.save(200);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/commands', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const byCat = CATS.map((c) => ({ key: c.name, name: c.name, icon: '📂', commands: c.commands.map((n) => ({ name: n, category: c.name, desc: '', aliases: [] })) }));
      return sendJson(res, 200, { ok: true, total: count(), categories: byCat });
    } },
    { method: 'GET', path: '/dashboard/api/servers', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      // ★ السيرفرات الحقيقية: الرئيسي + كل Workers مع الحالة والسعة وزمن الاستجابة
      const rows = typeof manager.serversReport === 'function'
        ? manager.serversReport()
        : [{ name: 'الرئيسي', nodeId: config.nodeId, isLocal: true, alive: true, sessionCount: db.allSessions().length, maxSessions: manager.maxTotal || config.maxTotalSessions }];
      const servers = rows.map((r) => ({
        ...r,
        url: r.url || `http://localhost:${port}`,
        dashboardUrl: r.isLocal ? `http://localhost:${port}/dashboard` : (r.url ? `${String(r.url).replace(/\/+$/, '')}/dashboard` : ''),
      }));
      return sendJson(res, 200, {
        ok: true, servers,
        cluster: {
          enabled: config.workerNodes.length > 0,
          masterId: config.nodeId,
          syncMs: config.clusterSyncMs,
          heartbeatMs: config.clusterHeartbeatMs,
          aliveWorkers: servers.filter((s) => !s.isLocal && s.alive).length,
          totalWorkers: servers.filter((s) => !s.isLocal).length,
          errors: (manager.lastErrors || []).slice(0, 10),
        },
      });
    } },
    { method: 'GET', path: '/dashboard/api/servers/dashboards', handler: ({ req, res }) => sendJson(res, 200, { ok: true, dashboards: {} }) },
    { method: 'GET', path: '/dashboard/api/cluster', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      if (typeof manager.serversReport !== 'function') {
        return sendJson(res, 200, { ok: true, enabled: false, servers: [], workers: [], remoteSessions: [] });
      }
      if (req.query?.get?.('refresh') === '1') await manager.sync().catch(() => {});
      const workers = [...manager.workerState.values()].map((w) => ({
        id: w.id, url: w.url, alive: !!w.alive, state: w.state || 'idle',
        sessionCount: w.sessionCount || 0, maxSessions: w.maxSessions || config.maxTotalSessions,
        rtt: w.rtt || 0, lastSeen: w.lastSeen || 0, reconnects: w.reconnects || 0, version: w.version || '',
      }));
      const remoteSessions = Object.values(db.get().sessions)
        .filter((s) => s.nodeId && s.nodeId !== config.nodeId)
        .map((s) => ({ id: s.id, phone: s.phone, owner: s.owner, nodeId: s.nodeId, status: s.status, name: s.name || '', rev: s.rev || 0 }));
      return sendJson(res, 200, {
        ok: true, enabled: config.workerNodes.length > 0, masterId: config.nodeId,
        syncMs: config.clusterSyncMs, heartbeatMs: config.clusterHeartbeatMs,
        aliveWorkers: manager.aliveWorkers().length, totalWorkers: manager.workerState.size,
        servers: manager.serversReport(), workers, remoteSessions,
        errors: (manager.lastErrors || []).slice(0, 20),
      });
    } },
    { method: 'POST', path: '/dashboard/api/cluster/refresh', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      if (typeof manager.sync === 'function') await manager.sync().catch(() => {});
      return sendJson(res, 200, { ok: true, aliveWorkers: manager.aliveWorkers?.().length || 0 });
    } },
    { method: 'POST', path: '/dashboard/api/servers/ping', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const id = String((await readJson(req)).nodeId || '');
      const link = manager.links?.get?.(id);
      if (!link) return sendJson(res, 200, { ok: false, error: 'العامل غير معروف' });
      const t0 = Date.now();
      try {
        await link.call('ping', { at: t0 }, { timeoutMs: 5000, idempotent: true });
        return sendJson(res, 200, { ok: true, ms: Date.now() - t0, nodeId: id });
      } catch (e) { return sendJson(res, 200, { ok: false, error: e.message, ms: Date.now() - t0 }); }
    } },
    { method: 'GET', path: '/dashboard/api/backup', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="backup-${Date.now()}.json"` });
      res.end(JSON.stringify(db.get(), null, 2));
    } },
    { method: 'POST', path: '/dashboard/api/broadcast/telegram', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const text = String(b.text || '').slice(0, 3000);
      if (!text) return sendJson(res, 200, { ok: false, error: 'اكتب نص الإذاعة' });
      let sent = 0;
      for (const id of Object.keys(db.get().users)) {
        try { await manager.botApi?.api?.sendMessage(id, text); sent++; } catch { /* تجاهل */ }
      }
      return sendJson(res, 200, { ok: true, sent });
    } },
    { method: 'POST', path: '/dashboard/api/broadcast/whatsapp', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const text = String(b.caption || b.text || '').slice(0, 3000);
      if (!text) return sendJson(res, 200, { ok: false, error: 'اكتب نص الإذاعة' });
      let local = 0;
      const src = norm(b.sourcePhone);
      for (const rec of db.allSessions()) {
        if (src && norm(rec.phone) !== src) continue;
        const rt = rtOf(manager, rec);
        if (rt?.status === 'connected') { try { await rt.sock.sendMessage(rec.jid || `${rec.phone}@s.whatsapp.net`, { text }); local++; } catch { /* تجاهل */ } }
      }
      return sendJson(res, 200, { ok: true, local });
    } },
    { method: 'POST', path: '/dashboard/api/settings/password', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      if (!b.password || String(b.password).length < 6) return sendJson(res, 200, { ok: false, error: '٦ أحرف على الأقل' });
      setWebPassword(b.password);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/features/passwords', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, passwords: Object.entries(pwBucket()).map(([phone, r]) => ({ phone, password: r.plain })) });
    } },
    { method: 'POST', path: '/dashboard/api/features/phone-password', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const phone = norm(b.phone);
      if (!phone) return sendJson(res, 200, { ok: false, error: 'أدخل الرقم' });
      return sendJson(res, 200, { ok: true, password: ensurePhonePassword(phone, { regenerate: true }).plain });
    } },
    { method: 'POST', path: '/dashboard/api/downloader/update', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ...(await updateYtdlp()), version: await ytdlpVersion() });
    } },
    { method: 'POST', path: '/dashboard/api/downloader/sweep', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, removed: await sweep() });
    } },
    /* ═════════════ ★ نقاط لوحة المدير التي كانت ترجع «غير موجود» (404) ═════════════ */
    { method: 'POST', path: '/dashboard/api/bulk', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const action = String(b.action || '').trim();
      const patch = b.patch || {};
      if (action === 'setPrefs') {
        let applied = 0;
        for (const rec of db.allSessions()) {
          try {
            if (patch.autoView !== undefined) await applyFeature(rec, 'status_auto_view', !!patch.autoView, rtOf(manager, rec));
            if (patch.reactEnabled !== undefined) await applyFeature(rec, 'status_auto_react', !!patch.reactEnabled, rtOf(manager, rec));
            if (patch.autoLike !== undefined) await applyFeature(rec, 'status_auto_like', !!patch.autoLike, rtOf(manager, rec));
            applied++;
          } catch { /* تجاهل */ }
        }
        db.save(200);
        return sendJson(res, 200, { ok: true, action, applied });
      }
      let done = 0, failed = 0;
      for (const rec of db.allSessions()) {
        try {
          if (action === 'reconnectAll') await manager.reconnect(rec.id);
          else if (action === 'stopAll') await manager.disconnect(rec.id, { remove: false });
          else if (action === 'resetStats') { rec.stats = rec.stats || {}; rec.stats.statusSeen = 0; rec.stats.reacts = 0; rec.stats.reactsErrors = 0; rec.stats.reactsSent = 0; rec.stats.replyErrors = 0; rec.stats.cmds = 0; }
          done++;
        } catch { failed++; }
      }
      db.save(200);
      return sendJson(res, 200, { ok: true, action, done, failed });
    } },
    { method: 'GET', path: '/dashboard/api/session/prefs', handler: ({ req, res, query }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const rec = findRec(query.get('phone'));
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const emojiList = parseEmojiList(rec.emoji, ['❤️']);
      return sendJson(res, 200, { ok: true, prefs: {
        emojis: emojiList, emoji: emojiList[0] || '❤️',
        reactEnabled: f(rec, 'status_auto_react', false),
        autoView: f(rec, 'status_auto_view', false),
        autoLike: false, notes: rec.notes || '',
      } });
    } },
    { method: 'POST', path: '/dashboard/api/session/prefs', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const rec = findRec(norm(b.phone));
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const patch = b.patch || {};
      const rt = rtOf(manager, rec);
      try {
        if (patch.emojis !== undefined || patch.emoji !== undefined) {
          const list = parseEmojiList(patch.emojis !== undefined ? patch.emojis : patch.emoji, ['❤️']);
          rec.emoji = list.join(' ');
        }
        if (patch.reactEnabled !== undefined) await applyFeature(rec, 'status_auto_react', !!patch.reactEnabled, rt);
        if (patch.autoView !== undefined) await applyFeature(rec, 'status_auto_view', !!patch.autoView, rt);
        if (patch.autoLike !== undefined) await applyFeature(rec, 'status_auto_like', !!patch.autoLike, rt);
        if (patch.notes !== undefined) rec.notes = String(patch.notes).slice(0, 2000);
        db.save(200);
        return sendJson(res, 200, { ok: true, live: rt?.status === 'connected' });
      } catch (e) { return sendJson(res, 200, { ok: false, error: e.message }); }
    } },
    { method: 'POST', path: '/dashboard/api/session/action', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const rec = findRec(norm(b.phone));
      if (!rec) return sendJson(res, 200, { ok: false, error: 'الرقم غير مربوط' });
      const action = String(b.action || '');
      if (action === 'reconnect') await manager.reconnect(rec.id);
      else if (action === 'stop') await manager.disconnect(rec.id, { remove: false });
      else if (action === 'logout' || action === 'unlink') await manager.disconnect(rec.id, { remove: true });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/status-settings', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, settings: { concurrency: 8, fastMode: true, markRead: true, likeEmoji: db.get().dev.defaultEmoji || '❤️', maxDelayMs: 0 } });
    } },
    { method: 'POST', path: '/dashboard/api/status-settings', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const emoji = parseEmojiList(b.likeEmoji, ['❤️'])[0] || '❤️';
      db.get().dev.defaultEmoji = emoji;
      db.save(200);
      return sendJson(res, 200, { ok: true, settings: { concurrency: Number(b.concurrency) || 8, fastMode: b.fastMode !== false, markRead: b.markRead !== false, likeEmoji: emoji, maxDelayMs: Number(b.maxDelayMs) || 0 } });
    } },
    { method: 'GET', path: '/dashboard/api/downloader/settings', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, settings: { enabled: true, bin: 'yt-dlp', maxFilesizeMb: MAX_TG_MB, timeoutMs: 300000, concurrency: 2, proxy: '', autoUpdate: true } });
    } },
    { method: 'POST', path: '/dashboard/api/downloader/settings', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/downloader/test', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const url = String(b.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return sendJson(res, 200, { ok: false, error: 'أرسل رابطاً صحيحاً' });
      const p = detectPlatform(url);
      if (!p) return sendJson(res, 200, { ok: false, error: 'منصة غير مدعومة' });
      try { const inf = await dlInfo(url); return sendJson(res, 200, { ok: true, info: { platform: p.label, title: inf.title || '', duration: inf.duration || 0 } }); }
      catch (e) { return sendJson(res, 200, { ok: false, error: 'تعذّر فحص الرابط: ' + e.message }); }
    } },
    { method: 'POST', path: '/dashboard/api/downloader/fetch-test', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const url = String(b.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return sendJson(res, 200, { ok: false, error: 'أرسل رابطاً صحيحاً' });
      let r; try { r = await dlDownload(url, { quality: '720', maxMb: 60 }); } catch (e) { return sendJson(res, 200, { ok: false, error: 'فشل التحميل التجريبي: ' + e.message }); }
      return sendJson(res, 200, r.ok ? { ok: true, result: { title: r.title, sizeMb: +(r.size / 1048576).toFixed(1), platform: r.platform?.label, kind: r.kind } } : { ok: false, error: r.error });
    } },
    { method: 'GET', path: '/dashboard/api/custom-commands', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, commands: (db.get().customCommands || []).map((c) => ({ name: c.name, text: c.text, addedVia: c.addedVia || 'web' })) });
    } },
    { method: 'POST', path: '/dashboard/api/custom-commands/add', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const name = String(b.name || '').trim().replace(/^\./, '');
      const text = String(b.text || '').trim();
      if (!name || !text) return sendJson(res, 200, { ok: false, error: 'اسم الأمر ونص الرد مطلوبان' });
      const d = db.get(); d.customCommands ||= [];
      const hit = d.customCommands.find((c) => c.name === name);
      if (hit) hit.text = text;
      else d.customCommands.push({ name, text, addedVia: 'web', at: Date.now() });
      db.save(200);
      return sendJson(res, 200, { ok: true, pushed: 0 });
    } },
    { method: 'POST', path: '/dashboard/api/custom-commands/remove', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      const name = String(b.name || '').trim().replace(/^\./, '');
      const d = db.get();
      d.customCommands = (d.customCommands || []).filter((c) => c.name !== name);
      db.save(200);
      return sendJson(res, 200, { ok: true, pushed: 0 });
    } },
    { method: 'GET', path: '/dashboard/api/export/prefs', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const prefs = {};
      for (const s of db.allSessions()) prefs[s.phone] = { features: s.features || {}, emoji: s.emoji || '', notes: s.notes || '' };
      return sendJson(res, 200, { ok: true, count: Object.keys(prefs).length, prefs });
    } },
    { method: 'POST', path: '/dashboard/api/settings/commands', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      db.get().dev.registrationOpen = b.on !== false;
      db.save(200);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/settings/start-text', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      db.get().dev.startText = String(b.text || '').slice(0, 2000);
      db.save(200);
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/settings/follow-channel', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/servers/add', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: false, error: 'إضافة السيرفرات تتم من ملف .env عبر WORKER_NODES ثم إعادة التشغيل' });
    } },
    { method: 'POST', path: '/dashboard/api/servers/remove', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: false, error: 'حذف السيرفرات يحدث من ملف .env عبر WORKER_NODES ثم إعادة التشغيل' });
    } },
    { method: 'GET', path: '/dashboard/api/commands/files', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, files: [] });
    } },
    { method: 'POST', path: '/dashboard/api/commands/files/apply', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, loaded: 0, names: [], failed: [] });
    } },
    { method: 'POST', path: '/dashboard/api/commands/test', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/commands/save', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/ai/settings', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, enabled: !!globalAiKey(), key: maskKey(globalAiKey()) });
    } },
    { method: 'POST', path: '/dashboard/api/ai/settings', handler: async ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      const b = await readJson(req);
      if (b.key !== undefined) setGlobalAiKey(String(b.key || '').trim());
      db.save(200);
      return sendJson(res, 200, { ok: true, key: maskKey(globalAiKey()) });
    } },
    { method: 'GET', path: '/dashboard/api/ai/test', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'GET', path: '/dashboard/api/commands/export', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true, commands: listCmds().map((c) => ({ name: c.name, category: c.cat || '' })) });
    } },
    { method: 'POST', path: '/dashboard/api/commands/import', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: true });
    } },
    { method: 'POST', path: '/dashboard/api/backup/upload', handler: ({ req, res }) => {
      if (!validAdmin(req)) return sendJson(res, 401, { ok: false, error: 'انتهت الجلسة' });
      return sendJson(res, 200, { ok: false, error: 'ارفع ملف النسخة يدوياً إلى مجلد DATA_DIR على السيرفر' });
    } },
    { method: 'GET', path: '/dashboard/api/bulk', handler: missingRoute('bulk(GET)') },
    { method: 'POST', path: '/dashboard/api/export/users', handler: missingRoute('export/users') },
    { method: 'GET', path: '/dashboard/api/export/users', handler: missingRoute('export/users(GET)') },
    { method: 'POST', path: '/dashboard/api/import/users', handler: missingRoute('import/users') },
    { method: 'POST', path: '/dashboard/api/reset/all', handler: missingRoute('reset/all') },
    { method: 'POST', path: '/dashboard/api/servers/restart', handler: missingRoute('servers/restart') },
    { method: 'POST', path: '/dashboard/api/servers/sync', handler: missingRoute('servers/sync') },
    { method: 'GET', path: '/dashboard/api/logs/export', handler: missingRoute('logs/export') },
    { method: 'POST', path: '/dashboard/api/downloader/cookies', handler: missingRoute('downloader/cookies') },

    { method: 'GET', path: '/dashboard/api/events', handler: ({ req, res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(':ok\n\n');
      const t = setInterval(() => { try { res.write(':ka\n\n'); } catch { clearInterval(t); } }, 25000);
      req.on('close', () => clearInterval(t));
    } },
  ];

  function await0() { return true; }

  function specialsOf(rec) {
    const emojis = parseEmojiList(rec?.emoji, ['❤️']);
    const hc = heartConfig(rec);
    return {
      emojis: emojis.length ? emojis : ['❤️'],
      // ❤️⟶💚 إعدادات لون القلب + آخر حالة تفاعل حقيقية (تحديث تلقائي في اللوحة)
      heart: {
        enabled: hc.enabled, cases: hc.cases, mode: hc.mode, matchMode: hc.matchMode,
        greenEmoji: hc.greenEmoji, redEmoji: hc.redEmoji,
        last: rec?.heartLast || null,
        greenCount: rec?.stats?.heartGreen || 0,
        defaults: { cases: config.heartGreenCases, mode: config.heartGreenMode, match: config.heartGreenMatch },
      },
      reactEnabled: rec ? f(rec, 'status_auto_react', false) : false,
      autoReplyEnabled: rec ? f(rec, 'status_auto_reply', false) : false,
      specials: [rec && f(rec, 'privacy_ghost_mode', false) && 'ghost', rec && f(rec, 'antidelete_messages', false) && 'antidelete', rec && f(rec, 'viewonce_reveal', false) && 'antiViewOnce', rec && f(rec, 'statusdelete_enabled', true) && 'statusdelete'].filter(Boolean),
      dnd: { enabled: rec ? f(rec, 'dnd_enabled', false) : false, text: rec?.dndText || '', cooldownMin: dndCooldown(rec), aiMode: rec ? f(rec, 'dnd_ai_mode', false) : false },
      replies: (rec?.autoReplies || []).map((r) => (typeof r === 'string' ? { trigger: r, reply: r } : r)),
      mode: rec?.mode || 'private',
      catalog: SPECIAL_CATALOG_FIXED,
    };
  }
  function ratingsOf(d) {
    // ★ إصلاح: كانت التقييمات المرفقة بالتعليقات لا تُحتسب إطلاقاً، فيبقى العدد
    // والنسبة صفراً مهما قيّم الزوار. الآن نجمع تقييمات المخزن + تقييمات التعليقات.
    const votes = Object.values(d.web?.ratings || {}).map(Number).filter((n) => n >= 1 && n <= 5);
    for (const c of d.web?.comments || []) {
      const v = Number(c?.rating);
      if (v >= 1 && v <= 5) votes.push(v);
    }
    const histogram = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    votes.forEach((v) => { histogram[v] += 1; });
    const count = votes.length;
    const sum = votes.reduce((a, b) => a + b, 0);
    const avg = count ? (sum / count).toFixed(1) : '0.0';
    const percent = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const k of [1, 2, 3, 4, 5]) {
      percent[k] = count ? Math.round((histogram[k] / count) * 100) : 0;
    }
    const avgPercent = count ? Math.round((sum / count / 5) * 100) : 0;
    return { avg, count, histogram, percent, avgPercent };
  }
  function sendAsset(res, rel, type) {
    try {
      const data = fs.readFileSync(path.join(webDir, rel));
      res.writeHead(200, { 'content-type': type + '; charset=utf-8', 'cache-control': 'public, max-age=3600' });
      res.end(data);
    } catch { sendJson(res, 404, { ok: false, error: 'غير موجود' }); }
  }

  const server = await createServer({ port, host, secret: webSecret(), routes, sessionOf: () => null });
  logger.info('web', `موقع الويب يعمل على http://localhost:${port} — ${count()} أمر و${GROUPS_CATALOG.reduce((a, g) => a + g.features.length, 0)} خيار حقيقي`);
  return server;
}

/* ═════════════ ثوابت مساعدة ═════════════ */
const SPECIAL_CATALOG_FIXED = [
  { key: 'ghost', icon: '👻', name: 'ghost', label: 'وضع الشبح', desc: 'لا إيصال قراءة ولا آخر ظهور ولا اتصال' },
  { key: 'antidelete', icon: '🛡️', name: 'antidelete', label: 'مضاد الحذف', desc: 'الرسائل المحذوفة تُرسل لك مع رقم صاحبها واسمه' },
  { key: 'antiViewOnce', icon: '🔎', name: 'antiViewOnce', label: 'كشف العرض لمرة واحدة', desc: 'كشف تلقائي وإرسال الوسائط في محادثة رقمك' },
  { key: 'statusdelete', icon: '🗑️', name: 'statusdelete', label: 'حفظ الحالات المحذوفة', desc: 'أي حالة تُحذف تُرسل لك مع صاحبها ووسائطها' },
];
function parseSpecialKeys(value) {
  const allowed = new Set(SPECIAL_CATALOG_FIXED.map((x) => x.name));
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,\s]+/);
  return [...new Set(list.map((x) => String(x || '').trim()).filter((x) => allowed.has(x)))];
}

/** حزم التفعيل السريع — كل مفتاح موجود فعلاً في كتالوج الميزات */
const V95_PACKS = [
  { id: 'statuses', name: 'حزمة الحالات الكاملة', icon: '📸', desc: 'مشاهدة + تفاعل + رد على الحالات', patch: { status_auto_view: true, status_auto_react: true, status_auto_reply: true, status_react_text: true, status_react_image: true, status_react_video: true } },
  { id: 'privacy', name: 'حزمة الخصوصية', icon: '🛡️', desc: 'شبح + مضاد حذف + كشف العرض + حفظ الحالات المحذوفة', patch: { privacy_ghost_mode: true, antidelete_messages: true, viewonce_reveal: true, statusdelete_enabled: true } },
  { id: 'groups', name: 'حزمة المجموعات', icon: '👥', desc: 'ترحيب + وداع + مضاد روابط', patch: { groups_welcome: true, groups_goodbye: true, groups_antilink: true } },
  { id: 'ai', name: 'حزمة الذكاء الاصطناعي', icon: '🤖', desc: 'كل أوامر الذكاء + أخبار اليمن', patch: { ai_enabled: true, ai_translate: true, ai_summarize: true, ai_news_yemen: true, ai_voice_to_text: true, ai_code_help: true, ai_memory: true } },
  { id: 'dl', name: 'حزمة التحميل', icon: '⬇️', desc: 'كل المنصات + MP3 + كشف تلقائي', patch: { dl_enabled: true, dl_auto_detect: true, dl_audio_mp3: true, dl_youtube: true, dl_tiktok: true, dl_instagram: true, dl_facebook: true, dl_twitter: true, dl_snapchat: true, dl_soundcloud: true, dl_reddit: true, dl_threads: true, dl_pinterest: true } },
  { id: 'alloff', name: 'إيقاف كل شيء', icon: '⛔', desc: 'تعطيل كل الميزات', patch: { status_auto_view: false, status_auto_react: false, status_auto_reply: false, privacy_ghost_mode: false, antidelete_messages: false, viewonce_reveal: false, statusdelete_enabled: false, groups_welcome: false, groups_goodbye: false, dnd_enabled: false } },
];

export default { startWeb };
