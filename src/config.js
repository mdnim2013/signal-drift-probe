export function loadConfig() {
  const rawEndpoint = (process.env.WP_ENDPOINT || '').trim();
  const endpoint = rawEndpoint ? rawEndpoint.replace(/\/?$/, '/') : '';
  const secret = (process.env.INGEST_KEY || '').trim();

  if (!endpoint || !secret) {
    console.error('[Fatal] WP_ENDPOINT or INGEST_KEY is not configured.');
    process.exit(1);
  }

  const partitionId = Math.max(1, parseInt(process.env.PARTITION_ID || '1', 10) || 1);
  const totalPartitions = Math.max(1, parseInt(process.env.TOTAL_PARTITIONS || '4', 10) || 4);
  const timeWindow = (process.env.TIME_WINDOW || 'now 1-d').trim();
  const geos = (process.env.GEOS || 'GLOBAL,US,IN')
    .split(',')
    .map((g) => g.trim().toUpperCase())
    .filter(Boolean);
  const gprops = (process.env.GPROPS || 'youtube,web')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p === 'youtube' || p === 'web');

  return {
    endpoint,
    secret,
    partitionId,
    totalPartitions,
    timeWindow,
    geos: geos.length ? geos : ['GLOBAL'],
    gprops: gprops.length ? gprops : ['youtube', 'web'],
    runnerKey: (process.env.RUNNER_KEY || `worker-${partitionId}`).trim(),
    debugMode: process.env.DEBUG_MODE === '1' || process.env.DEBUG_MODE === 'true',
    chromePath: (process.env.CHROME_PATH || '').trim(),
    maxSeedsPerRun: Math.max(1, parseInt(process.env.MAX_SEEDS || '24', 10) || 24),
    fallbackSeeds: [
      { query: 'Artificial intelligence', type: 'topic', preferred_type: 'Field of study', niche_slug: 'ai-tech', pipeline: 'youtube_discovery' },
      { query: 'Korean drama', type: 'topic', preferred_type: 'Television genre', niche_slug: 'k-drama', pipeline: 'entertainment_radar' },
      { query: 'Web series', type: 'topic', preferred_type: 'Topic', niche_slug: 'web-series', pipeline: 'entertainment_radar' },
      { query: 'best ai tools', type: 'query', niche_slug: 'ai-tech', pipeline: 'seo_enrichment' },
    ],
  };
}
