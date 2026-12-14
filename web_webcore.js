// أساس موقع الويب: خادم HTTP + جلسات مطوّر موقّعة + تجزئة آمنة + تحميل الملفات
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import { ROOT } from './config.js';
import * as db from './db_store.js';
import logger from './utils_logger.js';

/** مجلد صفحات الموقع العامة — ★ أصبح مجلد dashboard الكامل (نفس تصميم wa-bot-v9.3) */
export const __webdirname = ROOT;

/** تجزئة كلمة المرور بـ scrypt — تخزين سالم حتى مع مشاركة db.json */
export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return {salt, hash};
}
export function verifyPassword(password, salt, hash) {
  try {
    const candidate = crypto.scryptSync(String(password), String(salt), 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(String(hash)));
  } catch { return false; }
}

/** كوكي موقعّ بالسر المشترك — يعرّف جلسة المطور (Admin) أو جلسة رقم (Num) */
export function signCookie(secret, payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}
export function readSignedCookie(secret, cookie) {
  if (!cookie) return null;
  const [data, sig] = String(cookie).split('.');
  if (!data || !sig) return null;
  const expect = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try { return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { return null; }
}

/** سر ثابت للموقع: يولّد مرة ويحفظ في قاعدة البيانات */
export function webSecret() {
  const d = db.get();
  if (!d.web) d.web = {};
  if (!d.web.secret) { d.web.secret = crypto.randomBytes(32).toString('hex'); db.save(); }
  return d.web.secret;
}

/** كلمة مرور الموقع — أول تشغيل: 1234 ثم تُغيَّر من الموقع */
export function webPassword() {
  const d = db.get();
  if (!d.web) d.web = {};
  if (!d.web.password) { Object.assign(d.web, hashPassword('1234')); db.save(); }
  return d.web;
}
export function setWebPassword(newPassword) {
  const d = db.get();
  if (!d.web) d.web = {};
  Object.assign(d.web, hashPassword(String(newPassword).slice(0, 64)));
  db.save();
}
export function checkWebPassword(password) {
  const w = webPassword();
  return verifyPassword(password, w.salt, w.hash);
}

/** صلاحيات القوالب المصرّح بها لأزرار الموقع العامة */
export const SPECIAL_CATALOG = [
  {key:'like-status',  icon:'❤️', name:'تفاعل على الحالات', desc:'يعجب تلقائياً بحالات رقمك بالإيموجي المحفوظ'},
  {key:'view-status',  icon:'👁️', name:'مشاهدة الحالات',    desc:'مشاهدة تلقائية لكل الحالات الواردة'},
  {key:'reply-status', icon:'💬', name:'رد الحالات',        desc:'رد نصي تلقائي على الحالات الواردة'},
  {key:'ghost',        icon:'👻', name:'وضع الشبح',         desc:'لا «متصل الآن» ولا «يكتب…» ولا إيصال قراءة'},
  {key:'antidelete',   icon:'🛡️', name:'مضاد الحذف',        desc:'إرسال الرسائل المحذوفة إلى دردشتك الخاصة'},
  {key:'welcome',      icon:'👋', name:'ترحيب الأعضاء',     desc:'رسالة ترحيب عند دخول أعضاء جدد للمجموعات'},
  {key:'goodbye',      icon:'🚪', name:'وداع الأعضاء',      desc:'رسالة وداع عند خروج الأعضاء من المجموعات'},
];

export function parseTemplateList(value) {
  const allowed = new Set(SPECIAL_CATALOG.map((t) => t.key));
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,\s]+/);
  return [...new Set(list.map((x) => String(x || '').trim()).filter((x) => allowed.has(x)))].slice(0, 12);
}

/** قراءة body آمنة */
export function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('حجم الطلب كبير جداً')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
export async function readJson(req) {
  try { return JSON.parse(await readBody(req) || '{}'); } catch { return {}; }
}
export function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
  res.end(body);
}
export function sendPage(res, file, status = 200) {
  try {
    const html = fs.readFileSync(path.join(__webdirname, file), 'utf8');
    res.writeHead(status, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'});
    res.end(html);
  } catch (e) {
    res.writeHead(500, {'content-type': 'text/plain; charset=utf-8'});
    res.end('تعذّر تحميل الواجهة: ' + e.message);
  }
}

/** مطابقة مسار مع معلمات :param ودعم البدل * في النهاية */
export function matchPath(actual, pattern) {
  const a = actual.split('/').filter(Boolean);
  const p = pattern.split('/').filter(Boolean);
  if (p.length && p[p.length - 1] === '*') {
    if (a.length < p.length - 1) return null;
    const params = {};
    for (let i = 0; i < p.length - 1; i++) {
      if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(a[i]);
      else if (p[i] !== a[i]) return null;
    }
    params['*'] = a.slice(p.length - 1).join('/');
    return params;
  }
  if (a.length !== p.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}

/** إنشاء الخادم وتوجيه الطلبات */
export function createServer({port, host, secret, routes, sessionOf}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    try {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const params = matchPath(pathname, r.path);
        if (!params) continue;
        const sess = sessionOf(req);
        return await r.handler({req, res, url, params, sess, query: url.searchParams});
      }
      return sendJson(res, 404, {ok: false, error: 'غير موجود'});
    } catch (e) {
      logger.error('web', `${req.method} ${pathname}: ${e.message}`);
      try { sendJson(res, 500, {ok: false, error: e.message}); } catch { /* ignore */ }
    }
  });
  server.keepAliveTimeout = 20000;
  // ★ سابقاً: أي خطأ في listen كان «يُحلّ» الوعد بنجاح، فيظن البوت أن الموقع يعمل
  //   بينما هو ميت (منفذ مشغول EADDRINUSE مثلاً). الآن: إعادة محاولة ثم رفض صريح.
  const listen = (attempt = 1) => new Promise((resolve, reject) => {
    const onError = (e) => {
      server.removeListener('listening', onListening);
      if (e.code === 'EADDRINUSE' && attempt < 3) {
        logger.warn('web', `المنفذ ${port} مشغول — إعادة المحاولة ${attempt}/3 بعد ثانيتين`);
        setTimeout(() => listen(attempt + 1).then(resolve, reject), 2000);
        return;
      }
      logger.error('web', `listen: ${e.message}`);
      reject(new Error(`تعذّر فتح منفذ الموقع ${host}:${port} — ${e.message}`));
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
  return listen();
}

export function cookieHeader(cookie, maxAge = 7 * 24 * 3600) {
  return `wa_web=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}
export function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}
