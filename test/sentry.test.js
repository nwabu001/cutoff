import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startMockLlm } from './support/mockLlm.js';
import { startMockSentry, spansFrom } from './support/mockSentry.js';
import { startFixtureServer } from '../bench/fixtureServer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('traces reach Sentry with agent, model and tool spans', async () => {
  const llm = await startMockLlm();
  const sentry = await startMockSentry();
  const pages = await startFixtureServer();
  try {
    const child = spawn(process.execPath, ['--import', './src/instrument.js', 'test/support/sentryRun.js'], {
      cwd: root,
      env: { ...process.env, SENTRY_DSN: sentry.dsn, LLM_BASE_URL: llm.base, LLM_API_KEY: 'test', LLM_MODEL: 'openai/gpt-oss-120b', CUTOFF_ALLOW_PRIVATE_HOSTS: '1', TEST_PAGE_URL: `${pages.base}/lighthouse` },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const code = await new Promise((r) => child.on('close', r));
    assert.equal(code, 0, stderr);
    assert.match(stdout, /"ok":true,"ask":true/);

    const spans = spansFrom(sentry.envelopes);
    const ops = spans.map((s) => s.op);
    if (process.env.DEBUG_SPANS) console.log(JSON.stringify(spans, null, 1).slice(0, 20000));
    const agents = spans.filter((s) => s.op === 'gen_ai.invoke_agent');
    const chats = spans.filter((s) => s.op === 'gen_ai.chat');
    const tools = spans.filter((s) => s.op === 'gen_ai.execute_tool');
    assert.equal(agents.length, 2, `ops: ${ops.join(',')}`);
    assert.ok(chats.length >= 4, `chat spans: ${chats.length}`);
    assert.ok(chats.every((c) => Number(c.data['gen_ai.usage.input_tokens']) > 0), 'token usage on model spans');
    const toolNames = tools.map((t) => t.data['gen_ai.tool.name']);
    for (const n of ['fetch_page', 'resolve_deadline', 'check_eligibility', 'submit_report', 'search_page']) assert.ok(toolNames.includes(n), `missing tool span ${n}`);
    assert.ok(spans.some((s) => s.data['gen_ai.conversation.id'] === 'cut_test_conversation'), 'conversation id recorded');
    const scout = agents.find((a) => a.data['gen_ai.agent.name'] === 'cutoff-scout');
    assert.equal(scout.data['cutoff.deadline_utc'], '2026-12-28T07:59:00Z');
  } finally {
    await llm.close();
    await sentry.close();
    await pages.close();
  }
});
