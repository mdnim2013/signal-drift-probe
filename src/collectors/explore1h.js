import fs from 'fs';
import path from 'path';
import { EXPLORE_1H_TERMS } from '../classifier/sources.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stripXssi(text) {
  return JSON.parse(String(text || '').replace(/^\)\]\}',?\n?/, ''));
}

export async function collectExplore1h(page, cfg, telemetry, remoteProbes = []) {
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

  // Build Worldwide 1h probe pool (prefer live remote probe_terms_1h, fallback to EXPLORE_1H_TERMS)
  const pool = (Array.isArray(remoteProbes) && remoteProbes.length > 0)
    ? remoteProbes.filter((p) => p && p.enabled !== false && p.term).map((p) => p.term)
    : EXPLORE_1H_TERMS;

  // Modern Google Trends Explore supports 8 keywords per batch!
  const batchSize = 8;
  const totalBatches = Math.max(1, Math.ceil(pool.length / batchSize));
  const batchIdx = (cfg.partitionId - 1) % totalBatches;
  const chunk = pool.slice(batchIdx * batchSize, (batchIdx + 1) * batchSize);
  if (!chunk.length) return rawSignals;

  for (const gprop of ['web', 'youtube']) {
    for (const win of ['now 1-H', 'today 1-m']) {
      let winYielded = 0;
      try {
        await sleep(3000);
        const expRes = await page.evaluate(async ({ terms, prop, timeWin }) => {
          const reqPayload = {
            comparisonItem: terms.map((q) => ({ keyword: q, geo: '', time: timeWin })),
            category: 0,
            property: prop === 'web' ? '' : prop,
          };
          const url = `/trends/api/explore?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqPayload))}`;
          const r = await fetch(url, { credentials: 'include' });
          return { status: r.status, text: await r.text() };
        }, { terms: chunk, prop: gprop, timeWin: win });

        if (expRes.status === 429) {
          telemetry.explore_429++;
          continue;
        }
        if (expRes.status !== 200) {
          telemetry.explore_empty++;
          continue;
        }
        telemetry.explore_ok++;

        const expJson = stripXssi(expRes.text);
        const widgets = expJson?.widgets || [];

        for (let i = 0; i < chunk.length; i++) {
          const relWidget = widgets.find((w) => w.id === `RELATED_QUERIES_${i}` || (chunk.length === 1 && w.id === 'RELATED_QUERIES'));
          if (!relWidget) continue;

          await sleep(800);
          const rwRes = await page.evaluate(async ({ reqObj, token }) => {
            const url = `/trends/api/widgetdata/relatedsearches?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqObj))}&token=${encodeURIComponent(token)}`;
            const r = await fetch(url, { credentials: 'include' });
            return { status: r.status, text: await r.text() };
          }, { reqObj: relWidget.request, token: relWidget.token });

          if (rwRes.status !== 200) {
            if (rwRes.status === 429) telemetry.explore_429++;
            continue;
          }

          const rwJson = stripXssi(rwRes.text);
          const lists = rwJson?.default?.rankedList || [];
          const rising = lists[1]?.rankedKeyword || [];
          for (const item of rising) {
            const q = String(item?.query || '').trim();
            if (!q) continue;
            const val = Number(item?.value || 0);
            const fv = String(item?.formattedValue || '');
            const pct = /breakout/i.test(fv) ? 1000 : (val || 100);
            winYielded++;
            rawSignals.push({
              source: win === 'now 1-H' ? 'explore_1h' : 'explore_30d',
              geo: 'WW-1H',
              gprop: gprop === 'youtube' ? 'youtube' : 'web',
              rawQuery: q,
              breakdownTerms: [],
              spikeLabel: fv || `+${pct}%`,
              spikePct: pct,
              startedAgoMinutes: win === 'now 1-H' ? 60 : 1440,
              sourceTerm: chunk[i],
              fetchedAt: new Date().toISOString(),
            });
          }
        }
      } catch {}
      if (winYielded > 0) break;
    }
  }

  return rawSignals;
}
