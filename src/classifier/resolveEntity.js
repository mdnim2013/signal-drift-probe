import { LIVE_SPORTS_EXCLUSION, NOISE_BLOCKLIST, OTT_NETWORKS, WRAPPER_PATTERNS } from './sources.js';
import { getCachedEntity, setCachedEntity } from './cache.js';

const UA = 'TelemetryProbe/1.0 (+https://example.org)';

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['’`:!?.,()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeAndExtractHints(rawQuery, breakdownTerms = []) {
  const raw = String(rawQuery || '').trim();
  const context = `${raw} ${(breakdownTerms || []).join(' ')}`;

  if (!raw || NOISE_BLOCKLIST.test(raw) || /爆破/.test(raw) || LIVE_SPORTS_EXCLUSION.test(raw)) {
    return { rejected: true, rejectReason: 'blocklist' };
  }
  if (/^(film|films|movie|movies|cinema|bollywood|hollywood|netflix|disney|disney plus|prime video|trailer|trailers|box office|imdb|new|role|download|watch|full|hd|free|best|top|latest|upcoming|cast|story|ending|part|hindi|english|tamil|telugu|malayalam|kannada|korean|playtime|filmy|xsmb|pelicula|película|pelikula|drama|doomsday|scene|series|anime|show|episode|video|tvcm)$/i.test(raw)) {
    return { rejected: true, rejectReason: 'generic_term' };
  }

  let hintType = null;
  if (/\b(season|episode|series|show|drama|netflix series|web series)\b/i.test(context)) {
    hintType = 'tv';
  } else if (/\b(movie|film|box office)\b/i.test(context)) {
    hintType = 'movie';
  }

  const hintOtt = OTT_NETWORKS.some((n) => context.toLowerCase().includes(n.toLowerCase()));
  const yearMatch = context.match(/\b(202[0-9])\b/);
  const yearHint = yearMatch ? parseInt(yearMatch[1], 10) : null;

  let clean = raw;
  for (const pat of WRAPPER_PATTERNS) {
    clean = clean.replace(pat, ' ');
  }
  clean = clean.replace(/[-–—:|]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

  if (clean.length < 2) {
    return { rejected: true, rejectReason: 'too_short' };
  }

  return {
    rejected: false,
    cleanTitle: clean,
    hintType,
    hintOtt,
    yearHint,
    contextLower: context.toLowerCase(),
  };
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function queryTvmazeSearch(title) {
  const [list, single] = await Promise.all([
    fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title)}`),
    fetchJson(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(title)}`),
  ]);
  const shows = Array.isArray(list) ? list.map((x) => x.show).filter(Boolean) : [];
  if (single && single.id && !shows.some((s) => s.id === single.id)) {
    shows.unshift(single);
  }
  return shows;
}

function isPersonBio(desc = '', extract = '') {
  const combined = `${desc} ${extract}`;
  if (/\b(actor|actress|singer|director|producer|screenwriter|filmmaker|musician|comedian|politician|youtuber|influencer|personality|cricketer|footballer|athlete)\b/i.test(desc)) {
    return true;
  }
  if (/\b(is|was)\s+(?:an?|the)\s+[a-z\s-]{0,40}\b(actor|actress|singer|director|producer|screenwriter|filmmaker|musician|comedian|politician|youtuber|influencer|personality|cricketer|footballer|athlete)\b/i.test(combined)) {
    return true;
  }
  if (/\bborn\s+(?:\d{1,2}\s+[A-Za-z]+\s+\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{4})\b/i.test(combined)) {
    return true;
  }
  return false;
}

async function queryWikipediaFilmSearch(title) {
  const u = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(title + ' film')}&gsrlimit=5&prop=pageimages|extracts|description&pilicense=any&exintro=1&explaintext=1&pithumbsize=500&format=json`;
  const data = await fetchJson(u);
  const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
  return pages.filter((p) => {
    const desc = p.description || '';
    const src = p.thumbnail?.source || '';
    if (!src || /\.svg(?:\?|$)/i.test(src)) return false;
    if (isPersonBio(desc, p.extract || '')) return false;
    if (/\b(film festival|film series|franchise|fan film)\b/i.test(desc + ' ' + (p.extract || '').slice(0, 140)) || /\(film series\)/i.test(p.title || '')) return false;
    return /\b(film|movie)\b/i.test(desc);
  });
}

async function queryAnilistAnime(title) {
  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: 'query ($search: String) { Media(search: $search, type: ANIME, sort: POPULARITY_DESC) { id format episodes title { english romaji } description(asHtml: false) coverImage { large } startDate { year month day } } }',
        variables: { search: title },
      }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const m = j?.data?.Media || null;
    if (!m || (['MUSIC', 'SPECIAL', 'OVA', 'ONA'].includes(m.format) && (m.episodes || 0) <= 1)) return null;
    const tAll = `${m.title?.english || ''} ${m.title?.romaji || ''} ${m.description || ''}`;
    if (/\b(tvcm|commercial|advertisement)\b/i.test(tAll)) return null;
    if (m.startDate?.year && m.startDate.year < 2015 && (m.episodes || 0) < 12) return null;
    return m;
  } catch {
    return null;
  }
}

async function queryItunesMovie(title) {
  const data = await fetchJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=movie&limit=5`
  );
  return Array.isArray(data?.results) ? data.results : [];
}

async function queryWikipediaSummary(title) {
  const slug = title.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('_');
  const data = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`);
  if (data && data.title && data.type !== 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found') {
    return data;
  }
  return null;
}

async function queryWikidata(title) {
  const data = await fetchJson(
    `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=4&search=${encodeURIComponent(title)}`
  );
  return Array.isArray(data?.search) ? data.search : [];
}

async function queryWikidataEntityP31(qid) {
  if (!qid) return [];
  const data = await fetchJson(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}&props=claims&format=json`
  );
  const claims = data?.entities?.[qid]?.claims?.P31 || [];
  return claims.map((c) => c?.mainsnak?.datavalue?.value?.id).filter(Boolean);
}

function stripHtml(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreTvmazeShow(show, hints) {
  const nowYear = new Date().getFullYear();
  let score = 0;
  const yr = show.premiered ? parseInt(show.premiered.slice(0, 4), 10) : 0;
  if (yr && Math.abs(yr - nowYear) <= 2) score += 40;
  if (hints.yearHint && yr === hints.yearHint) score += 25;
  if (hints.hintType === 'tv') score += 25;
  if (normText(show.name) === normText(hints.cleanTitle)) score += 20;
  const net = (show.webChannel?.name || show.network?.name || '').toLowerCase();
  const sum = stripHtml(show.summary || '').toLowerCase();
  for (const w of hints.contextLower.split(/\s+/)) {
    if (w.length >= 4 && (net.includes(w) || sum.includes(w))) {
      score += 5;
    }
  }
  if (show.image?.original || show.image?.medium) score += 5;
  return score;
}

export async function resolveEntity(signal) {
  const rawQuery = signal.rawQuery || signal.term || '';
  const breakdownTerms = Array.isArray(signal.breakdownTerms) ? signal.breakdownTerms : [];
  const hints = normalizeAndExtractHints(rawQuery, breakdownTerms);

  if (hints.rejected) {
    return { status: 'REJECT', rejectReason: hints.rejectReason };
  }

  const cacheKey = `v9|${hints.cleanTitle}|${hints.hintType || ''}|${hints.hintOtt ? '1' : '0'}|${hints.yearHint || ''}`;
  const cached = getCachedEntity(cacheKey);
  if (cached) return cached;

  // Query 100% commercial-safe APIs: TVmaze (CC BY-SA 4.0), Wikidata (CC0), Wikipedia (CC BY-SA 4.0), AniList
  const [tvmazeShows, wiki, wdResults, itunesMovies, wikiFilms, anilistAnime] = await Promise.all([
    hints.hintType === 'movie' ? Promise.resolve([]) : queryTvmazeSearch(hints.cleanTitle),
    queryWikipediaSummary(hints.cleanTitle),
    queryWikidata(hints.cleanTitle),
    hints.hintType === 'tv' ? Promise.resolve([]) : queryItunesMovie(hints.cleanTitle),
    hints.hintType === 'tv' ? Promise.resolve([]) : queryWikipediaFilmSearch(hints.cleanTitle),
    (hints.hintType === 'movie' || hints.hintType === 'tv') ? Promise.resolve(null) : queryAnilistAnime(hints.cleanTitle),
  ]);

  const titleMatches = (name) => {
    const a = normText(name).replace(/^(the|a|an)\s+/, '');
    const b = hints.cleanTitle.replace(/^(the|a|an)\s+/, '');
    return a === b || a.includes(b) || b.includes(a);
  };
  const excludedTvTypes = ['Talk Show', 'Reality', 'Game Show', 'News', 'Documentary', 'Variety', 'Sports', 'Music'];
  const rankedShows = [...tvmazeShows]
    .filter((s) => {
      if (!titleMatches(s.name)) return false;
      if (excludedTvTypes.includes(s.type)) return false;
      if ((s.genres || []).some((g) => ['Music', 'Documentary', 'News', 'Talk Show', 'Reality'].includes(g))) return false;
      // Prevent stale pre-2016 ended cartoons/low-weight spin-offs (e.g. Spaceballs: The Animated Series 2008)
      // while preserving major modern franchises that aired into recent years (e.g. Attack on Titan ended 2023)
      const endYr = s.ended ? parseInt(s.ended.slice(0, 4), 10) : (s.premiered ? parseInt(s.premiered.slice(0, 4), 10) : 0);
      if (s.status === 'Ended' && endYr > 1900 && endYr < 2016 && (Number(s.weight || 0) < 85 || /animated series/i.test(s.name || ''))) {
        return false;
      }
      return true;
    })
    .sort((a, b) => scoreTvmazeShow(b, hints) - scoreTvmazeShow(a, hints));
  const bestShow = rankedShows[0] || null;
  const showNameMatches = Boolean(bestShow);

  const wikiDesc = `${wiki?.description || ''} ${wiki?.extract || ''}`;
  const wdTop = wdResults[0] || null;
  const wdTopDesc = String(wdTop?.description || '');

  // Check Wikidata P31 for top hit if ambiguous
  const p31List = (!showNameMatches && wdTop?.id) ? await queryWikidataEntityP31(wdTop.id) : [];

  let result = null;

  // 1. Person / Musician / Awards / Video Game / Non-video rejection (Wikidata CC0 + Wikipedia)
  const wikiDescLower = String(wiki?.description || '').toLowerCase();
  const isAwards = /\b(award|awards|ceremony|festival|honors)\b/i.test(wikiDescLower) || /\b(award|awards|ceremony)\b/i.test(wdTopDesc) || /\b(film festival|awards ceremony)\b/i.test(wikiDesc);
  const isPersonWd = p31List.includes('Q5') || /\b(actor|actress|singer|rapper|musician|record producer|songwriter|politician|footballer|cricketer|human)\b/i.test(wdTopDesc);
  const isPersonWiki = /\b(actor|actress|singer|rapper|musician|politician|footballer|cricketer|youtuber|film producer|filmmaker)\b/i.test(wikiDescLower);
  const isGameWd = p31List.includes('Q7889') || /\b(video game|action-adventure game)\b/i.test(wdTopDesc);
  const isFilmWiki = /\b(film|movie)\b/i.test(wikiDescLower) && !isPersonWiki;
  const isFilmWd = p31List.includes('Q11424') || isFilmWiki;
  const isSeriesWd = p31List.includes('Q5398426') || (/\b(television series|web series)\b/i.test(wikiDescLower) && !isPersonWiki);

  if (isAwards) {
    result = { status: 'REJECT', rejectReason: 'awards' };
  } else if ((isPersonWd || isPersonWiki) && !isFilmWiki && !isSeriesWd) {
    result = { status: 'REJECT', rejectReason: 'person' };
  } else if (isGameWd && !isFilmWd && !isSeriesWd && !showNameMatches && !itunesMovies.some((m) => titleMatches(m.trackName || ''))) {
    result = { status: 'REJECT', rejectReason: 'video_game' };
  }

  // 2. K-Drama detection (Wikipedia + TVmaze CC BY-SA 4.0)
  if (!result) {
    const isKoreanWiki = /south korean/i.test(wikiDesc) && /\b(television series|web series|drama)\b/i.test(wikiDesc) && !/\banimated\b/i.test(wiki?.description || '');
    const isKoreanTvmaze = showNameMatches && bestShow && (
      bestShow.language === 'Korean'
      || bestShow.network?.country?.code === 'KR'
      || bestShow.webChannel?.country?.code === 'KR'
    ) && !['Talk Show', 'Reality', 'Game Show'].includes(bestShow.type);

    if (isKoreanWiki || isKoreanTvmaze) {
      const net = bestShow?.webChannel?.name || bestShow?.network?.name || (hints.hintOtt ? 'Netflix' : 'Viki');
      const overview = stripHtml(bestShow?.summary || wiki?.extract || '');
      const wikiThumb = (wiki?.thumbnail?.source && !/\.svg(?:\?|$)/i.test(wiki.thumbnail.source) && !isPersonBio(wiki?.description || '', wiki?.extract || ''))
        ? wiki.thumbnail.source
        : null;
      const poster = bestShow?.image?.original || bestShow?.image?.medium || wikiThumb;
      result = {
        status: 'MATCH',
        canonicalId: bestShow ? `tvmaze:${bestShow.id}` : `wikidata:${wdTop?.id || normText(wiki.title).replace(/\s+/g, '-')}`,
        category: 'k-drama',
        title: bestShow?.name || wiki?.title || hints.cleanTitle,
        originalLanguage: 'ko',
        originCountries: ['KR'],
        releaseDate: bestShow?.premiered || (hints.yearHint ? String(hints.yearHint) : ''),
        posterUrl: poster,
        overview,
        networks: net ? [net] : [],
        hasRichMetadata: Boolean(poster && overview.length >= 60),
      };
    }
  }

  // 3. Anime detection via TVmaze (CC BY-SA 4.0) + AniList GraphQL
  if (!result && showNameMatches && bestShow) {
    const genres = Array.isArray(bestShow.genres) ? bestShow.genres : [];
    const isAnime = genres.includes('Anime')
      || (bestShow.type === 'Animation' && (bestShow.language === 'Japanese' || bestShow.network?.country?.code === 'JP'));
    if (isAnime) {
      const poster = bestShow.image?.original || bestShow.image?.medium || null;
      const overview = stripHtml(bestShow.summary || '');
      const net = bestShow.webChannel?.name || bestShow.network?.name || 'Crunchyroll';
      result = {
        status: 'MATCH',
        canonicalId: `tvmaze:${bestShow.id}`,
        category: 'anime',
        title: bestShow.name,
        originalLanguage: 'ja',
        originCountries: ['JP'],
        releaseDate: bestShow.premiered || '',
        posterUrl: poster,
        overview,
        networks: [net],
        hasRichMetadata: Boolean(poster && overview.length >= 60),
      };
    }
  }
  if (!result && anilistAnime && anilistAnime.coverImage?.large) {
    const aniTitles = [anilistAnime.title?.english, anilistAnime.title?.romaji].filter(Boolean);
    if (aniTitles.some((t) => titleMatches(t))) {
      const overview = stripHtml(anilistAnime.description || '');
      const sd = anilistAnime.startDate || {};
      const relDate = sd.year ? `${sd.year}${sd.month ? '-' + String(sd.month).padStart(2, '0') : ''}${sd.day ? '-' + String(sd.day).padStart(2, '0') : ''}` : '';
      result = {
        status: 'MATCH',
        canonicalId: `anilist:${anilistAnime.id}`,
        category: 'anime',
        title: anilistAnime.title?.english || anilistAnime.title?.romaji || hints.cleanTitle,
        originalLanguage: 'ja',
        originCountries: ['JP'],
        releaseDate: relDate,
        posterUrl: anilistAnime.coverImage.large,
        overview,
        networks: ['Crunchyroll'],
        hasRichMetadata: Boolean(anilistAnime.coverImage.large && overview.length >= 40),
      };
    }
  }

  // 4. Web Series vs TV Series via TVmaze (CC BY-SA 4.0) + Wikipedia/Wikidata fallback
  if (!result && hints.hintType !== 'movie' && (showNameMatches || isSeriesWd)) {
    if (showNameMatches && bestShow) {
      const hasWebChannel = Boolean(bestShow.webChannel?.name);
      const netName = bestShow.webChannel?.name || bestShow.network?.name || '';
      const isOtt = hasWebChannel || hints.hintOtt || OTT_NETWORKS.some((n) => netName.toLowerCase().includes(n.toLowerCase()));
      const wikiThumb = (wiki?.thumbnail?.source && !/\.svg(?:\?|$)/i.test(wiki.thumbnail.source) && !isPersonBio(wiki?.description || '', wiki?.extract || ''))
        ? wiki.thumbnail.source
        : null;
      const poster = bestShow.image?.original || bestShow.image?.medium || wikiThumb;
      const overview = stripHtml(bestShow.summary || '');
      result = {
        status: 'MATCH',
        canonicalId: `tvmaze:${bestShow.id}`,
        category: isOtt ? 'web-series' : 'tv-series',
        title: bestShow.name,
        originalLanguage: bestShow.language || 'en',
        originCountries: [bestShow.network?.country?.code || bestShow.webChannel?.country?.code || 'US'].filter(Boolean),
        releaseDate: bestShow.premiered || '',
        posterUrl: poster,
        overview,
        networks: netName ? [netName] : (hints.hintOtt ? ['Netflix'] : []),
        hasRichMetadata: Boolean(poster && overview.length >= 60),
      };
    } else if (isSeriesWd && !/\b(reality|talent|singing|competition|documentary|talk show|game show|news|music)\b/i.test(wikiDesc)) {
      const wikiThumb = (wiki?.thumbnail?.source && !/\.svg(?:\?|$)/i.test(wiki.thumbnail.source) && !isPersonBio(wiki?.description || '', wiki?.extract || ''))
        ? wiki.thumbnail.source
        : null;
      const overview = stripHtml(wiki?.extract || '');
      result = {
        status: 'MATCH',
        canonicalId: `wikidata:${wdTop?.id || normText(hints.cleanTitle).replace(/\s+/g, '-')}`,
        category: hints.hintOtt ? 'web-series' : 'tv-series',
        title: wiki?.title || wdTop?.label || hints.cleanTitle,
        originalLanguage: 'en',
        originCountries: [],
        releaseDate: hints.yearHint ? String(hints.yearHint) : '',
        posterUrl: wikiThumb,
        overview,
        networks: hints.hintOtt ? ['Netflix'] : [],
        hasRichMetadata: Boolean(wikiThumb && overview.length >= 60),
      };
    }
  }

  // 5. Movie detection via iTunes + Wikipedia Film Search + Wikidata
  if (!result) {
    const itunesMatch = itunesMovies.find((m) => titleMatches(m.trackName || '')) || null;
    const wikiFilmMatch = (wikiFilms || []).find((p) => {
      const cleanPageTitle = String(p.title || '').replace(/\s*\([^)]*\)\s*$/g, '').trim();
      return titleMatches(cleanPageTitle);
    }) || null;
    if (itunesMatch || wikiFilmMatch || (isFilmWd && !isPersonBio(wiki?.description || '', wiki?.extract || ''))) {
      const filmHit = wdResults.find((x) => !isPersonBio(x.description || '', '') && /\b(film|movie|franchise)\b/i.test(x.description || ''))
        || (isFilmWd && !isPersonBio(wdTop?.description || '', '') ? wdTop : null);
      const wikiPoster = (!isPersonBio(wiki?.description || '', wiki?.extract || '') && isFilmWiki && wiki?.thumbnail?.source)
        ? wiki.thumbnail.source
        : null;
      const poster = itunesMatch?.artworkUrl100
        ? String(itunesMatch.artworkUrl100).replace(/100x100bb/i, '600x900bb')
        : (wikiFilmMatch?.thumbnail?.source || wikiPoster);
      if ((itunesMatch || wikiFilmMatch || filmHit) && poster) {
        const cleanWikiTitle = wikiFilmMatch?.title
          ? String(wikiFilmMatch.title).replace(/\s*\([^)]*(?:film|movie)[^)]*\)\s*$/i, '').trim()
          : '';
        const overview = stripHtml(
          itunesMatch?.longDescription || itunesMatch?.shortDescription || wikiFilmMatch?.extract || wiki?.extract || filmHit?.description || ''
        );
        const relDate = itunesMatch?.releaseDate
          ? String(itunesMatch.releaseDate).slice(0, 10)
          : (hints.yearHint ? String(hints.yearHint) : '');

        // CP-1 / G6 Freshness & Fan-Film Gate: reject pre-2024 catalog/fan-film matches (e.g. 2009 Hunt for Gollum, 1987 Spaceballs)
        // when a modern 2024+ release/sequel is trending or candidate year lags explicit year hint by > 3 years.
        const extractedYrMatch = (relDate || `${wikiFilmMatch?.description || ''} ${wiki?.description || ''} ${overview.slice(0, 180)}`).match(/\b(19\d{2}|20[0-2]\d)\b/);
        const candidateYear = extractedYrMatch ? parseInt(extractedYrMatch[1], 10) : 0;
        const isFanFilm = /\bfan\s+film\b/i.test(`${wikiFilmMatch?.description || ''} ${wiki?.description || ''} ${overview.slice(0, 200)}`);
        const queryHasSequelOrModern = /\b(2|3|4|part\s*2|sequel|remake|reboot|202[4-9])\b/i.test(rawQuery);
        const queryExplicitOldYear = candidateYear > 0 && rawQuery.includes(String(candidateYear));
        const lagsYearHint = Boolean(hints.yearHint && candidateYear > 1900 && (hints.yearHint - candidateYear) > 3);
        if (isFanFilm || lagsYearHint || (candidateYear > 1900 && candidateYear < 2024 && !queryExplicitOldYear && (queryHasSequelOrModern || candidateYear < 2020))) {
          result = { status: 'REJECT', rejectReason: isFanFilm ? 'fan_film_mismatch' : 'stale_catalog_mismatch' };
        } else {
          result = {
            status: 'MATCH',
            canonicalId: itunesMatch
              ? `itunes:movie:${itunesMatch.trackId}`
              : (wikiFilmMatch ? `wiki:film:${wikiFilmMatch.pageid}` : `wikidata:${filmHit?.id || normText(hints.cleanTitle).replace(/\s+/g, '-')}`),
            category: 'movie',
            title: itunesMatch?.trackName || cleanWikiTitle || wiki?.title || filmHit?.label || hints.cleanTitle,
            originalLanguage: 'en',
            originCountries: itunesMatch?.country ? [itunesMatch.country] : [],
            releaseDate: relDate || (candidateYear ? String(candidateYear) : ''),
            posterUrl: poster,
            overview,
            networks: ['Theatrical'],
            hasRichMetadata: Boolean(poster && overview.length >= 60),
          };
        }
      }
    }
  }

  if (!result) {
    result = { status: 'REJECT', rejectReason: 'no_video_match' };
  }

  setCachedEntity(cacheKey, result);
  return result;
}
