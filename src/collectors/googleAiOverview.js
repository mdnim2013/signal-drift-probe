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
    'ai mode',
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
    'ask anything',
    'sign in',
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

async function dismissConsentIfPresent(page) {
  try {
    const btn = page.locator('button:has-text("Reject all"), button:has-text("Accept all"), button:has-text("I agree")').first();
    if (await btn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await btn.click({ timeout: 1800 }).catch(() => {});
      await sleep(800);
    }
  } catch {}
}

async function isCaptchaOrGate(page) {
  return page.evaluate(() => {
    const href = location.href || '';
    const txt = (document.body?.innerText || '').slice(0, 1200);
    return href.includes('/sorry/') || /unusual traffic from your computer|recaptcha/i.test(txt);
  });
}

async function extractAioFromPage(page, isAiMode = false) {
  try {
    const showMore = page.locator('div[data-async-type="folsrch"] button:has-text("Show more"), [aria-label*="Show more" i], button:has-text("Show more")').first();
    if (await showMore.isVisible({ timeout: 900 }).catch(() => false)) {
      await showMore.click({ timeout: 1600 }).catch(() => {});
      await sleep(800);
    }
  } catch {}

  return page.evaluate((aiMode) => {
    let box =
      document.querySelector('div[data-async-type="folsrch"]') ||
      document.querySelector('div[data-mcpr]') ||
      document.querySelector('[aria-label*="AI Overview" i]') ||
      (aiMode ? (document.querySelector('div[data-subtree="aimc"]') || document.querySelector('main') || document.querySelector('#rcnt')) : null);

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
    if (!aiMode && box.parentElement && (box.parentElement.innerText || '').length < 9000) {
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
  }, isAiMode);
}

async function extractForumsFromPage(page) {
  return page.evaluate(() => {
    const out = [];
    const seen = new Set();
    for (const a of Array.from(document.querySelectorAll('#search a[href^="http"], #rso a[href^="http"]'))) {
      const href = a.href || '';
      if (!href || /google\.com\//i.test(href) || seen.has(href)) continue;
      const h3 = a.querySelector('h3');
      const title = (h3 ? h3.innerText : a.innerText || '').replace(/\s+/g, ' ').trim();
      if (!title || title.length < 12) continue;
      seen.add(href);
      const container = a.closest('div.g, div[data-hveid], div.MjjYud') || a.parentElement;
      const snippet = ((container?.innerText || '').replace(title, '').replace(/\s+/g, ' ').trim()).slice(0, 220);
      out.push({ url: href, title: title.slice(0, 140), snippet });
      if (out.length >= 5) break;
    }
    return out;
  });
}

/**
 * Probe Google AI Overview (standard SERP + udm=50 AI Mode fallback + udm=forums)
 * directly from the runner using zero-login or optional session cookies.
 */
export async function probeGoogleAiOverviews(page, signals, opts = {}) {
  const maxProbes = Math.max(0, Math.min(5, Number(opts.maxProbes ?? 3)));
  const accountId = String(opts.accountId || '').trim();
  const stats = { probed: 0, ok: 0, ai_mode_ok: 0, forums_ok: 0, captcha: false };

  if (!page || !Array.isArray(signals) || signals.length === 0 || maxProbes === 0) {
    return stats;
  }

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
      await dismissConsentIfPresent(page);
      await sleep(2800);

      if (await isCaptchaOrGate(page)) {
        stats.captcha = true;
        break;
      }

      let extracted = await extractAioFromPage(page, false);
      let cleanText = cleanAioText(extracted.rawText);
      let modeSource = 'serp_aio';

      // Fallback to udm=50 (AI Mode) when standard SERP omits AI Overview
      if (cleanText.length < 80) {
        await jitter(1000, 1800);
        const aiModeUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}&udm=50&hl=en&gl=${encodeURIComponent(gl)}&pws=0`;
        await page.goto(aiModeUrl, { waitUntil: 'domcontentloaded', timeout: 22000 });
        await sleep(3600);
        if (await isCaptchaOrGate(page)) {
          stats.captcha = true;
          break;
        }
        extracted = await extractAioFromPage(page, true);
        cleanText = cleanAioText(extracted.rawText);
        if (cleanText.length >= 80) {
          modeSource = 'udm50_ai_mode';
          stats.ai_mode_ok += 1;
        }
      }

      // Bonus zero-login udm=forums discussion probe on the top 2 targets
      if (i < 2) {
        try {
          const forumsUrl = `https://www.google.com/search?q=${encodeURIComponent(term)}&udm=forums&hl=en&gl=${encodeURIComponent(gl)}&pws=0`;
          await page.goto(forumsUrl, { waitUntil: 'domcontentloaded', timeout: 18000 });
          await sleep(1800);
          if (!(await isCaptchaOrGate(page))) {
            const forumItems = await extractForumsFromPage(page);
            if (forumItems.length > 0) {
              sig.forums = forumItems;
              stats.forums_ok += 1;
            }
          }
        } catch {}
      }

      if (cleanText.length >= 80) {
        sig.ai_overview = {
          query,
          text: cleanText.slice(0, 5000),
          references: extracted.refs || [],
          fetched_at: new Date().toISOString(),
          account_id: accountId || null,
          source: `github_shard_${modeSource}`,
        };
        stats.ok += 1;
      }
    } catch {
      // Non-fatal: continue with remaining signals
    }
  }

  return stats;
}
