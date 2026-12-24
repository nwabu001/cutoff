// The demo path, three times in a row, against the real server with the
// scripted model. The same script runs against the live app after launch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startStack, PROFILE } from './support/harness.js';
import { runOnce } from '../scripts/e2e.js';

test('demo path runs three times in a row with no stall', async () => {
  const stack = await startStack();
  try {
    const times = [];
    for (let i = 0; i < 3; i++) {
      const started = Date.now();
      const out = await runOnce({ base: stack.base, target: `${stack.pages.base}/lighthouse`, expectUtc: '2026-12-28T07:59:00Z', profile: PROFILE, checkPrivateBlock: false });
      times.push(Date.now() - started);
      assert.ok(out.conversation.startsWith('cut_'));
    }
    assert.ok(Math.max(...times) < 5000, `slowest run ${Math.max(...times)} ms`);
  } finally {
    await stack.close();
  }
});
