export const TRENDING_REGIONS = [
  'US', 'IN', 'KR', 'DE',
  'GB', 'ID', 'BR', 'FR',
  'CA', 'PH', 'MX', 'IT',
  'AU', 'JP', 'ES', 'TR',
];

// Only the 4 empirically proven Classic Topic MIDs (all 40+ other Classic MIDs retired)
export const YOUTUBE_1H_SAFE_MIDS = new Set([
  '/m/0740gt', // Korean drama
  '/m/03hdbf', // Trailer (Promotion)
  '/m/0mkz',   // Artificial Intelligence
  '/m/01mw1',  // Video game
]);

// Horizon 1: 25 English Worldwide Tier-1 Core roots (5 batches of 5) + YouTube 1H
export const HORIZON_1_BATCHES = [
  { id: '1A', terms: ['season', 'season 1', 'season 2', 'season 3', 'season 4'], geo: '', gprop: 'web', target: 'entertainment', label: 'TV Series & Global Dramas' },
  { id: '1B', terms: ['episode', 'tv show', 'trailer', 'part 2', 'remake'], geo: '', gprop: 'web', target: 'entertainment', label: 'Official Trailers & Cinema' },
  { id: '1C', terms: ['where to watch', 'ott release date', 'release date', 'box office', 'rotten tomatoes'], geo: '', gprop: 'web', target: 'entertainment', label: 'Streaming & OTT Guides' },
  { id: '1D', terms: ['ending explained', 'explained', 'post credit scene', 'spoilers', 'recap'], geo: '', gprop: 'web', target: 'entertainment', label: 'Movie Recaps & Explained' },
  { id: '1E', terms: ['kdrama', 'drama', 'documentary', 'imdb', 'movie review'], geo: '', gprop: 'web', target: 'entertainment', label: 'TV Series & Global Dramas' },
  { id: '1E_ROT', terms: ['movie', 'new movies', 'cast', 'netflix', 'live action'], geo: '', gprop: 'web', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '1YT', terms: ['ost', 'kdrama', 'movie trailer', '/m/0740gt'], geo: '', gprop: 'youtube', target: 'entertainment', label: 'Official Trailers & Cinema' },
];

// Timezone-gated 14 Global Markets for Horizon 1 (now 1-H): fires strictly during local 09:00-01:00
export const REGIONAL_1H_MARKETS = [
  { geo: 'IN', tzOffsetMin: 330,  shard: 2, terms: ['ott release date', 'season', 'where to watch', 'box office collection', 'movie review'], target: 'entertainment', label: 'Bollywood, Trailers & Serials' },
  { geo: 'US', tzOffsetMin: -300, shard: 1, terms: ['where to watch', 'season', 'episode', 'box office', 'ending explained'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'CA', tzOffsetMin: -300, shard: 1, terms: ['movie', 'season', 'where to watch', 'netflix', 'tv show'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'AU', tzOffsetMin: 600,  shard: 1, terms: ['movie', 'season', 'where to watch', 'netflix', 'tv show'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'GB', tzOffsetMin: 0,    shard: 3, terms: ['where to watch', 'season', 'movie', 'documentary', 'tv show'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'FR', tzOffsetMin: 60,   shard: 3, terms: ['film', 'saison', 'serie', 'ou regarder'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'DE', tzOffsetMin: 60,   shard: 3, terms: ['staffel', 'film', 'serie', 'stream'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'JP', tzOffsetMin: 540,  shard: 3, terms: ['アニメ', '映画', 'ドラマ', '配信'], target: 'entertainment', label: 'Anime & Manga' },
  { geo: 'TR', tzOffsetMin: 180,  shard: 3, terms: ['fragman', 'izle', 'dizi', 'film', 'bolum'], target: 'entertainment', label: 'TV Series & Global Dramas' },
  { geo: 'BR', tzOffsetMin: -180, shard: 3, terms: ['filme', 'serie', 'anime'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'MX', tzOffsetMin: -360, shard: 3, terms: ['pelicula', 'serie', 'donde ver'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'PH', tzOffsetMin: 480,  shard: 2, terms: ['movie', 'kdrama'], target: 'entertainment', label: 'TV Series & Global Dramas' },
  { geo: 'ID', tzOffsetMin: 420,  shard: 2, terms: ['film'], target: 'entertainment', label: 'Movies, TV & Animation' },
  { geo: 'KR', tzOffsetMin: 540,  shard: 3, terms: ['영화', '드라마'], target: 'entertainment', label: 'TV Series & Global Dramas' },
];

// Horizon 2: Weekly Momentum (now 7-d, YouTube Search + 2 Proven MIDs, every 6h) — Strict Lane A / Lane B isolation
export const HORIZON_2_YT_7D = [
  { id: '2A_1', terms: ['movie trailer', 'teaser', 'first look', 'ending explained', 'game trailer'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'entertainment', laneType: 'lane_a', label: 'Official Trailers & Cinema' },
  { id: '2A_2', terms: ['soundtrack', 'ost', 'kdrama', 'anime trailer', 'documentary'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'entertainment', laneType: 'lane_a', label: 'TV Series & Global Dramas' },
  { id: '2A_MID', terms: ['/m/0740gt', '/m/03hdbf'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'entertainment', laneType: 'lane_a', label: 'Official Trailers & Cinema' },
  { id: '2B_AI', terms: ['chatgpt', 'claude', 'gemini', 'openai', 'deepseek'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'youtube', laneType: 'lane_b', label: 'AI Tools, Models & Robotics' },
  { id: '2B_GAME', terms: ['gameplay', 'walkthrough', 'esports', 'steam', 'ps5'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'youtube', laneType: 'lane_b', label: 'AAA & Open-World Games' },
  { id: '2B_LIVE', terms: ['gta 6', 'concert', 'podcast', 'cricket highlights', 'f1 highlights'], geo: '', gprop: 'youtube', timeWindow: 'now 7-d', target: 'youtube', laneType: 'lane_b', label: 'Video Podcasts & Interviews' },
];

// Horizon 3: Pre-Launch Tentpole, Regional OTT & Genre Radar (today 3-m & 6M custom, 2x/week)
export const HORIZON_3_PRELAUNCH = [
  { id: '3_WW_1', terms: ['upcoming movies', 'upcoming series', 'upcoming anime', 'upcoming games', 'new season'], geo: '', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '3_WW_2', terms: ['release date', 'new movies', 'ps5 games', 'nintendo switch games', 'steam games'], geo: '', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '3_GENRE', terms: ['miniseries', 'sci fi movies', 'horror movies', 'thriller movies', 'animated movies'], geo: '', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '3_IN', terms: ['ott releases', 'upcoming movies', 'telugu movies', 'malayalam movies', 'bollywood movies'], geo: 'IN', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'Bollywood, Trailers & Serials' },
  { id: '3_GB', terms: ['upcoming movies', 'new on netflix', 'best documentaries', 'best series'], geo: 'GB', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '3_YT', terms: ['movie trailer', 'kdrama', 'game trailer', 'ai tools', 'coding'], geo: '', gprop: 'youtube', timeWindow: 'today 3-m', target: 'youtube', label: 'AI Tools, Models & Robotics' },
  { id: '3_MID', terms: ['/m/0740gt', '/m/0mkz', '/m/01mw1'], geo: '', gprop: 'web', timeWindow: 'today 3-m', target: 'entertainment', label: 'TV Series & Global Dramas' },
];

// Horizon 4: Annual Evergreen Worldwide Money Pillars (today 12-m, 1x/month)
export const HORIZON_4_EVERGREEN = [
  { id: '4_1', terms: ['watch order', 'movies to watch', 'what to watch', 'shows to watch', 'movies like'], geo: '', gprop: 'web', timeWindow: 'today 12-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '4_2', terms: ['shows like', 'best tv shows', 'best documentaries', 'best action movies', 'best animated movies'], geo: '', gprop: 'web', timeWindow: 'today 12-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '4_3', terms: ['best comedy movies', 'top movies of all time', 'movies based on true stories', 'best podcasts', 'best horror movies'], geo: '', gprop: 'web', timeWindow: 'today 12-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '4_4', terms: ['best anime', 'best romance movies', 'best movies', 'best true crime'], geo: '', gprop: 'web', timeWindow: 'today 12-m', target: 'entertainment', label: 'Movies, TV & Animation' },
  { id: '4_YT', terms: ['best movies', 'best ai tools'], geo: '', gprop: 'youtube', timeWindow: 'today 12-m', target: 'youtube', label: 'AI Tools, Models & Robotics' },
];

export const EXPLORE_GLOBAL_CATEGORY_POOLS = {
  1: [{ term: '', geo: 'US', category: 34, target: 'entertainment', label: 'Movies & Trailers' }],
  2: [{ term: '', geo: 'IN', category: 34, target: 'entertainment', label: 'Bollywood, Trailers & Serials' }],
  3: [{ term: '', geo: '', category: 34, target: 'entertainment', label: 'Movies, TV & Animation' }],
  4: [{ term: '', geo: '', category: 5, target: 'youtube', label: 'AI Tools, Models & Robotics' }],
};

export function isMarketAwake(tzOffsetMin, nowDate = new Date()) {
  const utcMin = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();
  const localHour = Math.floor((((utcMin + tzOffsetMin) % 1440) + 1440) % 1440 / 60);
  // Active strictly during local 09:00-01:00 (hours 9..23 and 0)
  return localHour >= 9 || localHour === 0;
}

export function getPartitionRegions(partitionId = 1, totalPartitions = 4) {
  const pid = Math.max(1, Number(partitionId) || 1);
  const tot = Math.max(1, Number(totalPartitions) || 4);
  return TRENDING_REGIONS.filter((_, idx) => (idx % tot) + 1 === pid);
}

export const TIER1_STATE_CHANGE_TRIGGERS = {
  1: [{ term: 'season', geo: '', category: 0, target: 'entertainment', label: 'TV Series & Global Dramas' }],
  2: [{ term: 'ott release date', geo: 'IN', category: 0, target: 'entertainment', label: 'Streaming & OTT Guides' }],
  3: [{ term: 'kdrama', geo: '', category: 0, target: 'entertainment', label: 'TV Series & Global Dramas' }],
  4: [{ term: 'ost', geo: '', category: 0, target: 'entertainment', label: 'Official Trailers & Cinema' }],
};

export const EXPLORE_1H_PROBES = HORIZON_1_BATCHES[0].terms.map((t) => ({ term: t, geo: '', category: 0, label: 'Entertainment' }));
export const EXPLORE_1H_TERMS = EXPLORE_1H_PROBES.map((p) => p.term);

export const OTT_NETWORKS = [
  'Netflix', 'Amazon', 'Prime Video', 'Amazon Prime Video', 'Disney+', 'Apple TV+',
  'Hulu', 'Max', 'HBO Max', 'JioHotstar', 'Disney+ Hotstar', 'ZEE5', 'SonyLIV',
  'Peacock', 'Paramount+', 'Crunchyroll', 'Viki',
];

export const NOISE_BLOCKLIST =
  /\b(used utility trailer|enclosed trailer|gooseneck|trailer for sale|bring a trailer|post office|internet archive|ssc cpo|n level results|ios 27|ullu|olxo|vulkan vegas|movieswood|isaimini|nkiri|kiss asian|anime dekho|idlix|lk2|streamex|apk|login|sign in|how to cancel|snap recap|dool spoilers|eastenders|mtg|bold video|xbox series|steel series|casino|cruks|inloggen|accedi|plans|customer service|stock price|ic3 review|porn|xxx|nsfw|onlyfans|torrent|magnet|camrip|hdrip|dvdrip|123movies|fmovies|filmyzilla|vegamovies|hdhub4u|mp4moviez|tamil\s*rockers|movie\s*rulz|bolly4u|ibomma|soap2day|katmoviehd|tamilyogi|free movie|full movie|full movie free|watch free online|movie download|apk mod|mod apk|sambad|dear lottery|kerala lottery|thai lottery|tvcm|ground stop|power outage|superannuation|lunch box|drop box|near me|codes?|pixels|reborn|vanguards|expeditions|crusaders|ver anime online|hindi dubbed|kendra lust|sibel kekilli)\b/i;

export const LIVE_SPORTS_EXCLUSION =
  /\b(ipl auction|ind vs sl|cruz azul|calcio|serie a tabelle|monday night football|wallabies|premier league|champions league|la liga|bundesliga|nba|nfl|ufc|f1 race|cricket match|live score)\b/i;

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
