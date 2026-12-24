import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockLlm } from './support/mockLlm.js';
import { startFixtureServer } from '../bench/fixtureServer.js';
import { config } from '../src/config.js';
import { resetClient } from '../src/llm.js';
import { runScout } from '../src/agent.js';
import { clearFetchCache } from '../src/tools/fetchPage.js';

const profile = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };
const now = '2026-12-22T07:00:00Z';

async function withMocks(opts, fn) {
  const llm = await startMockLlm(opts);
  const pages = await startFixtureServer();
  config.llm.baseURL = llm.base;
  config.llm.apiKey = 'test';
  config.fetch.allowPrivateHosts = true;
  resetClient();
  clearFetchCache();
  try {
    await fn({ llm, pages });
  } finally {
    await llm.close();
    await pages.close();
  }
}

test('optimized agent: deadline from the resolver, eligibility from the checker', () =>
  withMocks({}, async ({ pages, llm }) => {
    const events = [];
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now, onEvent: (e) => events.push(e) });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.equal(out.report.deadline.deadline_utc, '2026-12-28T07:59:00Z');
    assert.equal(out.report.deadline.computed_by, 'resolver');
    assert.match(out.report.deadline.in_user_zone, /Mon 28 Dec 2026, 08:59/);
    assert.equal(out.report.eligibility.verdict, 'eligible');
    assert.equal(out.stats.model_calls, 3);
    assert.equal(out.stats.tool_calls, 4);
    assert.ok(out.stats.input_tokens > 0 && out.stats.cost_usd > 0);
    assert.ok(events.some((e) => e.type === 'done'));
    assert.ok(events.filter((e) => e.kind === 'tool' && e.status === 'done').length === 4);
    // The page sent to the model is the focused text, not raw HTML.
    const toolMsg = llm.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(!toolMsg.content.includes('<script'));
    assert.ok(toolMsg.content.length < 8000);
  }));

test('optimized agent repairs a broken tool call and nudges plain-text answers', () =>
  withMocks({ brokenArgsOnce: true }, async ({ pages }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true);
    assert.equal(out.stats.repaired_tool_calls, 1);
  }).then(() =>
    withMocks({ plainTextOnce: true }, async ({ pages }) => {
      const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
      assert.equal(out.ok, true);
      assert.equal(out.stats.nudges, 1);
    }),
  ));

test('optimized agent: null for an optional field is allowed, and a refused tool call is retried', async () => {
  await withMocks({ nullHint: true }, async ({ pages, llm }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.equal(out.report.deadline.deadline_utc, '2026-12-28T07:59:00Z');
    const params = (name) => llm.requests[0].tools.find((t) => t.function.name === name).function.parameters.properties;
    assert.deepEqual(params('resolve_deadline').timezone_hint.type, ['string', 'null']);
    assert.equal(params('resolve_deadline').deadline_text.type, 'string', 'required fields stay strict');
  });
  await withMocks({ rejectToolCalls: 1 }, async ({ pages }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.equal(out.stats.rejected_tool_calls, 1);
  });
  await withMocks({ rejectToolCalls: 9 }, async ({ pages }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, false);
    assert.match(out.error.message, /broken tool calls/);
  });
});

test('baseline agent: raw HTML in, model-made deadline out, and it breaks on bad JSON', () =>
  withMocks({}, async ({ pages, llm }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'baseline', now });
    assert.equal(out.ok, true);
    assert.equal(out.report.deadline.computed_by, 'model');
    assert.equal(out.report.deadline.deadline_utc, '2026-12-27T23:59:00Z');
    const toolMsg = llm.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolMsg.content.includes('<script'));
    assert.ok(out.stats.page_chars_sent > 30000);
  }).then(() =>
    withMocks({ brokenArgsOnce: true }, async ({ pages }) => {
      const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'baseline', now });
      assert.equal(out.ok, false);
      assert.equal(out.error.code, 'invalid_tool_arguments');
    }),
  ));

test('fetch errors become tool results, not crashes', () =>
  withMocks({}, async ({ pages }) => {
    const out = await runScout({ url: `${pages.base}/missing-page`, profile, strategy: 'optimized', now });
    // The mock still submits a report; the fetch error is recorded.
    assert.equal(out.stats.errors[0].code, 'http_404');
    // The user is told, and the report no longer claims high confidence.
    assert.match(out.report.warnings[0], /could not open .*missing-page/);
    assert.equal(out.report.confidence, 'medium');
  }));
