import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
/** Stream with a hard byte cap: never buffer an unbounded remote response in RAM. */
export async function downloadToFile(url, file, { maxBytes = 64 * 1048576, timeoutMs = 90000, headers = {}, allowedTypes = [], fetchImpl = fetch } = {}) {
  let response;
  try {
    response = await fetchImpl(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const type = (response.headers.get('content-type') || '').toLowerCase();
    if (allowedTypes.length && !allowedTypes.some((t) => type.startsWith(t))) throw new Error(`نوع ملف غير متوقع: ${type}`);
    if (Number(response.headers.get('content-length') || 0) > maxBytes) throw new Error('حجم الملف يتجاوز الحد');
    let size = 0;
    const guard = new Transform({ transform(chunk, encoding, callback) { size += chunk.length; callback(size > maxBytes ? new Error('حجم الملف يتجاوز الحد') : null, chunk); } });
    await pipeline(Readable.fromWeb(response.body), guard, fs.createWriteStream(file, { mode: 0o600 }));
    if (!size) throw new Error('ملف فارغ');
    return { size, type };
  } catch (e) {
    try { if (response?.body && !response.body.locked) await response.body.cancel(); } catch { /* already closed */ }
    await fs.promises.rm(file, { force: true }).catch(() => {}); throw e;
  }
}
