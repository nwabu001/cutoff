#!/usr/bin/env node
/* global document, window */
// Screenshots every screen and state at phone (375 px) and desktop (1440 px)
// width, in light and dark mode, and fails on any browser console error.
//
//   npx playwright install chromium        # once
//   node scripts/screens.js                # local app with the scripted model, no keys needed
//   node scripts/screens.js https://your-app.onrender.com   # the live app (uses the real model)
//
// Pictures go to docs/screens/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'screens');
fs.mkdirSync(outDir, { recursive: true });
const liveBase = process.argv.find((a) => /^https?:\/\//.test(a));
const PROFILE = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };

let stack;
let base = liveBase;
let target = 'https://dev.to/challenges/sentry-2026-12-02';
if (!liveBase) {
  const { startStack } = await import('../test/support/harness.js');
  stack = await startStack({ delayMs: 400 });
  base = stack.base;
  target = `${stack.pages.base}/lighthouse`;
}

// BROWSER_CHANNEL=chrome (or msedge) uses the installed browser instead of Playwright's download.
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
const problems = [];
const shots = [];
const widths = [
  ['phone', { width: 375, height: 812 }],
  ['desktop', { width: 1440, height: 900 }],
];

async function session(label, viewport, scheme, fn) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  // The error step gets a refused link on purpose, and Chrome logs that 400 itself. Anything else counts.
  let expect400 = false;
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (expect400 && /status of 400/.test(m.text()) && m.location().url.endsWith('/api/scout')) return;
    problems.push(`${label}: console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`${label}: page error: ${e.message}`));
  await page.addInitScript((p) => localStorage.setItem('cutoff.profile', JSON.stringify(p)), PROFILE);
  const shot = async (name) => {
    const file = `${label}-${name}.png`;
    await page.screenshot({ path: path.join(outDir, file), fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) problems.push(`${label}-${name}: page is wider than the screen`);
    shots.push(file);
  };
  try {
    await fn(page, shot, () => (expect400 = true));
  } finally {
    await ctx.close();
  }
}

const runs = [];
for (const [wname, viewport] of widths) {
  for (const scheme of ['light', 'dark']) {
    const label = `${wname}-${scheme}`;
    const run = () => session(label, viewport, scheme, async (page, shot, allow400) => {
      const t0 = Date.now();
      await page.goto(base, { waitUntil: 'load' });
      if (scheme === 'light' && wname === 'phone') console.log(`first screen loaded in ${Date.now() - t0} ms`);
      await shot('1-home');
      await page.fill('#url', target);
      await page.click('#scout-btn');
      await page.waitForSelector('#timeline li');
      await shot('2-running');
      await page.waitForSelector('#report-body:not([hidden]) h2', { timeout: 120000 });
      await shot('3-report');
      await page.click('#save-btn');
      await page.fill('#ask-input', 'Can I enter as a team?');
      await page.click('#ask-form button');
      await page.waitForSelector('.msg.assistant:not(.pending)', { timeout: 120000 });
      await shot('4-follow-up');
      await page.click('.tab[data-view="queue"]');
      await shot('5-queue');
      await page.click('#profile-btn');
      await shot('6-profile');
      await page.keyboard.press('Escape');
      await page.click('[data-remove]');
      await shot('7-queue-empty');
      await page.click('.tab[data-view="scout"]');
      // The local stack allows private hosts (its sample pages live on one), so use a link both refuse.
      allow400();
      await page.fill('#url', liveBase ? 'http://localhost/admin' : 'http://user:pass@example.com/');
      await page.click('#scout-btn');
      await page.waitForSelector('#notice:not([hidden])');
      if (await page.locator('#report').isVisible()) problems.push(`${label}: empty report card shows after an error`);
      await shot('8-error');
    });
    runs.push(run);
  }
}
// Side by side against the scripted model; one at a time live, to stay inside the model's rate limits.
if (liveBase) for (const run of runs) await run();
else await Promise.all(runs.map((run) => run()));

// Keyboard only: reach the link box and start a run without a mouse.
await session('keyboard', { width: 1440, height: 900 }, 'light', async (page) => {
  await page.goto(base);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const focused = await page.evaluate(() => document.activeElement?.id);
  if (focused !== 'url') problems.push(`keyboard: skip link did not reach the link box (focus on ${focused})`);
});

await browser.close();
if (stack) await stack.close();
console.log(`${shots.length} screenshots in docs/screens/`);
if (problems.length) {
  console.log('Problems:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('No console errors, no sideways scrolling.');
