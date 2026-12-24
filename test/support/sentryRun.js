// Child process for the Sentry test: runs with --import ../../src/instrument.js
// so the OpenAI integration is active, then flushes everything to the mock DSN.
import * as Sentry from '@sentry/node';
import { config } from '../../src/config.js';
import { runScout } from '../../src/agent.js';
import { runFollowUp } from '../../src/ask.js';

config.fetch.allowPrivateHosts = true;
const profile = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };
const out = await runScout({ url: process.env.TEST_PAGE_URL, profile, strategy: 'optimized', conversationId: 'cut_test_conversation', userId: 'anon_test', now: '2026-12-22T07:00:00Z' });
const ask = await runFollowUp({ url: process.env.TEST_PAGE_URL, report: out.report, question: 'Can I enter as a team?', conversationId: 'cut_test_conversation', userId: 'anon_test', profile });
await Sentry.flush(8000);
console.log(JSON.stringify({ ok: out.ok, ask: ask.ok }));
