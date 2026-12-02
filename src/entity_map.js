/**
 * Resolves a human-readable seed into a Google Trends Topic MID (/m/... or /g/...)
 * using /trends/api/autocomplete inside the active Playwright page context.
 */
const midCache = new Map();

export function stripXssi(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/^\)\]\}\',?\s*/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export async function resolveTopicMid(page, query, preferredType = '') {
  const cacheKey = `${query.toLowerCase()}|${preferredType.toLowerCase()}`;
  if (midCache.has(cacheKey)) {
    return midCache.get(cacheKey);
  }

  const res = await page.evaluate(async (q) => {
    const url = `/trends/api/autocomplete/${encodeURIComponent(q)}?hl=en-US&tz=0`;
    const r = await fetch(url, { credentials: 'include' });
    return { status: r.status, text: await r.text() };
  }, query);

  if (res.status === 429) {
    return { rateLimited: true };
  }
  if (res.status !== 200) {
    return null;
  }

  const parsed = stripXssi(res.text);
  const topics = parsed?.default?.topics;
  if (!Array.isArray(topics) || topics.length === 0) {
    return null;
  }

  const pref = preferredType.trim().toLowerCase();
  let match = null;
  if (pref) {
    match = topics.find((t) => String(t.type || '').toLowerCase().includes(pref));
  }
  if (!match) {
    match = topics.find((t) => String(t.type || '').toLowerCase() !== 'search term') || topics[0];
  }

  const resolved = match && match.mid
    ? { mid: match.mid, title: match.title || query, entityType: match.type || 'Topic' }
    : null;

  midCache.set(cacheKey, resolved);
  return resolved;
}
