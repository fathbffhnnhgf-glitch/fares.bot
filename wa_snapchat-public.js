// Extract only media URLs published in the public page; no private-story bypass.
const decode = (v) => String(v || '').replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\u003[dD]/g, '=').replace(/\\\//g, '/').replace(/&amp;|&#38;/g, '&').replace(/&quot;/g, '"');
export function extractSnapVideos(html, pageUrl = '') {
  const found = [], seen = new Set(), score = new Map();
  /* ★ ترتيب المرشّحين: نُفضّل رابط الوسيط الخام (mediaUrl/contentUrl) لأنه غالباً
     بلا طبقة علامة سناب المطبوعة، ونخفض أي رابط يحمل اسم overlay/watermark.
     المعالجة النهائية (delogo/crop) تتم في snap-watermark.js كخطة بديلة. */
  const rank = (u, key = '') => {
    let s = 0;
    if (/^(mediaUrl|contentUrl|media_url)$/i.test(key)) s += 6;
    if (/^(playbackUrl|videoUrl|video_url)$/i.test(key)) s += 2;
    if (/overlay|watermark|\/wm[_-]|\bwm=/i.test(u)) s -= 8;
    if (/mime_type=video/i.test(u)) s += 1;
    return s;
  };
  const target = /\/spotlight\/([\w-]+)/.exec(pageUrl)?.[1];
  let matchedFeed = false;
  const add = (value, trusted = false, field = '') => {
    const u = decode(value);
    if (!/^https:\/\//i.test(u) || /\s|[<>]/.test(u) || /\.(?:jpg|jpeg|webp|png)(?:\?|$)/i.test(u)) return;
    if (!trusted && !/\.mp4(?:\?|$)|mime_type=video|video\/(?:mp4|quicktime)/i.test(u)) return;
    if (!seen.has(u)) { seen.add(u); found.push(u); score.set(u, rank(u, field)); }
  };
  const walk = (value, context = '', depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 35) return;
    if (Array.isArray(value)) { for (const child of value) walk(child, context, depth + 1); return; }
    if (Array.isArray(value.spotlightStories) && target) {
      matchedFeed = true;
      const stories = value.spotlightStories.filter((s) => String(s?.story?.storyId?.value || s?.storyId?.value || '') === target);
      for (const story of stories) walk(story, context, depth + 1);
      // Never fall through to other feed recommendations when the target is known.
      for (const [key, child] of Object.entries(value)) if (key !== 'spotlightStories') walk(child, `${context}.${key}`, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string') {
        if (key === '__html' && /^[\[{]/.test(child)) { try { walk(JSON.parse(child), context, depth + 1); } catch { /* not JSON */ } }
        if (/^(videoUrl|video_url|playbackUrl|playback_url|mediaUrl|media_url)$/i.test(key)) add(child, true, key);
        else if (/^(contentUrl|snapUrl|url|src)$/i.test(key)) add(child, /video|playback/i.test(context) || /video/i.test(String(value['@type'] || value.type || '')), key);
      } else walk(child, `${context}.${key}`, depth + 1);
    }
  };
  // __NEXT_DATA__, application/ld+json and public hydration data support whitespace,
  // escaped slashes and signed CDN paths without an .mp4 suffix.
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1], raw = m[2].trim();
    if (/__NEXT_DATA__|application\/(?:ld\+)?json/i.test(attrs)) {
      try { walk(JSON.parse(raw)); } catch { /* other script */ }
    }
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = {};
    for (const a of m[0].matchAll(/([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)) attrs[a[1].toLowerCase()] = a[3];
    if (/^(og:video(?::url|:secure_url)?|twitter:player:stream)$/i.test(attrs.property || attrs.name || '')) add(attrs.content, true);
  }
  // Next App Router uses JSON string frames, not executable JSON data. Decode
  // only the push argument with JSON.parse; never eval scripts from a web page.
  if (!found.length) {
    let flight = '';
    for (const m of html.matchAll(/self\.__next_f\.push\(\s*(\[[\s\S]*?\])\s*\)\s*;?\s*<\/script>/g)) {
      try { const frame = JSON.parse(m[1]); if (frame[0] === 1 && typeof frame[1] === 'string') flight += frame[1]; } catch { /* malformed frame */ }
    }
    for (const line of flight.split('\n')) {
      const raw = line.replace(/^[\da-f]+:/i, '');
      if (/^[\[{]/.test(raw)) { try { walk(JSON.parse(raw)); } catch { /* text or reference row */ } }
    }
  }
  // Do not regex-scrape unrelated feed clips when structured target metadata exists.
  if (!found.length && !matchedFeed) {
    const raw = decode(html);
    for (const m of raw.matchAll(/"(?:contentUrl|mediaUrl|videoUrl|playbackUrl)"\s*:\s*"([^"<>]+)"/g)) add(m[1]);
  }
  // الأعلى أولوية أولا: نسخة خام قبل أي نسخة تحمل طبقة العلامة.
  return [...found].sort((a, b) => (score.get(b) || 0) - (score.get(a) || 0));
}
export async function resolveSnapPublic(url, { fetchImpl = fetch, userAgent = 'Mozilla/5.0' } = {}) {
  const res = await fetchImpl(url, { headers: { 'user-agent': userAgent, 'accept-language': 'ar,en;q=0.9', accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`سناب ردّ ${res.status}؛ الرابط قد يكون غير عام أو محذوفاً`);
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > 12 * 1048576) throw new Error('صفحة سناب أكبر من الحد الآمن');
  if (/^video\//i.test(res.headers.get('content-type') || '')) { await res.body?.cancel(); return [res.url || url]; }
  let html = '', bytes = 0;
  if (!res.body) throw new Error('سناب لم يرجع محتوى');
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    bytes += chunk.length;
    if (bytes > 12 * 1048576) throw new Error('صفحة سناب أكبر من الحد الآمن');
    html += decoder.decode(chunk, { stream: true });
  }
  html += decoder.decode();
  const videos = extractSnapVideos(html, res.url || url);
  if (!videos.length) throw new Error('لم يظهر وسيط فيديو عام قابل للتنزيل في الرابط. أرسل رابط Spotlight أو قصة عامة مباشرة؛ الروابط الخاصة والمحذوفة لا يمكن تنزيلها');
  return videos;
}
