import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { loadConfig } from './config.js';
import { createHygieneFilter } from './hygiene_filter.js';
import { resolveTopicMid, stripXssi } from './entity_map.js';
import { collectTrendingNow4h } from './collectors/trendingNow4h.js';
import { collectExplore1h } from './collectors/explore1h.js';
import { collectTrendsRss } from './collectors/trendsRss.js';
import { probeGoogleAiOverviews } from './collectors/googleAiOverview.js';
import { resolveEntity } from './classifier/resolveEntity.js';
import { flushCache } from './classifier/cache.js';
import { rankAndGroupEntities } from './scoring/ranker.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min = 1400, max = 2400) => sleep(min + Math.floor(Math.random() * (max - min)));

function scrubSecrets(text, cfg) {
  let out = String(text || '');
  if (cfg.endpoint) out = out.split(cfg.endpoint).join('[REDACTED_ENDPOINT]');
  if (cfg.secret) out = out.split(cfg.secret).join('[REDACTED_KEY]');
  return out;
}

async function fetchRemoteConfig(cfg) {
  try {
    const url = `${cfg.endpoint}trends-config?shard=${cfg.partitionId}`;
    const res = await fetch(url, {
      headers: { 'X-Telemetry-Key': cfg.secret, 'Accept': 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function buildSeedQueue(remoteCfg, cfg) {
  const seeds = [];
  const seen = new Set();

  if (remoteCfg && Array.isArray(remoteCfg.niches)) {
    for (const n of remoteCfg.niches) {
      const nicheSlug = String(n.name || n.id || 'general')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      // 1. Niche itself as a Topic
      if (n.name && !seen.has(`topic|${n.name.toLowerCase()}`)) {
        seen.add(`topic|${n.name.toLowerCase()}`);
        seeds.push({
          query: n.name,
          type: 'topic',
          preferred_type: '',
          niche_slug: nicheSlug,
          pipeline: 'youtube_discovery',
        });
      }
      // 2. Top keywords for this niche
      for (const kw of (n.keywords || []).slice(0, 3)) {
        const clean = String(kw || '').trim();
        if (clean && !seen.has(`query|${clean.toLowerCase()}`)) {
          seen.add(`query|${clean.toLowerCase()}`);
          seeds.push({
            query: clean,
            type: 'query',
            niche_slug: nicheSlug,
            pipeline: 'youtube_discovery',
          });
        }
      }
    }
  }

  // Entertainment Radar seeds (distributed across partitions)
  const entSeeds = (remoteCfg && Array.isArray(remoteCfg.entertainment_seeds) && remoteCfg.entertainment_seeds.length)
    ? remoteCfg.entertainment_seeds
    : cfg.fallbackSeeds;

  entSeeds.forEach((s, idx) => {
    if ((idx % cfg.totalPartitions) + 1 === cfg.partitionId || seeds.length < 4) {
      const key = `${s.type || 'query'}|${String(s.query || '').toLowerCase()}`;
      if (s.query && !seen.has(key)) {
        seen.add(key);
        seeds.push({
          query: s.query,
          type: s.type === 'topic' ? 'topic' : 'query',
          preferred_type: s.preferred_type || '',
          niche_slug: s.niche_slug || 'movies',
          pipeline: s.pipeline || 'entertainment_radar',
        });
      }
    }
  });

  if (seeds.length === 0) {
    return cfg.fallbackSeeds.slice(0, cfg.maxSeedsPerRun);
  }
  return seeds.slice(0, cfg.maxSeedsPerRun);
}

async function queryExploreWidgets(page, keywordOrMid, geoParam, timeWindow, gpropParam) {
  return page.evaluate(async ({ q, geo, time, gprop }) => {
    const reqPayload = {
      comparisonItem: [{ keyword: q, geo, time }],
      category: 0,
      property: gprop,
    };
    const exploreUrl = `/trends/api/explore?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqPayload))}`;
    const r = await fetch(exploreUrl, { credentials: 'include' });
    return { status: r.status, text: await r.text() };
  }, { q: keywordOrMid, geo: geoParam, time: timeWindow, gprop: gpropParam });
}

async function fetchWidgetData(page, widget) {
  const endpoint = widget.id === 'TIMESERIES'
    ? '/trends/api/widgetdata/multiline'
    : '/trends/api/widgetdata/relatedsearches';

  return page.evaluate(async ({ ep, reqObj, token }) => {
    const url = `${ep}?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqObj))}&token=${encodeURIComponent(token)}`;
    const r = await fetch(url, { credentials: 'include' });
    return { status: r.status, text: await r.text() };
  }, { ep: endpoint, reqObj: widget.request, token: widget.token });
}

function parseMomentumFromTimeline(timelineJson) {
  const pts = timelineJson?.default?.timelineData;
  if (!Array.isArray(pts) || pts.length === 0) return 0;
  const vals = pts.map((p) => Number(p.value?.[0] ?? 0));
  const latest = vals[vals.length - 1] || 0;
  const recentAvg = vals.slice(-4).reduce((a, b) => a + b, 0) / Math.min(4, vals.length);
  return Math.max(0, Math.min(100, Math.round((latest * 0.6) + (recentAvg * 0.4))));
}

function parseGrowth(formattedValue, numericValue) {
  const fv = String(formattedValue || '').toLowerCase();
  if (fv.includes('breakout')) {
    return { is_breakout: true, growth_pct: 9999 };
  }
  const num = parseInt(String(numericValue || fv).replace(/[^0-9]/g, ''), 10) || 0;
  return { is_breakout: false, growth_pct: num };
}

async function main() {
  const startedAt = Date.now();
  const SOFT_DEADLINE_MS = Number(process.env.SOFT_DEADLINE_MS || 270000); // GH-5: 4.5 min soft deadline so POST /trends-ingest always runs
  const pastDeadline = () => (Date.now() - startedAt) >= SOFT_DEADLINE_MS;
  const cfg = loadConfig();

  const telemetry = {
    partition_id: cfg.partitionId,
    runner_key: cfg.runnerKey,
    gprop: cfg.gprops.join(','),
    time_window: cfg.timeWindow,
    geos: cfg.geos.join(','),
    seeds_loaded: 0,
    topics_resolved: 0,
    explore_ok: 0,
    explore_429: 0,
    explore_empty: 0,
    bot_gate_hits: 0,
    status: 'ok',
    error_message: '',
    duration_ms: 0,
  };

  const debugLog = { events: [], sampleErrors: [] };
  const signals = [];
  const remoteCfg = await fetchRemoteConfig(cfg);
  const isClean = createHygieneFilter(remoteCfg?.hygiene_blocklist || []);
  const seeds = buildSeedQueue(remoteCfg, cfg);
  telemetry.seeds_loaded = seeds.length;

  let browser;
  let abortedForRateLimit = false;
  try {
    const launchOpts = {
      headless: true,
      args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
    };
    if (cfg.chromePath && fs.existsSync(cfg.chromePath)) {
      launchOpts.executablePath = cfg.chromePath;
    }
    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      locale: 'en-US',
    });
    if (Array.isArray(remoteCfg?.session_cookies) && remoteCfg.session_cookies.length > 0) {
      const mapSS = (s) => {
        const v = String(s || '').toLowerCase();
        if (v === 'no_restriction' || v === 'none') return 'None';
        if (v === 'strict') return 'Strict';
        return 'Lax';
      };
      const pwCookies = remoteCfg.session_cookies
        .filter((c) => c && c.name && c.value)
        .map((c) => ({
          name: c.name,
          value: c.value,
          domain: c.domain || '.google.com',
          path: c.path || '/',
          secure: Boolean(c.secure || String(c.name).startsWith('__Secure-') || String(c.name).startsWith('__Host-')),
          httpOnly: Boolean(c.httpOnly),
          sameSite: mapSS(c.sameSite),
          ...(c.expirationDate ? { expires: Number(c.expirationDate) } : {}),
        }));
      await context.addCookies(pwCookies).catch(() => {});
    }
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    await page.goto('https://trends.google.com/trends/?hl=en-US', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await sleep(1500);

    const pageTitle = await page.title();
    let raw1h = [];
    if (/sorry|captcha|unusual traffic/i.test(pageTitle)) {
      telemetry.bot_gate_hits++;
      telemetry.status = 'partial';
      telemetry.error_message = 'Bot gate detected on initial load; backed off.';
      debugLog.events.push({ type: 'bot_gate', title: pageTitle });
    } else {
      // FIX-2: Use ONLY the true 5-term Classic batched 4-Horizon collector (<= 15 terms/IP).
      // Legacy sequential per-seed loop (12 seeds x 3 geos x 2 gprops) retired to eliminate 429s & 6-min runs.
      raw1h = await collectExplore1h(page, cfg, telemetry, remoteCfg);
    }

    // Entertainment Discovery Pass (4h 3-region partition + pre-collected 1h regional/global probes)
    {
      if (raw1h.length === 0 && process.argv.includes('--csv-dir')) {
        raw1h = await collectExplore1h(page, cfg, telemetry, remoteCfg);
      }
      const raw4hAll = await collectTrendingNow4h(page, cfg, telemetry, remoteCfg);
      const rawRssAll = await collectTrendsRss(cfg, telemetry);
      const raw4hEnt = [];
      for (const rs of [...raw4hAll, ...rawRssAll]) {
        if (!isClean(rs.rawQuery)) continue;
        if (rs.target === 'youtube') {
          const rsSlug = String(rs.nicheSlug || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
          // BUG-12: Filter out catch-all 'general' noise from Trends RSS / Trending Now
          if (rsSlug === 'general') continue;
          signals.push({
            pipeline: 'youtube_discovery',
            entity_kind: rs.entityKind || 'query',
            topic_mid: rs.topicMid || '',
            entity_type: rs.entityType || `trending_cat_${rs.categoryId || 0}`,
            term: rs.rawQuery,
            niche_slug: rsSlug,
            gprop: rs.gprop || 'web',
            geo: rs.geo || 'US',
            time_window: rs.timeWindow || 'now 4-H',
            momentum_score: Math.min(100, rs.spikePct >= 500 ? 88 : (rs.spikePct >= 200 ? 74 : 58)),
            growth_pct: rs.spikePct || 0,
            is_breakout: rs.spikePct >= 500,
            related: (rs.breakdownTerms || []).slice(0, 6).map((t) => ({ term: t, growth_pct: 100, is_breakout: false })),
          });
        } else {
          raw4hEnt.push(rs);
        }
      }
      const rawEnt = [...raw1h, ...raw4hEnt];
      const resolved = [];
      const toResolve = [];
      for (const rs of rawEnt) {
        if (!isClean(rs.rawQuery)) continue;
        if (rs.target === 'youtube') {
          const nicheSlug = String(rs.catLabel || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
          if (nicheSlug === 'general') continue;
          signals.push({
            pipeline: 'youtube_discovery',
            entity_kind: rs.entityKind || 'query',
            topic_mid: rs.topicMid || '',
            entity_type: rs.entityType || rs.lane || 'explore_probe',
            term: rs.rawQuery,
            niche_slug: nicheSlug,
            gprop: rs.gprop || 'web',
            geo: rs.geo || 'WW',
            time_window: rs.timeWindow || 'now 1-H',
            momentum_score: Math.min(100, rs.spikePct >= 500 ? 90 : (rs.spikePct >= 200 ? 75 : 58)),
            growth_pct: rs.spikePct || 0,
            is_breakout: rs.spikePct >= 500,
            related: (rs.breakdownTerms || []).slice(0, 6).map((t) => ({ term: t, growth_pct: 100, is_breakout: false })),
          });
          continue;
        }
        toResolve.push(rs);
      }

      // GH-5: Parallelize resolveEntity() with concurrency 4 and respect soft runtime deadline
      const RESOLVE_CONCURRENCY = 4;
      let cursor = 0;
      async function resolveWorker() {
        while (cursor < toResolve.length && !pastDeadline()) {
          const rs = toResolve[cursor++];
          const entity = await resolveEntity(rs);
          if (entity.status === 'MATCH') {
            resolved.push({ signal: rs, entity });
          } else if (!['blocklist', 'generic_term', 'too_short', 'person', 'awards', 'video_game', 'stale_catalog_mismatch'].includes(entity.rejectReason || '')) {
            const fallbackSlug = String(rs.catLabel || 'movies-tv-animation').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'movies-tv-animation';
            signals.push({
              pipeline: 'entertainment_radar',
              entity_kind: rs.entityKind || 'query',
              topic_mid: rs.topicMid || '',
              entity_type: rs.entityType || rs.lane || rs.source || 'explore_1h',
              term: rs.rawQuery,
              niche_slug: fallbackSlug,
              gprop: rs.gprop || 'web',
              geo: rs.geo || 'WW',
              time_window: rs.timeWindow || (rs.source === 'explore_1h' ? 'now 1-H' : 'now 4-H'),
              momentum_score: Math.min(92, (rs.spikePct || 0) >= 500 ? 80 : 55),
              growth_pct: rs.spikePct || 0,
              is_breakout: (rs.spikePct || 0) >= 500,
              entertainment_format: '',
              poster_url: '',
              summary: '',
              breakdown: (rs.breakdownTerms || []).slice(0, 8),
              has_rich_meta: 0,
            });
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, toResolve.length) }, () => resolveWorker()));
      const grouped = rankAndGroupEntities(resolved);
      for (const g of grouped) {
        signals.push(g);
      }
      if (!abortedForRateLimit && !pastDeadline() && signals.length > 0) {
        const aioStats = await probeGoogleAiOverviews(page, signals, {
          maxProbes: 3,
          accountId: telemetry.cookie_account_id || '',
        });
        telemetry.ai_overviews_probed = aioStats.probed;
        telemetry.ai_overviews_ok = aioStats.ok;
        telemetry.ai_overviews_ai_mode_ok = aioStats.ai_mode_ok || 0;
        telemetry.ai_overviews_forums_ok = aioStats.forums_ok || 0;
        telemetry.ai_overviews_captcha = Boolean(aioStats.captcha);
      }
      flushCache();
    }
  } catch (err) {
    telemetry.status = 'error';
    telemetry.error_message = scrubSecrets(err?.message || String(err), cfg);
    debugLog.sampleErrors.push({ fatal: telemetry.error_message });
  } finally {
    if (browser) await browser.close();
  }

  telemetry.duration_ms = Date.now() - startedAt;

  // POST to WordPress /trends-ingest
  let ingestStatus = 0;
  try {
    const res = await fetch(`${cfg.endpoint}trends-ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telemetry-Key': cfg.secret,
      },
      body: JSON.stringify({
        shard_id: cfg.partitionId,
        runner_key: cfg.runnerKey,
        telemetry,
        signals,
      }),
    });
    ingestStatus = res.status;
    if (!res.ok) {
      const txt = await res.text();
      debugLog.sampleErrors.push({ ingestStatus, body: scrubSecrets(txt.slice(0, 300), cfg) });
    }
  } catch (err) {
    debugLog.sampleErrors.push({ ingestErr: scrubSecrets(err?.message || String(err), cfg) });
  }

  const summary = {
    partition: cfg.partitionId,
    timeWindow: cfg.timeWindow,
    geos: cfg.geos,
    gprops: cfg.gprops,
    ...telemetry,
    signals_collected: signals.length,
    ingest_http_status: ingestStatus,
  };
  console.log('[Telemetry Summary]', JSON.stringify(summary));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      `### Telemetry Run Summary (Partition ${cfg.partitionId})`,
      `- **Status**: \`${telemetry.status}\` | **Ingest HTTP**: \`${ingestStatus}\` | **Duration**: \`${telemetry.duration_ms}ms\``,
      `- **Seeds**: ${telemetry.seeds_loaded} | **Topics Resolved**: ${telemetry.topics_resolved}`,
      `- **Explore**: OK=${telemetry.explore_ok}, 429=${telemetry.explore_429}, Empty=${telemetry.explore_empty}`,
      `- **Signals Posted**: ${signals.length}`,
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  }

  if (cfg.debugMode || telemetry.status !== 'ok' || ingestStatus >= 400) {
    const dir = path.resolve('debug_artifacts');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'debug_report.json'),
      scrubSecrets(JSON.stringify({ summary, debugLog }, null, 2), cfg)
    );
  }
}

main();
