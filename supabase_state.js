import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const baseUrl = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const table = String(process.env.SUPABASE_STATE_TABLE || 'wa_state').trim() || 'wa_state';
const enabled = !!(baseUrl && serviceKey);
const apiBase = enabled ? `${baseUrl}/rest/v1/${encodeURIComponent(table)}` : '';
const safePart = (v) => String(v || '').replace(/[^a-zA-Z0-9._-]/g, '_');
const authScope = (id) => `auth:${safePart(id)}`;

function headers(extra = {}) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function request(url, options = {}) {
  const res = await fetch(url, { ...options, headers: headers(options.headers), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

function relativeAuthPath(file, dir) {
  const rel = path.relative(dir, file).replaceAll('\\', '/');
  if (!rel || rel.startsWith('../') || path.isAbsolute(rel) || rel.includes('/../')) return null;
  return rel;
}

async function filesIn(dir) {
  const out = [];
  async function walk(current) {
    let entries = [];
    try { entries = await fs.promises.readdir(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) out.push(file);
    }
  }
  await walk(dir);
  return out;
}

async function upsert(rows) {
  if (!enabled || !rows.length) return;
  await request(`${apiBase}?on_conflict=scope,path`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
}

export function isSupabasePersistenceEnabled() { return enabled; }

/** Restore db.json and every auth file before the bot starts restoring sessions. */
export async function restorePersistentState() {
  if (!enabled) return { enabled: false, restored: 0 };
  const url = `${apiBase}?select=scope,path,content&limit=10000`;
  const res = await request(url);
  const rows = await res.json();
  let restored = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const scope = String(row.scope || '');
    const rel = String(row.path || '');
    let target;
    if (scope === 'db' && rel === 'db.json') target = config.dbFile;
    else if (scope.startsWith('auth:') && /^[a-zA-Z0-9._-]+$/.test(scope.slice(5)) && rel && !rel.startsWith('/') && !rel.includes('..')) {
      target = path.join(config.sessionsDir, scope.slice(5), rel);
    } else continue;
    await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(target, String(row.content ?? ''), { mode: 0o600 });
    restored++;
  }
  return { enabled: true, restored };
}

export async function syncDbFile(file = config.dbFile) {
  if (!enabled) return;
  try {
    const content = await fs.promises.readFile(file, 'utf8');
    await upsert([{ scope: 'db', path: 'db.json', content, updated_at: new Date().toISOString() }]);
  } catch { /* لا تعطل البوت بسبب مزود التخزين */ }
}

/** Upload all auth files for one WhatsApp session and remove stale remote files. */
export async function syncAuthSession(id, dir = path.join(config.sessionsDir, id)) {
  if (!enabled) return;
  try {
    const files = await filesIn(dir);
    const rows = [];
    const paths = new Set();
    for (const file of files) {
      const rel = relativeAuthPath(file, dir);
      if (!rel) continue;
      paths.add(rel);
      rows.push({
        scope: authScope(id), path: rel,
        content: await fs.promises.readFile(file, 'utf8'),
        updated_at: new Date().toISOString(),
      });
    }
    await upsert(rows);
    const old = await (await request(`${apiBase}?select=path&scope=eq.${encodeURIComponent(authScope(id))}&limit=10000`)).json();
    const stale = (Array.isArray(old) ? old : []).map((r) => String(r.path || '')).filter((p) => p && !paths.has(p));
    for (const p of stale) {
      await request(`${apiBase}?scope=eq.${encodeURIComponent(authScope(id))}&path=eq.${encodeURIComponent(p)}`, { method: 'DELETE' });
    }
  } catch { /* الاتصال الخارجي اختياري ولا يجب أن يوقف جلسة واتساب */ }
}

export async function removeAuthSession(id) {
  if (!enabled) return;
  try {
    await request(`${apiBase}?scope=eq.${encodeURIComponent(authScope(id))}`, { method: 'DELETE' });
  } catch { /* معزول */ }
}
