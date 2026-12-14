const DEFAULT_BLOCKLIST = [
  'porn', 'xxx', 'nsfw', 'hentai', 'onlyfans', 'leaked', 'nude', 'sex tape',
  'crack', 'keygen', 'nulled', 'torrent', 'magnet', 'pirate', 'camrip', 'hdrip', 'dvdrip',
  'free download', 'movie download', 'mp4 download', 'apk mod', 'mod apk',
  '123movies', 'fmovies', 'filmyzilla', 'vegamovies', 'hdhub4u', 'mp4moviez',
  'tamilrockers', 'tamil rockers', 'movierulz', 'movie rulz', 'bolly4u', 'ibomma',
  'soap2day', 'katmoviehd', 'isaimini', 'tamilyogi', 'pagalworld',
  'full movie', 'free movie', 'watch free online', 'hindi dubbed movie', 'full episode',
  'casino', 'betting', 'satta', 'matka', 'lottery', 'gambling', 'dream11', 'rummy',
  'telegram link', 'desi mms', 'gore', 'suicide', 'dosage', 'prescription', 'lawsuit',
  'ground stop', 'power outage', 'superannuation', 'lunch box', 'drop box', 'near me',
  'wikimedia_pageviews',
];

export function createHygieneFilter(remoteBlocklist = []) {
  const combined = new Set(
    [...DEFAULT_BLOCKLIST, ...(Array.isArray(remoteBlocklist) ? remoteBlocklist : [])]
      .map((t) => String(t || '').trim().toLowerCase())
      .filter((t) => t.length >= 2)
  );

  return function isCleanTerm(term) {
    if (!term || typeof term !== 'string') return false;
    const norm = term.trim().toLowerCase();
    if (norm.length < 2 || norm.length > 180) return false;
    // Block raw Google KG MIDs (/m/..., /g/..., g-11...)
    if (/^\/?[mg][/_-][a-z0-9_]{3,}$/i.test(norm)) return false;
    for (const bad of combined) {
      if (norm.includes(bad)) return false;
    }
    return true;
  };
}
