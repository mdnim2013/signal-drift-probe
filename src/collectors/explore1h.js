import fs from 'fs';
import path from 'path';
import { EXPLORE_1H_PROBES } from '../classifier/sources.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stripXssi(text) {
  return JSON.parse(String(text || '').replace(/^\)\]\}',?\n?/, ''));
}

export async function collectExplore1h(page, cfg, telemetry) {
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

  // Rotate 2 regional/global probes per shard run via real page.goto + XHR interception (avoids direct fetch 429)
  const hourBucket = Math.floor(Date.now() / (3600 * 1000));
  const idx1 = (hourBucket + (cfg.partitionId - 1)) % EXPLORE_1H_PROBES.length;
  const idx2 = (idx1 + 1) % EXPLORE_1H_PROBES.length;
  const probes = [EXPLORE_1H_PROBES[idx1], EXPLORE_1H_PROBES[idx2]];

  for (const probe of probes) {
    const term = probe.term;
    const url = `https://trends.google.com/trends/explore?cat=${Number(probe.category || 34)}&date=now%207-d${probe.geo ? `&geo=${encodeURIComponent(probe.geo)}` : ''}${term ? `&q=${encodeURIComponent(term)}` : ''}&hl=en-US`;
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
          geo: probe.geo || 'WW',
          rawQuery: c.qText,
          breakdownTerms: [term || probe.label, c.topicType].filter(Boolean),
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
