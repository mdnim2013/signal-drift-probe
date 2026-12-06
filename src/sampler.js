import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { loadConfig } from './config.js';
import { createHygieneFilter } from './hygiene_filter.js';
import { resolveTopicMid, stripXssi } from './entity_map.js';
import { collectTrendingNow4h } from './collectors/trendingNow4h.js';
import { collectExplore1h } from './collectors/explore1h.js';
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

  // 1. Entertainment Radar seeds first (Job A: Top 10 Movies, K-Drama, Anime, Documentaries)
  const entSeeds = (remoteCfg && Array.isArray(remoteCfg.entertainment_seeds) && remoteCfg.entertainment_seeds.length)
    ? remoteCfg.entertainment_seeds
    : cfg.fallbackSeeds;

  entSeeds.forEach((s, idx) => {
    if ((idx % cfg.totalPartitions) + 1 === cfg.partitionId || seeds.length < 3) {
      const key = `${s.type || 'query'}|${String(s.mid || s.query || '').toLowerCase()}`;
      if ((s.query || s.mid) && !seen.has(key)) {
        seen.add(key);
        seeds.push({
          query: s.mid || s.query,
          displayName: s.query || s.mid,
          type: s.type === 'topic' ? 'topic' : 'query',
          preferred_type: s.preferred_type || '',
          niche_slug: s.niche_slug || 'movies',
          pipeline: s.pipeline || 'entertainment_radar',
        });
      }
    }
  });

  // 2. Partitioned MECE Niches (Job B: Global + Regional discovery using verified trends_mid)
  if (remoteCfg && Array.isArray(remoteCfg.niches)) {
    remoteCfg.niches.forEach((n, idx) => {
      if ((idx % cfg.totalPartitions) + 1 !== cfg.partitionId) return;
      const nicheSlug = String(n.id || n.name || 'general')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const seedTarget = n.trends_mid || n.name;
      if (seedTarget && !seen.has(`topic|${seedTarget.toLowerCase()}`)) {
        seen.add(`topic|${seedTarget.toLowerCase()}`);
        seeds.push({
          query: seedTarget,
          displayName: n.name || seedTarget,
          type: 'topic',
          preferred_type: '',
          niche_slug: nicheSlug,
          pipeline: 'youtube_discovery',
          geo: (n.region === 'regional' && n.region_code) ? n.region_code : 'GLOBAL',
        });
      }
      for (const kw of (n.keywords || []).slice(0, 2)) {
        const clean = String(kw || '').trim();
        if (clean && !seen.has(`query|${clean.toLowerCase()}`)) {
          seen.add(`query|${clean.toLowerCase()}`);
          seeds.push({
            query: clean,
            displayName: clean,
            type: 'query',
            niche_slug: nicheSlug,
            pipeline: 'youtube_discovery',
            geo: (n.region === 'regional' && n.region_code) ? n.region_code : 'GLOBAL',
          });
        }
      }
    });
  }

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
  telemetry.cookie_account_id = remoteCfg?.cookie_account_id || '';
  const isClean = createHygieneFilter(remoteCfg?.hygiene_blocklist || []);
  const seeds = buildSeedQueue(remoteCfg, cfg);
  telemetry.seeds_loaded = seeds.length;

  let browser;
  try {
    const launchOpts = { headless: true };
    if (cfg.chromePath && fs.existsSync(cfg.chromePath)) {
      launchOpts.executablePath = cfg.chromePath;
    }
    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      locale: 'en-US',
    });
    if (Array.isArray(remoteCfg?.session_cookies) && remoteCfg.session_cookies.length > 0) {
      const sanitizedCookies = remoteCfg.session_cookies.map((c) => {
        let ss = c.sameSite || 'Lax';
        if (typeof ss === 'string') {
          const low = ss.toLowerCase();
          ss = low === 'no_restriction' || low === 'none' ? 'None' : (low === 'strict' ? 'Strict' : 'Lax');
        }
        return {
          name: c.name,
          value: c.value,
          domain: c.domain || '.google.com',
          path: c.path || '/',
          secure: Boolean(c.secure),
          httpOnly: Boolean(c.httpOnly),
          sameSite: ss,
        };
      });
      await context.addCookies(sanitizedCookies).catch(() => {});
      console.log(`[Sampler] Loaded ${sanitizedCookies.length} rotated Google session cookies (account=${remoteCfg.cookie_account_id || 'default'})`);
    }
    const page = await context.newPage();

    await page.goto('https://trends.google.com/explore?q=podcast&date=now%201-H&hl=en-US', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await sleep(1500);

    let abortedForRateLimit = false;
    let consecutive429 = 0;
    const pageTitle = await page.title();
    if (/sorry|captcha|unusual traffic/i.test(pageTitle)) {
      abortedForRateLimit = true;
      telemetry.bot_gate_hits++;
      telemetry.status = 'partial';
      telemetry.error_message = 'Bot gate detected on initial load; backed off.';
      debugLog.events.push({ type: 'bot_gate', title: pageTitle });
    } else {

      for (const seed of seeds) {
        if (abortedForRateLimit) break;

        let targetQuery = seed.query;
        let entityKind = seed.type === 'topic' ? 'topic' : 'query';
        let topicMid = '';
        let entityType = '';
        let displayTerm = seed.query;

        if (entityKind === 'topic') {
          const resolved = await resolveTopicMid(page, seed.query, seed.preferred_type);
          if (resolved?.rateLimited) {
            telemetry.explore_429++;
            abortedForRateLimit = true;
            break;
          }
          if (resolved?.mid) {
            targetQuery = resolved.mid;
            topicMid = resolved.mid;
            entityType = resolved.entityType || 'Topic';
            displayTerm = resolved.title || seed.query;
            telemetry.topics_resolved++;
          } else {
            entityKind = 'query';
          }
          await jitter(800, 1400);
        }

        for (const geo of cfg.geos) {
          if (abortedForRateLimit) break;
          const geoParam = geo === 'GLOBAL' ? '' : geo;

          for (const gprop of cfg.gprops) {
            if (abortedForRateLimit) break;
            const gpropParam = gprop === 'youtube' ? 'youtube' : '';

            await jitter();
            const expRes = await queryExploreWidgets(page, targetQuery, geoParam, cfg.timeWindow, gpropParam);

            if (expRes.status === 429) {
              telemetry.explore_429++;
              consecutive429++;
              await sleep(12000 + Math.floor(Math.random() * 6000));
              if (consecutive429 >= 3) {
                telemetry.status = 'partial';
                telemetry.error_message = 'Rate limit 429 circuit breaker tripped; backed off cleanly.';
                abortedForRateLimit = true;
                break;
              }
              continue;
            }
            consecutive429 = 0;
            if (expRes.status !== 200) {
              telemetry.explore_empty++;
              debugLog.sampleErrors.push({ seed: seed.query, geo, gprop, status: expRes.status });
              continue;
            }

            const expJson = stripXssi(expRes.text);
            const widgets = expJson?.widgets;
            if (!Array.isArray(widgets) || widgets.length === 0) {
              telemetry.explore_empty++;
              continue;
            }
            telemetry.explore_ok++;

            let seedMomentum = 50;
            const tsWidget = widgets.find((w) => w.id === 'TIMESERIES');
            if (tsWidget) {
              const tsRes = await fetchWidgetData(page, tsWidget);
              if (tsRes.status === 200) {
                const tsJson = stripXssi(tsRes.text);
                seedMomentum = parseMomentumFromTimeline(tsJson) || 50;
              }
            }

            const relTopicsWidget = widgets.find((w) => w.id === 'RELATED_TOPICS');
            const relQueriesWidget = widgets.find((w) => w.id === 'RELATED_QUERIES');
            const relatedChildren = [];

            for (const rw of [relTopicsWidget, relQueriesWidget].filter(Boolean)) {
              await jitter(700, 1200);
              const rwRes = await fetchWidgetData(page, rw);
              if (rwRes.status === 429) {
                telemetry.explore_429++;
                abortedForRateLimit = true;
                break;
              }
              if (rwRes.status !== 200) continue;

              const rwJson = stripXssi(rwRes.text);
              const lists = rwJson?.default?.rankedList || [];
              // rankedList[0] = TOP, rankedList[1] = RISING
              const risingItems = lists[1]?.rankedKeyword || [];
              const topItems = lists[0]?.rankedKeyword || [];

              for (const item of risingItems.slice(0, 8)) {
                const itemTerm = item.topic ? item.topic.title : item.query;
                if (!isClean(itemTerm)) continue;

                const { is_breakout, growth_pct } = parseGrowth(item.formattedValue, item.value);
                const childKind = item.topic ? 'topic' : 'query';
                const childPipeline = (gprop === 'web' && seed.pipeline === 'youtube_discovery')
                  ? 'seo_enrichment'
                  : seed.pipeline;

                relatedChildren.push({ term: itemTerm, kind: childKind, breakout: is_breakout });

                signals.push({
                  pipeline: childPipeline,
                  entity_kind: childKind,
                  topic_mid: item.topic?.mid || '',
                  entity_type: item.topic?.type || '',
                  term: itemTerm,
                  niche_slug: seed.niche_slug,
                  gprop,
                  geo,
                  time_window: cfg.timeWindow,
                  momentum_score: is_breakout ? 95 : Math.min(90, Math.max(55, seedMomentum + 15)),
                  growth_pct,
                  is_breakout,
                  related: [],
                });
              }

              for (const item of topItems.slice(0, 4)) {
                const itemTerm = item.topic ? item.topic.title : item.query;
                if (isClean(itemTerm)) {
                  relatedChildren.push({ term: itemTerm, kind: item.topic ? 'topic' : 'query', top: true });
                }
              }
            }

            if (isClean(displayTerm)) {
              const seedPipeline = (gprop === 'web' && seed.pipeline === 'youtube_discovery')
                ? 'seo_enrichment'
                : seed.pipeline;
              signals.push({
                pipeline: seedPipeline,
                entity_kind: entityKind,
                topic_mid: topicMid,
                entity_type: entityType,
                term: displayTerm,
                niche_slug: seed.niche_slug,
                gprop,
                geo,
                time_window: cfg.timeWindow,
                momentum_score: seedMomentum,
                growth_pct: 0,
                is_breakout: false,
                related: relatedChildren.slice(0, 10),
              });
            }
          }
        }
      }
    }

    // Entertainment Discovery Pass (1h plain terms + 4h 3-region partition per shard)
    if (!abortedForRateLimit || process.argv.includes('--csv-dir')) {
      const raw1h = await collectExplore1h(page, cfg, telemetry, remoteCfg?.probe_terms_1h || []);
      const rawEnt = [...raw1h];
      const resolved = [];
      for (const rs of rawEnt) {
        if (!isClean(rs.rawQuery)) continue;
        const entity = await resolveEntity(rs);
        if (entity.status === 'MATCH') {
          resolved.push({ signal: rs, entity });
        }
      }
      const grouped = rankAndGroupEntities(resolved);
      for (const g of grouped) {
        signals.push(g);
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
