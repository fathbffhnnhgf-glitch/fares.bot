// The longest prefix wins (.. before .); dotted Arabic menu names are accepted.
export function parseCommand(text, customPrefix = '.') {
  text = String(text || '').trim();
  if (!text || text.length > 4096) return null;
  const prefixes = [...new Set([customPrefix, '..', '.', '!', '#', '/'].filter(Boolean))].sort((a, b) => b.length - a.length);
  const prefix = prefixes.find((p) => text.startsWith(p));
  if (!prefix) return null;
  let body = text.slice(prefix.length).trim();
  body = body.replace(/^كل\s+(?:الاوامر|الأوامر)(?=\s|$)/u, 'كل_الاوامر');
  if (!body) return null;
  const [name, ...args] = body.split(/\s+/u);
  return { prefix, name, args };
}
