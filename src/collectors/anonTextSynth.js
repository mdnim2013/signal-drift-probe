/**
 * Neutral signed-out text synthesis helper for grounded editorial briefs.
 * Opens a fresh browser context per call (1 turn per session) with strict
 * per-run cap, refusal filtering, and 2-failure circuit breaker.
 */

import { chromium } from 'playwright';
import fs from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min = 3000, max = 5000) => sleep(min + Math.floor(Math.random() * (max - min)));

const MAX_CALLS_PER_RUN = Math.max(1, Math.min(8, Number(process.env.MAX_ANON_PER_RUN || 4)));

let runCallCount = 0;
let consecutiveFailures = 0;
let circuitTripped = false;

const REFUSAL_PATTERNS = [
  /i\s+cannot\s+browse\s+the\s+web/i,
  /i\s+don['’]t\s+have\s+access\s+to\s+real[- ]time/i,
  /as\s+an\s+ai\s+language\s+model/i,
  /sign\s+in\s+to\s+continue/i,
  /verify\s+you\s+are\s+human/i,
];

function resolveChromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return undefined;
}

export function getAnonSynthStats() {
  return {
    calls: runCallCount,
    cap: MAX_CALLS_PER_RUN,
    consecutive_failures: consecutiveFailures,
    circuit_tripped: circuitTripped,
  };
}

export async function synthesizeDraftAnon(prompt, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs || 38000);
  if (circuitTripped) {
    return { ok: false, text: '', error: 'circuit_tripped' };
  }
  if (runCallCount >= MAX_CALLS_PER_RUN) {
    return { ok: false, text: '', error: 'run_cap_reached' };
  }
  if (runCallCount > 0) {
    await jitter(3000, 5000);
  }
  runCallCount += 1;

  const executablePath = resolveChromePath();
  let browser = null;
  let context = null;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-blink-features=AutomationControlled',
      ],
    });
    context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
      locale: 'en-US',
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    await page.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded', timeout: 25000 });
    await sleep(2200);

    // Dismiss consent / welcome modals if shown
    for (const sel of [
      'button:has-text("Accept all")',
      'button:has-text("Reject all")',
      'button:has-text("Got it")',
      'button:has-text("No thanks")',
      'button:has-text("Stay signed out")',
    ]) {
      const btn = page.locator(sel).first();
      if (await btn.isVisible({ timeout: 600 }).catch(() => false)) {
        await btn.click({ timeout: 1200 }).catch(() => {});
        await sleep(500);
      }
    }

    const inputSel = 'div.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], [role="textbox"][contenteditable="true"], textarea';
    const editor = page.locator(inputSel).first();
    await editor.waitFor({ state: 'visible', timeout: 14000 });
    await editor.click();
    await page.keyboard.insertText(String(prompt || '').slice(0, 14000));
    await sleep(400);

    const sendBtn = page.locator('button[aria-label*="Send" i], button.send-button').first();
    if (await sendBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }

    // Poll until response stabilizes
    const deadline = Date.now() + Math.max(15000, timeoutMs - 8000);
    let lastText = '';
    let stableTicks = 0;

    while (Date.now() < deadline) {
      await sleep(1100);
      const current = await page.evaluate(() => {
        const nodes = Array.from(
          document.querySelectorAll('model-response .markdown, message-content .markdown, .response-content .markdown, model-response')
        );
        if (nodes.length === 0) return '';
        const last = nodes[nodes.length - 1];
        return (last.innerText || '').trim();
      });

      const isGenerating = await page.locator('button[aria-label*="Stop" i]').first().isVisible({ timeout: 200 }).catch(() => false);
      if (current.length >= 120 && current === lastText && !isGenerating) {
        stableTicks += 1;
        if (stableTicks >= 2) break;
      } else {
        stableTicks = 0;
        lastText = current;
      }
    }

    const cleaned = String(lastText || '').trim();
    if (cleaned.length < 120 || REFUSAL_PATTERNS.some((re) => re.test(cleaned))) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 2) circuitTripped = true;
      return { ok: false, text: '', error: cleaned.length < 120 ? 'empty_response' : 'refusal_detected' };
    }

    consecutiveFailures = 0;
    return { ok: true, text: cleaned, error: null };
  } catch (err) {
    consecutiveFailures += 1;
    if (consecutiveFailures >= 2) circuitTripped = true;
    return { ok: false, text: '', error: err?.message || 'synth_error' };
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
}
