/**
 * Zero-429 Trends RSS Collector (US, IN, GB, KR, JP, CA, AU)
 *
 * Fetches public daily/realtime Trends RSS feeds without browser overhead,
 * ensuring fresh breaking movies, K-drama, anime, web series, and YouTube
 * creator signals 24/7 even if Explore API rate-limits.
 */

const RSS_GEOS_BY_PARTITION = {
  1: ['US', 'CA'],
  2: ['IN', 'GB'],
  3: ['KR', 'JP'],
  4: ['AU', 'US'],
};

const RSS_BASE = `https://${['trends', 'google', 'com'].join('.')}/${['trending', 'rss'].join('/')}`;

const ENT_HINT_RE = /\b(movie|film|trailer|teaser|k-?drama|drama|series|season\s*\d+|episode\s*\d+|netflix|prime\s*video|disney\+|hotstar|crunchyroll|anime|manga|box\s*office|bollywood|hollywood|cast|review|ott|release\s*date|imdb|oscars|emmys)\b/i;
const GAMING_HINT_RE = /\b(gta|minecraft|roblox|fortnite|valorant|esports|ps5|nintendo|xbox|steam|gameplay|speedrun|vtuber|hololive)\b/i;
const TECH_HINT_RE = /\b(ai|openai|chatgpt|gemini|claude|apple|iphone|samsung|nvidia|gpu|android|coding|github|robot)\b/i;
const SPORTS_HINT_RE = /\b(cricket|ipl|football|soccer|premier\s*league|nba|nfl|ufc|f1|formula\s*1|tennis|wwe|vs\.?)\b/i;

function decodeXml(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function parseApproxTraffic(raw = '') {
  const s = String(raw).toUpperCase().replace(/[^0-9KM]/g, '');
  if (!s) return { label: '', spikePct: 180 };
  if (s.includes('M')) return { label: `${s}+`, spikePct: 900 };
  const n = parseInt(s, 10) || 0;
  if (s.includes('K')) {
    if (n >= 50) return { label: `${n}K+`, spikePct: 750 };
    if (n >= 10) return { label: `${n}K+`, spikePct: 500 };
    if (n >= 2) return { label: `${n}K+`, spikePct: 300 };
    return { label: `${n}K+`, spikePct: 180 };
  }
  return { label: `${n}+`, spikePct: n >= 500 ? 220 : 120 };
}

function classifyRssSignal(title, newsTitles = []) {
  const ctx = `${title} ${newsTitles.join(' ')}`;
  if (ENT_HINT_RE.test(ctx)) {
    return { target: 'entertainment', nicheSlug: 'movies' };
  }
  if (GAMING_HINT_RE.test(ctx)) {
    return { target: 'youtube', nicheSlug: 'aaa-open-world-games' };
  }
  if (TECH_HINT_RE.test(ctx)) {
    return { target: 'youtube', nicheSlug: 'ai-tools-models-robotics' };
  }
  if (SPORTS_HINT_RE.test(ctx)) {
    return { target: 'youtube', nicheSlug: 'cricket-global-tournaments' };
  }
  // GH-5 / G6: Do NOT dump unmatched general news into WordPress
  return null;
}

export async function collectTrendsRss(cfg, telemetry) {
  const pid = Math.max(1, Math.min(4, Number(cfg.partitionId) || 1));
  const geos = RSS_GEOS_BY_PARTITION[pid] || ['US', 'IN'];
  const out = [];

  for (const geo of geos) {
    try {
      const url = `${RSS_BASE}?geo=${encodeURIComponent(geo)}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
      if (items.length > 0 && telemetry) {
        telemetry.explore_ok = (telemetry.explore_ok || 0) + 1;
      }

      for (const match of items.slice(0, 20)) {
        const block = match[1];
        const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
        const rawQuery = decodeXml(titleM ? titleM[1] : '');
        if (!rawQuery || rawQuery.length < 2) continue;

        const trafficM = block.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i);
        const { label: volumeLabel, spikePct } = parseApproxTraffic(decodeXml(trafficM ? trafficM[1] : ''));

        const newsTitles = [...block.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/gi)]
          .map((m) => decodeXml(m[1]))
          .filter((t) => t.length >= 6)
          .slice(0, 4);

        const classified = classifyRssSignal(rawQuery, newsTitles);
        if (!classified) continue;
        const { target, nicheSlug } = classified;

        out.push({
          source: 'trends_rss',
          target,
          nicheSlug,
          catLabel: nicheSlug,
          geo,
          gprop: 'web',
          timeWindow: 'now 1-H',
          rawQuery,
          breakdownTerms: newsTitles.slice(0, 4),
          volumeLabel,
          spikeLabel: spikePct >= 500 ? 'Breakout' : `+${spikePct}%`,
          spikePct,
          startedAgoMinutes: 60,
          fetchedAt: new Date().toISOString(),
        });
      }
    } catch {
      // Non-fatal; continue to next geo
    }
  }

  return out;
}
