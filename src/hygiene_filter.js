const DEFAULT_BLOCKLIST = [
  'porn', 'xxx', 'nsfw', 'hentai', 'onlyfans', 'leaked', 'nude', 'sex tape',
  'kendra lust', 'sibel kekilli',
  'crack', 'keygen', 'nulled', 'torrent', 'magnet', 'pirate', 'camrip', 'hdrip', 'dvdrip',
  'free download', 'movie download', 'mp4 download', 'apk mod', 'mod apk', 'apk',
  '123movies', 'fmovies', 'filmyzilla', 'vegamovies', 'hdhub4u', 'mp4moviez',
  'tamilrockers', 'tamil rockers', 'movierulz', 'movie rulz', 'bolly4u', 'ibomma',
  'soap2day', 'katmoviehd', 'isaimini', 'tamilyogi', 'pagalworld',
  'movieswood', 'nkiri', 'kiss asian', 'anime dekho', 'idlix', 'lk2', 'streamex',
  'ullu', 'olxo', 'vulkan vegas',
  'full movie', 'free movie', 'full movie free', 'watch free online', 'hindi dubbed',
  'ver anime online', 'full episode',
  'used utility trailer', 'enclosed trailer', 'gooseneck', 'trailer for sale', 'bring a trailer',
  'post office', 'internet archive', 'ssc cpo', 'n level results', 'ios 27',
  'login', 'sign in', 'how to cancel',
  'snap recap', 'dool spoilers', 'eastenders', 'mtg', 'bold video', '爆破',
  'casino', 'betting', 'satta', 'matka', 'lottery', 'gambling', 'dream11', 'rummy',
  'telegram link', 'desi mms', 'gore', 'suicide', 'dosage', 'prescription', 'lawsuit',
  'ground stop', 'power outage', 'superannuation', 'lunch box', 'drop box', 'near me',
  'wikimedia_pageviews',
];

const SPAM_REGEX = /\b(codes?|pixels|reborn|vanguards|expeditions|crusaders|ver anime online|full movie free|hindi dubbed|kendra lust|sibel kekilli)\b/i;
const LIVE_SPORTS_REGEX = /\b(ipl auction|ind vs sl|cruz azul|calcio|serie a tabelle|monday night football|wallabies|premier league|champions league|la liga|bundesliga|nba standings|nfl score)\b/i;

export function createHygieneFilter(remoteBlocklist = []) {
  const combined = new Set(
    [...DEFAULT_BLOCKLIST, ...(Array.isArray(remoteBlocklist) ? remoteBlocklist : [])]
      .map((t) => String(t || '').trim().toLowerCase())
      .filter((t) => t.length >= 2)
  );

  return function isCleanTerm(term, target = '') {
    if (!term || typeof term !== 'string') return false;
    const norm = term.trim().toLowerCase();
    if (norm.length < 2 || norm.length > 180) return false;
    // Block raw Google KG MIDs (/m/..., /g/..., g-11...)
    if (/^\/?[mg][/_-][a-z0-9_]{3,}$/i.test(norm)) return false;
    if (SPAM_REGEX.test(norm)) return false;
    if (target === 'entertainment' && LIVE_SPORTS_REGEX.test(norm)) return false;
    for (const bad of combined) {
      if (norm.includes(bad)) return false;
    }
    return true;
  };
}
