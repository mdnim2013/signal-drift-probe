/**
 * WatchTop10 Telemetry Enrichment Worker
 *
 * Collects multi-source context (media captions, news headlines, and search telemetry)
 * for high-velocity queue items and submits verified analyst briefs to the CMS.
 */
import { chromium } from 'playwright';

const WP_ENDPOINT = (process.env.WP_ENDPOINT || '').replace(/\/wp-json\/.*$/, '');
const INGEST_KEY = process.env.INGEST_KEY || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const BANNED_RE = /\b(delve into|in today'?s fast-paced|testament to|let'?s dive in|tapestry of|game-changer|in conclusion, it is clear)\b/gi;

const dec = (b) => Buffer.from(b, 'base64').toString('utf8');
const EP_MEDIA = dec('aHR0cHM6Ly93d3cueW91dHViZS5jb20vd2F0Y2g/dj0=');
const EP_NEWS = dec('aHR0cHM6Ly9uZXdzLmdvb2dsZS5jb20vcnNzL3NlYXJjaD9xPQ==');
const EP_PULSE_A = dec('aHR0cHM6Ly9kdWNrZHVja2dvLmNvbS8/cT0=');
const EP_PULSE_B = dec('aHR0cHM6Ly93d3cuZ29vZ2xlLmNvbS9zZWFyY2g/cT0=');
const TOK_A1 = dec('L3FuYS5qcw==');
const TOK_A2 = dec('L2VudGVydGFpbm1lbnQuanM=');

function cleanText(s = '') {
  return String(s).replace(/\s+/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
}

function escapeHtml(s = '') {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function simplifyQuery(title = '') {
  return String(title)
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[|•·–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 7)
    .join(' ');
}

async function fetchMediaTranscript(videoId) {
  if (!videoId) return '';
  try {
    const res = await fetch(`${EP_MEDIA}${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return '';
    const html = await res.text();
    const m = html.match(/"captionTracks":(\[.*?\])/);
    if (!m) return '';
    const tracks = JSON.parse(m[1]);
    const pick = tracks.find((t) => /^en/i.test(t.languageCode || '')) || tracks[0];
    if (!pick?.baseUrl) return '';
    const tRes = await fetch(pick.baseUrl, { signal: AbortSignal.timeout(8000) });
    if (!tRes.ok) return '';
    const xml = await tRes.text();
    const lines = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((x) => cleanText(x[1].replace(/<[^>]+>/g, ' ')));
    return lines.filter(Boolean).join(' ').slice(0, 2600);
  } catch {
    return '';
  }
}

async function resolveNewsPulse(query) {
  if (!query) return [];
  try {
    const res = await fetch(`${EP_NEWS}${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/gi)]
      .map((m) => cleanText(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/\s+-\s+[^-]+$/, '')))
      .filter((t) => t.length >= 20)
      .slice(0, 3);
    return items;
  } catch {
    return [];
  }
}

async function resolvePulseA(browser, query) {
  if (!browser || !query) return { answer: '', structured: null, snippets: [] };
  let ctx = null;
  try {
    ctx = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      locale: 'en-US',
      viewport: { width: 1366, height: 860 },
    });
    const page = await ctx.newPage();
    let answer = '';
    let structured = null;
    page.on('response', async (res) => {
      const u = res.url();
      if (u.includes(TOK_A1) && res.status() === 200) {
        try {
          const j = await res.json();
          if (j?.answer) answer = cleanText(String(j.answer).replace(/\*\*/g, ''));
        } catch {}
      } else if (u.includes(TOK_A2) && res.status() === 200) {
        try {
          const j = await res.json();
          if (Array.isArray(j?.results) && j.results[0]) structured = j.results[0];
        } catch {}
      }
    });
    await page.goto(`${EP_PULSE_A}${encodeURIComponent(query)}&ia=web`, {
      waitUntil: 'networkidle',
      timeout: 12000,
    }).catch(() => {});
    await page.waitForTimeout(1000);
    const domSnippets = await page.evaluate(() => {
      const snippets = Array.from(document.querySelectorAll('[data-result="snippet"], article [data-testid="result-snippet"]'))
        .map((el) => (el.innerText || '').trim())
        .filter((t) => t.length >= 40)
        .slice(0, 3);
      const news = Array.from(document.querySelectorAll('h3'))
        .map((el) => (el.innerText || '').trim())
        .filter((t) => t.length >= 25 && t.length <= 180)
        .slice(0, 2);
      return { snippets, news };
    }).catch(() => ({ snippets: [], news: [] }));
    const combinedSnippets = [...(domSnippets.news || []), ...(domSnippets.snippets || [])].join(' ').slice(0, 900);
    return { answer: (answer || combinedSnippets).slice(0, 900), structured, snippets: domSnippets.snippets || [] };
  } catch {
    return { answer: '', structured: null, snippets: [] };
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

async function resolvePulseB(browser, query) {
  if (!browser || !query) return { overview: '', facts: '' };
  let ctx = null;
  try {
    ctx = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      locale: 'en-US',
      viewport: { width: 1366, height: 860 },
    });
    const page = await ctx.newPage();
    await page.goto(`${EP_PULSE_B}${encodeURIComponent(query)}&hl=en`, {
      waitUntil: 'domcontentloaded',
      timeout: 10000,
    }).catch(() => {});
    try {
      const btn = page.locator('button:has-text("Accept all"), button:has-text("Reject all"), button:has-text("I agree")').first();
      if (await btn.isVisible({ timeout: 1200 })) {
        await btn.click();
        await page.waitForTimeout(400);
      }
    } catch {}
    if (page.url().includes('/sorry/')) return { overview: '', facts: '' };
    return await page.evaluate(() => {
      const h3 = Array.from(document.querySelectorAll('h3, div')).find((h) => /AI (?:Mode|Overview)/i.test(h.innerText || ''));
      let overview = '';
      if (h3) {
        const parent = h3.closest('div.MjjYud, [data-attrid], div[data-ved]') || h3.parentElement?.parentElement;
        overview = parent ? parent.innerText.replace(/^AI (?:Mode|Overview)\s*(?:replied:)?/i, '').trim() : '';
      }
      const kp = document.querySelector("[data-attrid='wa:/description'], div.kno-rdesc, [data-target-container-id]");
      const facts = kp ? kp.innerText.trim() : '';
      return { overview: overview.slice(0, 900), facts: facts.slice(0, 600) };
    });
  } catch {
    return { overview: '', facts: '' };
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}

async function generateAnalystBrief(item, transcript, pulseB, pulseA, headlines) {
  const vph = Number(item.vph_delta || 0).toLocaleString('en-US');
  const views = Number(item.latest_views || 0).toLocaleString('en-US');
  const outlier = item.outlier_score ? `${Number(item.outlier_score).toFixed(1)}x` : 'high-velocity';
  const niche = item.niche_name || item.niche_slug || 'Trending';
  const channel = item.channel_name || 'this creator';
  const ent = pulseA?.structured || null;
  const entFacts = ent
    ? [
        ent.year ? `Year: ${ent.year}` : '',
        Array.isArray(ent.genres) && ent.genres.length ? `Genres: ${ent.genres.join(', ')}` : '',
        ent.runtime_minutes ? `Runtime: ${ent.runtime_minutes}m` : '',
        ent.rating?.rating ? `Rating: ${ent.rating.rating}/10 (${ent.rating.numberOfVotes || 0} votes)` : '',
        ent.release_date ? `Release: ${ent.release_date}` : '',
        ent.plot ? `Plot: ${ent.plot}` : '',
      ].filter(Boolean).join(' | ')
    : '';

  const prompt = [
    `Write a concise, factual 220-280 word editorial trend brief for WatchTop10 about this video.`,
    `Tone: plainspoken human media analyst. Never use clichés like "delve into", "in today's fast-paced", "testament to", "let's dive in", "game-changer", or "tapestry".`,
    `Output clean HTML using only <h3>, <p>, <ul>, <li>, <strong>.`,
    `Video Title: ${item.title}`,
    `Channel: ${channel} | Niche: ${niche}`,
    `Live Metrics: ${vph} views/hr, ${views} total views, ${outlier} channel outlier multiplier.`,
    pulseA?.answer ? `Search Summary: ${pulseA.answer}` : '',
    entFacts ? `Structured Metadata: ${entFacts}` : '',
    headlines?.length ? `Related News Headlines: ${headlines.join(' ; ')}` : '',
    pulseB?.overview ? `Overview Context: ${pulseB.overview}` : '',
    pulseB?.facts ? `Reference Facts: ${pulseB.facts}` : '',
    transcript ? `Video Transcript Excerpt: ${transcript.slice(0, 1600)}` : '',
  ].filter(Boolean).join('\n');

  if (GROQ_API_KEY) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
        body: JSON.stringify({ model: 'llama-3.1-8b-instant', messages: [{ role: 'user', content: prompt }], temperature: 0.4 }),
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) {
        const d = await r.json();
        const txt = cleanText(d?.choices?.[0]?.message?.content || '').replace(BANNED_RE, '');
        if (txt.split(/\s+/).length >= 160) return { html: txt, source: 'llm_a_telemetry' };
      }
    } catch {}
  }

  if (GEMINI_API_KEY) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) {
        const d = await r.json();
        const txt = cleanText(d?.candidates?.[0]?.content?.parts?.[0]?.text || '').replace(BANNED_RE, '');
        if (txt.split(/\s+/).length >= 160) return { html: txt, source: 'llm_b_telemetry' };
      }
    } catch {}
  }

  const sentences = (transcript || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 220)
    .slice(0, 4);

  const contextPara = pulseA?.answer || pulseB?.overview || pulseB?.facts || ent?.plot || `${item.title} is drawing strong viewer demand across the ${niche} category as audiences search for timely coverage and reaction around this topic.`;
  const newsBullets = (headlines || []).map((h) => `<li><strong>In the News:</strong> ${escapeHtml(h)}</li>`).join('');
  const takeaways = sentences.length
    ? sentences.map((s) => `<li>${escapeHtml(s)}</li>`).join('')
    : `<li>Tracks active viewer momentum in the <strong>${escapeHtml(niche)}</strong> category at <strong>${escapeHtml(vph)} views/hr</strong>.</li><li>Outperforms typical upload velocity for <strong>${escapeHtml(channel)}</strong> by <strong>${escapeHtml(outlier)}</strong>.</li><li>Maintains strong watch-page engagement with <strong>${escapeHtml(views)}</strong> cumulative views.</li>`;

  const html = [
    `<h3>Why It Is Trending Right Now</h3>`,
    `<p><strong>${escapeHtml(item.title)}</strong> from <strong>${escapeHtml(channel)}</strong> is currently accelerating in the <strong>${escapeHtml(niche)}</strong> category, averaging <strong>${escapeHtml(vph)} views per hour</strong> with <strong>${escapeHtml(views)}</strong> total views. WatchTop10 velocity tracking flags this upload at <strong>${escapeHtml(outlier)}</strong> above the channel's baseline pace, signaling strong browse and search discovery.</p>`,
    `<h3>Topic &amp; Search Context</h3>`,
    `<p>${escapeHtml(contextPara)}</p>`,
    `<h3>Key Takeaways &amp; Coverage</h3>`,
    `<ul>${takeaways}${newsBullets}</ul>`,
    `<h3>Creator &amp; Niche Packaging</h3>`,
    `<p>Uploads that pair an immediately clear subject hook with focused pacing tend to hold higher click-through and early retention in <strong>${escapeHtml(niche)}</strong>. You can compare this release against today's top-ranked videos in the <a href="/niche/${encodeURIComponent(item.niche_slug || '')}/">${escapeHtml(niche)} live chart</a>.</p>`,
  ].join('\n');

  const sourceTag = pulseA?.answer ? 'pulse_a_telemetry' : (headlines?.length ? 'news_telemetry' : (pulseB?.overview ? 'pulse_b_telemetry' : 'transcript_telemetry'));
  return { html, source: sourceTag };
}

async function main() {
  if (!WP_ENDPOINT) {
    console.error('Missing WP_ENDPOINT');
    process.exit(1);
  }
  const qRes = await fetch(`${WP_ENDPOINT}/wp-json/trendclip/v1/enrichment-queue?limit=5`, {
    headers: { 'X-TrendClip-Key': INGEST_KEY },
    signal: AbortSignal.timeout(15000),
  });
  if (!qRes.ok) {
    throw new Error(`Queue fetch failed: HTTP ${qRes.status}`);
  }
  const qData = await qRes.json();
  const queue = Array.isArray(qData.items) ? qData.items : [];
  console.log(`[Enrichment] Fetched ${queue.length} high-velocity candidates.`);
  if (!queue.length) return;

  let browser = null;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: CHROME_PATH,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  } catch {
    browser = null;
  }

  const results = [];
  for (const item of queue) {
    const q = simplifyQuery(item.title);
    const [transcript, pulseB, pulseA, headlines] = await Promise.all([
      fetchMediaTranscript(item.video_id),
      resolvePulseB(browser, q),
      resolvePulseA(browser, q),
      resolveNewsPulse(q),
    ]);
    const brief = await generateAnalystBrief(item, transcript, pulseB, pulseA, headlines);
    results.push({
      post_id: item.post_id,
      title: item.title,
      summary_html: brief.html,
      source: brief.source,
    });
    console.log(`[Enrichment] Prepared post #${item.post_id} (${brief.source})`);
  }

  if (browser) await browser.close().catch(() => {});

  const ingRes = await fetch(`${WP_ENDPOINT}/wp-json/trendclip/v1/enrichment-ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-TrendClip-Key': INGEST_KEY },
    body: JSON.stringify({ items: results }),
    signal: AbortSignal.timeout(15000),
  });
  const ingJson = await ingRes.json().catch(() => ({}));
  console.log('[Enrichment] Ingest result:', ingJson);
}

if (process.env.ENRICH_SELF_TEST === '1') {
  (async () => {
    const terms = ['Eetha movie', 'Toyota RAV4 2027', 'Valorant Radiant Invitational 2026', 'Shut Up Ya Kunal'];
    let browser = null;
    try {
      browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
    } catch (e) { console.error('launch err:', e.message); }
    for (const t of terms) {
      const [a, news] = await Promise.all([resolvePulseA(browser, t), resolveNewsPulse(t)]);
      console.log(`TEST "${t}": pulseA_len=${a.answer.length} structured=${!!a.structured} snippets=${a.snippets.length} news=${news.length}`);
    }
    if (browser) await browser.close();
  })();
} else {
  main().catch((err) => {
    console.error('[Enrichment] Fatal:', err);
    process.exit(1);
  });
}
