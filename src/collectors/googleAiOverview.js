const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min = 1600, max = 2800) => sleep(min + Math.floor(Math.random() * (max - min)));

const GEO_TO_GL = {
  US: 'us', IN: 'in', GB: 'uk', UK: 'uk', CA: 'ca', AU: 'au',
  DE: 'de', FR: 'fr', JP: 'jp', KR: 'kr', BR: 'br', MX: 'mx',
  ID: 'id', PH: 'ph', IT: 'it', ES: 'es', TR: 'tr',
};

function cleanAioText(raw) {
  if (!raw) return '';
  const noiseLines = new Set([
    'ai overview',
    'show more',
    'show less',
    'dive deeper in ai mode',
    'ai responses may include mistakes.',
    'ai responses may include mistakes',
    'learn more',
    'creating a public link…',
    'creating a public link...',
    'thank you',
    'your feedback helps google improve. see our privacy policy.',
    'share more feedback',
    'report a problem',
    'close',
  ]);
  const lines = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\[Highlight start\]\s*/gi, '')
    .replace(/\s*\[Highlight end\]/gi, '')
    .replace(/\u2060/g, '')
    .split('\n');

  const out = [];
  for (let line of lines) {
    let t = line.trim();
    if (!t) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (noiseLines.has(t.toLowerCase())) continue;
    if (/^\+\d+$/.test(t) || /^view all$/i.test(t)) continue;
    t = t.replace(/\s*\+\d+\s*$/, '').trim();
    if (!t) continue;
    out.push(t);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Probe Google AI Overview directly from the GitHub Actions shard runner using the
 * already-open Playwright page & rotated Google session cookies for top rising clusters.
 */
export async function probeGoogleAiOverviews(page, signals, opts = {}) {
  const maxProbes = Math.max(0, Math.min(5, Number(opts.maxProbes ?? 3)));
  const accountId = String(opts.accountId || '').trim();
  const stats = { probed: 0, ok: 0, captcha: false };

  if (!page || !Array.isArray(signals) || signals.length === 0 || maxProbes === 0) {
    return stats;
  }

  // Pick top-momentum unique terms suitable for editorial AI Overview probing
  const ranked = [...signals]
    .filter((s) => s && typeof s.term === 'string' && s.term.trim().length >= 3 && s.term.trim().length <= 100)
    .sort((a, b) => (Number(b.momentum_score || 0) - Number(a.momentum_score || 0)));

  const seen = new Set();
  const targets = [];
  for (const sig of ranked) {
    const key = sig.term.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(sig);
    if (targets.length >= maxProbes) break;
  }

  for (let i = 0; i < targets.length; i += 1) {
    if (i > 0) await jitter(1800, 3000);
    const sig = targets[i];
    const term = sig.term.trim();
    const gl = GEO_TO_GL[String(sig.geo || 'US').toUpperCase()] || 'us';
    const query = /\b(why|what|how|when|where|who|is|are|does|will|can)\b/i.test(term)
      ? term
      : `${term} latest updates explained`;

    stats.probed += 1;
    try {
      const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=en&gl=${encodeURIComponent(gl)}&pws=0`;
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 22000 });
      await sleep(3000);

      const hitGate = await page.evaluate(() => {
        const href = location.href || '';
        const txt = (document.body?.innerText || '').slice(0, 1000);
        return href.includes('/sorry/') || /unusual traffic from your computer|recaptcha/i.test(txt);
      });
      if (hitGate) {
        stats.captcha = true;
        break;
      }

      try {
        const showMore = page.locator('div[data-async-type="folsrch"] button:has-text("Show more"), [aria-label*="Show more" i], button:has-text("Show more")').first();
        if (await showMore.isVisible({ timeout: 1000 }).catch(() => false)) {
          await showMore.click({ timeout: 1800 }).catch(() => {});
          await sleep(900);
        }
      } catch {}

      const extracted = await page.evaluate(() => {
        let box =
          document.querySelector('div[data-async-type="folsrch"]') ||
          document.querySelector('div[data-mcpr]') ||
          document.querySelector('[aria-label*="AI Overview" i]');

        if (!box) {
          const headings = Array.from(document.querySelectorAll('h1, h2, h3, div[role="heading"], span')).filter((el) =>
            /^AI Overview$/i.test((el.textContent || '').trim())
          );
          if (headings.length) {
            let cur = headings[0].parentElement;
            for (let k = 0; k < 7 && cur; k++) {
              if ((cur.innerText || '').length > 320) {
                box = cur;
                break;
              }
              cur = cur.parentElement;
            }
          }
        }

        if (!box) return { rawText: '', refs: [] };

        let scope = box;
        if (box.parentElement && (box.parentElement.innerText || '').length < 9000) {
          scope = box.parentElement;
        }
        const rawText = (box.innerText || '').slice(0, 6000);
        const refs = [];
        const seenHref = new Set();
        for (const a of Array.from(scope.querySelectorAll('a[href^="http"]'))) {
          const href = a.href || '';
          if (
            !href ||
            /\/\/([^/]*\.)?(google|gstatic|googleapis|googleusercontent)\.com\//i.test(href) ||
            href.includes('accounts.google.') ||
            href.includes('support.google.')
          ) {
            continue;
          }
          if (seenHref.has(href)) continue;
          seenHref.add(href);
          const title = (a.getAttribute('aria-label') || a.innerText || a.title || '').replace(/\s+/g, ' ').trim().slice(0, 140);
          refs.push({ url: href, title: title || href });
          if (refs.length >= 10) break;
        }
        return { rawText, refs };
      });

      const cleanText = cleanAioText(extracted.rawText);
      if (cleanText.length >= 80) {
        sig.ai_overview = {
          query,
          text: cleanText.slice(0, 5000),
          references: extracted.refs || [],
          fetched_at: new Date().toISOString(),
          account_id: accountId || null,
          source: 'github_shard',
        };
        stats.ok += 1;
      }
    } catch {
      // Non-fatal: continue with remaining signals
    }
  }

  return stats;
}
