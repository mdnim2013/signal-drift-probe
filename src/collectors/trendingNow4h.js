import { getPartitionRegions } from '../classifier/sources.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min = 4500, max = 8500) => sleep(min + Math.floor(Math.random() * (max - min)));

function parseSpikePct(label = '') {
  const s = String(label).trim();
  if (/breakout/i.test(s)) return 1000;
  const m = s.match(/([0-9,]+)\s*%/);
  return m ? parseInt(m[1].replace(/,/g, ''), 10) : 100;
}

function parseStartedMinutes(label = '') {
  const s = String(label).toLowerCase();
  const h = s.match(/(\d+)\s*h/);
  if (h) return parseInt(h[1], 10) * 60;
  const m = s.match(/(\d+)\s*m/);
  if (m) return parseInt(m[1], 10);
  return 120;
}

export async function collectTrendingNow4h(page, cfg, telemetry, remoteCfg = null) {
  const geos = getPartitionRegions(cfg.partitionId, cfg.totalPartitions);
  const rawSignals = [];

  // Always crawl Entertainment (category=4) if enabled, plus 1 rotating enabled YouTube Trending category (Games=6, Tech=18, Science=15, Finance=3)
  const configuredCats = Array.isArray(remoteCfg?.trending_categories) && remoteCfg.trending_categories.length > 0
    ? remoteCfg.trending_categories
    : [{ id: 4, slug: 'entertainment', target: 'entertainment', niche_slug: 'movies' }];
  const entCat = configuredCats.find((c) => Number(c.id) === 4);
  const ytCats = configuredCats.filter((c) => Number(c.id) !== 4);
  const hourBucket = Math.floor(Date.now() / (3600 * 1000));
  const catsToCrawl = [];
  if (entCat) catsToCrawl.push(entCat);
  if (ytCats.length > 0) {
    catsToCrawl.push(ytCats[(hourBucket + (cfg.partitionId - 1)) % ytCats.length]);
  }

  for (const catObj of catsToCrawl) {
    const catId = Number(catObj.id || 4);
    const catTarget = catObj.target || (catId === 4 ? 'entertainment' : 'youtube');
    const catNicheSlug = catObj.niche_slug || 'general';
    for (const geo of geos) {
      await jitter();
      const url = `https://trends.google.com/trending?geo=${encodeURIComponent(geo)}&hl=en-US&hours=168&category=${catId}`;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await sleep(2200);

      const bodyText = await page.evaluate(() => document.body?.innerText || '');
      if (/oops!\s*something went wrong/i.test(bodyText)) {
        telemetry.explore_429++;
        continue;
      }

      const rows = await page.evaluate(() => {
        const out = [];
        const trs = document.querySelectorAll('table tbody tr');
        for (const tr of trs) {
          const cells = Array.from(tr.querySelectorAll('td'));
          if (cells.length < 2) continue;
          const titleEl = tr.querySelector('[role="button"], .mZ3RIc, td:nth-child(2) div:first-child') || cells[1];
          const rawQuery = (titleEl?.innerText || '').split('\n')[0].trim();
          if (!rawQuery || rawQuery.length < 2) continue;

          const rowText = tr.innerText || '';
          const volMatch = rowText.match(/(\d+[KM]?\+)/i);
          const spikeMatch = rowText.match(/(Breakout|\+[\d,]+%)/i);
          const timeMatch = rowText.match(/(\d+\s*(?:hour|hr|h|minute|min|m)s?\s*ago)/i);
          const breakdown = Array.from(tr.querySelectorAll('button, [data-term], .chip, span'))
            .map((el) => (el.innerText || '').trim())
            .filter((t) => t.length >= 3 && t.length <= 60 && t.toLowerCase() !== rawQuery.toLowerCase() && !/^\d+[KM]?\+$|%|ago|active|explore/i.test(t));

          out.push({
            rawQuery,
            breakdownTerms: Array.from(new Set(breakdown)).slice(0, 6),
            volumeLabel: volMatch ? volMatch[1] : '',
            spikeLabel: spikeMatch ? spikeMatch[1] : '',
            startedLabel: timeMatch ? timeMatch[1] : '',
          });
        }
        return out.slice(0, 20);
      });

        if (rows.length > 0) {
          telemetry.explore_ok++;
          for (const r of rows) {
            rawSignals.push({
              source: 'trending_4h',
              categoryId: catId,
              target: catTarget,
              nicheSlug: catNicheSlug,
              geo,
              rawQuery: r.rawQuery,
              breakdownTerms: r.breakdownTerms,
              volumeLabel: r.volumeLabel,
              spikeLabel: r.spikeLabel,
              spikePct: parseSpikePct(r.spikeLabel),
              startedAgoMinutes: parseStartedMinutes(r.startedLabel),
              fetchedAt: new Date().toISOString(),
            });
          }
        } else {
          telemetry.explore_empty++;
        }
      } catch {
        telemetry.explore_empty++;
      }
    }
  }

  return rawSignals;
}
