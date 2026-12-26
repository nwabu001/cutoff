// Cutoff web app. Plain modules, no build step.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeHref = (u) => {
  try {
    const x = new URL(u);
    return ['http:', 'https:'].includes(x.protocol) ? x.toString() : '#';
  } catch {
    return '#';
  }
};

const store = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem(`cutoff.${k}`)) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`cutoff.${k}`, JSON.stringify(v));
    } catch {
      /* private mode or full storage: keep working without saving */
    }
  },
};

const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
let profile = store.get('profile', { timezone: browserTz, online_only: true, team_mode: 'solo' });
let queue = store.get('queue', []);
let userId = store.get('uid', null);
if (!userId) {
  userId = `anon_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  store.set('uid', userId);
}
let current = null; // { report, conversationId, url, pageText, history }
let ticker = null;

const COUNTRIES = ['Nigeria', 'Ghana', 'Kenya', 'South Africa', 'Egypt', 'Morocco', 'Rwanda', 'Uganda', 'Tanzania', 'Ethiopia', 'Cameroon', 'Senegal', "Cote d'Ivoire", 'United States', 'Canada', 'Mexico', 'Brazil', 'Argentina', 'Colombia', 'Chile', 'Peru', 'United Kingdom', 'Ireland', 'France', 'Germany', 'Netherlands', 'Belgium', 'Spain', 'Portugal', 'Italy', 'Switzerland', 'Austria', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Poland', 'Czechia', 'Romania', 'Ukraine', 'Turkey', 'Israel', 'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Pakistan', 'India', 'Bangladesh', 'Sri Lanka', 'Nepal', 'China', 'Hong Kong', 'Taiwan', 'Japan', 'South Korea', 'Singapore', 'Malaysia', 'Indonesia', 'Philippines', 'Vietnam', 'Thailand', 'Australia', 'New Zealand'];

/* ---------- boot ---------- */
async function boot() {
  $('#countries').innerHTML = COUNTRIES.map((c) => `<option value="${esc(c)}">`).join('');
  const zones = typeof Intl.supportedValuesOf === 'function' ? [...new Set([browserTz, ...Intl.supportedValuesOf('timeZone'), 'UTC'])] : [browserTz, 'UTC'];
  $('#tz-select').innerHTML = zones.map((z) => `<option value="${esc(z)}">${esc(z.replace(/_/g, ' '))}</option>`).join('');
  renderProfileChip();
  renderQueue();
  try {
    const cfg = await (await fetch('/api/config')).json();
    $('#model-badge').textContent = cfg.model;
    $('#model-badge').title = `Model: ${cfg.model} (${cfg.provider})`;
    const sb = $('#sentry-badge');
    sb.textContent = cfg.sentry ? 'traced in Sentry' : 'tracing off';
    sb.classList.toggle('on', cfg.sentry);
    if (!cfg.llmReady) showNotice('This server has no model key yet, so reading pages is switched off. The owner needs to set LLM_API_KEY.', true);
  } catch {
    /* offline */
  }
  const pre = new URLSearchParams(location.search).get('url');
  if (pre) $('#url').value = pre;
}

/* ---------- views ---------- */
$$('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('is-active', x === t));
    $('#view-scout').hidden = t.dataset.view !== 'scout';
    $('#view-queue').hidden = t.dataset.view !== 'queue';
    if (t.dataset.view === 'queue') renderQueue();
  }),
);
const showScout = () => $('.tab[data-view="scout"]').click();

/* ---------- profile ---------- */
function profileSummary() {
  const parts = [];
  if (profile.country) parts.push(profile.country);
  if (profile.age) parts.push(`${profile.age} yrs`);
  if (profile.is_student === true) parts.push('student');
  if (profile.is_student === false) parts.push('not a student');
  parts.push(profile.online_only !== false ? 'online only' : 'can travel');
  parts.push(profile.team_mode === 'team' ? 'team' : 'solo');
  parts.push((profile.timezone || browserTz).replace(/_/g, ' '));
  return parts.join(' · ');
}
function renderProfileChip() {
  const set = profile.country || profile.age;
  $('#profile-chip').textContent = set ? profileSummary() : 'Set your country and age to check eligibility';
}
const fld = (name) => $('#profile-form').elements.namedItem(name);
function openProfile() {
  const f = { country: fld('country'), age: fld('age'), timezone: fld('timezone'), team_mode: fld('team_mode'), is_student: fld('is_student'), online_only: fld('online_only') };
  f.country.value = profile.country || '';
  f.age.value = profile.age || '';
  f.timezone.value = profile.timezone || browserTz;
  f.team_mode.value = profile.team_mode || 'solo';
  f.is_student.checked = profile.is_student === true;
  f.online_only.checked = profile.online_only !== false;
  $$('input[name="strategy"]').forEach((r) => (r.checked = r.value === (profile.strategy || 'optimized')));
  $('#profile-dialog').showModal();
}
$('#profile-btn').addEventListener('click', openProfile);
$('#profile-chip').addEventListener('click', openProfile);
$('#profile-dialog').addEventListener('close', () => {
  if ($('#profile-dialog').returnValue !== 'save') return;
  const f = { country: fld('country'), age: fld('age'), timezone: fld('timezone'), team_mode: fld('team_mode'), is_student: fld('is_student'), online_only: fld('online_only') };
  profile = {
    country: f.country.value.trim() || undefined,
    age: f.age.value ? Number(f.age.value) : undefined,
    timezone: f.timezone.value || browserTz,
    team_mode: f.team_mode.value,
    is_student: f.is_student.checked,
    online_only: f.online_only.checked,
    strategy: $$('input[name="strategy"]').find((r) => r.checked)?.value || 'optimized',
  };
  store.set('profile', profile);
  renderProfileChip();
  toast('Profile saved');
});

/* ---------- scout ---------- */
$$('.chip-try').forEach((c) =>
  c.addEventListener('click', () => {
    $('#url').value = c.dataset.url;
    scout(c.dataset.url);
  }),
);
$('#cancel-btn').addEventListener('click', () => activeController?.abort('user'));

const networkMessage = (err) =>
  err?.name === 'TypeError' ? 'Cutoff could not be reached. Check your connection and try again.' : err.message;

$('#scout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#url').value.trim();
  if (!url) return;
  await scout(url);
});

/* Shown when a site refuses robots: the user pastes what they can see. */
function showPasteBox(url) {
  $('#paste-box').dataset.url = url;
  $('#paste-open').href = safeHref(url);
  $('#paste-box').hidden = false;
  $('#notice').scrollIntoView?.({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
$('#paste-text').addEventListener('input', (e) => {
  $('#paste-full').hidden = e.target.value.length < e.target.maxLength;
});
$('#paste-box').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#paste-text').value.trim();
  if (text) await scout($('#paste-box').dataset.url, text);
});

let activeController = null;
async function scout(url, pageText) {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  hideNotice();
  $('#paste-box').hidden = true;
  if (!pageText) $('#paste-text').value = '';
  $('#paste-full').hidden = true;
  $('#how').hidden = true;
  $('#workspace').hidden = false;
  $('#timeline').innerHTML = '';
  $('#run-stats').hidden = true;
  $('#trace-foot').textContent = '';
  $('#skeleton').hidden = false;
  $('#report-body').hidden = true;
  setRunState('running', '');
  $('#slow-note').hidden = true;
  $('#cancel-btn').hidden = false;
  const slowTimer = setTimeout(() => ($('#slow-note').hidden = false), window.__CUTOFF_SLOW_MS || 25000);
  const hardTimer = setTimeout(() => controller.abort('timeout'), 150000);
  const btn = $('#scout-btn');
  btn.disabled = true;
  btn.classList.add('is-busy');
  $('.btn-label', btn).textContent = 'Reading';

  try {
    const res = await fetch('/api/scout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, pageText, profile, strategy: profile.strategy, userId }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error?.message || `Request failed (${res.status}).`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let finished = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = block.split('\n').find((l) => l.startsWith('data: '));
        if (!data) continue;
        const ev = JSON.parse(data.slice(6));
        if (ev.type === 'step') onStep(ev);
        if (ev.type === 'done') {
          finished = true;
          onDone(ev, url, pageText);
        }
        if (ev.type === 'error') {
          finished = true;
          onFail(ev, url);
          if (pageText) $('#paste-box').hidden = false;
        }
      }
    }
    if (!finished) throw new Error('The connection closed before the agent finished.');
  } catch (err) {
    if (controller.signal.aborted) {
      if (activeController === controller) {
        const timedOut = controller.signal.reason === 'timeout';
        setRunState(timedOut ? 'timed out' : 'stopped', 'bad');
        $('#skeleton').hidden = true;
        showNotice(timedOut ? 'The agent took too long, so Cutoff stopped it. Try again, or try the official rules page directly.' : 'Stopped. Paste a link to start again.', timedOut);
        if (pageText) $('#paste-box').hidden = false;
      }
    } else {
      setRunState('failed', 'bad');
      $('#skeleton').hidden = true;
      showNotice(networkMessage(err), true);
      if (pageText) $('#paste-box').hidden = false; // keep what was pasted
    }
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(hardTimer);
    $('#slow-note').hidden = true;
    if (activeController === controller) $('#cancel-btn').hidden = true;
    btn.disabled = false;
    btn.classList.remove('is-busy');
    $('.btn-label', btn).textContent = 'Read it';
  }
}

function setRunState(text, cls) {
  const p = $('#run-state');
  p.textContent = text;
  p.className = `pill ${cls || ''}`;
}

const stepEls = new Map();
function onStep(ev) {
  const key = ev.kind === 'model' ? `m${ev.step}` : `t${ev.id}`;
  let li = stepEls.get(key);
  if (!li || !li.isConnected) {
    li = document.createElement('li');
    stepEls.set(key, li);
    $('#timeline').appendChild(li);
  }
  li.className = ev.status;
  const label =
    ev.kind === 'model'
      ? ev.status === 'running'
        ? 'Thinking'
        : ev.tool_calls?.length
          ? `Decided: ${ev.tool_calls.join(', ')}`
          : 'Answered'
      : { fetch_page: 'Reading the page', resolve_deadline: 'Converting the deadline', check_eligibility: 'Checking eligibility', submit_report: 'Writing the report' }[ev.name] || ev.name;
  const meta = [];
  if (ev.ms != null) meta.push(`${(ev.ms / 1000).toFixed(1)}s`);
  if (ev.input_tokens != null) meta.push(`${fmtNum(ev.input_tokens)}→${fmtNum(ev.output_tokens)} tok`);
  if (ev.result_tokens != null) meta.push(`~${fmtNum(ev.result_tokens)} tok`);
  li.innerHTML = `<span class="ico ${ev.kind}">${ev.kind === 'model' ? 'AI' : 'fn'}</span>
    <span class="what"><b>${esc(ev.kind === 'model' ? ev.name : ev.name)}</b><small>${esc(ev.detail || label)}</small></span>
    <span class="meta">${esc(meta.join(' · '))}</span>`;
}

function onDone(ev, url, pageText) {
  setRunState('done', 'ok');
  const s = ev.stats;
  const stats = [
    ['Time', `${(s.total_ms / 1000).toFixed(1)}s`],
    ['Cost', `$${s.cost_usd.toFixed(4)}`],
    ['Tokens in', fmtNum(s.input_tokens)],
    ['Tokens out', fmtNum(s.output_tokens)],
    ['Model calls', s.model_calls],
    ['Tool calls', s.tool_calls],
  ];
  $('#run-stats').innerHTML = stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  $('#run-stats').hidden = false;
  const extra = [];
  if (s.broken_tool_calls) extra.push(`${s.broken_tool_calls} broken tool call(s) caught`);
  if (s.repaired_tool_calls) extra.push(`${s.repaired_tool_calls} repaired`);
  if (s.duplicate_fetches) extra.push(`${s.duplicate_fetches} repeat fetch(es) skipped`);
  $('#trace-foot').textContent = `Agent: ${ev.strategy === 'baseline' ? 'first version' : 'current'} · conversation ${ev.conversationId}${extra.length ? ` · ${extra.join(', ')}` : ''}`;
  current = { report: ev.report, conversationId: ev.conversationId, url, pageText, history: [] };
  renderReport(current);
}

function onFail(ev, url) {
  setRunState('failed', 'bad');
  $('#skeleton').hidden = true;
  showNotice(ev.error?.message || 'The agent could not finish.', true);
  if (ev.error?.can_paste) showPasteBox(url);
}

/* ---------- report ---------- */
function renderReport(cur) {
  const r = cur.report;
  const d = r.deadline || {};
  const el = $('#report-body');
  const conf = ['high', 'medium', 'low'].includes(r.confidence) ? r.confidence : 'medium';
  const facts = r.eligibility_facts || {};
  const notes = [...(d.notes || [])];
  if (d.computed_by === 'model') notes.push('This deadline was worked out by the model itself (first-version agent), not by the date engine.');
  const v = r.eligibility || { verdict: 'unclear', reasons: [] };
  const vIcon = { eligible: '✓', ineligible: '✕', prizes_blocked: '!', unclear: '?' }[v.verdict] || '?';
  const vTitle = v.summary || { eligible: 'You can enter.', ineligible: 'You cannot enter.', prizes_blocked: 'You can enter but cannot win prizes.', unclear: 'Check the points below.' }[v.verdict];
  const ticks = store.get(`ticks:${cur.url}`, {});
  const reg = r.registration_deadline;
  const warnings = [...(r.warnings || [])];
  const notFound = 'Not found before Cutoff stopped. Check the page.';

  el.innerHTML = `
    <div class="r-head">
      <div>
        <h2>${esc(r.name || 'Untitled hackathon')}</h2>
        <div class="r-sub">
          ${r.organizer ? `<span>${esc(r.organizer)}</span>` : ''}
          ${r.prize_summary ? `<span>🏆 ${esc(r.prize_summary)}</span>` : ''}
          ${facts.format && facts.format !== 'unknown' ? `<span>${esc(facts.format.replace('_', ' '))}${facts.location ? `, ${esc(facts.location)}` : ''}</span>` : ''}
          <a href="${esc(safeHref(cur.url))}" target="_blank" rel="noopener noreferrer">Open page ↗</a>
        </div>
      </div>
      <span class="confidence ${conf}">${r.partial ? 'Incomplete report' : `${esc(conf)} confidence`}</span>
    </div>
    ${r.partial ? `<div class="notes" role="status"><div class="note model">${esc(warnings.shift())}</div></div>` : ''}

    ${
      d.ok
        ? `<div class="deadline-card ${d.status === 'closed' ? 'closed' : d.status === 'closing_soon' ? 'soon' : ''}">
        <div>
          <div class="label">${d.status === 'closed' ? 'Closed' : 'Submission deadline, your time'}</div>
          <div class="local">${esc(d.in_user_zone || '')}</div>
          <div class="source">${esc(r.deadline_text || '')}${d.source_zone ? ` · read as ${esc(d.source_zone)}` : ''}</div>
          ${reg ? `<div class="source">Registration closes ${esc(reg.in_user_zone)}</div>` : ''}
        </div>
        <div class="countdown" id="countdown" data-utc="${esc(d.deadline_utc)}"></div>
      </div>`
        : r.partial && !r.deadline_text
          ? '<div class="note model">Deadline not found. Check the page.</div>'
          : `<div class="note model">Cutoff could not pin down a deadline from "${esc(r.deadline_text || 'nothing')}". Check the page.</div>`
    }
    ${notes.length ? `<div class="notes">${notes.map((n) => `<div class="note ${d.computed_by === 'model' ? 'model' : ''}">${esc(n)}</div>`).join('')}</div>` : ''}

    <section class="verdict ${esc(v.verdict)}">
      <div class="verdict-top"><span class="dot">${vIcon}</span><h3>${esc(vTitle)}</h3></div>
      ${
        v.reasons?.length
          ? `<ul class="reasons">${v.reasons
              .map((x) => `<li><span class="m ${x.ok === true ? 'y' : x.ok === false ? 'n' : 'q'}">${x.ok === true ? '✓' : x.ok === false ? '✕' : '?'}</span><span>${esc(x.text)}</span></li>`)
              .join('')}</ul>`
          : ''
      }
    </section>

    <div class="r-grid">
      <section class="r-section">
        <h4>What to submit</h4>
        <ul class="checklist">${(r.submission_checklist || [])
          .map((c, i) => `<li><label><input type="checkbox" data-i="${i}" ${ticks[i] ? 'checked' : ''}/><span>${esc(c)}</span></label></li>`)
          .join('') || `<li class="muted">${r.partial ? notFound : 'The page does not list requirements.'}</li>`}</ul>
      </section>
      <section class="r-section">
        <h4>How it is judged</h4>
        ${(r.judging_criteria || []).length ? `<ul class="plain">${r.judging_criteria.map((j) => `<li>${esc(j)}</li>`).join('')}</ul>` : `<p class="muted">${r.partial ? notFound : 'Not stated on the page.'}</p>`}
        ${facts.max_team_size ? `<h4 style="margin-top:16px">Team size</h4><p>Up to ${esc(facts.max_team_size)}${facts.solo_allowed ? ', solo allowed' : ''}</p>` : ''}
      </section>
    </div>

    ${
      (r.sources || []).length
        ? `<section class="quotes"><h4 class="r-section" style="margin:0"><span style="font-size:13px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)">From the page</span></h4>${r.sources
            .slice(0, 6)
            .map((s) => `<blockquote>“${esc(s.quote)}”<cite>${esc(s.claim)}</cite></blockquote>`)
            .join('')}</section>`
        : ''
    }
    ${warnings.length ? `<div class="notes warnings">${warnings.map((w) => `<div class="note">${esc(w)}</div>`).join('')}</div>` : ''}

    <div class="actions">
      <button class="btn btn-accent" id="save-btn" type="button">${queue.some((q) => q.url === cur.url) ? 'Saved ✓' : 'Save to queue'}</button>
      ${d.ok ? '<button class="btn btn-ghost" id="ics-btn" type="button">Add to calendar</button>' : ''}
      <button class="btn btn-ghost" id="copy-btn" type="button">Copy summary</button>
    </div>

    <section class="ask">
      <h4>Ask about this hackathon</h4>
      <p class="muted" style="font-size:13px">Answers come from the page itself, with the rule quoted.</p>
      <div class="ask-log" id="ask-log"></div>
      <form class="ask-form" id="ask-form">
        <input id="ask-input" maxlength="500" aria-label="Your question about this hackathon" placeholder="Can I reuse a project I started before?" />
        <button class="btn btn-primary" type="submit">Ask</button>
      </form>
      <div class="suggest">
        <button type="button" class="chip" data-q="Can I reuse a project I started before the hackathon?">Reuse old work?</button>
        <button type="button" class="chip" data-q="How long can the demo video be, and where must it be hosted?">Video rules?</button>
        <button type="button" class="chip" data-q="How and when are prizes paid?">Prize payout?</button>
      </div>
    </section>`;

  $('#skeleton').hidden = true;
  el.hidden = false;
  startCountdown();
  for (const m of cur.history || []) addMsg(m.role, m.content);

  $$('.checklist input', el).forEach((cb) =>
    cb.addEventListener('change', () => {
      const t = store.get(`ticks:${cur.url}`, {});
      t[cb.dataset.i] = cb.checked;
      store.set(`ticks:${cur.url}`, t);
    }),
  );
  $('#save-btn').addEventListener('click', () => {
    saveToQueue(cur);
    $('#save-btn').textContent = 'Saved ✓';
  });
  $('#ics-btn')?.addEventListener('click', () => downloadIcs([cur.report], `${slug(r.name)}.ics`));
  $('#copy-btn').addEventListener('click', async () => {
    await navigator.clipboard.writeText(summaryText(r, cur.url));
    toast('Summary copied');
  });
  $('#ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#ask-input').value.trim();
    if (q) ask(q);
  });
  $$('.suggest .chip', el).forEach((c) => c.addEventListener('click', () => ask(c.dataset.q)));
}

function startCountdown() {
  clearInterval(ticker);
  const box = $('#countdown');
  if (!box) return;
  const target = Date.parse(box.dataset.utc);
  const tick = () => {
    let ms = target - Date.now();
    if (ms <= 0) {
      box.innerHTML = '<div><b>0</b><span>closed</span></div>';
      clearInterval(ticker);
      return;
    }
    const d = Math.floor(ms / 864e5);
    ms -= d * 864e5;
    const h = Math.floor(ms / 36e5);
    ms -= h * 36e5;
    const m = Math.floor(ms / 6e4);
    const s = Math.floor((ms - m * 6e4) / 1000);
    box.innerHTML = [
      [d, 'days'],
      [h, 'hrs'],
      [m, 'min'],
      [s, 'sec'],
    ]
      .map(([n, l]) => `<div><b>${String(n).padStart(2, '0')}</b><span>${l}</span></div>`)
      .join('');
  };
  tick();
  ticker = setInterval(tick, 1000);
}

/* ---------- follow-up ---------- */
function addMsg(role, text, pending = false) {
  const div = document.createElement('div');
  div.className = `msg ${role}${pending ? ' pending' : ''}`;
  div.textContent = text;
  $('#ask-log').appendChild(div);
  return div;
}
async function ask(question) {
  if (!current) return;
  $('#ask-input').value = '';
  addMsg('user', question);
  const wait = addMsg('assistant', 'Checking the page…', true);
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: current.url, pageText: current.pageText, report: current.report, question, history: current.history, profile, conversationId: current.conversationId, userId }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error?.message || 'No answer.');
    wait.className = 'msg assistant';
    wait.textContent = j.answer;
    current.history.push({ role: 'user', content: question }, { role: 'assistant', content: j.answer });
    const saved = queue.find((q) => q.url === current.url);
    if (saved) {
      saved.history = current.history;
      store.set('queue', queue);
    }
  } catch (err) {
    wait.className = 'msg assistant';
    wait.textContent = `Sorry, I couldn't answer that. ${networkMessage(err)}`;
  }
}

/* ---------- queue ---------- */
function saveToQueue(cur) {
  queue = queue.filter((q) => q.url !== cur.url);
  queue.push({ url: cur.url, pageText: cur.pageText, report: cur.report, conversationId: cur.conversationId, history: cur.history || [], savedAt: new Date().toISOString() });
  store.set('queue', queue);
  renderQueue();
  toast('Saved to your queue');
}

function renderQueue() {
  $('#queue-count').textContent = queue.length;
  const hideClosed = $('#hide-closed').checked;
  const hideIneligible = $('#hide-ineligible').checked;
  const now = Date.now();
  const items = queue
    .map((q) => ({ ...q, t: Date.parse(q.report.deadline?.deadline_utc || '') || Infinity }))
    .filter((q) => !(hideClosed && q.t < now))
    .filter((q) => !(hideIneligible && q.report.eligibility?.verdict === 'ineligible'))
    .sort((a, b) => a.t - b.t);
  $('#queue-empty').hidden = items.length > 0;
  $('#queue').innerHTML = items
    .map((q) => {
      const r = q.report;
      const left = q.t - now;
      const days = Number.isFinite(left) ? Math.floor(left / 864e5) : null;
      const when =
        days === null
          ? '<b>?</b><span>no date</span>'
          : left < 0
            ? '<b>✕</b><span>closed</span>'
            : days < 1
              ? `<b>${Math.max(1, Math.floor(left / 36e5))}</b><span>hours</span>`
              : `<b>${days}</b><span>days</span>`;
      const v = r.eligibility?.verdict || 'unclear';
      const vLabel = { eligible: 'Can enter', ineligible: "Can't enter", prizes_blocked: 'No prizes for you', unclear: 'Check rules' }[v];
      return `<li class="q-item">
        <div class="q-when ${left < 0 ? 'closed' : days !== null && days < 3 ? 'soon' : ''}">${when}</div>
        <div class="q-main">
          <h3>${esc(r.name)}</h3>
          <p>${esc(r.deadline?.in_user_zone || r.deadline_text || 'No deadline found')}${r.prize_summary ? ` · ${esc(r.prize_summary)}` : ''}</p>
          <div class="q-tags"><span class="tag ${esc(v)}">${esc(vLabel)}</span>${r.eligibility_facts?.format ? `<span class="tag">${esc(r.eligibility_facts.format.replace('_', ' '))}</span>` : ''}</div>
        </div>
        <div class="q-btns">
          <button class="btn btn-ghost btn-sm" data-open="${esc(q.url)}" type="button">Open</button>
          <button class="btn btn-ghost btn-sm" data-remove="${esc(q.url)}" type="button" aria-label="Remove">Remove</button>
        </div>
      </li>`;
    })
    .join('');
  $$('[data-open]').forEach((b) =>
    b.addEventListener('click', () => {
      const q = queue.find((x) => x.url === b.dataset.open);
      if (!q) return;
      showScout();
      $('#how').hidden = true;
      $('#paste-box').hidden = true;
      hideNotice();
      $('#workspace').hidden = false;
      $('#timeline').innerHTML = '<li><span class="ico tool">↺</span><span class="what"><b>saved</b><small>Opened from your queue</small></span><span class="meta"></span></li>';
      $('#run-stats').hidden = true;
      $('#trace-foot').textContent = '';
      setRunState('saved', 'ok');
      $('#url').value = q.url;
      current = { report: q.report, conversationId: q.conversationId, url: q.url, pageText: q.pageText, history: q.history || [] };
      renderReport(current);
    }),
  );
  $$('[data-remove]').forEach((b) =>
    b.addEventListener('click', () => {
      queue = queue.filter((x) => x.url !== b.dataset.remove);
      store.set('queue', queue);
      renderQueue();
    }),
  );
}
$('#hide-closed').addEventListener('change', renderQueue);
$('#hide-ineligible').addEventListener('change', renderQueue);
$('#export-all').addEventListener('click', () => {
  const reps = queue.map((q) => q.report).filter((r) => r.deadline?.ok && Date.parse(r.deadline.deadline_utc) > Date.now());
  if (!reps.length) return toast('No open deadlines to export');
  downloadIcs(reps, 'cutoff-deadlines.ics');
});
$('#export-md').addEventListener('click', async () => {
  const lines = queue
    .slice()
    .sort((a, b) => (Date.parse(a.report.deadline?.deadline_utc || '') || Infinity) - (Date.parse(b.report.deadline?.deadline_utc || '') || Infinity))
    .map((q, i) => `${i + 1}. ${q.report.name}: ${q.report.deadline?.in_user_zone || q.report.deadline_text || 'no date'} (${q.report.eligibility?.verdict || 'unclear'}) ${q.url}`);
  await navigator.clipboard.writeText(lines.join('\n'));
  toast('Queue copied');
});

/* ---------- calendar ---------- */
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function downloadIcs(reports, filename) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cutoff//Hackathon deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const r of reports) {
    const end = Date.parse(r.deadline.deadline_utc);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${slug(r.name)}-${end}@cutoff`,
      `DTSTAMP:${icsDate(Date.now())}`,
      `DTSTART:${icsDate(end - 60 * 60 * 1000)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsEsc(`Deadline: ${r.name}`)}`,
      `DESCRIPTION:${icsEsc(`Page says: ${r.deadline_text}\n\nTo submit:\n- ${(r.submission_checklist || []).join('\n- ')}\n\n${r.url || ''}`)}`,
      ...(r.url ? [`URL:${icsEsc(r.url)}`] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(`${r.name} closes in 1 day`)}`, 'TRIGGER:-PT23H', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(`${r.name} closes in 3 hours`)}`, 'TRIGGER:-PT2H', 'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Calendar file downloaded');
}

/* ---------- helpers ---------- */
function summaryText(r, url) {
  const v = r.eligibility?.summary || r.eligibility?.verdict || '';
  return [
    `${r.name}${r.prize_summary ? ` (${r.prize_summary})` : ''}`,
    ...(r.partial ? [r.warnings[0]] : []),
    `Deadline: ${r.deadline?.in_user_zone || r.deadline_text || 'not found'}`,
    ...(r.deadline_text ? [`Page says: ${r.deadline_text}`] : []),
    `Eligibility: ${v}`,
    'To submit:',
    ...(r.submission_checklist?.length ? r.submission_checklist.map((c) => `- ${c}`) : ['- not found']),
    url,
  ].join('\n');
}
const slug = (s) => String(s || 'hackathon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const fmtNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
function showNotice(msg, error) {
  const n = $('#notice');
  n.textContent = msg;
  n.className = `notice${error ? ' error' : ''}`;
  n.hidden = false;
}
function hideNotice() {
  $('#notice').hidden = true;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2200);
}

boot();
