// Loaded with `node --import ./src/instrument.js` so Sentry can patch the
// openai and http modules before anything else imports them.
import * as Sentry from '@sentry/node';
import { config } from './config.js';

if (config.sentry.dsn) {
  Sentry.init({
    dsn: config.sentry.dsn,
    release: config.release,
    environment: config.sentry.environment,
    tracesSampleRate: config.sentry.tracesSampleRate,
    sendDefaultPii: false,
    debug: config.sentry.debug,
    // Prompts, model outputs and tool results are public hackathon page text,
    // so they are recorded by default. Set SENTRY_RECORD_INPUTS/OUTPUTS=false to drop them.
    dataCollection: {
      genAI: { inputs: config.sentry.recordInputs, outputs: config.sentry.recordOutputs },
    },
    integrations: [
      Sentry.openAIIntegration({
        recordInputs: config.sentry.recordInputs,
        recordOutputs: config.sentry.recordOutputs,
      }),
    ],
    initialScope: {
      tags: { 'cutoff.model': config.llm.model, 'cutoff.provider': config.llm.provider },
    },
  });
  console.log(`[cutoff] Sentry on (${config.sentry.environment}, sample rate ${config.sentry.tracesSampleRate})`);
} else {
  console.log('[cutoff] SENTRY_DSN not set, so traces stay local (the in-app trace panel still works).');
}
