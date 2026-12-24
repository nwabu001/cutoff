// Runs the baseline and optimized agents over the same pages and prints what
// each cost and whether it got the answer right. Every run is also traced to
// Sentry (when SENTRY_DSN is set), tagged with cutoff.strategy, so the
// numbers here can be matched against the AI Agents dashboard.
//
//   npm run bench                     # fixtures, both strategies
//   BENCH_REPEATS=3 npm run bench     # more runs for steadier numbers
//   BENCH_LIVE=1 npm run bench        # also the URLs in bench/live-urls.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';
import { config, llmConfigured } from '../src/config.js';
import { runScout } from '../src/agent.js';
import { clearFetchCache } from '../src/tools/fetchPage.js';
import { FIXTURES } from './fixtures.js';
import { startFixtureServer } from './fixtureServer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repeats = Number(process.env.BENCH_REPEATS || 1);
const delayMs = Number(process.env.BENCH_DELAY_MS || 1500);
const strategies = (process.env.BENCH_STRATEGIES || 'baseline,optimized').split(',');
const only = process.env.BENCH_ONLY ? process.env.BENCH_ONLY.split(',') : null;
const profile = process.env.BENCH_PROFILE
  ? JSON.parse(process.env.BENCH_PROFILE)
  : { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };

if (!llmConfigured()) {
  console.error('Set LLM_API_KEY (and LLM_BASE_URL / LLM_MODEL if not using Groq) before running the bench.');
  process.exit(1);
}

config.fetch.allowPrivateHosts = true; // fixture pages are served from 127.0.0.1
const server = await startFixtureServer();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = FIXTURES.filter((f) => !only || only.includes(f.id)).map((f) => ({ id: f.id, url: `${server.base}${f.path}`, expect: f.expect }));
if (process.env.BENCH_LIVE) {
  const file = path.join(here, 'live-urls.txt');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const url = line.trim();
      if (url && !url.startsWith('#')) targets.push({ id: `live:${new URL(url).hostname}${new URL(url).pathname}`.slice(0, 48), url, expect: null });
    }
  }
}

const rows = [];
console.log(`Model ${config.llm.model} via ${config.llm.baseURL}`);
console.log(`Sentry ${config.sentry.dsn ? 'on' : 'off'} · ${targets.length} pages · ${strategies.join(' vs ')} · ${repeats} repeat(s)\n`);

for (let rep = 1; rep <= repeats; rep++) {
  for (const t of targets) {
    for (const strategy of strategies) {
      clearFetchCache();
      process.stdout.write(`${strategy.padEnd(9)} ${t.id.padEnd(16)} `);
      const out = await runScout({ url: t.url, profile, strategy, userId: 'bench' });
      const got = out.ok ? out.report.deadline?.deadline_utc || null : null;
      const verdict = out.ok ? out.report.eligibility?.verdict || null : null;
      const row = {
        rep,
        page: t.id,
        strategy,
        ok: out.ok,
        error: out.ok ? null : out.error.code,
        deadline_utc: got,
        deadline_right: t.expect ? got === t.expect.deadline_utc : null,
        verdict,
        verdict_right: t.expect ? verdict === t.expect.verdict : null,
        model_calls: out.stats.model_calls,
        tool_calls: out.stats.tool_calls,
        input_tokens: out.stats.input_tokens,
        cached_input_tokens: out.stats.cached_input_tokens,
        output_tokens: out.stats.output_tokens,
        cost_usd: out.stats.cost_usd,
        seconds: Math.round(out.stats.total_ms / 100) / 10,
        page_chars_sent: out.stats.page_chars_sent,
        broken_tool_calls: out.stats.broken_tool_calls,
        repaired_tool_calls: out.stats.repaired_tool_calls,
        conversation_id: out.conversationId,
      };
      rows.push(row);
      console.log(
        `${row.ok ? 'ok ' : 'ERR'} deadline ${row.deadline_right === null ? '-' : row.deadline_right ? '✓' : '✗'} verdict ${row.verdict_right === null ? '-' : row.verdict_right ? '✓' : '✗'}  ` +
          `${String(row.input_tokens).padStart(6)} in ${String(row.output_tokens).padStart(5)} out  ${row.seconds}s  $${row.cost_usd.toFixed(5)}${row.error ? `  (${row.error})` : ''}`,
      );
      await sleep(delayMs);
    }
  }
}

function totals(strategy) {
  const r = rows.filter((x) => x.strategy === strategy);
  const scored = r.filter((x) => x.deadline_right !== null);
  const sum = (k) => r.reduce((a, x) => a + (x[k] || 0), 0);
  const avg = (k) => (r.length ? sum(k) / r.length : 0);
  return {
    strategy,
    runs: r.length,
    failed_runs: r.filter((x) => !x.ok).length,
    deadlines_right: `${scored.filter((x) => x.deadline_right).length}/${scored.length}`,
    verdicts_right: `${scored.filter((x) => x.verdict_right).length}/${scored.length}`,
    avg_input_tokens: Math.round(avg('input_tokens')),
    avg_output_tokens: Math.round(avg('output_tokens')),
    avg_seconds: Math.round(avg('seconds') * 10) / 10,
    avg_cost_usd: Number(avg('cost_usd').toFixed(6)),
    avg_model_calls: Math.round(avg('model_calls') * 10) / 10,
    broken_tool_calls: sum('broken_tool_calls'),
  };
}

const summary = strategies.map(totals);
console.log('\nSummary');
console.table(summary);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(here, 'results');
fs.mkdirSync(outDir, { recursive: true });
const meta = { at: new Date().toISOString(), model: config.llm.model, base_url: config.llm.baseURL, profile, repeats, price_per_m: { input: config.llm.priceInPerM, cached_input: config.llm.priceCachedInPerM, output: config.llm.priceOutPerM } };
fs.writeFileSync(path.join(outDir, `bench-${stamp}.json`), JSON.stringify({ meta, summary, rows }, null, 2));
const md = [
  `# Cutoff bench, ${meta.at}`,
  '',
  `Model: \`${meta.model}\` · ${rows.length} runs · prices used for cost: $${meta.price_per_m.input}/M in, $${meta.price_per_m.cached_input}/M cached in, $${meta.price_per_m.output}/M out`,
  '',
  '| Strategy | Runs | Failed | Deadlines right | Verdicts right | Avg input tokens | Avg output tokens | Avg seconds | Avg cost (USD) | Broken tool calls |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...summary.map((s) => `| ${s.strategy} | ${s.runs} | ${s.failed_runs} | ${s.deadlines_right} | ${s.verdicts_right} | ${s.avg_input_tokens} | ${s.avg_output_tokens} | ${s.avg_seconds} | ${s.avg_cost_usd} | ${s.broken_tool_calls} |`),
  '',
  '| Page | Strategy | OK | Deadline (UTC) | Right | Verdict | Right | Input tokens | Seconds |',
  '|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.page} | ${r.strategy} | ${r.ok ? 'yes' : r.error} | ${r.deadline_utc || '-'} | ${r.deadline_right === null ? '-' : r.deadline_right ? 'yes' : 'no'} | ${r.verdict || '-'} | ${r.verdict_right === null ? '-' : r.verdict_right ? 'yes' : 'no'} | ${r.input_tokens} | ${r.seconds} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(outDir, `bench-${stamp}.md`), md);
console.log(`\nSaved bench/results/bench-${stamp}.md and .json`);

await server.close();
await Sentry.flush(10000);
process.exit(0);
