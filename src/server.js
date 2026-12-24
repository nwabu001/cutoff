import express from 'express';
import * as Sentry from '@sentry/node';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, llmConfigured } from './config.js';
import { runScout } from './agent.js';
import { runFollowUp } from './ask.js';
import { validateUrl } from './tools/fetchPage.js';
import { cleanPastedText, MIN_PASTED_CHARS } from './tools/pastedText.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '500kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'",
  );
  next();
});

// Simple fixed-window rate limit per IP, so a public demo link cannot burn the model budget.
const hits = new Map();
function rateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.start > config.rateLimit.windowMs) hits.set(key, { start: now, count: 1 });
  else if (++entry.count > config.rateLimit.max) {
    res.status(429).json({ error: { code: 'rate_limited', message: 'You have hit the hourly limit for this demo. Try again later.' } });
    return;
  }
  if (hits.size > 5000) hits.clear();
  next();
}

const cleanProfile = (p = {}) => ({
  country: typeof p.country === 'string' ? p.country.slice(0, 60) : undefined,
  age: Number.isFinite(Number(p.age)) && p.age !== '' && p.age !== null ? Math.max(0, Math.min(120, Number(p.age))) : undefined,
  is_student: typeof p.is_student === 'boolean' ? p.is_student : undefined,
  online_only: p.online_only !== false,
  team_mode: p.team_mode === 'team' ? 'team' : 'solo',
  timezone: typeof p.timezone === 'string' && p.timezone.length < 60 ? p.timezone : 'UTC',
});
const cleanId = (v, prefix) => (typeof v === 'string' && /^[A-Za-z0-9_-]{6,80}$/.test(v) ? v : `${prefix}${crypto.randomUUID()}`);

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/config', (_req, res) =>
  res.json({
    model: config.llm.model,
    provider: config.llm.provider,
    strategy: config.agent.strategy,
    sentry: Boolean(config.sentry.dsn),
    llmReady: llmConfigured(),
  }),
);

app.post('/api/scout', rateLimit, async (req, res) => {
  const { url, profile, strategy, userId } = req.body || {};
  const pageText = cleanPastedText(req.body?.pageText);
  try {
    validateUrl(url);
  } catch (err) {
    res.status(400).json({ error: { code: err.code || 'invalid_url', message: err.message } });
    return;
  }
  if (req.body?.pageText && pageText.length < MIN_PASTED_CHARS) {
    res.status(400).json({ error: { code: 'page_text_too_short', message: 'That is too short to be the page. Paste all of its text.' } });
    return;
  }
  if (!llmConfigured()) {
    res.status(503).json({ error: { code: 'llm_not_configured', message: 'The model provider is not set up on this server (LLM_API_KEY is missing).' } });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  const send = (event) => {
    if (!res.writableEnded) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15000);
  try {
    await runScout({
      url,
      pageText,
      profile: cleanProfile(profile),
      strategy: strategy === 'baseline' ? 'baseline' : strategy === 'optimized' ? 'optimized' : undefined,
      userId: cleanId(userId, 'anon_'),
      onEvent: send,
      signal: controller.signal,
    });
  } catch (err) {
    Sentry.captureException(err);
    send({ type: 'error', ok: false, error: { code: 'server_error', message: 'Something went wrong on the server.' } });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

app.post('/api/ask', rateLimit, async (req, res) => {
  const { url, report, question, history, profile, conversationId, userId } = req.body || {};
  if (!question || typeof question !== 'string' || !report || typeof report !== 'object') {
    res.status(400).json({ error: { code: 'bad_request', message: 'A question and a report are needed.' } });
    return;
  }
  try {
    validateUrl(url);
  } catch (err) {
    res.status(400).json({ error: { code: err.code || 'invalid_url', message: err.message } });
    return;
  }
  if (!llmConfigured()) {
    res.status(503).json({ error: { code: 'llm_not_configured', message: 'The model provider is not set up on this server.' } });
    return;
  }
  const out = await runFollowUp({
    url,
    pageText: cleanPastedText(req.body.pageText),
    report,
    question,
    history: Array.isArray(history) ? history : [],
    profile: cleanProfile(profile),
    conversationId: cleanId(conversationId, 'cut_'),
    userId: cleanId(userId, 'anon_'),
  });
  res.status(out.ok ? 200 : 502).json(out);
});

// The page is served from a template so link previews get absolute image URLs.
const indexTemplate = fs.readFileSync(path.join(here, '..', 'public', 'index.html'), 'utf8');
const escAttr = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function renderIndex(req) {
  const origin = (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const repo = /^https:\/\//.test(config.repoUrl) ? `<a href="${escAttr(config.repoUrl)}" rel="noopener">Source code on GitHub</a>` : '';
  return indexTemplate.replaceAll('{{ORIGIN}}', escAttr(origin)).replace('{{REPO_LINK}}', repo);
}
const sendIndex = (req, res) => res.type('html').set('Cache-Control', 'no-cache').send(renderIndex(req));
app.get('/', sendIndex);
app.get('/index.html', sendIndex);
app.use(express.static(path.join(here, '..', 'public'), { maxAge: '1h', index: false }));
app.get(/^\/(?!api\/).*/, sendIndex);

Sentry.setupExpressErrorHandler(app);
// Express needs all four arguments to treat this as an error handler.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'Request too large.' } });
  res.status(500).json({ error: { code: 'server_error', message: 'Something went wrong.' } });
});

export { app };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(config.port, () => console.log(`[cutoff] listening on http://localhost:${config.port}`));
}
