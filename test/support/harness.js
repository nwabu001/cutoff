// Starts the real app with a scripted model and the fixture pages, and loads
// the real web page into jsdom so tests can click through it like a user.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { startMockLlm } from './mockLlm.js';
import { startFixtureServer } from '../../bench/fixtureServer.js';
import { config } from '../../src/config.js';
import { resetClient } from '../../src/llm.js';
import { clearFetchCache } from '../../src/tools/fetchPage.js';
import { app } from '../../src/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PROFILE = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo', timezone: 'Africa/Lagos' };

export async function startStack(llmOpts = {}) {
  const llm = await startMockLlm(llmOpts);
  const pages = await startFixtureServer();
  config.llm.baseURL = llm.base;
  config.llm.apiKey = 'test';
  config.fetch.allowPrivateHosts = true;
  config.rateLimit.max = 1000;
  resetClient();
  clearFetchCache();
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    llm,
    pages,
    base,
    async close() {
      await new Promise((r) => server.close(r));
      await llm.close();
      await pages.close();
    },
  };
}

export async function loadPage(base, { profile = PROFILE, slowMs, queue } = {}) {
  const html = await (await fetch(`${base}/`)).text();
  const dom = new JSDOM(html, { url: `${base}/`, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.message));
  w.console.error = (...a) => errors.push(a.join(' '));
  w.fetch = (u, o) => fetch(new URL(u, base), o);
  w.TextDecoder = TextDecoder;
  // Node's fetch refuses jsdom's own AbortSignal, so the page gets Node's, as in a browser where both match.
  w.AbortController = AbortController;
  Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function (v) {
    this.open = false;
    this.returnValue = v ?? '';
    this.dispatchEvent(new w.Event('close'));
  };
  w.Intl = Intl;
  w.navigator.clipboard = { writeText: async (t) => (w.__copied = t) };
  w.URL.createObjectURL = () => 'blob:test';
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () {
    w.__downloaded = this.download;
  };
  if (slowMs) w.__CUTOFF_SLOW_MS = slowMs;
  if (profile) w.localStorage.setItem('cutoff.profile', JSON.stringify(profile));
  if (queue) w.localStorage.setItem('cutoff.queue', JSON.stringify(queue));
  w.eval(fs.readFileSync(path.join(root, 'public/app.js'), 'utf8'));
  const $ = (s) => w.document.querySelector(s);
  const $$ = (s) => [...w.document.querySelectorAll(s)];
  const wait = async (fn, ms = 10000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error(`timed out waiting for: ${fn}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const submit = (sel) => $(sel).dispatchEvent(new w.Event('submit', { cancelable: true }));
  await wait(() => $('#model-badge').textContent !== 'model' || $('#notice').hidden === false, 5000).catch(() => {});
  return { w, $, $$, wait, submit, errors, close: () => w.close() };
}
