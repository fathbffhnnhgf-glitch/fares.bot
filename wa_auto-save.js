import { unwrap, textOf, mediaNode, downloadBuffer, mediaPayload, senderInfo, headerBlock, sendToSelf } from './wa_media.js';
export function isPrivateIncoming(msg) {
  return !msg?.key?.fromMe && /@(?:s\.whatsapp\.net|lid|hosted\.lid)$/.test(String(msg?.key?.remoteJid || ''));
}
export async function autoSavePrivate(rt, msg) {
  if (!rt.rec.autoSavePrivate || !isPrivateIncoming(msg) || !msg.key.id) return false;
  const inner = unwrap(msg.message), media = mediaNode(inner), text = textOf(inner);
  if (!media && !text && !inner.contactMessage && !inner.contactsArrayMessage && !inner.locationMessage && !inner.liveLocationMessage && !inner.pollCreationMessage && !inner.pollCreationMessageV3) return false;
  const key = `${msg.key.remoteJid}:${msg.key.id}`;
  rt.autoSaveSeen ||= new Set();
  if (rt.autoSaveSeen.has(key)) return true;
  // Mark before awaits to stop simultaneous duplicate deliveries and self-copy loops.
  rt.autoSaveSeen.add(key);
  while (rt.autoSaveSeen.size > 2000) rt.autoSaveSeen.delete(rt.autoSaveSeen.values().next().value);
  const info = await senderInfo(rt, msg, { pushName: msg.pushName });
  const head = headerBlock({ icon: '📥', title: 'حفظ تلقائي من الخاص', info: { ...info, when: new Date().toLocaleString('ar-EG') } });
  let ok;
  if (media) {
    const buffer = await downloadBuffer(rt, msg);
    if (!buffer) { await sendToSelf(rt, { text: `${head}\n⚠️ لم يُحفظ الوسيط: تعذر تنزيله أو تجاوز حد 16 ميجابايت. لا يمكن استرجاع محتوى لم يصل إلى الجلسة.` }); return false; }
    const caption = `${head}${media.cap ? '\n\n' + media.cap : ''}`;
    // Audio/sticker captions are not displayed reliably; send metadata separately.
    if (['audio', 'sticker'].includes(media.kind)) {
      ok = await sendToSelf(rt, mediaPayload(media.kind, buffer, media.node));
      if (ok) await sendToSelf(rt, { text: caption });
    } else ok = await sendToSelf(rt, mediaPayload(media.kind, buffer, media.node, caption));
  } else if (text) {
    ok = true;
    for (let i = 0; i < text.length; i += 3000) ok = await sendToSelf(rt, { text: `${head}\n\n${text.slice(i, i + 3000)}` }) && ok;
  } else {
    let payload;
    if (inner.contactMessage) payload = { contacts: { displayName: inner.contactMessage.displayName, contacts: [inner.contactMessage] } };
    else if (inner.contactsArrayMessage) payload = { contacts: { displayName: inner.contactsArrayMessage.displayName, contacts: inner.contactsArrayMessage.contacts } };
    else if (inner.locationMessage || inner.liveLocationMessage) payload = { location: inner.locationMessage || inner.liveLocationMessage };
    else { const poll = inner.pollCreationMessage || inner.pollCreationMessageV3; payload = { text: `📊 ${poll.name || ''}\n${(poll.options || []).map((o) => o.optionName).join('\n')}` }; }
    ok = await sendToSelf(rt, payload); if (ok) await sendToSelf(rt, { text: head });
  }
  if (!ok) rt.autoSaveSeen.delete(key);
  return !!ok;
}
