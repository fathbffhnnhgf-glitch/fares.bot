// محرك القائمة التفاعلية داخل واتساب — منقول بمنطق wa-bot-v9.3
// (flowMenu: generateWAMessageFromContent + interactiveMessage + nativeFlow single_select
//  ثم relayMessage مع عقدة biz/interactive — وعند الفشل: قائمة نصية فخمة)
import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

const MAX_ROWS = 10;
const MAX_SECTIONS = 10;

/* ذاكرة الأوامر المعروضة لكل (جلسة:محادثة) لمعالجة نقرة المستخدم لاحقاً */
const menuCache = new Map(); // key -> { rows:[{name,desc,usage}], at }

function cacheKey(sessionId, chat) { return `${sessionId}:${chat}`; }

/** تقسيم الصفوف إلى أقسام مطابقة لحدود واتساب */
export function splitSections(rows, { size = MAX_ROWS, prefix = '📚 الأوامر' } = {}) {
  const clean = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.id)
    .map((r) => ({ title: String(r.title || '').slice(0, 24), description: String(r.description || '').slice(0, 72), id: String(r.id) }));
  const total = Math.max(1, Math.ceil(clean.length / size));
  const sections = [];
  for (let index = 0; index < clean.length; index += size) {
    const part = Math.floor(index / size) + 1;
    sections.push({
      title: (total > 1 ? `${prefix} (${part}/${total})` : prefix).slice(0, 24),
      rows: clean.slice(index, index + size),
    });
  }
  return sections.slice(0, MAX_SECTIONS);
}

/** بناء رسالة single_select جاهزة (interactiveMessage) */
export async function buildListMessage({ jid, title, body, footer, buttonText, sections, quoted }) {
  const payload = {
    interactiveMessage: {
      header: { title: String(title || '').slice(0, 60), hasMediaAttachment: false },
      body: { text: String(body || '') },
      footer: { text: String(footer || '') },
      nativeFlowMessage: {
        messageParamsJson: '',
        buttons: [{
          name: 'single_select',
          buttonParamsJson: JSON.stringify({ title: String(buttonText || 'اختر من القائمة').slice(0, 20), sections }),
        }],
      },
      contextInfo: {},
    },
  };
  const safeQuoted = quoted && quoted.key && quoted.key.id && quoted.key.remoteJid ? quoted : undefined;
  const options = { userJid: jid };
  if (safeQuoted) options.quoted = safeQuoted;
  return generateWAMessageFromContent(jid, payload, options);
}

/** إرسال قائمة تفاعلية حقيقية — يرجع 'interactive' أو 'failed' */
export async function sendListMenu(conn, jid, opts = {}) {
  const { title = 'القائمة', body = '', footer = '', buttonText = 'اختر', rows = [], quoted = null, sectionPrefix = '📚 الأوامر' } = opts;
  const sections = splitSections(rows, { prefix: sectionPrefix });
  if (!sections.length) return 'failed';
  try {
    const relay = conn?.relayMessage;
    if (typeof relay === 'function') {
      const message = await buildListMessage({ jid, title, body, footer, buttonText, sections, quoted });
      await relay.call(conn, message.key.remoteJid, message.message, {
        messageId: message.key.id,
        additionalNodes: [{
          tag: 'biz', attrs: {},
          content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }],
        }],
      });
      return 'interactive';
    }
  } catch { /* نُكمل إلى الفشل */ }
  return 'failed';
}

/** استخراج معرف الصف المختار من أي صيغة رد يدعمها واتساب */
export function selectedRowId(content) {
  const native = content?.interactiveResponseMessage?.nativeFlowResponseMessage;
  if (native?.paramsJson) {
    try {
      const params = typeof native.paramsJson === 'string' ? JSON.parse(native.paramsJson) : native.paramsJson;
      const id = params?.id || params?.selected_id || params?.selectedId || params?.selectedRowId || params?.buttonId
        || params?.params?.id || params?.params?.selected_id || params?.params?.selectedRowId;
      if (typeof id === 'string' && id.trim()) return id.trim();
    } catch { /* تجاهل */ }
  }
  const fromList = content?.listResponseMessage?.singleSelectReply?.selectedRowId;
  if (fromList) return fromList;
  const fromButton = content?.buttonsResponseMessage?.selectedButtonId;
  if (fromButton) return fromButton;
  const fromTemplate = content?.templateButtonReplyMessage?.selectedId;
  if (fromTemplate) return fromTemplate;
  return null;
}

/**
 * يبني ويرسل قائمة أوامر الرقم التفاعلية (تُستخدم من أمر .الاوامر).
 * @returns {Promise<'interactive'|'failed'>}
 */
export async function sendCommandsMenu(sock, chat, { prefix, cats = [], sessionId, quoted = null, pushName = '' }) {
  const rows = [];
  let i = 0;
  for (const cat of cats) {
    for (const name of cat.commands) {
      rows.push({ title: `◈ ${prefix}${name}`.slice(0, 24), description: `${cat.name}`.slice(0, 72), id: `cmd_${i}` });
      i++;
    }
  }
  menuCache.set(cacheKey(sessionId, chat), { rows: cats.flatMap((c) => c.commands.map((name) => ({ name, cat: c.name }))), at: Date.now() });
  if (menuCache.size > 300) menuCache.delete(menuCache.keys().next().value);

  const body = `*مـنـيـو الأوامـر*${pushName ? `\n👋 ${pushName}` : ''}\n📚 ${rows.length} أمر — اختر أمراً وسيُنفَّذ أو ستظهر طريقة استخدامه`;
  const mode = await sendListMenu(sock, chat, {
    title: '⚡ قائمة الأوامر',
    body: body.slice(0, 1000),
    footer: 'اختر من القائمة التفاعلية 👇',
    buttonText: '☰ افتح الأوامر',
    rows,
    quoted,
    sectionPrefix: '📚 الأقسام',
  });
  return mode;
}

/**
 * معالجة نقرة المستخدم على القائمة التفاعلية داخل واتساب.
 * @param {object} rt كيان الجلسة (runtime)
 * @param {object} msg رسالة واتساب الواردة
 * @param {Function} exec (def, msg) => Promise — منفّذ الأمر الفعلي من runtime
 * @returns {Promise<boolean>} true إذا التُقط الاختيار
 */
export async function handleMenuResponse(rt, msg, exec) {
  try {
    const inner = msg.message?.ephemeralMessage?.message || msg.message;
    const picked = selectedRowId(inner);
    if (!picked) return false;
    const chat = msg.key?.remoteJid;
    const key = cacheKey(rt.id, chat);
    const cache = menuCache.get(key);
    if (!cache) return false;
    const m = /^cmd_(\d+)$/.exec(picked);
    if (!m) return false;
    const entry = cache.rows[Number(m[1])];
    if (!entry) return false;
    const { get } = await import('./wa_commands_registry.js');
    const def = get(entry.name);
    if (!def) return false;
    await exec(def, msg);
    return true;
  } catch { return false; }
}

export default { sendCommandsMenu, handleMenuResponse, selectedRowId };
