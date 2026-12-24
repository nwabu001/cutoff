// The web page, driven like a user: main path, every state on purpose,
// labels, contrast and escaping.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startStack, loadPage } from './support/harness.js';
import { config } from '../src/config.js';

test('main path: read a page, save it, ask, queue, calendar, profile', async () => {
  const stack = await startStack();
  const ui = await loadPage(stack.base, { queue: [] });
  try {
    const { $, $$, wait, submit, w } = ui;
    assert.equal($('#model-badge').textContent, config.llm.model);
    assert.match($('#profile-chip').textContent, /Nigeria · 30 yrs · not a student/);
    // empty queue state
    $('.tab[data-view="queue"]').click();
    assert.equal($('#queue-empty').hidden, false);
    $('.tab[data-view="scout"]').click();

    $('#url').value = `${stack.pages.base}/lighthouse`;
    submit('#scout-form');
    assert.equal($('#cancel-btn').hidden, false, 'stop button shows while running');
    assert.equal($('#skeleton').hidden, false, 'loading skeleton shows');
    await wait(() => !$('#report-body').hidden);
    assert.equal($('#run-state').textContent, 'done');
    assert.equal($('#cancel-btn').hidden, true);
    assert.match($('.deadline-card .local').textContent, /Mon 28 Dec 2026, 08:59 Lagos time/);
    assert.equal($('.verdict h3').textContent, 'You can enter.');
    assert.ok($$('#timeline li').length >= 6);
    assert.ok($$('.checklist input').length >= 2);

    $('#save-btn').click();
    assert.equal($('#queue-count').textContent, '1');
    $('#ics-btn').click();
    assert.equal(w.__downloaded, 'lighthouse-agents-challenge.ics');
    $('#copy-btn').click();
    await wait(() => w.__copied);
    assert.match(w.__copied, /Deadline: Mon 28 Dec 2026, 08:59/);

    $('#ask-input').value = 'Can I enter as a team?';
    submit('#ask-form');
    await wait(() => $('.msg.assistant:not(.pending)'));
    assert.match($('.msg.assistant').textContent, /team of up to four/);

    $('.tab[data-view="queue"]').click();
    assert.equal($('#queue-empty').hidden, true);
    assert.match($('#queue').textContent, /Lighthouse Agents Challenge/);
    $('[data-open]').click();
    assert.equal($('#report-body h2').textContent, 'Lighthouse Agents Challenge');
    assert.equal($$('.msg').length, 2, 'saved follow-up comes back with the queue item');

    $('#profile-btn').click();
    assert.equal($('#profile-dialog').open, true);
    $('#profile-form').elements.namedItem('age').value = '31';
    $('#profile-dialog').close('save');
    assert.match($('#profile-chip').textContent, /31 yrs/);
    assert.deepEqual(ui.errors, []);
  } finally {
    ui.close();
    await stack.close();
  }
});

test('sample links start a run in one click', async () => {
  const stack = await startStack();
  const ui = await loadPage(stack.base);
  try {
    const chip = ui.$('.chip-try');
    chip.dataset.url = `${stack.pages.base}/campus-build-week`;
    chip.click();
    await ui.wait(() => !ui.$('#report-body').hidden);
    assert.equal(ui.$('#url').value, `${stack.pages.base}/campus-build-week`);
    assert.deepEqual(ui.errors, []);
  } finally {
    ui.close();
    await stack.close();
  }
});

test('error states: bad link, private link, model failure, server down, rate limit', async () => {
  const stack = await startStack({ failStatus: 500 });
  const ui = await loadPage(stack.base);
  try {
    const { $, wait, submit } = ui;
    $('#url').value = 'https://exa mple';
    submit('#scout-form');
    await wait(() => !$('#notice').hidden);
    assert.match($('#notice').textContent, /not a valid URL/);

    config.fetch.allowPrivateHosts = false;
    $('#url').value = 'http://localhost/admin';
    submit('#scout-form');
    await wait(() => /Private hosts/.test($('#notice').textContent));
    config.fetch.allowPrivateHosts = true;

    $('#url').value = `${stack.pages.base}/lighthouse`;
    submit('#scout-form');
    await wait(() => $('#run-state').textContent === 'failed');
    assert.match($('#notice').textContent, /.+/);
    assert.equal($('#notice').classList.contains('error'), true);

    config.rateLimit.max = 0;
    submit('#scout-form');
    await wait(() => /hourly limit/.test($('#notice').textContent));
    config.rateLimit.max = 1000;
  } finally {
    ui.close();
    await stack.close();
  }
  // Server gone: the page says the app can't be reached instead of crashing.
  const stack2 = await startStack();
  const ui2 = await loadPage(stack2.base);
  await stack2.close();
  try {
    ui2.$('#url').value = 'https://example.com/hack';
    ui2.submit('#scout-form');
    await ui2.wait(() => !ui2.$('#notice').hidden);
    assert.match(ui2.$('#notice').textContent, /could not be reached/);
  } finally {
    ui2.close();
  }
});

test('blocked page: paste its text, get the report, ask, and reopen it from the queue', async () => {
  const stack = await startStack();
  const ui = await loadPage(stack.base, { queue: [] });
  try {
    const { $, wait, submit, w } = ui;
    const url = `${stack.pages.base}/missing-page`;
    $('#url').value = url;
    submit('#scout-form');
    await wait(() => !$('#paste-box').hidden);
    assert.match($('#notice').textContent, /could not read this page/);
    assert.equal($('#paste-open').href, url);

    $('#paste-text').value = 'Too short';
    submit('#paste-box');
    await wait(() => /too short/.test($('#notice').textContent));
    assert.equal($('#paste-box').hidden, false);
    assert.equal($('#paste-text').value, 'Too short', 'pasted text is kept after an error');

    $('#paste-text').value = 'Entries close December 27, 2026 at 11:59 PM PST. Teams of up to four members.';
    submit('#paste-box');
    await wait(() => !$('#report-body').hidden);
    assert.equal($('#paste-box').hidden, true);
    assert.match($('.warnings').textContent, /text you pasted/);

    $('#save-btn').click();
    assert.match(JSON.parse(w.localStorage.getItem('cutoff.queue'))[0].pageText, /Entries close/);
    $('[data-open]').click();
    $('#ask-input').value = 'Teams?';
    submit('#ask-form');
    await wait(() => $('.msg.assistant:not(.pending)'));
    assert.match(stack.llm.requests.at(-1).messages.find((m) => m.role === 'tool').content, /up to four members/);
    assert.deepEqual(ui.errors, []);
  } finally {
    ui.close();
    await stack.close();
  }
});

test('slow model: the slow note shows, and Stop ends the run cleanly', async () => {
  const stack = await startStack({ delayMs: 600 });
  const ui = await loadPage(stack.base, { slowMs: 200 });
  try {
    const { $, wait, submit } = ui;
    $('#url').value = `${stack.pages.base}/lighthouse`;
    submit('#scout-form');
    await wait(() => !$('#slow-note').hidden, 3000);
    $('#cancel-btn').click();
    await wait(() => $('#run-state').textContent === 'stopped');
    assert.match($('#notice').textContent, /Stopped/);
    assert.equal($('#scout-btn').disabled, false);
  } finally {
    ui.close();
    await stack.close();
  }
});

test('no model key: the page says reading is off', async () => {
  const stack = await startStack();
  const prev = config.llm.apiKey;
  const prevBase = config.llm.baseURL;
  config.llm.apiKey = '';
  config.llm.baseURL = 'https://api.example.com/v1';
  const ui = await loadPage(stack.base);
  try {
    await ui.wait(() => !ui.$('#notice').hidden);
    assert.match(ui.$('#notice').textContent, /no model key/);
  } finally {
    config.llm.apiKey = prev;
    config.llm.baseURL = prevBase;
    ui.close();
    await stack.close();
  }
});

test('hostile page text is shown as text, never run', async () => {
  const stack = await startStack();
  const evil = '<img src=x onerror="window.__pwned=1">';
  const report = {
    name: evil, organizer: evil, prize_summary: evil, deadline_text: evil, url: 'javascript:alert(1)',
    deadline: { ok: true, deadline_utc: '2027-01-01T00:00:00Z', in_user_zone: evil, notes: [evil], status: 'open' },
    eligibility: { verdict: 'eligible', summary: evil, reasons: [{ ok: true, text: evil }] },
    eligibility_facts: { format: 'online', location: evil }, submission_checklist: [evil], judging_criteria: [evil],
    sources: [{ claim: evil, quote: evil }], warnings: [evil], confidence: 'high',
  };
  const ui = await loadPage(stack.base, { queue: [{ url: 'javascript:alert(1)', report, conversationId: 'cut_x', history: [] }] });
  try {
    ui.$('.tab[data-view="queue"]').click();
    ui.$('[data-open]').click();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(ui.w.__pwned, undefined);
    assert.equal(ui.$$('#report-body img').length, 0);
    assert.equal(ui.$('.r-sub a').getAttribute('href'), '#');
  } finally {
    ui.close();
    await stack.close();
  }
});

test('every field has a label and every button has a name', async () => {
  const stack = await startStack();
  const ui = await loadPage(stack.base);
  try {
    const { w, $$ } = ui;
    for (const el of $$('input, select, textarea')) {
      const named = el.labels?.length || el.getAttribute('aria-label') || el.closest('label');
      assert.ok(named, `unlabelled field: ${el.outerHTML.slice(0, 80)}`);
    }
    for (const b of $$('button')) assert.ok(b.textContent.trim() || b.getAttribute('aria-label'), `button without a name: ${b.outerHTML.slice(0, 80)}`);
    for (const img of $$('img')) assert.ok(img.hasAttribute('alt'), 'image without alt');
    assert.ok(w.document.documentElement.lang);
    assert.ok(!/\{\{|TODO|lorem/i.test(w.document.body.innerHTML), 'no template or placeholder text');
  } finally {
    ui.close();
    await stack.close();
  }
});

// WCAG contrast of the colour pairs the CSS uses for text.
function hex(c) {
  const v = c.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
}
const lum = (c) => {
  const [r, g, b] = hex(c);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

test('text colours meet WCAG AA contrast in light and dark mode', () => {
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const block = (re) => Object.fromEntries([...css.match(re)[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
  const light = block(/:root \{([\s\S]*?)\n\}/);
  const dark = { ...light, ...block(/prefers-color-scheme: dark\) \{\s*:root \{([\s\S]*?)\n  \}/) };
  const pairs = [['ink', 'bg'], ['ink', 'card'], ['muted', 'bg'], ['muted', 'card'], ['accent-text', 'bg'], ['accent-text', 'accent-soft'], ['ok', 'ok-soft'], ['bad', 'bad-soft'], ['warn', 'warn-soft'], ['info', 'info-soft'], ['bg', 'ink']];
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    for (const [fg, bg] of pairs) {
      const r = ratio(theme[fg], theme[bg]);
      assert.ok(r >= 4.5, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1`);
    }
  }
  assert.ok(ratio('#ffffff', '#c4321b') >= 4.5, 'white on the accent button');
  // Same pair as accent-text on bg above, so it holds in both themes.
  assert.match(css, /\.count \{ background: var\(--accent-text\); color: var\(--bg\);/, 'queue count uses a themed pair');
});
