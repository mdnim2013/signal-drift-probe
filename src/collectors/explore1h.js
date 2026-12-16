import fs from 'fs';
import path from 'path';
import {
  HORIZON_1_BATCHES,
  HORIZON_2_YT_7D,
  HORIZON_3_PRELAUNCH,
  HORIZON_4_EVERGREEN,
  REGIONAL_1H_MARKETS,
  isMarketAwake,
} from '../classifier/sources.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pace = (min = 600, max = 1100) => sleep(min + Math.floor(Math.random() * (max - min)));

function stripXssi(text) {
  return JSON.parse(String(text || '').replace(/^\)\]\}',?\n?/, ''));
}

function buildShardBatches(pid, now = new Date()) {
  const hourBucket = Math.floor(now.getTime() / (3600 * 1000));
  const utcHour = now.getUTCHours();
  const utcDay = now.getUTCDay();
  const utcDate = now.getUTCDate();
  const batches = [];

  // 1. Horizon 1 (now 1-H): Partitioned by shard + timezone-gated regional markets
  if (pid === 1) {
    const h1Pool = [HORIZON_1_BATCHES[0], HORIZON_1_BATCHES[1], HORIZON_1_BATCHES[3]];
    batches.push({ ...h1Pool[hourBucket % h1Pool.length], timeWindow: 'now 1-H', lane: 'flash_1h' });
  } else if (pid === 2) {
    batches.push({ ...HORIZON_1_BATCHES[2], timeWindow: 'now 1-H', lane: 'flash_1h' });
  } else if (pid === 3) {
    const h1Pool = [HORIZON_1_BATCHES[4], HORIZON_1_BATCHES[5]];
    batches.push({ ...h1Pool[hourBucket % h1Pool.length], timeWindow: 'now 1-H', lane: 'flash_1h' });
  } else {
    batches.push({ ...HORIZON_1_BATCHES[6], timeWindow: 'now 1-H', lane: 'flash_1h' });
  }

  // Timezone-gated regional 1H batch (runs strictly during local 09:00-01:00)
  const awakeMarkets = REGIONAL_1H_MARKETS.filter((m) => m.shard === pid && isMarketAwake(m.tzOffsetMin, now));
  if (awakeMarkets.length > 0) {
    const m = awakeMarkets[hourBucket % awakeMarkets.length];
    batches.push({
      id: `1H_${m.geo}`,
      terms: m.terms.slice(0, 5),
      geo: m.geo,
      gprop: 'web',
      timeWindow: 'now 1-H',
      target: m.target,
      label: m.label,
      lane: 'flash_1h',
    });
  }

  // 2. Horizon 2 (now 7-d YouTube, every 6h) — Shard 4 runs Lane A & Lane B cleanly isolated
  if (pid === 4 && (utcHour % 6 === 0)) {
    const h2 = HORIZON_2_YT_7D[Math.floor(hourBucket / 6) % HORIZON_2_YT_7D.length];
    batches.push({ ...h2, lane: 'momentum_7d' });
  }

  // 3. Horizon 3 (today 3-m, 2x/week: Tue & Fri at 10:xx UTC)
  if ((utcDay === 2 || utcDay === 5) && utcHour === 10) {
    const h3 = HORIZON_3_PRELAUNCH[(pid + utcDay) % HORIZON_3_PRELAUNCH.length];
    batches.push({ ...h3, lane: 'macro_90d' });
  }

  // 4. Horizon 4 (today 12-m, 1x/month: 1st of month at 11:xx UTC)
  if (utcDate === 1 && utcHour === 11) {
    const h4 = HORIZON_4_EVERGREEN[pid % HORIZON_4_EVERGREEN.length];
    batches.push({ ...h4, lane: 'evergreen_1y' });
  }

  // Hard cap: max 3 batches (<= 15 terms per runner IP) for >= 98% HTTP 200 & < 90s runtime
  return batches.slice(0, 3);
}

async function fetchClassicExploreBatch(page, batch) {
  const results = [];
  let got429 = false;
  const terms = (batch.terms || []).slice(0, 5).filter(Boolean);
  if (!terms.length) return { results, got429 };

  const parseWidgetItems = (widgetText, sourceTerm) => {
    try {
      const rwJson = stripXssi(widgetText);
      const lists = rwJson?.default?.rankedList || [];
      const rising = lists[1]?.rankedKeyword || [];
      const top = lists[0]?.rankedKeyword || [];
      for (const item of [...rising.slice(0, 12), ...top.slice(0, 6)]) {
        const isTopic = Boolean(item.topic?.title);
        const qText = (item.topic?.title || item.query || '').trim();
        const topicMid = String(item.topic?.mid || '').trim();
        const topicType = String(item.topic?.type || '').trim();
        if (!qText) continue;
        const fmt = String(item.formattedValue || '');
        const spikePct = /breakout/i.test(fmt) ? 1000 : (parseInt(fmt.replace(/[^\d]/g, ''), 10) || Number(item.value || 100));
        results.push({
          sourceTerm,
          qText,
          topicMid,
          entityKind: isTopic ? 'topic' : 'query',
          topicType,
          fmt,
          spikePct,
        });
      }
    } catch {
      // Ignore malformed widget JSON
    }
  };

  // True 5-term Classic batching: 1 single /trends/api/explore call for all terms
  await pace(600, 1100);
  const multiResp = await page.evaluate(async ({ batchTerms, geo, time, gprop }) => {
    const reqPayload = {
      comparisonItem: batchTerms.map((q) => ({ keyword: q, geo: geo || '', time })),
      category: 0,
      property: gprop === 'youtube' ? 'youtube' : '',
    };
    const url = `/trends/api/explore?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqPayload))}`;
    const r = await fetch(url, { credentials: 'include' });
    return { status: r.status, text: await r.text() };
  }, { batchTerms: terms, geo: batch.geo || '', time: batch.timeWindow || 'now 1-H', gprop: batch.gprop || 'web' });

  if (multiResp.status === 429) {
    return { results, got429: true };
  }

  if (multiResp.status === 200) {
    let widgets = [];
    try {
      const parsed = stripXssi(multiResp.text);
      widgets = Array.isArray(parsed?.widgets) ? parsed.widgets : [];
    } catch {
      widgets = [];
    }

    // Iterate RELATED_QUERIES_0..N (or single RELATED_QUERIES when 1 term) — skip dead RELATED_TOPICS
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      const rqWidget = widgets.find((w) => w.id === `RELATED_QUERIES_${i}`) || (terms.length === 1 ? widgets.find((w) => w.id === 'RELATED_QUERIES') : null);
      if (!rqWidget || !rqWidget.token) continue;

      await pace(600, 1100);
      const widgetResp = await page.evaluate(async ({ reqObj, token }) => {
        const url = `/trends/api/widgetdata/relatedsearches?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqObj))}&token=${encodeURIComponent(token)}`;
        const r = await fetch(url, { credentials: 'include' });
        return { status: r.status, text: await r.text() };
      }, { reqObj: rqWidget.request, token: rqWidget.token });

      if (widgetResp.status === 429) {
        got429 = true;
        break;
      }
      if (widgetResp.status === 200) {
        parseWidgetItems(widgetResp.text, term);
      }
    }
    return { results, got429 };
  }

  // Fallback to single-term explore only if multi-term returns non-200 (and not 429)
  for (const term of terms) {
    await pace(600, 1100);
    const exploreResp = await page.evaluate(async ({ q, geo, time, gprop }) => {
      const reqPayload = {
        comparisonItem: [{ keyword: q, geo: geo || '', time }],
        category: 0,
        property: gprop === 'youtube' ? 'youtube' : '',
      };
      const url = `/trends/api/explore?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqPayload))}`;
      const r = await fetch(url, { credentials: 'include' });
      return { status: r.status, text: await r.text() };
    }, { q: term, geo: batch.geo || '', time: batch.timeWindow || 'now 1-H', gprop: batch.gprop || 'web' });

    if (exploreResp.status === 429) {
      got429 = true;
      break;
    }
    if (exploreResp.status !== 200) continue;

    let widgets = [];
    try {
      const parsed = stripXssi(exploreResp.text);
      widgets = Array.isArray(parsed?.widgets) ? parsed.widgets : [];
    } catch {
      continue;
    }

    const rqWidget = widgets.find((w) => w.id === 'RELATED_QUERIES');
    if (!rqWidget || !rqWidget.token) continue;

    await pace(600, 1100);
    const widgetResp = await page.evaluate(async ({ reqObj, token }) => {
      const url = `/trends/api/widgetdata/relatedsearches?hl=en-US&tz=0&req=${encodeURIComponent(JSON.stringify(reqObj))}&token=${encodeURIComponent(token)}`;
      const r = await fetch(url, { credentials: 'include' });
      return { status: r.status, text: await r.text() };
    }, { reqObj: rqWidget.request, token: rqWidget.token });

    if (widgetResp.status === 429) {
      got429 = true;
      break;
    }
    if (widgetResp.status === 200) {
      parseWidgetItems(widgetResp.text, term);
    }
  }

  return { results, got429 };
}

// Optional signed-in New Explore fallback (activated only when TRENDS_STORAGE_STATE_B64 is provided)
async function fetchNewExploreFallback(page, terms, geo, timeWindow, gprop) {
  const captured = [];
  let throttled = false;
  for (const term of terms.slice(0, 8)) {
    const q = encodeURIComponent(term);
    const url = `https://trends.google.com/explore?q=${q}${geo ? `&geo=${encodeURIComponent(geo)}` : ''}&date=${encodeURIComponent(timeWindow)}${gprop === 'youtube' ? '&gprop=youtube' : ''}&hl=en-US`;
    const onResp = async (res) => {
      if (!res.url().includes('/_/TrendsUi/data/batchexecute')) return;
      const body = await res.text().catch(() => '');
      if (/\[\["wrb\.fr",[^,]+,"\[\]"/.test(body)) {
        throttled = true;
      }
    };
    page.on('response', onResp);
    await page.goto(url, { waitUntil: 'networkidle', timeout: 22000 }).catch(() => {});
    await pace(600, 1000);
    page.off('response', onResp);
    if (throttled) break;

    const rows = await page.evaluate(() => {
      const out = [];
      const headings = Array.from(document.querySelectorAll('h3'));
      for (const h3 of headings) {
        if (!/Top|Rising/i.test(h3.textContent || '')) continue;
        const section = h3.closest('section') || h3.parentElement?.parentElement;
        if (!section) continue;
        section.querySelectorAll('a, [role="row"]').forEach((el) => {
          const txt = (el.textContent || '').trim();
          if (txt && txt.length >= 2 && txt.length <= 120) out.push(txt);
        });
      }
      return out.slice(0, 15);
    }).catch(() => []);

    for (const r of rows) {
      captured.push({ sourceTerm: term, qText: r, topicMid: '', entityKind: 'query', topicType: '', fmt: 'Rising', spikePct: 200 });
    }
  }
  return { results: captured, got429: throttled };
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

  const pid = Math.max(1, Math.min(4, Number(cfg.partitionId) || 1));
  const batches = buildShardBatches(pid, new Date());

  // Establish in-session Classic Explore cookies once per runner
  try {
    await page.goto('https://trends.google.com/trends/explore?hl=en-US&legacy', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    await pace(800, 1200);
  } catch {
    // Proceed anyway; fetch will surface status
  }

  const useNewExplore = Boolean(process.env.TRENDS_STORAGE_STATE_B64);

  for (const batch of batches) {
    const { results, got429 } = await fetchClassicExploreBatch(page, batch);
    if (got429) {
      telemetry.explore_429++;
      break;
    }

    let finalResults = results;
    if (finalResults.length === 0 && useNewExplore) {
      const fb = await fetchNewExploreFallback(page, batch.terms, batch.geo, batch.timeWindow, batch.gprop);
      if (fb.got429) {
        telemetry.explore_429++;
        break;
      }
      finalResults = fb.results;
    }

    if (finalResults.length === 0) {
      telemetry.explore_empty++;
      continue;
    }

    telemetry.explore_ok++;
    const seen = new Set();
    for (const c of finalResults) {
      const k = `${batch.geo || 'WW'}|${c.qText.toLowerCase()}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rawSignals.push({
        source: 'explore_1h',
        lane: batch.lane || 'flash_1h',
        timeWindow: batch.timeWindow || 'now 1-H',
        gprop: batch.gprop || 'web',
        target: batch.target || 'entertainment',
        laneType: batch.laneType || (batch.target === 'youtube' ? 'lane_b' : 'lane_a'),
        catLabel: batch.label || '',
        geo: batch.geo || 'WW',
        rawQuery: c.qText,
        topicMid: c.topicMid || '',
        entityKind: c.entityKind || 'query',
        entityType: c.topicType || '',
        breakdownTerms: [c.sourceTerm, batch.label, c.topicType].filter(Boolean),
        spikeLabel: c.fmt,
        spikePct: c.spikePct,
        startedAgoMinutes: batch.timeWindow === 'now 1-H' ? 60 : (batch.timeWindow === 'now 7-d' ? 10080 : 240),
        sourceTerm: c.sourceTerm,
        fetchedAt: new Date().toISOString(),
      });
    }
  }

  // Stage-2 Single-Entity Sub-Query Probe (now 1-H) for confirmed Breakouts (spikePct >= 250 / momentum >= 80)
  const stage2Target = rawSignals.find(
    (s) => s.target === 'entertainment' && s.spikePct >= 250 && s.rawQuery && s.rawQuery.length >= 4 && s.rawQuery.length <= 50 && !s.rawQuery.startsWith('/')
  );
  if (stage2Target && telemetry.explore_429 === 0) {
    const s2Batch = {
      terms: [stage2Target.rawQuery],
      geo: stage2Target.geo === 'WW' ? '' : stage2Target.geo,
      timeWindow: 'now 1-H',
      gprop: 'web',
    };
    const { results: s2Res } = await fetchClassicExploreBatch(page, s2Batch);
    if (s2Res.length > 0) {
      const uniqSub = [...new Set(s2Res.map((x) => x.qText).filter((q) => q.toLowerCase() !== stage2Target.rawQuery.toLowerCase()))].slice(0, 6);
      if (uniqSub.length > 0) {
        stage2Target.breakdownTerms = [...new Set([...(stage2Target.breakdownTerms || []), ...uniqSub])];
        telemetry.stage2_ok = (telemetry.stage2_ok || 0) + 1;
      }
    }
  }

  return rawSignals;
}
