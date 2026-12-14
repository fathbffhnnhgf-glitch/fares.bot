import { InlineKeyboard } from 'grammy';
import * as db from '../db/store.js';
import logger from '../utils/logger.js';

export const KATABUMP_DASHBOARD_URL = 'https://dashboard.katabump.com/auth/login';
export const KATABUMP_SERVERS = Object.freeze({
  master: 'السيرفر الرئيسي',
  worker1: 'السيرفر الفرعي الأول',
  worker2: 'السيرفر الفرعي الثاني',
  worker3: 'السيرفر الفرعي الثالث',
});

const DAY_MS = 24 * 60 * 60 * 1000;

export function parseExpiryDate(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const stamp = Date.UTC(year, month - 1, day);
  const date = new Date(stamp);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return text;
}

export function expiryDaysRemaining(dateText, now = new Date()) {
  const expiry = parseExpiryDate(dateText);
  if (!expiry) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = Date.parse(`${expiry}T00:00:00.000Z`);
  return Math.round((end - today) / DAY_MS);
}

export function expiryReminderStage(dateText, now = new Date()) {
  const days = expiryDaysRemaining(dateText, now);
  if (days === null) return null;
  if (days <= 0) return 'due';
  if (days <= 2) return 'before';
  return null;
}

export function katabumpExpiryData() {
  const root = db.get();
  root.dev ||= {};
  root.dev.katabumpExpiry ||= {};
  return root.dev.katabumpExpiry;
}

export function setKatabumpExpiry(server, dateText) {
  if (!Object.hasOwn(KATABUMP_SERVERS, server)) throw new Error('اسم السيرفر يجب أن يكون master أو worker1 أو worker2 أو worker3.');
  const date = parseExpiryDate(dateText);
  if (!date) throw new Error('التاريخ غير صالح. استخدم الصيغة YYYY-MM-DD مثل 2026-11-12.');
  const records = katabumpExpiryData();
  records[server] = { date, sent: {} };
  db.save(100);
  return records[server];
}

export function clearKatabumpExpiry(server) {
  if (!Object.hasOwn(KATABUMP_SERVERS, server)) throw new Error('اسم السيرفر يجب أن يكون master أو worker1 أو worker2 أو worker3.');
  const records = katabumpExpiryData();
  const existed = !!records[server];
  delete records[server];
  db.save(100);
  return existed;
}

export function katabumpExpiryKeyboard() {
  return new InlineKeyboard().url('🌐 افتح لوحة Katabump للتجديد', KATABUMP_DASHBOARD_URL).row()
    .text('🔄 تحديث المواعيد', 'kbexpiry:refresh');
}

export function formatKatabumpExpiry(now = new Date()) {
  const records = katabumpExpiryData();
  const rows = Object.entries(KATABUMP_SERVERS).map(([server, label]) => {
    const entry = records[server];
    if (!entry?.date || !parseExpiryDate(entry.date)) return `▫️ ${label}: لم يُسجّل الموعد بعد`;
    const days = expiryDaysRemaining(entry.date, now);
    const status = days > 0 ? `متبقي ${days} يوم` : days === 0 ? 'موعد الانتهاء اليوم' : `منتهي منذ ${Math.abs(days)} يوم`;
    const icon = days <= 2 ? '⚠️' : '📅';
    return `${icon} ${label}: ${entry.date} — ${status}`;
  });
  return `🗓️ *متابعة انتهاء سيرفرات Katabump*\n\n${rows.join('\n')}\n\n` +
    `التجديد للسيرفر المجاني يدوي من لوحة Katabump. سجّل التاريخ الظاهر في خانة Expires on.\n` +
    `إضافة/تعديل: /devkatabump set <master|worker1|worker2|worker3> YYYY-MM-DD\n` +
    `مسح موعد: /devkatabump clear <master|worker1|worker2|worker3>`;
}

function developerRecipients() {
  return [...new Set([
    ...(Array.isArray(db.get().admins) ? db.get().admins : []),
    ...(Array.isArray(db.get().dev?.admins) ? db.get().dev.admins : []),
  ].concat((process.env.DEV_IDS || '').split(',').map((id) => id.trim()).filter(Boolean)).map(String))];
}

function notificationText(server, date, stage, days) {
  const label = KATABUMP_SERVERS[server];
  if (stage === 'before') {
    return `⏳ *تذكير تجديد Katabump*\n\n${label} ينتهي بتاريخ ${date} (متبقي ${days} ${days === 1 ? 'يوم' : 'يومان'}).\n` +
      `يمكن تجديد السيرفر المجاني يدوياً من لوحة Katabump خلال اليومين السابقين للانتهاء.`;
  }
  const state = days === 0 ? 'موعده اليوم' : `انتهى موعده منذ ${Math.abs(days)} يوم`;
  return `🚨 *موعد تجديد Katabump*\n\n${label} ${state} (${date}).\n` +
    `افتح اللوحة وجدّد يدوياً بأسرع وقت؛ قد يُعلّق السيرفر ثم تُحذف ملفاته إذا تأخر التجديد.`;
}

export async function checkKatabumpExpiry(bot, now = new Date()) {
  const records = katabumpExpiryData();
  const recipients = developerRecipients();
  if (!recipients.length) return 0;
  let sentCount = 0;
  for (const [server, entry] of Object.entries(records)) {
    if (!Object.hasOwn(KATABUMP_SERVERS, server) || !parseExpiryDate(entry?.date)) continue;
    const stage = expiryReminderStage(entry.date, now);
    if (!stage) continue;
    const days = expiryDaysRemaining(entry.date, now);
    const key = `${stage}:${entry.date}`;
    entry.sent ||= {};
    entry.sent[key] ||= [];
    const sentTo = new Set(entry.sent[key].map(String));
    for (const recipient of recipients) {
      if (sentTo.has(recipient)) continue;
      try {
        await bot.api.sendMessage(recipient, notificationText(server, entry.date, stage, days), {
          parse_mode: 'Markdown', reply_markup: katabumpExpiryKeyboard(),
        });
        entry.sent[key].push(recipient);
        sentTo.add(recipient);
        sentCount += 1;
        db.save(100);
      } catch (error) {
        logger.warn('katabump-expiry', `تعذّر إرسال تنبيه للمطور ${recipient}: ${error.message}`);
      }
    }
  }
  return sentCount;
}

export function startKatabumpExpiryReminders(bot, { intervalMs = 60 * 60 * 1000 } = {}) {
  void checkKatabumpExpiry(bot).catch((error) => logger.warn('katabump-expiry', error.message));
  const timer = setInterval(() => {
    void checkKatabumpExpiry(bot).catch((error) => logger.warn('katabump-expiry', error.message));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
