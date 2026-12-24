import test from 'node:test';
import assert from 'node:assert/strict';
import { startMockLlm } from './support/mockLlm.js';
import { startFixtureServer } from '../bench/fixtureServer.js';
import { config } from '../src/config.js';
import { resetClient } from '../src/llm.js';
import { app } from '../src/server.js';

function listen() {
  return new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r({ base: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((c) => s.close(c)) }));
  });
}

test('HTTP API: scout streams steps, ask answers, bad input is refused', async () => {
  const llm = await startMockLlm();
  const pages = await startFixtureServer();
  config.llm.baseURL = llm.base;
  config.llm.apiKey = 'test';
  config.fetch.allowPrivateHosts = true;
  resetClient();
  const srv = await listen();
  try {
    const cfg = await (await fetch(`${srv.base}/api/config`)).json();
    assert.equal(cfg.llmReady, true);

    const res = await fetch(`${srv.base}/api/scout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${pages.base}/lighthouse`, profile: { country: 'Nigeria', age: 30, is_student: false, timezone: 'Africa/Lagos' } }),
    });
    assert.equal(res.headers.get('content-type').startsWith('text/event-stream'), true);
    const text = await res.text();
    const events = text.split('\n\n').filter((b) => b.startsWith('event:')).map((b) => JSON.parse(b.split('\ndata: ')[1]));
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, text.slice(0, 500));
    assert.equal(done.report.deadline.deadline_utc, '2026-12-28T07:59:00Z');
    assert.ok(events.filter((e) => e.type === 'step').length >= 6);

    const ask = await fetch(`${srv.base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${pages.base}/lighthouse`, report: done.report, question: 'Can I enter as a team?', conversationId: done.conversationId }),
    });
    const ans = await ask.json();
    assert.equal(ans.ok, true);
    assert.match(ans.answer, /team of up to four/);

    const bad = await fetch(`${srv.base}/api/scout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'javascript:alert(1)' }) });
    assert.equal(bad.status, 400);
    config.fetch.allowPrivateHosts = false;
    const priv = await fetch(`${srv.base}/api/scout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://localhost/admin' }) });
    assert.equal(priv.status, 400);
    const page = await fetch(`${srv.base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  } finally {
    config.fetch.allowPrivateHosts = true;
    await srv.close();
    await llm.close();
    await pages.close();
  }
});
