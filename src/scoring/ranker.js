function scoreVolume(vol = '') {
  const s = String(vol).toUpperCase();
  if (s.includes('10K') || s.includes('20K') || s.includes('50K') || s.includes('100K') || s.includes('1M')) return 20;
  if (s.includes('5K')) return 16;
  if (s.includes('2K')) return 12;
  if (s.includes('500')) return 8;
  return 5;
}

function scoreSpike(spikePct = 0) {
  if (spikePct >= 500) return 35;
  if (spikePct >= 200) return 25;
  if (spikePct >= 100) return 18;
  return 10;
}

export function rankAndGroupEntities(resolvedSignals) {
  const groups = new Map();

  for (const item of resolvedSignals) {
    const { signal, entity } = item;
    if (!entity || entity.status !== 'MATCH' || !entity.canonicalId) continue;

    if (!groups.has(entity.canonicalId)) {
      groups.set(entity.canonicalId, {
        canonical_id: entity.canonicalId,
        entertainment_format: entity.category,
        term: entity.title,
        poster_url: entity.posterUrl || '',
        release_date: entity.releaseDate || '',
        summary: (entity.overview || '').slice(0, 600),
        networks: entity.networks || [],
        regions: new Set(),
        breakdown: new Set(),
        maxSpikePct: 0,
        bestVol: '',
        minStartedAgo: 9999,
        has1h: false,
        hasRichMeta: Boolean(entity.hasRichMetadata),
      });
    }

    const g = groups.get(entity.canonicalId);
    if (signal.geo) g.regions.add(signal.geo);
    for (const b of signal.breakdownTerms || []) g.breakdown.add(b);
    if ((signal.spikePct || 0) > g.maxSpikePct) g.maxSpikePct = signal.spikePct || 0;
    if (signal.volumeLabel && !g.bestVol) g.bestVol = signal.volumeLabel;
    if (typeof signal.startedAgoMinutes === 'number' && signal.startedAgoMinutes < g.minStartedAgo) {
      g.minStartedAgo = signal.startedAgoMinutes;
    }
    if (signal.source === 'explore_1h') g.has1h = true;
  }

  const out = [];
  for (const g of groups.values()) {
    const regions = Array.from(g.regions);
    const breadthPts = Math.round(Math.min(regions.length / 5, 1) * 35);
    const spikePts = scoreSpike(g.maxSpikePct);
    const volPts = scoreVolume(g.bestVol);
    const freshPts = (g.has1h || g.minStartedAgo <= 120)
      ? 10
      : Math.max(0, Math.round(10 * (1 - Math.min(g.minStartedAgo, 1440) / 1440)));

    const momentumScore = Math.min(100, breadthPts + spikePts + volPts + freshPts);
    const isBreakout = g.maxSpikePct >= 500 || g.has1h ? 1 : 0;

    out.push({
      pipeline: 'entertainment_radar',
      entity_kind: 'topic',
      term: g.term,
      niche_slug: g.entertainment_format === 'movie' ? 'movies' : (g.entertainment_format === 'tv-series' ? 'web-series' : g.entertainment_format),
      gprop: 'web',
      geo: regions[0] || 'GLOBAL',
      time_window: g.has1h ? 'now 1-H' : 'now 4-H',
      momentum_score: momentumScore,
      growth_pct: g.maxSpikePct,
      is_breakout: isBreakout,
      canonical_id: g.canonical_id,
      entertainment_format: g.entertainment_format,
      poster_url: g.poster_url,
      release_date: g.release_date,
      summary: g.summary,
      regions,
      networks: g.networks,
      breakdown: Array.from(g.breakdown).slice(0, 8),
      has_rich_meta: g.hasRichMeta ? 1 : 0,
      related: Array.from(g.breakdown).slice(0, 5).map((t) => ({ term: t, kind: 'query', breakout: false })),
    });
  }

  return out.sort((a, b) => b.momentum_score - a.momentum_score);
}
