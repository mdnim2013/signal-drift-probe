import fs from 'fs';
import path from 'path';
import { EXPLORE_1H_PROBES } from '../classifier/sources.js';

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

  // Run 1 rotating Worldwide + regional probe per shard from verified_taxonomy_keywords.json
  // to cover Movies (Bollywood IN, Hollywood US/GB/CA/AU, Global WW, LatAm/EU), K-Drama, and Anime without 429s.
  const hourBucket = Math.floor(Date.now() / (3600 * 1000));
  const shardPools = {
    1: [
      { term: '', geo: 'IN', category: 34, label: 'Bollywood' },
      { term: 'bollywood trailer', geo: 'IN', category: 34, label: 'Bollywood' },
      { term: 'box office collection', geo: 'IN', category: 34, label: 'Bollywood' },
      { term: 'where to watch', geo: 'IN', category: 0, label: 'Streaming IN' },
      { term: 'kdrama', geo: 'IN', category: 0, label: 'K-Drama IN' },
    ],
    2: [
      { term: '', geo: 'US', category: 34, label: 'Hollywood' },
      { term: 'where to watch', geo: 'US', category: 0, label: 'Streaming US' },
      { term: 'new movie trailer', geo: 'US', category: 34, label: 'Hollywood' },
      { term: 'box office', geo: 'US', category: 34, label: 'Hollywood' },
      { term: '', geo: 'GB', category: 34, label: 'UK/Hollywood' },
      { term: '', geo: 'CA', category: 34, label: 'CA/Hollywood' },
      { term: '', geo: 'AU', category: 34, label: 'AU/Hollywood' },
    ],
    3: [
      { term: '', geo: '', category: 34, label: 'Worldwide' },
      { term: 'where to watch', geo: '', category: 0, label: 'Streaming WW' },
      { term: 'upcoming movies', geo: '', category: 34, label: 'Worldwide' },
      { term: 'movie trailer', geo: '', category: 34, label: 'Worldwide' },
      { term: '', geo: 'BR', category: 34, label: 'Brazil' },
      { term: '', geo: 'MX', category: 34, label: 'Mexico' },
      { term: '', geo: 'DE', category: 34, label: 'Germany' },
      { term: '', geo: 'FR', category: 34, label: 'France' },
      { term: '', geo: 'ES', category: 34, label: 'Spain' },
    ],
    4: [
      { term: 'kdrama', geo: '', category: 0, label: 'K-Drama' },
      { term: '/m/0740gt', geo: '', category: 0, label: 'K-Drama MID' },
      { term: '/m/0jxy', geo: '', category: 0, label: 'Anime' },
      { term: '/m/01w51m', geo: '', category: 0, label: 'Anime' },
      { term: 'korean drama', geo: '', category: 0, label: 'K-Drama' },
      { term: '/m/02cphr', geo: '', category: 0, label: 'TV & Web Series' },
      { term: '/g/1hhzgv2_w', geo: '', category: 0, label: 'TV & Web Series' },
      { term: '/m/0cz98_k', geo: '', category: 0, label: 'Streaming OTT' },
      { term: '/m/0735l', geo: '', category: 0, label: 'Streaming Media' },
      { term: '', geo: 'KR', category: 34, label: 'Korea Movies' },
      { term: '', geo: 'JP', category: 34, label: 'Japan Movies' },
    ],
  };
  const adminProbes = Array.isArray(remoteCfg?.probe_terms_1h)
    ? remoteCfg.probe_terms_1h.filter((p) => p && p.enabled && p.term)
    : [];
  const adminEnt = adminProbes
    .filter((p) => p.target === 'entertainment' || /\b(movie|film|trailer|cinema|bollywood|hollywood|drama|anime|series|ott|watch|episode|crunchyroll)\b/i.test(`${p.term} ${p.label} ${p.cat}`))
    .map((p) => ({ term: String(p.term), geo: '', category: 0, target: 'entertainment', label: String(p.cat || p.label || 'Entertainment') }));
  const adminYt = adminProbes
    .filter((p) => p.target === 'youtube')
    .map((p) => ({ term: String(p.term), geo: '', category: 0, target: 'youtube', label: String(p.cat || p.label || 'general') }));

  const pool = shardPools[cfg.partitionId] || EXPLORE_1H_PROBES;
  // On odd hours, if Admin has enabled custom/YouTube probes, Shard 4 & Shard 2 rotate them into Explore too
  let chosen;
  if ((hourBucket % 2 === 1) && cfg.partitionId === 4 && adminYt.length > 0) {
    chosen = adminYt[hourBucket % adminYt.length];
  } else if ((hourBucket % 2 === 1) && cfg.partitionId === 3 && adminEnt.length > 0) {
    chosen = adminEnt[hourBucket % adminEnt.length];
  } else {
    chosen = pool[hourBucket % pool.length];
  }
  const probes = [chosen];

  for (const probe of probes) {
    const term = probe.term;
    const catId = Number(probe.category ?? 0);
    const url = `https://trends.google.com/trends/explore?cat=${catId}&date=now%207-d${probe.geo ? `&geo=${encodeURIComponent(probe.geo)}` : ''}${term ? `&q=${encodeURIComponent(term)}` : ''}&hl=en-US`;
    const captured = [];
    let got429 = false;

    const onResponse = async (res) => {
      const rUrl = res.url();
      if (!rUrl.includes('/trends/api/widgetdata/relatedsearches')) return;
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
        for (const item of [...rising.slice(0, 10), ...top.slice(0, 10)]) {
          const qText = (item.topic?.title || item.query || '').trim();
          const topicType = String(item.topic?.type || '').trim();
          if (!qText) continue;
          const fmt = String(item.formattedValue || '');
          const spikePct = /breakout/i.test(fmt) ? 1000 : (parseInt(fmt.replace(/[^\d]/g, ''), 10) || Number(item.value || 100));
          captured.push({
            qText,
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
          target: probe.target || 'entertainment',
          catLabel: probe.label || '',
          geo: probe.geo || 'WW',
          rawQuery: c.qText,
          breakdownTerms: [Number(probe.category) === 34 ? 'movie' : '', term || probe.label, c.topicType].filter(Boolean),
          spikeLabel: c.fmt,
          spikePct: c.spikePct,
          startedAgoMinutes: 60,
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
