import { showQuran, sendQuran } from './wa_quran.js';
import { showStatusMenu } from './wa_status-settings.js';
import * as db from './db_store.js';
import { disappearEnabled, clearReadEntries, preferences } from './wa_settings-panel.js';
import { parseCommand } from './wa_command-parser.js';
import { get, resolve } from './wa_commands_registry.js';
import { f } from './wa_features.js';
import { applyGhost } from './wa_privacy.js';
import { unwrap, textOf, mediaNode } from './wa_media.js';
import { selectedRowId } from './wa_menu-engine.js';
import {
  ownMessage, normalizeDigits, getFlow, setFlow, clearFlow, choose, pickedIndex,
  showStatusContacts, showContactStatuses, deliverStatus, beginPublish, publishStatus,
  statusEntries, readActualViews,
} from './wa_status-center.js';

const SIGN = '\n\n*ــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــــ*\n> *fares omar*';
const SECTION_NAMES = ['🛡️ الحماية والخصوصية', '🎵 الوسائط والترجمة', '📡 الحالات والجدولة', '🛠️ الأدوات العامة', '👑 إدارة المالك'];
const SECURITY = [
  ['حماية', 'لوحة تحكم حارس المجموعة'], ['منع', 'إعداد مانع حذف الرسائل الخاصة'],
  ['خاص', 'التحكم بمن يستخدم البوت: صاحبي'], ['اختفاء', 'حذف رسائلك عند وصول إيصال قراءة (حسب دعم واتساب)'],
  ['صلاحية', 'تحديد من يقدر يستخدم كل أمر (للمالك)'], ['ظهور', 'متصل دائماً أو آخر ظهور طبيعي (للمالك)'],
  ['الشبح', 'إخفاء متصل/آخر ظهور/القراءة (للمالك)'], ['أمر', 'أوامر المجموعة: ترحيب ووداع وحماية'],
  ['لينك', 'تحويل نصوصك إلى رابط قابل للضغط مع تحكم بالدردشات'], ['مضاد', 'مضاد حذف الحالات ومكان إرسال النسخة'],
];
const SECTIONS = [SECURITY,
  [['ملصق', 'تحويل صورة إلى ملصق'], ['ترجم', 'ترجمة نص أو رسالة مقتبسة'], ['صوت-نص', 'تحويل صوت إلى نص'], ['تحميل', 'تحميل من رابط'], ['موسيقى', 'تحميل صوت من رابط']],
  [['قران', 'جميع السور بصوت فارس عباد'], ['تحميل_حاله', 'اختيار جهة اتصال ثم حالة وحفظها في محادثتك'], ['ارسال_حاله', 'نشر نص أو صورة أو فيديو كحالة'], ['حذف-حالتي', 'قائمة تفاعلية بحالاتك لحذف أي واحدة'], ['مشاهدات_حالتي', 'إيصالات المشاهدة الفعلية لحالات هذا الرقم'], ['التفعيل_الحقيقي', 'مشاهدة + إيموجي + القلب الأخضر 💚 على الحالات'], ['الحالات', 'عرض إعدادات الحالات'], ['مشاهدة', 'تفعيل أو إيقاف المشاهدة التلقائية'], ['تفاعل', 'تفعيل أو إيقاف التفاعل'], ['تذكير', 'جدولة تذكير بعدد دقائق أثناء تشغيل البوت']],
  [['ping', 'فحص سرعة الاستجابة'], ['احسب', 'آلة حاسبة'], ['الوقت', 'الوقت الحالي'], ['الجلسة', 'بيانات ربط الرقم'], ['جهات-الاتصال', 'عدد جهات الاتصال']],
  [['خاص', 'وضع استخدام البوت'], ['صلاحية', 'صلاحيات الأوامر'], ['ظهور', 'الحضور'], ['الشبح', 'خصوصية الحساب']],
];
const feature = (title, key, value) => ({ title, value: { type: 'feature', key, value } });
const item = (title, action) => ({ title, value: action });
const F = (title, key) => [feature(`✅ تفعيل ${title}`, key, true), feature(`⛔ تعطيل ${title}`, key, false)];
const tell = (rt, chat, text) => rt.sock.sendMessage(chat, { text });
export function isDeveloperSession(rt) { return db.isDev(String(rt.rec.owner)); }

export async function openMain(rt, chat) {
  rt.settingsFlows?.delete(chat); rt.referenceFlows?.delete(chat);
  setFlow(rt, chat, { kind: 'main' });
  return tell(rt, chat, '*╮━━━〔 📜 قــائــمــة الأوامــر 〕━━━╭*\n\n' + SECTION_NAMES.map((name, i) => `  *〔 ${i + 1} 〕 ${name}*`).join('\n') + '\n\n╯━━━━━━━━━━━━━━━━╰\n> أرسل رقم القسم لعرض أوامره\n> أرسل .الغاء لإغلاق القائمة' + SIGN.replace('fares omar', 'Bot fares omar'));
}
export async function openSection(rt, chat, section) {
  const commands = SECTIONS[section];
  if (!commands) return openMain(rt, chat);
  setFlow(rt, chat, { kind: 'section', section, commands });
  return tell(rt, chat, `*╮━━━〔 ${SECTION_NAMES[section]} 〕━━━╭*\n\n` + commands.map(([name, desc], i) => `  *〔 ${i + 1} 〕* 🔹 *.${name}*\n     ↲ ${desc}`).join('\n\n') + '\n\n╯━━━━━━━━━━━━━━━━╰\n> أرسل رقم الأمر لفتح قائمته (للمالك)\n> أرسل 0 للرجوع' + SIGN);
}
async function panel(rt, chat, name, body, items, page = 0) {
  return choose(rt, chat, { title: `⚙️ .${name}`, body, items, kind: 'panel', page, extra: { name } });
}

export async function openCommand(rt, chat, name) {
  rt.settingsFlows?.delete(chat); rt.referenceFlows?.delete(chat);
  if (name !== 'صلاحية' && ((rt.rec.disabledCmds || []).includes(name) || rt.rec.commandAccess?.[name] === 'blocked')) {
    return tell(rt, chat, '⛔ الأمر موقوف. يمكنك إدارة صلاحياته من .صلاحية');
  }
  switch (name) {
    case 'قران': return showQuran(rt, chat);
    case 'الحالات': return showStatusMenu(rt, chat);
    case 'حماية': return panel(rt, chat, name, 'حارس المجموعة: يلزم أن يكون الرقم مشرفاً للحذف. الإعدادات تخص رقمك المربوط.', [
      ...F('نظام الحماية', 'guard_enabled'), ...F('منع روابط المجموعات', 'antilink_group'),
      ...F('منع التكرار في المجموعة', 'antiflood_group'), ...F('الترحيب', 'groups_welcome'), ...F('الوداع', 'groups_goodbye'),
    ]);
    case 'منع': return panel(rt, chat, name, `مانع حذف الرسائل: ${f(rt.rec, 'antidelete_messages') ? 'مفعل' : 'معطل'}. يحفظ فقط الرسائل التي تصل أثناء اتصاله؛ النسخ إلى محادثتك الخاصة.`, [
      ...F('مانع الحذف', 'antidelete_messages'), ...F('مراقبة الخاص', 'antidelete_private'),
      ...F('مراقبة المجموعات', 'antidelete_groups'), ...F('نسخ الوسائط', 'antidelete_include_media'),
      feature('📥 الإرسال لمحادثتي', 'antidelete_forward_self', true),
    ]);
    case 'خاص': return panel(rt, chat, name, `الوضع الحالي: ${rt.rec.mode === 'public' ? 'عام' : 'صاحبي فقط'}. أوامر إدارة الرقم تبقى للمالك حتى بالوضع العام.`, [
      item('🔒 صاحبي فقط', { type: 'mode', value: 'private' }), item('🌐 الجميع', { type: 'mode', value: 'public' }),
    ]);
    case 'اختفاء': return panel(rt, chat, name, `الحذف عند القراءة: ${rt.rec.deleteAfterRead ? 'مفعل' : 'معطل'}. خاص برسائلك النصية والوسائط الجديدة في المحادثات الخاصة، لا أوامر البوت. يعتمد على وصول إيصال القراءة وإمكانية الحذف لدى واتساب؛ لا ضمان للحذف عند تعطيل الإيصالات.`, [
      item('✅ تفعيل الحذف عند القراءة', { type: 'disappear', value: true }), item('⛔ إيقاف', { type: 'disappear', value: false }),
    ]);
    case 'صلاحية':
      setFlow(rt, chat, { kind: 'permission-name' });
      return tell(rt, chat, '🛂 أرسل اسم الأمر المراد ضبطه، مثلاً: تحميل\nثم اختر: المالك فقط / الجميع / إيقاف.\nقيود المالك الثابتة لا يمكن تجاوزها.\n0 للرجوع — .الغاء للإلغاء');
    case 'ظهور': return panel(rt, chat, name, 'الحضور يطبّق أثناء اتصال البوت. «متصل دائماً» يرسل نبضة كل 30 ثانية، ولا يضمن عرض واتساب في جميع الظروف.', [
      item('🟢 متصل دائماً', { type: 'presence', value: true }), item('⚪ حضور طبيعي', { type: 'presence', value: false }),
    ]);
    case 'الشبح': return panel(rt, chat, name, `وضع الشبح: ${f(rt.rec, 'privacy_ghost_mode') ? 'مفعل' : 'معطل'}. إيقافه يعيد القراءة والظهور للجميع.`, [
      item('👻 تفعيل الشبح', { type: 'ghost', value: true }), item('⛔ إيقاف الشبح', { type: 'ghost', value: false }),
    ]);
    case 'أمر': return panel(rt, chat, name, 'تحكم بأوامر المجموعة، مع نص ترحيب ووداع قابلين للتخصيص. اكتب @user للإشارة للعضو.', [
      ...F('الترحيب', 'groups_welcome'), ...F('الوداع', 'groups_goodbye'), ...F('الأوامر للمشرفين فقط', 'groups_admin_only'),
      item('✍️ نص الترحيب', { type: 'input', field: 'welcomeText', prompt: 'أرسل نص الترحيب' }), item('✍️ نص الوداع', { type: 'input', field: 'goodbyeText', prompt: 'أرسل نص الوداع' }),
    ]);
    case 'لينك': return panel(rt, chat, name, `تحويل النص إلى رابط wa.me قابل للنقر؛ لون الرابط يحدده واتساب ولا يمكن فرضه. يحوّل رسائلك الجديدة بتعديلها فقط، دون إرسال نسخة ثانية. الحالي: ${rt.rec.linkMode || 'off'}.`, [
      ...['off', 'all', 'private', 'groups', 'current'].map((v, i) => item(['⛔ إيقاف', '💬 كل الدردشات', '🔒 الخاص فقط', '👥 المجموعات فقط', '📍 هذه المحادثة فقط'][i], { type: 'links', value: v })),
    ]);
    case 'مضاد': return panel(rt, chat, name, `نسخ الحالات المحذوفة التي وصلت قبل حذفها. الوجهة: ${rt.rec.statusDeleteTarget || 'محادثتي'}.`, [
      ...F('مضاد حذف الحالات', 'statusdelete_enabled'), ...F('الصور والفيديو', 'statusdelete_media'), ...F('النص', 'statusdelete_text'),
      item('📥 الوجهة: محادثتي', { type: 'destination', value: 'self' }),
      item('📍 الوجهة: هذه المحادثة', { type: 'destination', value: chat }),
    ]);
    case 'تحميل_حاله': return showStatusContacts(rt, chat);
    case 'حذف-حالتي': {
      const { showMyStatuses } = await import('./wa_status-own.js');
      await showMyStatuses(rt, chat);
      return null;
    }
    case 'التفعيل_الحقيقي': {
      const { realInteractionText, setRealInteraction, realInteractionEnabled } = await import('./wa_status-own.js');
      setRealInteraction(rt.rec, !realInteractionEnabled(rt.rec));
      db.save();
      return tell(rt, chat, realInteractionText(rt.rec));
    }
    case 'ارسال_حاله': return beginPublish(rt, chat);
    case 'مشاهدات_حالتي': {
      const { ownStatuses } = await import('./wa_status-own.js');
      const entries = ownStatuses(rt);
      if (!entries.length) { clearFlow(rt, chat); return tell(rt, chat, 'لا توجد حالة لهذا الرقم خلال آخر 24 ساعة. الحالات المنشورة يدويًا أو عبر .ارسال_حاله ستظهر هنا بعد أن يلتقطها واتساب.'); }
      return choose(rt, chat, { title: '👁️ المشاهدات الفعلية', body: 'اختر حالة منشورة يدويًا أو عبر البوت لقراءة إيصالات واتساب المتاحة لهذا الرقم فقط؛ لا تُولّد القائمة مشاهدات.', kind: 'actual-views', items: entries.map((e) => ({ title: `${e.kind} — ${new Date(e.at).toLocaleTimeString('ar-EG')}`, description: (e.text || 'بدون نص').slice(0, 60), value: e.id })) });
    }
    default: {
      const def = get(name) || resolve(name);
      if (!def) return tell(rt, chat, 'هذا الأمر غير متاح في سجل هذه النسخة.');
      return panel(rt, chat, name, `الأمر: .${def.name}\n${def.desc}\nالاستخدام: ${def.usage || `.${def.name}`}\nإذا احتاج نصاً/رابطاً أرسله مع الأمر مباشرة.`, [item('▶️ تشغيل الأمر', { type: 'execute', name: def.name }), item('⬅️ الأقسام', { type: 'main' })]);
    }
  }
}

async function runAction(rt, msg, action, manager, flow) {
  const chat = msg.key.remoteJid;
  if (typeof action?.page === 'number') {
    return choose(rt, chat, { title: flow.title, body: flow.body, items: flow.items, kind: flow.kind, page: action.page, extra: { name: flow.name, jid: flow.jid, command: flow.command } });
  }
  switch (action?.type) {
    case 'main': return openMain(rt, chat);
    case 'execute': {
      clearFlow(rt, chat);
      const def = get(action.name);
      if (!def) throw new Error('الأمر لم يعد متاحاً');
      return manager.execCommand(rt, msg, def, []);
    }
    case 'feature': rt.rec.features ||= {}; rt.rec.features[action.key] = action.value; break;
    case 'mode': rt.rec.mode = action.value; break;
    case 'disappear': rt.rec.deleteAfterRead = action.value; if (!action.value) clearReadEntries(rt); break;
    case 'presence':
      if (action.value && f(rt.rec, 'privacy_ghost_mode')) throw new Error('أوقف وضع الشبح أولاً؛ لا يمكن الجمع بينه وبين متصل دائماً');
      await rt.sock.sendPresenceUpdate(action.value ? 'available' : 'unavailable');
      rt.rec.alwaysOnline = action.value; break;
    case 'ghost': {
      if (action.value) { rt.rec.alwaysOnline = false; await rt.sock.sendPresenceUpdate('unavailable'); }
      const result = await applyGhost(rt.sock, action.value);
      if (result.errors.length) throw new Error(`لم تكتمل الخصوصية: ${result.errors.join('، ')}. قد تكون بعض الإعدادات تغيّرت؛ تحقق من واتساب قبل إعادة المحاولة`);
      rt.rec.features ||= {}; rt.rec.features.privacy_ghost_mode = action.value; rt.rec.ghost = action.value;
      rt.rec.features.status_mark_read = !action.value;
      rt.rec.features.sess_mark_read = !action.value;
      break;
    }
    case 'links': rt.rec.linkMode = action.value; rt.rec.linkChat = chat; break;
    case 'destination': rt.rec.statusDeleteTarget = action.value; break;
    case 'permission': {
      rt.rec.commandAccess ||= {}; rt.rec.commandAccess[flow.command] = action.value; break;
    }
    case 'input': setFlow(rt, chat, { kind: 'input', field: action.field }); return tell(rt, chat, `${action.prompt}\n0 للرجوع — .الغاء للإلغاء`);
    default: throw new Error('اختيار غير معروف');
  }
  db.save();
  await tell(rt, chat, '✅ حُفظ الإعداد');
  if (flow.kind === 'permission') return openMain(rt, chat);
  return openCommand(rt, chat, flow.name);
}

export async function handleOwnerFlow(rt, msg, manager) {
  const chat = msg.key?.remoteJid;
  if (!chat || !ownMessage(rt, msg) || db.get().users[rt.rec.owner]?.banned) return false;
  const inner = unwrap(msg.message);
  const text = normalizeDigits(textOf(inner)).trim();
  const flow = getFlow(rt, chat);
  const id = selectedRowId(inner);
  if (!flow) {
    if (id?.startsWith('owner_')) { await tell(rt, chat, 'انتهت القائمة؛ افتح .قائمه أو .تحميل_حاله مجدداً'); return true; }
    return false;
  }
  if (/^[.!/#](?:الغاء|إلغاء|cancel)$/i.test(text)) { clearFlow(rt, chat); await tell(rt, chat, '✅ أُلغي الإدخال'); return true; }
  if (parseCommand(text, rt.rec.prefix || '.')) { clearFlow(rt, chat); return false; }
  if (text === '0' && !mediaNode(inner)) {
    if (flow.kind === 'status-items') await showStatusContacts(rt, chat);
    else await openMain(rt, chat);
    return true;
  }
  try {
    if (id && (!id.startsWith(`owner_${flow.token}_`) || ['publish', 'input', 'permission-name', 'main', 'section'].includes(flow.kind))) throw new Error('زر من قائمة قديمة؛ استخدم أحدث قائمة');
    // إعادة التحقق عند كل رد؛ لا تكفي الصلاحية وقت عرض القائمة.
    const blockedName = flow.name || (flow.kind === 'quran' ? 'قران' : flow.kind === 'publish' ? 'ارسال_حاله' : flow.kind.startsWith('status-') ? 'تحميل_حاله' : '');
    if ((rt.rec.disabledCmds || []).includes(blockedName) || rt.rec.commandAccess?.[blockedName] === 'blocked') { clearFlow(rt, chat); await tell(rt, chat, '⛔ الأمر أُوقف من الإعدادات'); return true; }
    if (flow.kind === 'publish') {
      if (rt.rec.paused) throw new Error('الأوامر موقوفة مؤقتاً؛ فعّلها قبل نشر الحالة');
      if (mediaNode(inner)?.kind === 'video') await tell(rt, chat, '⏳ وصل مقطع الفيديو. جارٍ تنزيله وتجهيزه ثم رفعه كحالة؛ قد يستغرق ذلك حسب حجم المقطع وسرعة السيرفر. لا ترسله مرة أخرى حتى يصلك التأكيد.');
      await publishStatus(rt, msg);
      clearFlow(rt, chat); db.save();
      await tell(rt, chat, '✅ قبل واتساب نشر الحالة على رقمك المربوط، وأُضيفت إلى قائمتك.\n🗂️ تظهر الآن في *.حذف-حالتي* ويمكن حذفها متى شئت.');
      return true;
    }
    if (flow.kind === 'input') {
      if (!text || text.length > 1000 || mediaNode(inner)) throw new Error('أرسل نصاً فقط حتى 1000 حرف');
      rt.rec[flow.field] = text; db.save(); clearFlow(rt, chat); await tell(rt, chat, '✅ حُفظ النص'); return true;
    }
    if (flow.kind === 'permission-name') {
      const def = resolve(text) || get(text);
      if (!def) throw new Error('اسم أمر غير موجود؛ أرسل الاسم الصحيح دون معاملات');
      await choose(rt, chat, { title: `🛂 صلاحية .${def.name}`, body: `الحالية: ${rt.rec.commandAccess?.[def.name] || (def.owner ? 'المالك' : 'حسب وضع الرقم')}\nالمالك لا يمكن منعه من إدارة لوحة الصلاحيات.`, kind: 'permission', extra: { command: def.name }, items: [
        item('👑 المالك فقط', { type: 'permission', value: 'owner' }), item('🌐 الجميع (في الوضع العام)', { type: 'permission', value: 'public' }), item('⛔ إيقاف الأمر', { type: 'permission', value: 'blocked' }),
      ] }); return true;
    }
    if (flow.kind === 'main' || flow.kind === 'section') {
      if (!/^\d+$/.test(text)) return false;
      const index = Number(text) - 1;
      if (flow.kind === 'main') {
        if (index < 0 || index >= SECTION_NAMES.length) throw new Error('اختر قسماً من 1 إلى 5');
        await openSection(rt, chat, index);
      } else {
        const entry = flow.commands[index];
        if (!entry) throw new Error('رقم أمر غير صحيح');
        await openCommand(rt, chat, entry[0]);
      }
      return true;
    }
    const index = pickedIndex(flow, msg);
    if (index < 0 || !flow.options?.[index]) {
      if (id?.startsWith('owner_')) throw new Error('زر من قائمة قديمة؛ استخدم أحدث قائمة');
      if (/^\d+$/.test(text)) throw new Error('رقم غير صحيح؛ اختر من أحدث قائمة');
      return false;
    }
    const value = flow.options[index].value;
    if (flow.kind === 'quran') {
      if (rt.rec.paused) throw new Error('الأوامر موقوفة مؤقتاً');
      if (typeof value?.page === 'number') await showQuran(rt, chat, value.page);
      else await sendQuran(rt, chat, Number(value));
    }
    else if (typeof value?.page === 'number') await runAction(rt, msg, value, manager, flow);
    else if (flow.kind === 'delete-status') {
      const { deleteOwnStatus } = await import('./wa_status-own.js');
      await deleteOwnStatus(rt, chat, value);
    }
    else if (flow.kind === 'status-contacts') await showContactStatuses(rt, chat, value);
    else if (flow.kind === 'status-items') { await deliverStatus(rt, value); await tell(rt, chat, '✅ أُرسلت الحالة في محادثة رقمك المربوط'); }
    else if (flow.kind === 'actual-views') {
      const { ownStatuses } = await import('./wa_status-own.js');
      const entry = ownStatuses(rt).find((e) => e.id === value);
      if (!entry) throw new Error('الحالة انتهت أو حُذفت');
      const result = await readActualViews(rt, entry.key);
      await tell(rt, chat, `👁️ إيصالات المشاهدة الفعلية المتاحة: ${result.views}\nالإيصالات المستلمة منذ اتصال البوت فقط؛ لا يشمل من أخفى القراءة، وليس إجمالي واتساب التاريخي. لا مشاهدات وهمية.`);
    } else await runAction(rt, msg, value, manager, flow);
    return true;
  } catch (e) {
    const reason = String(e?.message || e);
    if (flow.kind === 'publish' && /timeout|timed out|انتهت المهلة/i.test(reason)) {
      clearFlow(rt, chat);
      await tell(rt, chat, '⚠️ انتهت مهلة رفع الفيديو ولم يصل تأكيد من واتساب. تحقّق من «حالتي» قبل إعادة الإرسال لتجنّب تكرار النشر.');
      return true;
    }
    await tell(rt, chat, `⚠️ ${reason.slice(0, 500)}`);
    return true;
  }
}

/** Track only owner-authored messages, never generated replies or commands. */
async function deleteTracked(rt, id) {
  const entry = rt.readDeleteKeys?.get(id);
  if (!entry) return;
  clearTimeout(entry.fallbackTimer); clearTimeout(entry.readTimer);
  rt.readDeleteKeys.delete(id);
  if (rt.stopped || !disappearEnabled(rt.rec, entry.key.remoteJid)) return;
  try { await rt.sock.sendMessage(entry.key.remoteJid, { delete: entry.key }); }
  catch { await tell(rt, rt.rec.jid || `${rt.rec.phone}@s.whatsapp.net`, '⚠️ تعذر حذف رسالة؛ قد تكون مهلة الحذف انتهت أو رفض واتساب العملية'); }
}
export function trackReadDelete(rt, msg) {
  const chat = msg.key.remoteJid || '';
  if (!disappearEnabled(rt.rec, chat) || !ownMessage(rt, msg)) return;
  if (!chat || chat.endsWith('@newsletter') || chat === 'status@broadcast') return;
  // Preserve legacy private-only behavior; the new panel explicitly opts into all chats.
  if (chat.endsWith('@g.us') && !rt.rec.ntechSettings) return;
  const text = textOf(unwrap(msg.message));
  if (parseCommand(text, rt.rec.prefix || '.') || getFlow(rt, chat) || rt.settingsFlows?.has(chat) || rt.referenceFlows?.has(chat)) return;
  rt.readDeleteKeys ||= new Map();
  for (const [id, e] of rt.readDeleteKeys) if (Date.now() - e.at > 86400000) {
    clearTimeout(e.fallbackTimer); clearTimeout(e.readTimer); rt.readDeleteKeys.delete(id);
  }
  if (rt.readDeleteKeys.has(msg.key.id)) return;
  const entry = { key: { ...msg.key }, at: Date.now() };
  const fallback = preferences(rt.rec).fallbackSeconds ?? 0;
  if (fallback > 0) { entry.fallbackTimer = setTimeout(() => { deleteTracked(rt, msg.key.id).catch(() => {}); }, fallback * 1000); entry.fallbackTimer.unref?.(); }
  rt.readDeleteKeys.set(msg.key.id, entry);
  while (rt.readDeleteKeys.size > 500) {
    const id = rt.readDeleteKeys.keys().next().value, old = rt.readDeleteKeys.get(id);
    clearTimeout(old.fallbackTimer); clearTimeout(old.readTimer); rt.readDeleteKeys.delete(id);
  }
}
export async function onReadReceipt(rt, key, receipt) {
  const entry = rt.readDeleteKeys?.get(key?.id);
  if (!entry || !disappearEnabled(rt.rec, entry.key.remoteJid) || !receipt) return;
  if (key?.remoteJid && key.remoteJid !== entry.key.remoteJid) return;
  const read = Number(receipt.status) >= 4 || !!receipt.readTimestamp || !!receipt.playedTimestamp;
  if (!read || entry.readTimer) return;
  clearTimeout(entry.fallbackTimer);
  const delay = preferences(rt.rec).readDelaySeconds ?? 0;
  if (!delay) return deleteTracked(rt, key.id);
  entry.readTimer = setTimeout(() => { deleteTracked(rt, key.id).catch(() => {}); }, delay * 1000);
  entry.readTimer.unref?.();
}
export async function transformOwnLink(rt, msg) {
  const mode = rt.rec.linkMode;
  if (!mode || mode === 'off' || !ownMessage(rt, msg)) return false;
  const chat = msg.key.remoteJid || '';
  if (chat === 'status@broadcast' || chat.endsWith('@newsletter')) return false;
  const group = chat.endsWith('@g.us');
  if (mode === 'private' && group || mode === 'groups' && !group || mode === 'current' && chat !== rt.rec.linkChat) return false;
  const inner = unwrap(msg.message), text = textOf(inner);
  if (!text || mediaNode(inner) || /^[.!/#]/.test(text) || /^\d+$/.test(normalizeDigits(text)) || text.startsWith('https://wa.me/?text=')) return false;
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  if (url.length > 4000) return false;
  await rt.sock.sendMessage(chat, { text: url, edit: msg.key });
  return true;
}
export async function presenceTick(rt) {
  if (!rt.stopped && rt.status === 'connected' && rt.rec.alwaysOnline && !f(rt.rec, 'privacy_ghost_mode')) await rt.sock.sendPresenceUpdate('available');
}
export { SECTIONS, SECURITY };
