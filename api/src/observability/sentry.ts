import * as Sentry from '@sentry/node';
import type { Env } from '../config/env.schema';

/** Initialise Sentry if a DSN is configured. Returns whether it was enabled. */
export function initSentry(env: Env): boolean {
  if (!env.SENTRY_DSN) {
    return false;
  }
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  });
  return true;
}

export function isSentryEnabled(): boolean {
  return Boolean(Sentry.getClient());
}

export { Sentry };
