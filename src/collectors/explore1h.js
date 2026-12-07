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

  // Rotate 2 regional/global 1h probes per shard run (e.g. Bollywood IN, Hollywood US, Worldwide, K-Drama KR, Anime JP)
  const hourBucket = Math.floor(Date.now() / (3600 * 1000));
  const idx1 = (hourBucket + (cfg.partitionId - 1)) % EXPLORE_1H_PROBES.length;
  const idx2 = (idx1 + 4) % EXPLORE_1H_PROBES.length;
  const probes = [EXPLORE_1H_PROBES[idx1], EXPLORE_1H_PROBES[idx2]];

  for (const probe of probes) {
    const term = probe.term;
    try {
      await sleep(3000);
      const expRes = await page.evaluate(async ({ q, geo, category }) => {
        const reqPayload = {
          comparisonItem: [{ keyword: q, geo: geo || '', time: 'now 1-H' }],
          category: Number(category || 0),
          property: '',
        };
        const url = `/trends/api/explore?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqPayload))}`;
        const r = await fetch(url, { credentials: 'include' });
        return { status: r.status, text: await r.text() };
      }, { q: term, geo: probe.geo, category: probe.category });

      if (expRes.status === 429) {
        telemetry.explore_429++;
        break;
      }
      if (expRes.status !== 200) {
        telemetry.explore_empty++;
        continue;
      }

      const expJson = stripXssi(expRes.text);
      const relWidget = (expJson?.widgets || []).find((w) => w.id === 'RELATED_QUERIES');
      if (!relWidget) {
        telemetry.explore_empty++;
        continue;
      }

      await sleep(2500);
      const rwRes = await page.evaluate(async ({ reqObj, token }) => {
        const url = `/trends/api/widgetdata/relatedsearches?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqObj))}&token=${encodeURIComponent(token)}`;
        const r = await fetch(url, { credentials: 'include' });
        return { status: r.status, text: await r.text() };
      }, { reqObj: relWidget.request, token: relWidget.token });

      if (rwRes.status !== 200) {
        if (rwRes.status === 429) {
          telemetry.explore_429++;
          break;
        }
        continue;
      }

      const rwJson = stripXssi(rwRes.text);
      const lists = rwJson?.default?.rankedList || [];
      const rising = lists[1]?.rankedKeyword || [];
      const top = lists[0]?.rankedKeyword || [];

      telemetry.explore_ok++;
      for (const item of [...rising.slice(0, 8), ...top.slice(0, 5)]) {
        const qText = (item.query || '').trim();
        if (!qText) continue;
        const fmt = String(item.formattedValue || '');
        const spikePct = /breakout/i.test(fmt) ? 1000 : (parseInt(fmt.replace(/[^\d]/g, ''), 10) || Number(item.value || 100));
        rawSignals.push({
          source: 'explore_1h',
          geo: probe.geo || 'WW-1H',
          rawQuery: qText,
          breakdownTerms: [term, probe.label],
          spikeLabel: fmt,
          spikePct,
          startedAgoMinutes: 60,
          sourceTerm: term,
          fetchedAt: new Date().toISOString(),
        });
      }
    } catch {
      telemetry.explore_empty++;
    }
  }

  return rawSignals;
}
