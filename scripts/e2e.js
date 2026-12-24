#!/usr/bin/env node
// End-to-end check of the main path against a running Cutoff, local or live.
// It does what the demo video does: open the page, read one hackathon, ask a
// follow-up, and check every step. Runs the path several times and times it.
//
//   node scripts/e2e.js https://your-app.onrender.com
//   node scripts/e2e.js http://localhost:3000 --url https://dev.to/challenges/sentry-2026-12-02 --runs 3

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3000').replace(/\/$/, '');
const opt = (name, d) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};
const target = opt('url', 'https://dev.to/challenges/sentry-2026-12-02');
const runs = Number(opt('runs', 3));
const expectUtc = opt('expect-utc', target.includes('sentry-2026-12-02') ? '2026-12-28T07:59:00Z' : '');
const profile = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };

export async function runOnce({ base, target, expectUtc, profile, log = () => {}, checkPrivateBlock = true }) {
  const t = {};
  const check = (ok, msg) => {
    if (!ok) throw new Error(msg);
    log(`  ✓ ${msg}`);
  };
  let s = Date.now();
  const home = await fetch(`${base}/`);
  const html = await home.text();
  t.page_ms = Date.now() - s;
  check(home.status === 200 && /cutoff/i.test(html), `home page loads (${t.page_ms} ms)`);
  check(!/\{\{ORIGIN\}\}/.test(html) && /og:image" content="https?:\/\//.test(html), 'link preview tags are filled in');
  for (const asset of ['/styles.css', '/app.js', '/favicon.svg', '/og.png']) {
    const r = await fetch(`${base}${asset}`);
    check(r.status === 200, `${asset} is served`);
  }
  const cfg = await (await fetch(`${base}/api/config`)).json();
  check(cfg.llmReady === true, `model is configured (${cfg.model})`);
  log(`  · Sentry tracing ${cfg.sentry ? 'on' : 'OFF'}`);

  s = Date.now();
  const res = await fetch(`${base}/api/scout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: target, profile, userId: 'e2e_check' }),
  });
  check(res.status === 200, `scout request accepted (${res.status})`);
  const body = await res.text();
  t.scout_ms = Date.now() - s;
  const events = body
    .split('\n\n')
    .map((b) => b.split('\n').find((l) => l.startsWith('data: ')))
    .filter(Boolean)
    .map((l) => JSON.parse(l.slice(6)));
  const steps = events.filter((e) => e.type === 'step');
  const done = events.find((e) => e.type === 'done');
  const failed = events.find((e) => e.type === 'error');
  check(!failed, failed ? `agent failed: ${failed.error?.message}` : 'agent finished without errors');
  check(Boolean(done), `report arrived after ${(t.scout_ms / 1000).toFixed(1)} s and ${steps.length} live steps`);
  const r = done.report;
  check(r.deadline?.ok, `deadline found: ${r.deadline?.in_user_zone}`);
  if (expectUtc) check(r.deadline.deadline_utc === expectUtc, `deadline is ${expectUtc}`);
  check(['eligible', 'ineligible', 'prizes_blocked', 'unclear'].includes(r.eligibility?.verdict), `eligibility verdict: ${r.eligibility?.verdict}`);
  check((r.submission_checklist || []).length > 0, `${r.submission_checklist.length} things to submit`);
  check((r.sources || []).length > 0, `${r.sources.length} quotes from the page`);

  s = Date.now();
  const ask = await fetch(`${base}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: target, report: r, question: 'Can I enter as a team?', conversationId: done.conversationId, profile, userId: 'e2e_check' }),
  });
  const a = await ask.json();
  t.ask_ms = Date.now() - s;
  check(a.ok && a.answer?.length > 10, `follow-up answered in ${(t.ask_ms / 1000).toFixed(1)} s`);

  if (checkPrivateBlock) {
    const bad = await fetch(`${base}/api/scout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://localhost/' }) });
    check(bad.status === 400, 'a private address is refused with a clear error');
  }
  return { ...t, tokens_in: done.stats.input_tokens, cost_usd: done.stats.cost_usd, conversation: done.conversationId };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Cutoff e2e · ${base} · reading ${target} · ${runs} run(s)\n`);
  const results = [];
  let failedRuns = 0;
  for (let i = 1; i <= runs; i++) {
    console.log(`Run ${i}`);
    try {
      results.push(await runOnce({ base, target, expectUtc, profile, log: console.log, checkPrivateBlock: !args.includes('--skip-private-check') }));
    } catch (err) {
      failedRuns++;
      console.log(`  ✗ ${err.message}`);
    }
    console.log('');
  }
  if (results.length) console.table(results);
  console.log(failedRuns ? `${failedRuns} of ${runs} runs FAILED` : `All ${runs} runs passed`);
  process.exit(failedRuns ? 1 : 0);
}
