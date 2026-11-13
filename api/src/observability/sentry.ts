import * as Sentry from '@sentry/node';
import type { Breadcrumb, Event } from '@sentry/node';
import type { Env } from '../config/env.schema';

/**
 * What Sentry may read off an incoming request: the method and the URL, and
 * nothing that identifies a person or carries a credential.
 *
 * Sentry 10's default collects the request HEADERS (the caller's bearer token),
 * the COOKIES and the QUERY STRING — measured by pointing the API at a local fake
 * ingest endpoint during the 8 → 10 upgrade. The query string is not harmless
 * here: discovery sends a parent's area (`near=`) and a phone number can be
 * typed into any search. And the published privacy policy does not name Sentry
 * as a processor at all, so whatever reaches it reaches an undisclosed third
 * party. This turns collection off; `scrubEvent` is the guarantee after it.
 */
const REQUEST_DATA = {
  cookies: false,
  data: false,
  headers: false,
  ip: false,
  query_string: false,
  url: true,
} as const;

/**
 * Span / breadcrumb attributes never sent. OpenTelemetry's HTTP instrumentation
 * records the client's address, user agent, every request header and the raw
 * query; none of it helps diagnose an error and all of it describes a person.
 */
const DROP_ATTRIBUTE =
  /^http\.(request|response)\.header\.|(^|\.)(client_ip|client\.address|client\.port|peer\.ip|peer\.port|user_agent|user_agent\.original|query)$/;

/** Attributes that hold a URL or a request target, whose query string must go. */
const URL_ATTRIBUTE = /(^|\.)(url|full|target)$/;

/** A URL or path without its query string or fragment. */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

function scrubAttributes(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const key of Object.keys(data)) {
    if (DROP_ATTRIBUTE.test(key)) {
      delete data[key];
      continue;
    }
    const value = data[key];
    if (typeof value === 'string' && URL_ATTRIBUTE.test(key)) data[key] = stripQuery(value);
  }
}

/**
 * Strip an outgoing event to what an error report needs: what failed, where in
 * the code, and which route — never who asked or what they sent. Applied to
 * errors AND traces, because a trace carries the same request attributes.
 */
export function scrubEvent<T extends Event>(event: T): T {
  if (event.request) {
    const { method, url } = event.request;
    event.request = { method, url: url ? stripQuery(url) : undefined };
  }
  delete event.user;
  scrubAttributes(event.contexts?.trace?.data as Record<string, unknown> | undefined);
  for (const span of event.spans ?? []) {
    scrubAttributes(span.data as Record<string, unknown> | undefined);
    if (span.description?.includes('://')) span.description = stripQuery(span.description);
  }
  for (const crumb of event.breadcrumbs ?? []) scrubBreadcrumb(crumb);
  return event;
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  scrubAttributes(crumb.data as Record<string, unknown> | undefined);
  return crumb;
}

/** The options `initSentry` passes, exported so the wiring itself is testable. */
export function sentryOptions(env: Env): Sentry.NodeOptions {
  return {
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    // The default, stated: never attach IPs, cookies or user identity.
    sendDefaultPii: false,
    integrations: [Sentry.requestDataIntegration({ include: REQUEST_DATA })],
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
  };
}

/** Initialise Sentry if a DSN is configured. Returns whether it was enabled. */
export function initSentry(env: Env): boolean {
  if (!env.SENTRY_DSN) {
    return false;
  }
  Sentry.init(sentryOptions(env));
  return true;
}

export function isSentryEnabled(): boolean {
  return Boolean(Sentry.getClient());
}

export { Sentry };
