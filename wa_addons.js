// ═══════════════════════════════════════════════════════════════════════════
// addons.js — نظام الإضافات المدفوعة (مجاناً لكل رقم مربوط في البوت)
// ───────────────────────────────────────────────────────────────────────────
// • الكتالوج يُبنى آلياً من كتالوج الميزات الحقيقي (features.js + guard-features.js)
//   فكل إضافة هنا مربوطة بمفتاح حقيقي يُطبَّق على الرقم المربوط لحظياً عبر
//   applyFeature() — نفس المسار المستخدم من تليجرام/الموقع، مع مزامنة الكلاستر.
// • الكتالوج lazy: يُبنى عند أول طلب (بعد تسجيل كل أوامر الواتساب) حتى تشمل
//   إضافات «أقسام الأوامر» كل الأقسام المسجلة فعلاً.
// • التخزين: users[id].addons = { slug: true/false }  → يصمد بعد إعادة التشغيل
//   وعند ربط رقم جديد / اتصال الجلسة تُطبَّق الإضافات المفعّلة تلقائياً.
// • الوصول مجاني لأي شخص عنده رقم مربوط — لا يوجد أي فحص للمطور هنا.
// ───────────────────────────────────────────────────────────────────────────
import * as db from './db_store.js';
import { GROUPS_CATALOG, CMDS, applyFeature } from './wa_features.js';
import logger from './utils_logger.js';

let built = false;
const ADDONS_LIST = [];
const GROUPS_LIST = [];
const bySlug = new Map();
const byKey = new Map();

/** معرف أمر تليجرام صالح: a-z0-9_ وحد أقصى 32 حرفاً */
function slugOf(key) {
  let s = 'ad_' + String(key).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (s.length > 32) s = ('ad_' + String(key).replace(/_/g, '')).slice(0, 32);
  if (bySlug.has(s)) s = (s.slice(0, 26) + '_' + bySlug.size).slice(0, 32);
  return s;
}

function buildCatalog() {
  if (built) return;
  built = true;
  for (const g of GROUPS_CATALOG) {
    const group = { key: g.key, icon: g.icon, name: g.name, desc: g.desc, addons: [] };
    g.features.forEach(([key, label, def], i) => {
      let slug;
      if (key.startsWith('cmd_cat_')) {
        // إضافات أقسام الأوامر: تفعيل/إيقاف قسم كامل من أوامر الواتساب
        const idx = (CMDS._cats || []).findIndex((c) => c.key === key);
        slug = 'adcat_' + (idx >= 0 ? idx + 1 : i + 1);
      } else {
        slug = slugOf(key);
      }
      if (bySlug.has(slug)) return;
      const addon = { slug, key, name: String(label), cat: g.name, icon: g.icon, groupKey: g.key, def: !!def };
      bySlug.set(slug, addon);
      byKey.set(key, addon);
      ADDONS_LIST.push(addon);
      group.addons.push(addon);
    });
    if (group.addons.length) GROUPS_LIST.push(group);
  }
}

/** يضمن بناء الكتالوج (يُستدعى عند تسجيل الأوامر — بعد تحميل كل أوامر الواتساب) */
export function ensureCatalog() { buildCatalog(); return { addons: ADDONS_LIST, groups: GROUPS_LIST }; }
export function allAddons() { buildCatalog(); return ADDONS_LIST; }
export function addonGroups() { buildCatalog(); return GROUPS_LIST; }
export function addonsCount() { buildCatalog(); return ADDONS_LIST.length; }
export const getAddon = (slug) => { buildCatalog(); return bySlug.get(String(slug || '')) || null; };

/** الإضافات المفعّلة لمستخدم تليجرام */
export function addonsOf(userId) {
  const u = db.get().users[String(userId)];
  return (u && u.addons) || {};
}

export function enabledSlugs(userId) {
  const state = addonsOf(userId);
  return allAddons().filter((a) => state[a.slug]).map((a) => a.slug);
}

/** أزواج متنافرة: تفعيل أحدهما يطفئ الآخر تلقائياً على الرقم */
const PAIRS = {
  v95_pr_available: 'v95_pr_unavailable',
  v95_pr_unavailable: 'v95_pr_available',
  v95_pv_lastseen_contacts: 'v95_pv_lastseen_nobody',
  v95_pv_lastseen_nobody: 'v95_pv_lastseen_contacts',
  v95_pv_profile_contacts: 'v95_pv_profile_nobody',
  v95_pv_profile_nobody: 'v95_pv_profile_contacts',
  sess_owner_private: 'sess_owner_public',
  sess_owner_public: 'sess_owner_private',
};

/**
 * تفعيل/إيقاف إضافة على كل أرقام المستخدم المربوطة — تُطبَّق لحظياً
 * @returns {{ok:boolean, addon?:object, value?:boolean, applied?:number, error?:string}}
 */
export async function setAddon(userId, slug, value, manager = null) {
  buildCatalog();
  const ad = bySlug.get(String(slug || ''));
  if (!ad) return { ok: false, error: 'إضافة غير معروفة' };
  const d = db.get();
  const u = d.users[String(userId)] || db.user(userId);
  u.addons ||= {};
  const v = value === undefined ? !u.addons[ad.slug] : !!value;
  u.addons[ad.slug] = v;
  let applied = 0;
  for (const rec of db.sessionsOf(userId)) {
    try {
      const rt = manager?.get?.(rec.id) || null;
      const r = await applyFeature(rec, ad.key, v, rt);
      if (r?.ok) applied++;
      // الأزواج المتنافرة: إطفاء الشريك الآخر حتى لا يتضارب الإعداد
      const partnerKey = PAIRS[ad.key];
      if (partnerKey) {
        rec.features ||= {};
        rec.features[partnerKey] = false;
        const partner = byKey.get(partnerKey);
        if (partner) u.addons[partner.slug] = false;
      }
    } catch (e) {
      logger.warn('addons', `${ad.slug}: ${e.message}`);
    }
  }
  db.save(200);
  return { ok: true, addon: ad, value: v, applied };
}

/** تعطيل كل الإضافات المفعّلة لمستخدم */
export async function disableAllAddons(userId, manager = null) {
  buildCatalog();
  const state = addonsOf(userId);
  const slugs = Object.keys(state).filter((k) => state[k]);
  for (const slug of slugs) await setAddon(userId, slug, false, manager);
  return slugs.length;
}

/**
 * تطبيق كل الإضافات المفعّلة على أرقام المستخدم — يُستدعى:
 *  1) بعد نجاح ربط رقم جديد (تُطبَّق تلقائياً على الرقم المربوط)
 *  2) عند اتصال الجلسة (حتى تُرسل إعدادات الخصوصية إلى واتساب فعلياً)
 */
export async function applyUserAddons(userId, manager = null) {
  buildCatalog();
  const state = addonsOf(userId);
  const slugs = Object.keys(state).filter((k) => state[k]);
  let applied = 0;
  for (const slug of slugs) {
    const r = await setAddon(userId, slug, true, manager).catch(() => null);
    if (r?.ok) applied += r.applied || 0;
  }
  return { ok: true, addons: slugs.length, applied };
}

/** ملخص حالة إضافات المستخدم */
export function addonSummary(userId) {
  buildCatalog();
  const state = addonsOf(userId);
  const on = ADDONS_LIST.filter((a) => state[a.slug]);
  const lines = on.slice(0, 80).map((a) => `✅ ${a.icon} ${a.name} — /${a.slug}`);
  return { total: ADDONS_LIST.length, on: on.length, list: lines };
}

export default { ensureCatalog, allAddons, addonGroups, addonsCount, getAddon, addonsOf, enabledSlugs, setAddon, disableAllAddons, applyUserAddons, addonSummary };
