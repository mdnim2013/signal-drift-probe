export const TRENDING_REGIONS = [
  'US', 'GB', 'CA', 'AU',
  'KR', 'JP', 'IN',
  'BR', 'MX', 'ES', 'DE', 'FR',
];

export function getPartitionRegions(partitionId = 1, totalPartitions = 4) {
  const pid = Math.max(1, Number(partitionId) || 1);
  const tot = Math.max(1, Number(totalPartitions) || 4);
  return TRENDING_REGIONS.filter((_, idx) => (idx % tot) + 1 === pid);
}

export const EXPLORE_1H_PROBES = [
  { term: 'bollywood movie', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'hollywood movie', geo: 'US', category: 34, label: 'Hollywood' },
  { term: 'movie', geo: '', category: 34, label: 'Worldwide' },
  { term: 'k-drama', geo: 'KR', category: 3, label: 'K-Drama' },
  { term: 'hindi movie', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'new movie', geo: 'US', category: 34, label: 'Hollywood' },
  { term: 'netflix movie', geo: '', category: 34, label: 'Worldwide' },
  { term: 'anime', geo: 'JP', category: 3, label: 'Anime' },
  { term: 'box office', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'box office', geo: 'US', category: 34, label: 'Hollywood' },
  { term: 'box office', geo: '', category: 34, label: 'Worldwide' },
  { term: 'new movie', geo: 'GB', category: 34, label: 'UK/Hollywood' },
  { term: 'new movie', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'imdb', geo: '', category: 34, label: 'Worldwide' },
  { term: 'k-drama', geo: '', category: 3, label: 'K-Drama' },
  { term: 'anime', geo: '', category: 3, label: 'Anime' },
];

export const EXPLORE_1H_TERMS = EXPLORE_1H_PROBES.map((p) => p.term);

export const OTT_NETWORKS = [
  'Netflix',
  'Amazon',
  'Prime Video',
  'Amazon Prime Video',
  'Disney+',
  'Apple TV+',
  'Hulu',
  'Max',
  'HBO Max',
  'JioHotstar',
  'Disney+ Hotstar',
  'ZEE5',
  'SonyLIV',
  'Peacock',
  'Paramount+',
  'Crunchyroll',
  'Viki',
];

export const NOISE_BLOCKLIST =
  /\b(trailer for sale|bring a trailer|xbox series|steel series|casino|cruks|inloggen|accedi|plans|login|sign in|customer service|stock price|ic3 review|porn|xxx|nsfw|onlyfans|torrent|apk mod)\b/i;

export const WRAPPER_PATTERNS = [
  /\bwhere to watch\b/gi,
  /\bepisode guide\b/gi,
  /\btoday full episode\s*\d*\b/gi,
  /\bfull episode\s*\d*\b/gi,
  /\bseason\s*\d+\b/gi,
  /\bepisode\s*\d+\b/gi,
  /\brelease date\b/gi,
  /\bending explained\b/gi,
  /\bimdb\b/gi,
  /\btrailer\b/gi,
  /\breview\b/gi,
  /\bnetflix\b/gi,
  /\bprime video\b/gi,
  /\breparto\b/gi,
  /\bmovie\b/gi,
  /\bseries\b/gi,
  /\b202[0-9]\b/g,
];
