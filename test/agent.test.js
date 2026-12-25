import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockLlm } from './support/mockLlm.js';
import { startFixtureServer } from '../bench/fixtureServer.js';
import { config } from '../src/config.js';
import { resetClient } from '../src/llm.js';
import http from 'node:http';
import { runScout } from '../src/agent.js';
import { runFollowUp } from '../src/ask.js';
import { friendlyError } from '../src/llm.js';
import { cleanPastedText } from '../src/tools/pastedText.js';
import { clearFetchCache } from '../src/tools/fetchPage.js';

const profile = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };
const now = '2026-12-22T07:00:00Z';

/** A second site: a page that links to refused rules, and a "proxy" nothing links to. */
async function linkedPages() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    res.writeHead(req.url === '/rules' ? 403 : 200, { 'Content-Type': 'text/html' });
    res.end('<title>Hack</title><p>Entries close December 27, 2026 at 11:59 PM PST.</p><a href="/rules">Official rules</a>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) };
}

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

test('main page unreadable: the run stops, says why, and offers pasting', async () => {
  for (const strategy of ['optimized', 'baseline'])
    await withMocks({}, async ({ pages, llm }) => {
      const out = await runScout({ url: `${pages.base}/missing-page`, profile, strategy, now });
      assert.equal(out.ok, false);
      assert.equal(out.error.code, 'page_unreadable');
      assert.equal(out.error.can_paste, true);
      assert.match(out.error.message, /could not read this page.*404/);
      assert.equal(out.stats.errors[0].code, 'http_404');
      assert.equal(llm.requests.length, 1, 'no more model calls once the page is refused');
    });
});

test('a linked page that fails is named in the report, and confidence drops', async () => {
  const { base, close } = await linkedPages();
  try {
    await withMocks({ fetchFirst: [`${base}/`] }, async ({ llm }) => {
      // First the main page, then its rules link, which is refused.
      llm.fetchFirst.push(`${base}/rules`);
      const out = await runScout({ url: `${base}/`, profile, strategy: 'optimized', now });
      assert.equal(out.ok, true, JSON.stringify(out.error));
      assert.equal(out.stats.errors[0].code, 'http_403');
      assert.match(out.report.warnings[0], /could not open .*\/rules/);
      assert.equal(out.report.confidence, 'medium');
    });
  } finally {
    await close();
  }
});

test('the agent cannot leave the pages it was given, in a read or a follow-up', async () => {
  const proxy = await linkedPages();
  try {
    for (const strategy of ['optimized', 'baseline'])
      await withMocks({ fetchFirst: [`${proxy.base}/proxy`] }, async ({ pages, llm }) => {
        const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy, now });
        assert.equal(out.ok, true, JSON.stringify(out.error));
        assert.equal(out.stats.blocked_fetches, 1);
        const refused = llm.requests[1].messages.find((m) => m.role === 'tool');
        assert.match(refused.content, /link_not_on_page/);
        assert.doesNotMatch(JSON.stringify(out.report.warnings || []), /could not open/);
      });
    await withMocks({ askUrl: `${proxy.base}/proxy` }, async ({ pages, llm }) => {
      const out = await runFollowUp({ conversationId: 'cut_test_1', url: `${pages.base}/lighthouse`, report: { name: 'x', url: `${pages.base}/lighthouse` }, question: 'Teams?', profile });
      assert.equal(out.ok, true);
      assert.match(llm.requests[1].messages.find((m) => m.role === 'tool').content, /link_not_on_page/);
    });
    assert.deepEqual(proxy.hits, [], 'the other site is never contacted');
  } finally {
    await proxy.close();
  }
});

test('a model that keeps refetching one page is moved to a clean report stage', () =>
  withMocks({ refetch: true }, async ({ pages, llm }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.equal(out.stats.duplicate_fetches, 2);
    assert.equal(out.stats.fetches, 1);
    assert.equal(out.stats.rejected_tool_calls, 0);
    const last = llm.requests.at(-1);
    assert.deepEqual(last.tools.map((t) => t.function.name), ['submit_report']);
    assert.doesNotMatch(JSON.stringify(last.messages), /fetch_page|resolve_deadline/, 'no trace of tools it can no longer call');
    assert.match(last.messages[1].content, /Entries close December 27/, 'the page text comes along');
    assert.equal(out.report.deadline.deadline_utc, '2026-12-28T07:59:00Z');
  }));

/** A rules page and an FAQ page, like the ones behind Sentry issue CUTOFF-4. */
async function rulesSite() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/faqs' ? '<title>FAQ</title><p>Teams may have up to four people.</p>' : '<title>Harbour Hack rules</title><p>Submissions are due Jan 25, 2027 @ 5:00pm PST.</p><p>$5,000 in prizes.</p><a href="/faqs">FAQ</a>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { rules: `${base}/rules`, faqs: `${base}/faqs`, close: () => new Promise((r) => server.close(r)) };
}

test('CUTOFF-4 replay: the same calls now end in a full report, not "No report after 8 steps"', async () => {
  const site = await rulesSite();
  const fetch = (url) => ['fetch_page', { url }];
  try {
    const script = [fetch(site.rules), fetch(site.faqs), fetch(site.rules), ['resolve_deadline', { deadline_text: 'Jan 25, 2027 @ 5:00pm PST' }], fetch(site.rules)];
    await withMocks({ script }, async ({ llm }) => {
      const out = await runScout({ url: site.rules, profile, strategy: 'optimized', now });
      assert.equal(out.ok, true, JSON.stringify(out.error));
      assert.equal(out.report.partial, undefined);
      assert.equal(out.stats.rejected_tool_calls, 0);
      assert.equal(llm.requests.length, 4, 'one repeat is enough to move to the report');
    });
  } finally {
    await site.close();
  }
});

test('a run that never gets a valid report returns a partial one: found facts kept, gaps named, nothing invented', async () => {
  const site = await rulesSite();
  const start = [['fetch_page', { url: site.rules }], ['resolve_deadline', { deadline_text: 'Jan 25, 2027 @ 5:00pm PST' }]];
  // Never valid: required fields are missing. It also claims things no page says.
  const badReport = ['submit_report', { name: 'Harbour Hack', organizer: 'Made Up Corp', prize_summary: '$90,000', deadline_text: 'March 3, 2027 at 9:00 AM UTC', eligibility_facts: { format: 'unknown', allowed_countries: [] }, submission_checklist: ['Submit a demo'], sources: [{ claim: 'prize', quote: 'Ninety thousand dollars' }, { claim: 'prize', quote: '$5,000 in prizes.' }] }];
  try {
    await withMocks({ script: [...start, badReport] }, async () => {
      const { ok, report: r, stats } = await runScout({ url: site.rules, profile, strategy: 'optimized', now });
      assert.equal(ok, true);
      assert.equal(stats.model_calls, config.agent.maxSteps, 'it used every step');
      assert.equal(r.partial, true);
      assert.equal(r.confidence, 'low');
      assert.equal(r.deadline_text, 'Jan 25, 2027 @ 5:00pm PST', 'the date on the page wins over the invented one');
      assert.equal(r.deadline.deadline_utc, '2027-01-26T01:00:00Z');
      assert.equal(r.organizer, '');
      assert.equal(r.prize_summary, '');
      assert.deepEqual(r.sources.map((s) => s.quote), ['Jan 25, 2027 @ 5:00pm PST', '$5,000 in prizes.']);
      assert.deepEqual(r.missing, ['who can enter', 'the prizes', 'how it is judged']);
      assert.match(r.warnings[0], /ran out of steps.*Not found: who can enter, the prizes, how it is judged/);
      assert.equal(r.eligibility.verdict, 'unclear');
      assert.doesNotMatch(JSON.stringify(r), /Made Up|90,000|March 3|Ninety/);
    });
    // Nothing but the page was read, and the only date offered is not on it.
    await withMocks({ script: [start[0], ['resolve_deadline', { deadline_text: 'March 3, 2027 at 9:00 AM UTC' }], 'I am done.'] }, async () => {
      const { ok, report: r } = await runScout({ url: site.rules, profile, strategy: 'optimized', now });
      assert.equal(ok, true);
      assert.equal(r.deadline.ok, false);
      assert.equal(r.deadline_text, '');
      assert.equal(r.name, 'Harbour Hack rules');
      assert.deepEqual(r.missing, ['the deadline', 'who can enter', 'the prizes', 'what to submit', 'how it is judged']);
      assert.doesNotMatch(JSON.stringify(r), /March|2027-03/);
    });
    // Known rules that all pass still do not become "You can enter" in an unfinished read.
    await withMocks({ script: [start[0], ['check_eligibility', { facts: { min_age: 18, format: 'online' } }], 'I am done.'] }, async () => {
      const { report: r } = await runScout({ url: site.rules, profile, strategy: 'optimized', now });
      assert.equal(r.partial, true);
      assert.equal(r.eligibility.verdict, 'unclear');
      assert.equal(r.eligibility.reasons.length, 2);
    });
  } finally {
    await site.close();
  }
});

test('a report sent before any page was read is refused', () =>
  withMocks({ skipFetch: true }, async ({ pages, llm }) => {
    const out = await runScout({ url: `${pages.base}/lighthouse`, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.match(llm.requests[1].messages.find((m) => m.role === 'tool').content, /page_not_read/);
    assert.equal(out.report.name, 'Lighthouse Agents Challenge');
  }));

test('pasted text replaces the blocked page, in a read and a follow-up', () =>
  withMocks({}, async ({ pages, llm }) => {
    const url = `${pages.base}/missing-page`;
    const pageText = cleanPastedText('Lighthouse Agents Challenge\nEntries close December 27, 2026 at 11:59 PM PST.\nTeam size: up to four members.');
    const out = await runScout({ url, pageText, profile, strategy: 'optimized', now });
    assert.equal(out.ok, true, JSON.stringify(out.error));
    assert.equal(out.report.deadline.deadline_utc, '2026-12-28T07:59:00Z');
    assert.match(out.report.warnings[0], /text you pasted/);
    assert.match(llm.requests[1].messages.find((m) => m.role === 'tool').content, /Entries close December 27/);
    const before = llm.requests.length;
    const ask = await runFollowUp({ conversationId: 'cut_test_2', url, pageText, report: { name: 'x', url }, question: 'Teams?', profile });
    assert.equal(ask.ok, true);
    assert.match(llm.requests[before + 1].messages.find((m) => m.role === 'tool').content, /up to four members/);
  }));

test('a provider limit is explained without the provider message', () => {
  const err = (status, wait) => Object.assign(new Error('Rate limit reached in organization org_secret'), { status, headers: new Headers(wait ? { 'retry-after': wait } : {}) });
  assert.match(friendlyError(err(429, '20')), /in a minute/);
  assert.match(friendlyError(err(429, '864')), /about 15 minutes/);
  assert.doesNotMatch(friendlyError(err(500)), /org_secret/);
});
