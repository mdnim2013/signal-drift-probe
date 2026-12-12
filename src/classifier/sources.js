export const TRENDING_REGIONS = [
  'US', 'IN', 'KR', 'DE',
  'GB', 'ID', 'BR', 'FR',
  'CA', 'PH', 'MX', 'IT',
  'AU', 'JP', 'ES', 'TR',
];

// Empirically verified Google Trends Topic MIDs that produce strong now 1-H spikes on YouTube Search (gprop=youtube)
export const YOUTUBE_1H_SAFE_MIDS = new Set([
  '/m/03hdbf',     // Trailer (Promotion)
  '/m/017rf_',     // Netflix
  '/m/0gvlgh',     // Amazon Prime Video
  '/g/11f5bxylc0', // Disney+
  '/g/11jfddf113', // HBO Max
  '/m/0740gt',     // Korean drama
  '/m/03_jn4',     // Chinese drama
  '/m/0pmf7qc',    // Turkish drama
  '/m/0jxy',       // Anime
  '/m/01w51m',     // Crunchyroll
  '/m/01chg',      // Hindi cinema
  '/m/09xp_',      // Cricket
  '/m/02vx4',      // Football / Soccer
  '/m/018w8',      // Basketball
  '/m/02xz2',      // Formula 1
  '/m/02qh79',     // Esports
  '/m/01mw1',      // Video game
  '/g/11tfwwbjts', // GTA VI
  '/g/11khcfz0y2', // ChatGPT
  '/g/11ts49p01g', // Google Gemini
  '/m/0mkz',       // Artificial Intelligence
  '/m/04058p',     // Podcast
  '/m/0ngt1v6',    // ASMR
  '/m/01mtb',      // Cooking
  '/m/0jtdp',      // Documentary
]);

// Global multi-vertical category-only pools (used for now 7-d YouTube/Web & today 3-m Macro tentpoles)
export const EXPLORE_GLOBAL_CATEGORY_POOLS = {
  1: [
    { term: '', geo: 'US', category: 34, target: 'entertainment', label: 'Movies & Trailers' },
    { term: '', geo: '', category: 8, target: 'youtube', label: 'AAA & Open-World Games' },
    { term: '', geo: 'US', category: 20, target: 'youtube', label: 'American Sports' },
    { term: '', geo: '', category: 5, target: 'youtube', label: 'AI Tools, Models & Robotics' },
    { term: '', geo: 'GB', category: 34, target: 'entertainment', label: 'Movies & Trailers' },
    { term: '', geo: 'AU', category: 20, target: 'youtube', label: 'Cricket & Global Tournaments' },
  ],
  2: [
    { term: '', geo: 'IN', category: 34, target: 'entertainment', label: 'Bollywood, Trailers & Serials' },
    { term: '', geo: 'IN', category: 20, target: 'youtube', label: 'Cricket & Global Tournaments' },
    { term: '', geo: '', category: 35, target: 'youtube', label: 'Music & Live Performances' },
    { term: '', geo: 'JP', category: 34, target: 'entertainment', label: 'Anime & Manga' },
    { term: '', geo: 'ID', category: 8, target: 'youtube', label: 'Esports & Competitive Shooters' },
    { term: '', geo: 'PH', category: 34, target: 'entertainment', label: 'TV Series & Global Dramas' },
  ],
  3: [
    { term: '', geo: '', category: 34, target: 'entertainment', label: 'Movies, TV & Animation' },
    { term: '', geo: '', category: 7, target: 'youtube', label: 'Personal Finance & Investing' },
    { term: '', geo: 'KR', category: 34, target: 'entertainment', label: 'TV Series & Global Dramas' },
    { term: '', geo: 'BR', category: 20, target: 'youtube', label: 'Football & World Soccer' },
    { term: '', geo: 'MX', category: 35, target: 'youtube', label: 'Music & Live Performances' },
    { term: '', geo: '', category: 174, target: 'youtube', label: 'Science & Space Exploration' },
  ],
  4: [
    { term: '', geo: '', category: 20, target: 'youtube', label: 'Sports & Global Tournaments' },
    { term: '', geo: '', category: 16, target: 'youtube', label: 'World News & Geopolitics' },
    { term: '', geo: '', category: 47, target: 'youtube', label: 'Cars, EVs & Automotive' },
    { term: '', geo: '', category: 71, target: 'youtube', label: 'Recipes, Cooking & Baking' },
    { term: '', geo: 'DE', category: 34, target: 'entertainment', label: 'Movies, TV & Animation' },
    { term: '', geo: 'FR', category: 34, target: 'entertainment', label: 'Movies, TV & Animation' },
    { term: '', geo: '', category: 45, target: 'youtube', label: 'Workouts, Gym & Fitness' },
    { term: '', geo: '', category: 67, target: 'youtube', label: 'Travel & World Destinations' },
  ],
};

export function getPartitionRegions(partitionId = 1, totalPartitions = 4) {
  const pid = Math.max(1, Number(partitionId) || 1);
  const tot = Math.max(1, Number(totalPartitions) || 4);
  return TRENDING_REGIONS.filter((_, idx) => (idx % tot) + 1 === pid);
}

// Empirically verified 4/5 & 5/5 Pure Tier-1 binary state-change triggers (zero Tier-B geo-skew traps)
// Runs on now 1-H / now 4-H in US, GB, CA, AU to capture first-hour zero-competition surges.
export const TIER1_STATE_CHANGE_TRIGGERS = {
  1: [
    { term: 'legit', geo: 'US', category: 0, target: 'youtube', label: 'Tech & Consumer Alerts' },
    { term: 'scam', geo: 'AU', category: 0, target: 'youtube', label: 'Tech & Consumer Alerts' },
    { term: 'recall', geo: 'CA', category: 0, target: 'youtube', label: 'World News & Geopolitics' },
    { term: 'hacked', geo: 'AU', category: 0, target: 'youtube', label: 'AI Tools, Models & Robotics' },
  ],
  2: [
    { term: 'restock', geo: 'US', category: 0, target: 'youtube', label: 'AAA & Open-World Games' },
    { term: 'in stock', geo: 'US', category: 0, target: 'youtube', label: 'AAA & Open-World Games' },
    { term: 'delisted', geo: 'US', category: 0, target: 'youtube', label: 'AAA & Open-World Games' },
    { term: 'waitlist', geo: 'US', category: 0, target: 'youtube', label: 'Music & Live Performances' },
  ],
  3: [
    { term: 'layoffs', geo: 'US', category: 0, target: 'youtube', label: 'Personal Finance & Investing' },
    { term: 'bankruptcy', geo: 'US', category: 0, target: 'youtube', label: 'Personal Finance & Investing' },
    { term: 'rate cut', geo: 'US', category: 0, target: 'youtube', label: 'Personal Finance & Investing' },
    { term: 'recession', geo: 'AU', category: 0, target: 'youtube', label: 'Personal Finance & Investing' },
  ],
  4: [
    { term: 'cancelled', geo: 'GB', category: 0, target: 'entertainment', label: 'Movies, TV & Animation' },
    { term: 'discontinued', geo: 'US', category: 0, target: 'youtube', label: 'Tech & Consumer Alerts' },
    { term: 'shutting down', geo: 'US', category: 0, target: 'youtube', label: 'Tech & Consumer Alerts' },
    { term: 'banned', geo: 'GB', category: 0, target: 'youtube', label: 'World News & Geopolitics' },
    { term: 'power outage', geo: 'CA', category: 0, target: 'youtube', label: 'World News & Geopolitics' },
    { term: 'ground stop', geo: 'US', category: 0, target: 'youtube', label: 'Travel & World Destinations' },
  ],
};

export const EXPLORE_1H_PROBES = [
  { term: '', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: '', geo: 'US', category: 34, label: 'Hollywood' },
  { term: '', geo: '', category: 34, label: 'Worldwide' },
  { term: '', geo: 'GB', category: 34, label: 'UK/Hollywood' },
  { term: 'bollywood movie', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'hollywood movie', geo: 'US', category: 34, label: 'Hollywood' },
  { term: 'new movie', geo: 'IN', category: 34, label: 'Bollywood' },
  { term: 'new movie', geo: 'US', category: 34, label: 'Hollywood' },
  { term: 'k-drama', geo: 'KR', category: 3, label: 'K-Drama' },
  { term: 'anime', geo: 'JP', category: 3, label: 'Anime' },
  { term: 'netflix movie', geo: '', category: 34, label: 'Worldwide' },
  { term: '', geo: 'CA', category: 34, label: 'Hollywood' },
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
  /\b(trailer for sale|bring a trailer|xbox series|steel series|casino|cruks|inloggen|accedi|plans|login|sign in|customer service|stock price|ic3 review|porn|xxx|nsfw|onlyfans|torrent|apk mod|sambad|dear lottery|kerala lottery|thai lottery)\b/i;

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
