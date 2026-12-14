// Persist contact metadata per linked account, independently of master/worker sync.
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db_store.js';
import logger from './utils_logger.js';
const normalize = (j) => String(j || '').replace(/:\d+(?=@)/, '');
const pn = (j) => /^\d{7,15}@s\.whatsapp\.net$/.test(normalize(j)) ? normalize(j) : '';
const selfJid = (rt) => normalize(rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`);

/** Remember an actual incoming one-to-one sender; never infer recipients from groups or bot users. */
export function rememberIncomingDirectChat(rt, msg) {
  const key = msg?.key;
  if (!key || key.fromMe || !key.remoteJid || key.remoteJid === 'status@broadcast') return false;
  const remote = normalize(key.remoteJid);
  if (/@(?:g\.us|newsletter)$/.test(remote)) return false;
  const recipient = pn(remote) || pn(key.participantAlt) || pn(key.remoteJidAlt) || (/@(?:hosted\.)?lid$/.test(remote) ? remote : '');
  if (!recipient || recipient === selfJid(rt)) return false;
  rt.rec.statusHistoryRecipients = Array.isArray(rt.rec.statusHistoryRecipients) ? rt.rec.statusHistoryRecipients : [];
  const previous = rt.rec.statusHistoryRecipients;
  rt.rec.statusHistoryRecipients = [recipient, ...previous.filter((x) => normalize(x) !== recipient)].slice(0, 1000);
  return previous[0] !== recipient || previous.length !== rt.rec.statusHistoryRecipients.length;
}
export function mergeContacts(rt, contacts = []) {
  rt.sock.store ||= {}; rt.sock.store.contacts ||= {};
  for (const c of contacts || []) {
    const id = normalize(c?.id || c?.jid); if (!id) continue;
    const prev = rt.sock.store.contacts[id] || {};
    // Keep PN/LID mapping fields; contacts.update may contain only a name.
    const next = { ...prev, ...Object.fromEntries(Object.entries(c).filter(([, value]) => value !== undefined)), id };
    if (!next.name) next.name = c.notify || c.verifiedName || prev.name || '';
    rt.sock.store.contacts[id] = next;
    if (next.name) { rt.nameCache ||= new Map(); rt.nameCache.set(id, next.name); }
  }
  if (!rt.contactsFile || rt.contactsSaveTimer) return;
  rt.contactsSaveTimer = setTimeout(() => { rt.contactsSaveTimer = null; void flushContacts(rt); }, 1200);
  rt.contactsSaveTimer.unref?.();
}
export async function flushContacts(rt) {
  if (!rt.contactsFile || !rt.sock?.store) return;
  const file = rt.contactsFile;
  const snapshot = Object.values(rt.sock.store.contacts || {});
  // Serialize writes during rapid sync events; avoid rename races.
  rt.contactsWrite = (rt.contactsWrite || Promise.resolve()).then(async () => {
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(snapshot), { mode: 0o600 });
    await fs.promises.rename(`${file}.tmp`, file);
  }).catch((e) => logger.warn('contacts', `save: ${e.message}`));
  return rt.contactsWrite;
}
export function bindContacts(rt, dir) {
  rt.contactsFile = path.join(dir, 'contact-book.json');
  try { mergeContacts(rt, JSON.parse(fs.readFileSync(rt.contactsFile, 'utf8'))); }
  catch (e) { if (e.code !== 'ENOENT') logger.warn('contacts', `load: ${e.message}`); }
  for (const ev of ['contacts.upsert', 'contacts.update']) rt.sock.ev.on(ev, (list) => mergeContacts(rt, list));
  rt.sock.ev.on('messaging-history.set', (event) => {
    mergeContacts(rt, event?.contacts || []);
    // History is metadata only here: never execute historical messages as commands.
    for (const c of event?.chats || []) if (c.id) rt.sock.store.chats[c.id] = { id: c.id, name: c.name || '' };
    let updated = false;
    for (const m of event?.messages || []) updated = rememberIncomingDirectChat(rt, m) || updated;
    if (updated) db.save(3000);
  });
  rt.sock.ev.on('lid-mapping.update', (list) => {
    for (const m of Array.isArray(list) ? list : [list]) {
      if (m?.lid && m?.pn) mergeContacts(rt, [{ id: m.lid, lid: m.lid, phoneNumber: m.pn }]);
    }
  });
}
export async function refreshContacts(rt) {
  if (typeof rt.sock.resyncAppState !== 'function' || Date.now() - (rt.lastContactRefresh || 0) < 30000) return;
  rt.lastContactRefresh = Date.now();
  if (!rt.contactsRefreshPromise) {
    rt.contactsRefreshPromise = rt.sock.resyncAppState(['critical_unblock_low'], false).catch((e) => logger.warn('contacts', `refresh: ${e.message}`)).finally(() => { rt.contactsRefreshPromise = null; });
  }
  let timer;
  try { await Promise.race([rt.contactsRefreshPromise, new Promise((resolve) => { timer = setTimeout(resolve, 15000); })]); } finally { clearTimeout(timer); }
}
export async function statusAudience(rt) {
  const mine = normalize(rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`);
  const result = new Set();
  const add = (j) => { const valid = pn(j); if (valid && valid !== mine && !valid.startsWith('0')) result.add(valid); };
  for (const [id, c] of Object.entries(rt.sock.store?.contacts || {})) {
    add(id); add(c.id); add(c.jid); add(c.phoneNumber); add(c.pn);
    const lid = [id, c.lid, c.id].find((v) => /@(?:hosted\.)?lid$/.test(String(v || '')));
    if (lid) {
      try { add(await rt.sock.signalRepository?.lidMapping?.getPNForLID?.(lid)); } catch { /* unresolved is not a phone number */ }
    }
  }
  for (const id of rt.rec.statusHistoryRecipients || []) {
    add(id);
    if (/@(?:hosted\.)?lid$/.test(String(id || ''))) {
      try { add(await rt.sock.signalRepository?.lidMapping?.getPNForLID?.(id)); } catch { /* unresolved is not a phone number */ }
    }
  }
  return [...result];
}
