// save-flow.js — أمر «.حفظ» التفاعلي — v10.5 (إعادة كتابة كاملة)
// ─────────────────────────────────────────────────────────────────────────────
// ★ هدف هذه النسخة: إقصاء نهائي لخطأ «النسخة المقتبسة لا تحمل مفاتيح تنزيل
//   (directPath/url)». الترتيب الصارم لحل أي رسالة مقتبسة:
//   ① فكّ كل طبقات التغليف (viewOnceMessage / V2 / V2Extension / ephemeral /
//      documentWithCaption / associatedChild / edited / deviceSent — 8 مستويات).
//   ② إن كان الاقتباس يحمل المفاتيح ⇒ تنزيل مباشر.
//   ③ وإلا: بحث تلقائي في كاش الرسائل (media-cache) بـ id ← stanzaId+participant
//      ← بصمات mediaKey/fileSha256/fileEncSha256 ← أحدث عرض لمرة واحدة بالمحادثة.
//   ④ دمج مفاتيح النسخة الكاملة من الكاش داخل عقدة الاقتباس المنزوعة.
//   ⑤ إعادة بناء رسالة كاملة {key:{remoteJid,id:stanzaId,participant,fromMe},message}
//      ثم downloadMediaMessage مع reuploadRequest (sock.updateMediaMessage).
//   ⑥ ملف بايتات محفوظ على القرص (once-store) إن وُجد.
//   ⚠️ خطأ «لا مفاتيح» لا يظهر إلا بعد استنفاد كل المسارات وفشل التنزيل فعلياً.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { sendListMenu, selectedRowId } from './wa_menu-engine.js';
import { selfJid, normalizeDigits } from './wa_status-center.js';
import { unwrap, mediaNode, textOf, senderInfo, headerBlock, digits, downloadBuffer } from './wa_media.js';
const prettyPhone = (v = '') => digits(v);
import { lookupMediaMessage, contextInfoOf, findLatestViewOnce, cacheStats } from './wa_media-cache.js';
import { findOnceArtifact, onceStats } from './wa_once-store.js';
import logger from './utils_logger.js';
import { downloadToFile, probeMedia, transcodeVideo, extractAudio, compressImage,
  sendMediaFile, cleanup, fmtSize, WA_MEDIA_CAP, DOC_CAP, extFor, hasDownloadKeys, rebuildQuoted } from './wa_media-file.js';

const TTL = 30 * 24 * 60 * 60 * 1000;
const MAX_FLOWS = 300;

const COLOR = ['🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '⬛', '⬜'];

const durLabel = (s = 0) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '—');

function stateOf(rt) {
  rt.saveFlows ||= new Map();
  for (const [chat, flow] of rt.saveFlows) if (Date.now() - flow.at > TTL) {
    rt.saveFlows.delete(chat);
    void cleanup(flow.base?.file);
  }
  while (rt.saveFlows.size > MAX_FLOWS) {
    const [chat, flow] = rt.saveFlows.entries().next().value || [];
    if (!chat) break;
    rt.saveFlows.delete(chat);
    void cleanup(flow?.base?.file);
  }
  return rt.saveFlows;
}

/** يبني خيارات القائمة حسب نوع الوسيط وحجمه الحقيقي */
export function buildSaveOptions({ kind, size, info }) {
  const big = size > WA_MEDIA_CAP;
  const rows = [];
  const autoNote = big ? 'أكبر من ١٦MB ⇒ سيُرسل كمستند تلقائياً' : 'وسيط عادي داخل حد واتساب';
  rows.push({
    id: 'orig', icon: '⭐', title: 'النسخة الأصلية كما هي',
    description: `${fmtSize(size)} · ${autoNote}`,
    action: 'original',
  });
  if (kind === 'video') {
    for (const h of [720, 480, 360]) {
      if (info?.height && h > info.height + 10) continue;
      rows.push({
        id: `v${h}`, icon: '🎬', title: `ضغط الفيديو ${h}p (حجم أصغر)`,
        description: `H.264 + AAC · يُحسب الحجم بعد الضغط · ${fmtSize(size)} الآن`,
        action: 'video', height: h,
      });
    }
    rows.push({
      id: 'mp3', icon: '🎧', title: 'صوت فقط MP3 128k',
      description: `استخراج الصوت من الفيديو · ${durLabel(info?.duration)}`,
      action: 'audio',
    });
  }
  if (kind === 'image') {
    rows.push({
      id: 'img70', icon: '🖼️', title: 'صورة مضغوطة JPEG (جودة ٧٠٪)',
      description: `أصغر بكثير مع جودة جيدة · ${info?.width || '?'}×${info?.height || '?'}`,
      action: 'image', quality: 70,
    });
    rows.push({
      id: 'img45', icon: '🧊', title: 'صورة خفيفة (جودة ٤٥٪)',
      description: 'لإرسال سريع وحجم صغير جداً',
      action: 'image', quality: 45,
    });
  }
  rows.push({
    id: 'doc', icon: '📄', title: 'إرسال كمستند (بلا حد ١٦MB)',
    description: `يفتح/يُحمَّل بالحجم الكامل · يصل إلى ~٢GB · ${fmtSize(size)}`,
    action: 'document',
  });
  rows.push({ id: 'del', icon: '🗑️', title: 'إلغاء وحذف الملف المؤقت', description: 'إغلاق القائمة دون إرسال', action: 'cancel' });
  return rows;
}

function menuText({ head, kind, size, info, rows, capNote }) {
  const L = [
    '╭━━━━❰ 📥 *حفظ الوسائط* ❱━━━━╮',
    head,
    '┣━━━━━━━━━━━━━━━━━━',
    `┃ 🧩 النوع: ${kind}`,
    `┃ 📦 الحجم الحقيقي: *${fmtSize(size)}*`,
    info?.duration ? `┃ ⏱️ المدة: ${durLabel(info.duration)}` : '',
    info?.width ? `┃ 🖥️ الأبعاد: ${info.width}×${info.height}` : '',
    info?.vcodec ? `┃ 🎞️ الترميز: ${info.vcodec}${info.acodec ? ' / ' + info.acodec : ''}` : '',
    `┃ 🚦 حد الوسائط: ${fmtSize(WA_MEDIA_CAP)} — المستند: حتى ~٢GB`,
    '╰━━━━━━━━━━━━━━━━━━',
    '',
    '*اختر الحجم/الجودة المناسبة:*',
    ...rows.map((r, i) => `${COLOR[i % COLOR.length]} *${i + 1}.* ${r.icon} ${r.title}\n     ↳ ${r.description}`),
    '',
    capNote,
    '↩️ يمكنك أيضاً الرد بالرقم (مثال: `1`) — أو `0` للإلغاء.',
  ];
  return L.filter(Boolean).join('\n');
}

const KIND_AR = { image: '🖼️ صورة', video: '🎬 فيديو', audio: '🎧 صوت', document: '📄 مستند', sticker: '🎨 ملصق' };

/** يدمج مفاتيح الوسيط من النسخة الكاملة (الكاش) داخل عقدة الاقتباس المنزوعة */
function mergeNodeKeys(targetMsg, sourceMsg) {
  try {
    const t = mediaNode(unwrap(targetMsg?.message || {}))?.node;
    const s = mediaNode(unwrap(sourceMsg?.message || {}))?.node;
    if (!t || !s) return;
    for (const f of ['url', 'directPath', 'mediaKey', 'fileEncSha256', 'fileSha256', 'fileLength', 'mimetype', 'fileName']) {
      if (!t[f] && s[f]) t[f] = s[f];
    }
  } catch { /* معزول */ }
}

/**
 * ★ v10.5 — يحلّ الرسالة المقتبسة إلى أفضل هدف تنزيل متاح:
 * يفكّ الأغلفة، يبحث في الكاش، يدمج المفاتيح، ويحدد ملف القرص إن وُجد.
 * @returns {Promise<{media:object|null, cached:object|null, artifact:object|null,
 *                     rebuilt:object|null, isOnce:boolean}>}
 */
export async function resolveSaveTarget(rt, msg, { contextMsg = null, chat = '' } = {}) {
  const inner = unwrap(msg.message || {});
  const media = mediaNode(inner);
  if (!media) return { media: null, cached: null, artifact: null, rebuilt: null, isOnce: false };
  const ci = contextInfoOf(msg.message || {}) || contextInfoOf(contextMsg?.message || {});
  const isOnce = !!(msg.message?.viewOnceMessage || msg.message?.viewOnceMessageV2
    || msg.message?.viewOnceMessageV2Extension || inner?.viewOnceMessage
    || inner?.viewOnceMessageV2 || inner?.viewOnceMessageV2Extension
    || media.node?.viewOnce);

  /* ① الاقتباس نفسه يحمل كل المفاتيح ⇒ لا حاجة لأي بحث */
  if (hasDownloadKeys(media.node) && media.node.mediaKey) {
    return { media, cached: null, artifact: null, rebuilt: null, isOnce };
  }

  /* ② البحث في الكاش: id ← stanzaId+participant ← بصمات المفاتيح ← أحدث once بالمحادثة */
  const cached = lookupMediaMessage(rt, msg, { chat })
    || (ci?.stanzaId
      ? lookupMediaMessage(rt, {
          key: {
            remoteJid: String(msg.key?.remoteJid || chat || ''),
            id: String(ci.stanzaId),
            participant: ci.participant || msg.key?.participant || msg.key?.participantAlt || '',
          },
        }, { chat })
      : null)
    || (contextMsg ? lookupMediaMessage(rt, contextMsg, { chat }) : null)
    || (isOnce ? findLatestViewOnce(rt, chat) : null)
    || null;

  /* ③ دمج المفاتيح الكاملة من الكاش داخل عقدة الاقتباس */
  if (cached) mergeNodeKeys(msg, cached);

  /* ④ ملف بايتات محفوظ على القرص (once-store) */
  const ids = [String(msg?.key?.id || ''), String(ci?.stanzaId || ''),
    String(contextMsg?.key?.id || ''), String(cached?.key?.id || '')].filter(Boolean);
  const tokens = [];
  for (const f of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    const v = media.node?.[f];
    if (v) { try { tokens.push(Buffer.from(v).toString('base64')); } catch { /* تجاهل */ } }
  }
  const artifact = (media.kind === 'sticker' || media.kind === 'document')
    ? null
    : await findOnceArtifact({ ids, tokens, chat }).catch(() => null);

  /* ⑤ إعادة بناء رسالة كاملة من المفتاح الحقيقي (stanzaId + participant) —
     يقدّر Baileys بعدها على التنزيل عبر reuploadRequest (sock.updateMediaMessage) */
  const rebuilt = (ci?.stanzaId && !hasDownloadKeys(media.node))
    ? rebuildQuoted(String(msg.key?.remoteJid || chat || ''), msg)
    : null;

  return { media, cached, artifact, rebuilt, isOnce };
}

/**
 * يبدأ تدفق الحفظ بالرد على رسالة تحتوي وسيطاً.
 * @returns {Promise<boolean>} true إذا أُرسلت القائمة
 */
export async function beginSaveFlow(rt, chat, quoted, { contextMsg = null } = {}) {
  const msg = quoted;
  if (!msg?.message) throw new Error('لا توجد رسالة مقتبسة — ردّ على الوسيط ثم أرسل .حفظ');
  const resolved = await resolveSaveTarget(rt, msg, { contextMsg, chat });
  if (!resolved.media) throw new Error('الرسالة المقتبسة لا تحتوي وسيطاً');
  const { media, cached, artifact, rebuilt, isOnce } = resolved;

  /* ★ سلسلة المرشحين بترتيب الموثوقية — كل مرشح يُجرَّب فعلياً قبل الانتقال للتالي:
     ملف القرص ← الاقتباس (المفاتيح مدموجة) ← نسخة الكاش ← الرسالة المُعاد بناؤها */
  const candidates = [];
  if (artifact?.file) candidates.push({ type: 'artifact', artifact });
  if (hasDownloadKeys(media.node)) candidates.push({ type: 'msg', m: msg, label: 'الاقتباس' });
  if (cached && cached !== msg) {
    const cn = mediaNode(unwrap(cached.message || {}))?.node;
    if (cn && hasDownloadKeys(cn)) candidates.push({ type: 'msg', m: cached, label: 'كاش الرسائل' });
  }
  if (rebuilt) candidates.push({ type: 'msg', m: rebuilt, label: 'الرسالة المُعاد بناؤها' });
  if (!cached && !artifact && !rebuilt && !hasDownloadKeys(media.node)) {
    const st = cacheStats();
    const os2 = await onceStats().catch(() => ({ files: 0, size: '0 B' }));
    throw new Error(
      'لا تحمل النسخة المقتبسة مفاتيح تنزيل (directPath/url)، ولا توجد نسخة أصلية محفوظة لهذه الرسالة في الكاش.\n'
      + `🔎 في الكاش الآن: ${st.size} رسالة وسائط (منها ${st.viewOnce} عرض لمرة واحدة) · ملفات محفوظة على القرص: ${os2.files} (${os2.size}).\n`
      + '📌 الشرط الحقيقي: يجب أن تكون الرسالة قد وصلت إلى هذا الرقم **أثناء اتصال البوت**، لا قبل ربطه.\n'
      + '💡 الحل المضمون: فعّل «.تفعيل_الوسائط» (صورة/فيديو) و«حفظ العرض مرة واحدة» من .الاعدادات، فيصل الوسيط لحظة وصوله، ثم يعمل .حفظ على أي عرض لمرة واحدة جديد.',
    );
  }

  const info = cached
    ? await senderInfo(rt, cached, { pushName: cached.pushName || msg.pushName }).catch(() => ({ name: '', phone: '' }))
    : await senderInfo(rt, msg, { pushName: msg.pushName }).catch(() => ({ name: '', phone: '' }));
  const head = headerBlock({ icon: '📥', title: 'المصدر', info: { ...info, when: new Date().toLocaleString('ar-EG') } });
  const note = await rt.sock.sendMessage(chat, { text: `⏳ جارٍ تنزيل الوسيط وقراءة حجمه الحقيقي…\n${head}` });
  let base = null;
  let lastDlErr = null;
  try {
    for (const cand of candidates) {
      try {
        if (cand.type === 'artifact') {
          /* ملف محفوظ على القرص يُنسخ إلى مجلد مؤقت قبل الاستخدام، لأن مسارات
             الإلغاء/انتهاء المدة تحذف flow.base.file — ولا يجوز أن تحذف الأصل المحفوظ. */
          await fsp.mkdir(path.join(os.tmpdir(), 'wa-save'), { recursive: true });
          const copy = path.join(os.tmpdir(), 'wa-save', `once-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${path.extname(cand.artifact.file)}`);
          await fsp.copyFile(cand.artifact.file, copy);
          const st2 = await fsp.stat(copy);
          base = { file: copy, size: st2.size, mime: cand.artifact.mime || '', kind: cand.artifact.kind || media.kind, caption: '', fileName: cand.artifact.fileName };
        } else {
          base = await downloadToFile(rt.sock, cand.m, { label: `حفظ/${cand.label}` });
        }
        if (base) { logger.info?.('save-flow', `download via ${cand.type}${cand.label ? ':' + cand.label : ''}`); break; }
      } catch (e) {
        lastDlErr = e;
        logger.warn('save-flow', `candidate ${cand.type}${cand.label ? ':' + cand.label : ''} failed: ${e.message}`);
        /* ★ مسار احتياطي فوري داخل كل مرشح: تنزيل إلى Buffer عبر Baileys نفسه
           مع reuploadRequest (sock.updateMediaMessage) — ينجح كثيراً على الرسائل
           المُردّ عليها بعد فقدان directPath. */
        try {
          const buf = await downloadBuffer(rt, cand.m, DOC_CAP);
          if (buf?.length) {
            await fsp.mkdir(path.join(os.tmpdir(), 'wa-save'), { recursive: true });
            const fb = path.join(os.tmpdir(), 'wa-save', `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extFor(media.node?.mimetype || '', media.kind, media.node?.fileName)}`);
            await fsp.writeFile(fb, buf);
            base = { file: fb, size: buf.length, mime: String(media.node?.mimetype || '').split(';')[0] || 'application/octet-stream', kind: media.kind, caption: media.cap || '', fileName: media.node?.fileName || `media.${extFor(media.node?.mimetype || '', media.kind)}` };
            logger.info?.('save-flow', `download via buffer/${cand.type}`);
            break;
          }
        } catch (e2) { lastDlErr = lastDlErr || e2; }
      }
    }
    if (!base) {
      /* ⚠️ خطأ «لا مفاتيح» يظهر هنا فقط — بعد استنفاد كل المرشحين وفشل كل محاولات
         التنزيل الفعلية (stream + buffer + reuploadRequest). */
      const st = cacheStats();
      const os2 = await onceStats().catch(() => ({ files: 0, size: '0 B' }));
      throw new Error(
        `تعذّر تنزيل الوسيط بعد استنفاد كل المسارات (${candidates.length} مرشحاً):\n${lastDlErr?.message || 'سبب غير معروف'}\n\n`
        + `🔎 في الكاش الآن: ${st.size} رسالة وسائط (منها ${st.viewOnce} عرض لمرة واحدة) · ملفات محفوظة على القرص: ${os2.files} (${os2.size}).\n`
        + '💡 الحل المضمون: فعّل «.تفعيل_الوسائط» و«حفظ العرض مرة واحدة» من .الاعدادات، فيُحفظ الوسيط لحظة وصوله ويعمل .حفظ دائماً.',
      );
    }
    const probe = await probeMedia(base.file, media.kind);
    const rows = buildSaveOptions({ kind: media.kind, size: base.size, info: probe });
    const token = randomBytes(5).toString('hex');
    const flows = stateOf(rt);
    flows.set(chat, {
      token, at: Date.now(), base, kind: media.kind, mime: base.mime,
      caption: media.cap || '', rows, probe, head,
    });
    const body = menuText({
      head: `┃ 👤 ${info.name || 'غير معروف'}${info.phone ? ` · +${info.phone}` : ''}`,
      kind: KIND_AR[media.kind] || media.kind,
      size: base.size, info: probe, rows,
      capNote: base.size > WA_MEDIA_CAP
        ? '💡 ملفك أكبر من حد الوسائط — اختر «مستند» أو أي ضغط، وكلاهما يصل بلا خطأ ١٦MB.'
        : '💡 كل الخيارات تعمل؛ الضغط يوفّر مساحة والإرسال الأسرع.',
    });
    await sendListMenu(rt.sock, chat, {
      title: '📥 حفظ الوسائط',
      body: body.slice(0, 3000),
      footer: 'اختر من القائمة التفاعلية 👇',
      buttonText: '☰ اختر الحجم',
      rows: rows.map((r) => ({ id: `svf~${token}~${r.id}`, title: `${r.icon} ${r.title}`.slice(0, 24), description: r.description.slice(0, 72) })),
    });
    // حذف رسالة الانتظار لتبقى المحادثة نظيفة
    try { await rt.sock.sendMessage(chat, { delete: note.key }); } catch { /* غير حاسم */ }
    return true;
  } catch (e) {
    try { await rt.sock.sendMessage(chat, { delete: note.key }); } catch { /* غير حاسم */ }
    await rt.sock.sendMessage(chat, { text: `⚠️ فشل الأمر *حفظ*:\n${e.message}\n\n💡 جرّب: الرد على الرسالة ثم \`.حفظ\` مرة أخرى، أو أرسل الملف كمستند من واتساب.` });
    return false;
  }
}

/** تنفيذ اختيار المستخدم من قائمة الحفظ */
export async function handleSaveFlow(rt, msg) {
  const chat = msg?.key?.remoteJid;
  if (!chat) return false;
  const flows = stateOf(rt);
  const flow = flows.get(chat);
  const inner = unwrap(msg.message || {});
  const id = selectedRowId(inner);
  const textRaw = normalizeDigits(textOf(inner)).trim();
  const numeric = /^\d+$/.test(textRaw) ? Number(textRaw) : null;

  if (!flow) {
    if (id && String(id).startsWith('svf~')) {
      await rt.sock.sendMessage(chat, { text: '⌛ لا توجد قائمة حفظ نشطة لهذه المحادثة. أعد الرد على الوسيط وأرسل .حفظ' });
      return true;
    }
    return false;
  }
  let choice = null;
  if (id && String(id).startsWith('svf~')) {
    const [, token, key] = String(id).split('~');
    if (token !== flow.token) {
      await rt.sock.sendMessage(chat, { text: '⚠️ هذه القائمة قديمة — استخدم أحدث قائمة حفظ.' });
      return true;
    }
    choice = flow.rows.find((r) => r.id === key) || null;
  } else if (numeric !== null) {
    /* ★ لا نعترض أي نص/أمر آخر: فقط رقم صريح من القائمة (أو 0 للإلغاء) */
    choice = numeric === 0 ? { action: 'cancel' } : (flow.rows[numeric - 1] || null);
  } else {
    return false;
  }
  if (!choice) {
    await rt.sock.sendMessage(chat, { text: '❌ اختيار غير صحيح. أعد فتح القائمة بالأمر .حفظ على الرسالة.' });
    return true;
  }
  flows.delete(chat);
  if (choice.action === 'cancel') {
    await cleanup(flow.base.file);
    await rt.sock.sendMessage(chat, { text: '🗑️ أُلغيت العملية وحُذف الملف المؤقت.' });
    return true;
  }

  const jid = selfJid(rt);
  let caption = `📥 *حفظ وسائط*\n${flow.head}${flow.caption ? `\n\n💬 ${flow.caption}` : ''}`;
  let produced = null;
  try {
    if (choice.action === 'original') {
      const r = await sendMediaFile(rt.sock, jid, {
        file: flow.base.file, kind: flow.kind, mime: flow.mime,
        caption, fileName: flow.base.fileName, asDocument: flow.kind === 'document',
      });
      await rt.sock.sendMessage(chat, {
        text: `✅ أُرسل إلى محادثة رقمك المربوط — ${fmtSize(r.size)}${r.asDocument ? ' (كمستند)' : ''}`,
      });
      return true;
    }
    if (choice.action === 'document') {
      const r = await sendMediaFile(rt.sock, jid, {
        file: flow.base.file, kind: 'document', mime: flow.mime || 'application/octet-stream',
        caption, fileName: flow.base.fileName, asDocument: true,
      });
      await rt.sock.sendMessage(chat, { text: `✅ أُرسل كمستند — ${fmtSize(r.size)}` });
      return true;
    }
    await rt.sock.sendMessage(chat, { text: `🎛️ جارٍ المعالجة (${choice.title})…` });
    if (choice.action === 'video') {
      produced = await transcodeVideo(flow.base.file, { height: choice.height, crf: choice.height >= 720 ? 28 : 32 });
      const r = await sendMediaFile(rt.sock, jid, {
        file: produced.file, kind: 'video', mime: 'video/mp4',
        caption: `${caption}\n🎬 مضغوط ${choice.height}p — ${fmtSize(produced.size)}`,
        fileName: `video-${choice.height}p.mp4`,
      });
      await rt.sock.sendMessage(chat, { text: `✅ أُرسل ${choice.height}p — ${fmtSize(r.size)}${r.asDocument ? ' (كمستند)' : ''}` });
    } else if (choice.action === 'audio') {
      produced = await extractAudio(flow.base.file);
      const r = await sendMediaFile(rt.sock, jid, {
        file: produced.file, kind: 'audio', mime: 'audio/mpeg',
        caption: `${caption}\n🎧 صوت MP3 — ${fmtSize(produced.size)}`,
        fileName: 'audio.mp3',
      });
      await rt.sock.sendMessage(chat, { text: `✅ أُرسل الصوت — ${fmtSize(r.size)}` });
    } else if (choice.action === 'image') {
      produced = await compressImage(flow.base.file, { quality: choice.quality });
      const r = await sendMediaFile(rt.sock, jid, {
        file: produced.file, kind: 'image', mime: 'image/jpeg',
        caption: `${caption}\n🖼️ مضغوطة ${choice.quality}٪ — ${fmtSize(produced.size)}`,
        fileName: `image-q${choice.quality}.jpg`,
      });
      await rt.sock.sendMessage(chat, { text: `✅ أُرسلت الصورة — ${fmtSize(r.size)}` });
    }
    return true;
  } catch (e) {
    logger.warn('save-flow', e.message);
    // خطة بديلة مضمونة: نرسل الأصل كمستند بدل إظهار خطأ
    try {
      const r = await sendMediaFile(rt.sock, jid, {
        file: flow.base.file, kind: 'document', mime: flow.mime || 'application/octet-stream',
        caption: `${caption}\n⚠️ تعذّرت المعالجة (${e.message}) — أُرسل الأصل كمستند.`,
        fileName: flow.base.fileName, asDocument: true,
      });
      await rt.sock.sendMessage(chat, { text: `⚠️ ${e.message}\n✅ لكن أُرسل الأصل كمستند — ${fmtSize(r.size)}` });
    } catch (e2) {
      await rt.sock.sendMessage(chat, { text: `⚠️ فشل الأمر *حفظ*:\n${e2.message}` });
    }
    return true;
  } finally {
    await cleanup(flow.base.file, produced?.file);
  }
}

export default { beginSaveFlow, handleSaveFlow, resolveSaveTarget };
