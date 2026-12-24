// Central configuration. Everything comes from environment variables so the
// same build runs locally, in the bench, and on any host.

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));

// A DSN with a bad paste (say, a missing "https:") is ignored by Sentry without an
// error, so treat it as not set: the app must not claim to be traced when it isn't.
export function cleanDsn(raw) {
  const dsn = String(raw || '').trim();
  if (!dsn || /^https?:\/\/[^@\s/]+@[^/\s]+\/\S+$/.test(dsn)) return dsn;
  console.warn('[cutoff] SENTRY_DSN is not a valid DSN (it should look like https://key@host/project), so tracing is OFF.');
  return '';
}

export const config = {
  port: num(process.env.PORT, 3000),
  env: process.env.NODE_ENV || 'development',
  release: process.env.CUTOFF_RELEASE || 'cutoff@1.0.0',
  // Public address of the deployed app (for link previews) and the code repository.
  publicUrl: process.env.PUBLIC_URL || '',
  repoUrl: process.env.REPO_URL || '',

  // Any OpenAI-compatible endpoint: Groq, OpenRouter, Together, Ollama, vLLM, OpenAI.
  llm: {
    baseURL: process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'openai/gpt-oss-120b',
    // Provider label for Sentry's gen_ai.provider.name on our manual spans.
    provider: process.env.LLM_PROVIDER || 'groq',
    temperature: num(process.env.LLM_TEMPERATURE, 0),
    maxOutputTokens: num(process.env.LLM_MAX_OUTPUT_TOKENS, 1800),
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 60000),
    // USD per 1M tokens, used for our own cost estimate (Sentry also prices known models).
    priceInPerM: num(process.env.LLM_PRICE_INPUT_PER_M, 0.33),
    priceCachedInPerM: num(process.env.LLM_PRICE_CACHED_INPUT_PER_M, 0.17),
    priceOutPerM: num(process.env.LLM_PRICE_OUTPUT_PER_M, 0.71),
  },

  agent: {
    // "optimized" is the fixed agent. "baseline" is the first version, kept so the
    // traces of both can be compared side by side in Sentry.
    strategy: process.env.CUTOFF_STRATEGY === 'baseline' ? 'baseline' : 'optimized',
    maxSteps: num(process.env.CUTOFF_MAX_STEPS, 8),
    maxFetches: num(process.env.CUTOFF_MAX_FETCHES, 3),
  },

  fetch: {
    timeoutMs: num(process.env.FETCH_TIMEOUT_MS, 15000),
    maxBytes: num(process.env.FETCH_MAX_BYTES, 3_000_000),
    // Only the bench turns this on, to serve fixture pages from 127.0.0.1.
    allowPrivateHosts: bool(process.env.CUTOFF_ALLOW_PRIVATE_HOSTS, false),
    cacheTtlMs: num(process.env.FETCH_CACHE_TTL_MS, 10 * 60 * 1000),
  },

  sentry: {
    dsn: cleanDsn(process.env.SENTRY_DSN),
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    tracesSampleRate: num(process.env.SENTRY_TRACES_SAMPLE_RATE, 1.0),
    recordInputs: bool(process.env.SENTRY_RECORD_INPUTS, true),
    recordOutputs: bool(process.env.SENTRY_RECORD_OUTPUTS, true),
    debug: bool(process.env.SENTRY_DEBUG, false),
  },

  rateLimit: {
    windowMs: num(process.env.RATE_LIMIT_WINDOW_MS, 60 * 60 * 1000),
    max: num(process.env.RATE_LIMIT_MAX, 30),
  },
};

export const llmConfigured = () => Boolean(config.llm.apiKey) || /localhost|127\.0\.0\.1/.test(config.llm.baseURL);
