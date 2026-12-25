import OpenAI from 'openai';
import { config } from './config.js';

let client;

export function getClient() {
  if (!client) {
    client = new OpenAI({
      apiKey: config.llm.apiKey || 'not-needed-for-local',
      baseURL: config.llm.baseURL,
      timeout: config.llm.timeoutMs,
      // A 429 says how long to wait and the SDK honours it, so a busy minute slows a run instead of failing it.
      maxRetries: 3,
    });
  }
  return client;
}

export function resetClient() {
  client = undefined;
}

/** The provider checked the model's tool call and refused it. */
export function isRejectedToolCall(err) {
  return err.status === 400 && (err.code === 'tool_use_failed' || /tool call validation failed/i.test(err.message));
}

/** What to tell the user. Provider messages can name the account, so they are never shown as they are. */
export function friendlyError(err) {
  if (isRejectedToolCall(err)) return 'The model kept sending broken tool calls. Try again.';
  if (err.status === 401) return 'The model provider rejected the API key.';
  if (err.status === 429) {
    const seconds = Number(err.headers?.get?.('retry-after')) || 0;
    if (seconds <= 90) return 'The model provider is rate limiting requests. Try again in a minute.';
    return `Cutoff has used up its model requests for now. Try again in about ${Math.ceil(seconds / 60)} minutes.`;
  }
  if (err.status === 413 || /context|too long|maximum.*tokens/i.test(err.message)) return 'The page was too long for the model.';
  if (err.status) return `The model provider returned an error (HTTP ${err.status}). Try again.`;
  return err.message || 'Something went wrong.';
}

/** Cached input tokens are part of inputTokens, but the provider bills them at a lower rate. */
export function costUsd(inputTokens, outputTokens, cachedTokens = 0) {
  const fresh = inputTokens - cachedTokens;
  return (fresh * config.llm.priceInPerM + cachedTokens * config.llm.priceCachedInPerM + outputTokens * config.llm.priceOutPerM) / 1_000_000;
}

const tokenParam = process.env.LLM_TOKEN_PARAM === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens';

/** One chat completion. Sentry's OpenAI integration wraps this call in a gen_ai.chat span. */
export async function chat({ messages, tools, toolChoice, signal }) {
  const params = {
    model: config.llm.model,
    messages,
    temperature: config.llm.temperature,
    [tokenParam]: config.llm.maxOutputTokens,
  };
  if (tools?.length) {
    params.tools = tools;
    params.tool_choice = toolChoice || 'auto';
  }
  const started = Date.now();
  const res = await getClient().chat.completions.create(params, { signal });
  const usage = res.usage || {};
  const inputTokens = usage.prompt_tokens || 0;
  const outputTokens = usage.completion_tokens || 0;
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens || 0;
  return {
    message: res.choices?.[0]?.message || { role: 'assistant', content: '' },
    finishReason: res.choices?.[0]?.finish_reason || 'unknown',
    model: res.model || config.llm.model,
    inputTokens,
    outputTokens,
    cachedTokens,
    cost: costUsd(inputTokens, outputTokens, cachedTokens),
    ms: Date.now() - started,
  };
}
