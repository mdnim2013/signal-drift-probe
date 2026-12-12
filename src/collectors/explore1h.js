import fs from 'fs';
import path from 'path';
import {
  EXPLORE_1H_PROBES,
  EXPLORE_GLOBAL_CATEGORY_POOLS,
  TIER1_STATE_CHANGE_TRIGGERS,
  YOUTUBE_1H_SAFE_MIDS,
} from '../classifier/sources.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stripXssi(text) {
  return JSON.parse(String(text || '').replace(/^\)\]\}',?\n?/, ''));
}

export async function collectExplore1h(page, cfg, telemetry, remoteCfg = null) {
  const rawSignals = [];

  // Optional local --csv-dir ingestion mode
  const csvIdx = process.argv.indexOf('--csv-dir');
  if (csvIdx !== -1 && process.argv[csvIdx + 1]) {
    const dir = path.resolve(process.argv[csvIdx + 1]);
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.csv'))) {
        const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
        for (const line of lines) {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          if (cols.length >= 2 && cols[0] && !/^(TOP|RISING|Category|Query)/i.test(cols[0])) {
            const pct = /breakout/i.test(cols[1]) ? 1000 : (parseInt(cols[1].replace(/[^\d]/g, ''), 10) || 100);
            rawSignals.push({
              source: 'explore_1h',
              geo: 'WW-1H',
              rawQuery: cols[0],
              breakdownTerms: [],
              spikeLabel: cols[1],
              spikePct: pct,
              startedAgoMinutes: 60,
              sourceTerm: f,
              fetchedAt: new Date().toISOString(),
            });
          }
        }
      }
      return rawSignals;
    }
  }

  // Dual-lane global rotation per shard:
  //   Probe A (Lane 1 - Flash 1h): Real-time 1-hour MID/keyword spike capture (Web + YouTube Search)
  //   Probe B (Lane 2/3 - 7d Momentum / 3m Macro): All 12 global verticals & 16 regional markets
  const hourBucket = Math.floor(Date.now() / (3600 * 1000));
  const pid = Math.max(1, Math.min(4, Number(cfg.partitionId) || 1));

  const fallback1hPools = {
    1: [
      { term: '/m/03hdbf', geo: '', category: 0, target: 'entertainment', label: 'Official Trailers & Cinema' },
      { term: '/m/017rf_', geo: '', category: 0, target: 'entertainment', label: 'Streaming & OTT Guides' },
      { term: '/m/01chg', geo: 'IN', category: 0, target: 'entertainment', label: 'Bollywood, Trailers & Serials' },
      { term: 'where to watch', geo: 'US', category: 0, target: 'entertainment', label: 'Streaming & OTT Guides' },
    ],
    2: [
      { term: '/m/09xp_', geo: '', category: 0, target: 'youtube', label: 'Cricket & Global Tournaments' },
      { term: '/m/02vx4', geo: '', category: 0, target: 'youtube', label: 'Football & World Soccer' },
      { term: '/m/01mw1', geo: '', category: 0, target: 'youtube', label: 'AAA & Open-World Games' },
      { term: '/m/02qh79', geo: '', category: 0, target: 'youtube', label: 'Esports & Competitive Shooters' },
    ],
    3: [
      { term: '/g/11khcfz0y2', geo: '', category: 0, target: 'youtube', label: 'AI Tools, Models & Robotics' },
      { term: '/g/11ts49p01g', geo: '', category: 0, target: 'youtube', label: 'AI Tools, Models & Robotics' },
      { term: '/m/0mkz', geo: '', category: 0, target: 'youtube', label: 'AI Tools, Models & Robotics' },
      { term: '/m/04058p', geo: '', category: 0, target: 'youtube', label: 'Video Podcasts & Interviews' },
    ],
    4: [
      { term: '/m/0740gt', geo: '', category: 0, target: 'entertainment', label: 'TV Series & Global Dramas' },
      { term: '/m/0jxy', geo: '', category: 0, target: 'entertainment', label: 'Anime & Manga' },
      { term: '/m/01w51m', geo: '', category: 0, target: 'entertainment', label: 'Anime & Manga' },
      { term: '/m/02cphr', geo: '', category: 0, target: 'entertainment', label: 'TV Series & Global Dramas' },
    ],
  };

  const adminProbes = Array.isArray(remoteCfg?.probe_terms_1h)
    ? remoteCfg.probe_terms_1h.filter((p) => p && p.enabled && p.term)
    : [];
  const adminEnt = adminProbes
    .filter((p) => p.target === 'entertainment' || /\b(movie|film|trailer|cinema|bollywood|hollywood|drama|anime|series|ott|watch|episode|crunchyroll)\b/i.test(`${p.term} ${p.label} ${p.cat}`))
    .map((p) => ({ term: String(p.term), geo: '', category: 0, target: 'entertainment', label: String(p.cat || p.label || 'Movies, TV & Animation') }));
  const adminYt = adminProbes
    .filter((p) => p.target === 'youtube')
    .map((p) => ({ term: String(p.term), geo: '', category: 0, target: 'youtube', label: String(p.cat || p.label || 'general') }));

  // Lane 1 (Flash 1h): Partition admin probes cleanly across shards so ALL 46+ probes cycle rapidly,
  // and on every 3rd hour inject a Tier-1 binary state-change trigger probe (legit/scam/recall/restock/layoffs/etc.)
  const useTriggerSlot = (hourBucket % 3 === 2);
  const triggerPool = TIER1_STATE_CHANGE_TRIGGERS[pid] || TIER1_STATE_CHANGE_TRIGGERS[1];
  const shardAdminPool = (pid === 1 || pid === 4) ? adminEnt : adminYt;
  const fallbackPool = fallback1hPools[pid] || EXPLORE_1H_PROBES;
  const flashSourcePool = useTriggerSlot
    ? triggerPool
    : (shardAdminPool.length > 0 ? shardAdminPool : fallbackPool);
  const flashIndex = useTriggerSlot
    ? (Math.floor(hourBucket / 3) % flashSourcePool.length)
    : ((hourBucket * 2 + (pid - 1)) % flashSourcePool.length);
  const rawFlash = flashSourcePool[flashIndex];
  const isYt1hSafe = YOUTUBE_1H_SAFE_MIDS.has(rawFlash.term);
  const flashGprop = (!useTriggerSlot && isYt1hSafe && (hourBucket % 2 === 0)) ? 'youtube' : 'web';
  const flashWindow = String(rawFlash.term || '').startsWith('/') ? 'now 1-H' : (useTriggerSlot ? 'now 1-H' : 'now 4-H');

  const probeFlash = {
    ...rawFlash,
    lane: useTriggerSlot ? 'trigger_1h' : 'flash_1h',
    timeWindow: flashWindow,
    gprop: flashGprop,
  };

  // Lane 2/3 (7-day YouTube/Web Momentum + 3-month Macro Tentpoles): All 12 global categories
  const catPool = EXPLORE_GLOBAL_CATEGORY_POOLS[pid] || EXPLORE_GLOBAL_CATEGORY_POOLS[1];
  const rawCat = catPool[hourBucket % catPool.length];
  const isMacroSlot = (hourBucket % 4 === 3);
  const probeMacro = {
    ...rawCat,
    lane: isMacroSlot ? 'macro_90d' : 'momentum_7d',
    timeWindow: isMacroSlot ? 'today 3-m' : 'now 7-d',
    gprop: (hourBucket % 2 === 0) ? 'youtube' : 'web',
  };

  const probes = [probeFlash, probeMacro];

  for (const probe of probes) {
    const term = probe.term;
    const catId = Number(probe.category ?? 0);
    const dateWin = encodeURIComponent(probe.timeWindow || (term ? 'now 1-H' : 'now 7-d'));
    const gpropParam = probe.gprop === 'youtube' ? '&gprop=youtube' : '';
    const url = `https://trends.google.com/trends/explore?cat=${catId}&date=${dateWin}${gpropParam}${probe.geo ? `&geo=${encodeURIComponent(probe.geo)}` : ''}${term ? `&q=${encodeURIComponent(term)}` : ''}&hl=en-US`;
    const captured = [];
    let got429 = false;

    const onResponse = async (res) => {
      const rUrl = res.url();
      const isRelatedSearch = rUrl.includes('/trends/api/widgetdata/relatedsearches');
      const isRelatedTopic = rUrl.includes('/trends/api/widgetdata/relatedtopics');
      if (!isRelatedSearch && !isRelatedTopic) return;
      if (res.status() === 429) {
        got429 = true;
        return;
      }
      if (res.status() !== 200) return;
      try {
        const rwJson = stripXssi(await res.text());
        const lists = rwJson?.default?.rankedList || [];
        const rising = lists[1]?.rankedKeyword || [];
        const top = lists[0]?.rankedKeyword || [];
        for (const item of [...rising.slice(0, 10), ...top.slice(0, 8)]) {
          const isTopic = Boolean(item.topic?.title);
          const qText = (item.topic?.title || item.query || '').trim();
          const topicMid = String(item.topic?.mid || '').trim();
          const topicType = String(item.topic?.type || '').trim();
          if (!qText) continue;
          const fmt = String(item.formattedValue || '');
          const spikePct = /breakout/i.test(fmt) ? 1000 : (parseInt(fmt.replace(/[^\d]/g, ''), 10) || Number(item.value || 100));
          captured.push({
            qText,
            topicMid,
            entityKind: isTopic ? 'topic' : 'query',
            topicType,
            fmt,
            spikePct,
          });
        }
      } catch {
        // Ignore parse failures on partial XHRs
      }
    };

    try {
      await sleep(2500);
      page.on('response', onResponse);
      await page.goto(url, { waitUntil: 'networkidle', timeout: 25000 }).catch(() => {});
      await sleep(1500);
      page.off('response', onResponse);

      if (got429) {
        telemetry.explore_429++;
        break;
      }

      if (captured.length === 0) {
        telemetry.explore_empty++;
        continue;
      }

      telemetry.explore_ok++;
      const seen = new Set();
      for (const c of captured) {
        const k = c.qText.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        rawSignals.push({
          source: 'explore_1h',
          lane: probe.lane || 'flash_1h',
          timeWindow: probe.timeWindow || 'now 1-H',
          gprop: probe.gprop || 'web',
          target: probe.target || 'entertainment',
          catLabel: probe.label || '',
          geo: probe.geo || 'WW',
          rawQuery: c.qText,
          topicMid: c.topicMid || '',
          entityKind: c.entityKind || 'query',
          entityType: c.topicType || '',
          breakdownTerms: [Number(probe.category) === 34 ? 'movie' : '', term || probe.label, c.topicType].filter(Boolean),
          spikeLabel: c.fmt,
          spikePct: c.spikePct,
          startedAgoMinutes: probe.timeWindow === 'now 1-H' ? 60 : (probe.timeWindow === 'now 7-d' ? 10080 : 240),
          sourceTerm: term || `cat:${probe.category}`,
          fetchedAt: new Date().toISOString(),
        });
      }
    } catch {
      page.off('response', onResponse);
      telemetry.explore_empty++;
    }
  }

  return rawSignals;
}
