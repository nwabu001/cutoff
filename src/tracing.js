// Small helpers that create Sentry Agent Tracing spans by hand, following
// Sentry's gen_ai conventions. Model calls are traced by Sentry's OpenAI
// integration; agent runs and tool calls are traced here.
import * as Sentry from '@sentry/node';
import { config } from './config.js';

const MAX_ATTR = 12_000;
export const clip = (v, n = MAX_ATTR) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > n ? `${s.slice(0, n)}…[${s.length - n} more chars]` : s;
};

export function agentSpan({ agentName, strategy, attributes = {} }, fn) {
  return Sentry.startSpan(
    {
      name: `invoke_agent ${agentName}`,
      op: 'gen_ai.invoke_agent',
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': agentName,
        'gen_ai.provider.name': config.llm.provider,
        'gen_ai.request.model': config.llm.model,
        'cutoff.strategy': strategy,
        ...attributes,
      },
    },
    fn,
  );
}

export function toolSpan({ name, description, args }, fn) {
  return Sentry.startSpan(
    {
      name: `execute_tool ${name}`,
      op: 'gen_ai.execute_tool',
      attributes: {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': name,
        'gen_ai.tool.type': 'function',
        ...(description ? { 'gen_ai.tool.description': description } : {}),
        ...(config.sentry.recordInputs && args !== undefined ? { 'gen_ai.tool.call.arguments': clip(args, 4000) } : {}),
      },
    },
    fn,
  );
}

export function setToolResult(span, result, extra = {}) {
  if (!span) return;
  if (config.sentry.recordOutputs) span.setAttribute('gen_ai.tool.call.result', clip(result, 4000));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null) span.setAttribute(k, v);
}

export function markError(span, type, message) {
  if (!span) return;
  span.setStatus({ code: 2, message: message || type });
  span.setAttribute('error.type', type);
}

export function startConversation(conversationId, userId) {
  if (typeof Sentry.setConversationId === 'function') Sentry.setConversationId(conversationId);
  if (userId) Sentry.setUser({ id: userId });
}
