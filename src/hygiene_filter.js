const DEFAULT_BLOCKLIST = [
  'porn', 'xxx', 'nsfw', 'hentai', 'onlyfans', 'leaked', 'nude',
  'crack', 'keygen', 'torrent', 'pirate', 'free download', 'apk mod',
  'casino', 'betting', 'satta', 'matka', 'lottery', 'gambling',
  'telegram link', 'desi mms', 'gore', 'suicide',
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
    for (const bad of combined) {
      if (norm.includes(bad)) return false;
    }
    return true;
  };
}
