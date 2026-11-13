import type { Breadcrumb, Event } from '@sentry/node';
import type { Env } from '../config/env.schema';

// Capture what the RequestData integration is configured with, without
// replacing anything else on the SDK.
const requestData = jest.fn();
jest.mock('@sentry/node', () => {
  const actual = jest.requireActual('@sentry/node');
  return {
    ...actual,
    requestDataIntegration: (opts: unknown) => {
      requestData(opts);
      return actual.requestDataIntegration(opts);
    },
  };
});

import { scrubBreadcrumb, scrubEvent, sentryOptions, stripQuery } from './sentry';

/**
 * An event shaped exactly like what Sentry 10 sent for an authenticated request
 * that failed, captured from the real API pointed at a local fake ingest
 * endpoint. Every value a person could be identified by, or that would let
 * someone act as them, is planted here — and none of it may leave.
 */
const SECRETS = ['SECRET-JWT-TOKEN', 'SECRET-COOKIE', '203.0.113.77', '244556677', 'ebzzg', 'curl/8.5.0'];

function capturedEvent(): Event {
  return {
    transaction: 'GET /teachers',
    request: {
      method: 'GET',
      url: 'http://localhost:3100/teachers?levelId=3&near=ebzzg&phone=%2B233244556677',
      query_string: 'levelId=3&near=ebzzg&phone=%2B233244556677',
      headers: {
        host: 'localhost:3100',
        'user-agent': 'curl/8.5.0',
        authorization: 'Bearer SECRET-JWT-TOKEN',
        cookie: 'sid=SECRET-COOKIE',
      },
      cookies: { sid: 'SECRET-COOKIE' },
    },
    user: { ip_address: '203.0.113.77' },
    contexts: {
      trace: {
        trace_id: 't',
        span_id: 's',
        data: {
          'url.full': 'http://localhost:3100/teachers?levelId=3&near=ebzzg&phone=%2B233244556677',
          'url.path': '/teachers',
          'http.url': 'http://localhost:3100/teachers?levelId=3&near=ebzzg&phone=%2B233244556677',
          'http.target': '/teachers?levelId=3&near=ebzzg&phone=%2B233244556677',
          'http.query': 'levelId=3&near=ebzzg&phone=%2B233244556677',
          'url.query': 'levelId=3&near=ebzzg&phone=%2B233244556677',
          'http.client_ip': '203.0.113.77',
          'client.address': '203.0.113.77',
          'net.peer.ip': '203.0.113.77',
          'http.user_agent': 'curl/8.5.0',
          'user_agent.original': 'curl/8.5.0',
          'http.request.header.authorization': 'Bearer SECRET-JWT-TOKEN',
          'http.request.header.cookie.sid': 'SECRET-COOKIE',
          'http.method': 'GET',
          'http.status_code': 500,
        },
      },
    },
    spans: [
      {
        span_id: 'a',
        trace_id: 't',
        start_timestamp: 0,
        op: 'http.client',
        description: 'GET https://api.example.test/verify?phone=%2B233244556677',
        data: { 'url.full': 'https://api.example.test/verify?phone=%2B233244556677' },
      },
    ],
    breadcrumbs: [
      { category: 'http', data: { url: 'https://api.example.test/x?near=ebzzg', method: 'GET' } },
    ],
  } as Event;
}

describe('Sentry scrubbing', () => {
  it('sends nothing that identifies the caller or carries their credentials', () => {
    const sent = JSON.stringify(scrubEvent(capturedEvent()));
    for (const secret of SECRETS) expect(sent).not.toContain(secret);
  });

  it('keeps what an error report actually needs', () => {
    const e = scrubEvent(capturedEvent());
    expect(e.transaction).toBe('GET /teachers');
    expect(e.request).toEqual({ method: 'GET', url: 'http://localhost:3100/teachers' });
    const data = e.contexts!.trace!.data!;
    expect(data['url.path']).toBe('/teachers');
    expect(data['http.target']).toBe('/teachers');
    expect(data['http.method']).toBe('GET');
    expect(data['http.status_code']).toBe(500);
    expect(e.spans![0].description).toBe('GET https://api.example.test/verify');
  });

  it('scrubs breadcrumbs as they are recorded, not only when an event is sent', () => {
    const crumb: Breadcrumb = { category: 'http', data: { url: '/x?near=ebzzg', 'http.query': 'near=ebzzg' } };
    expect(scrubBreadcrumb(crumb).data).toEqual({ url: '/x' });
  });

  it('strips a query string and a fragment, and leaves a bare URL alone', () => {
    expect(stripQuery('/a?b=1#c')).toBe('/a');
    expect(stripQuery('/a#c?b')).toBe('/a');
    expect(stripQuery('https://x.test/a')).toBe('https://x.test/a');
  });
});

describe('Sentry wiring', () => {
  const env = {
    SENTRY_DSN: 'http://publickey@127.0.0.1:9411/1',
    NODE_ENV: 'production',
    SENTRY_TRACES_SAMPLE_RATE: 0,
  } as Env;

  it('never collects request headers, cookies, bodies, query strings or IPs', () => {
    requestData.mockClear();
    const opts = sentryOptions(env);
    expect(opts.sendDefaultPii).toBe(false);
    expect(requestData).toHaveBeenCalledWith({
      include: { cookies: false, data: false, headers: false, ip: false, query_string: false, url: true },
    });
    expect((opts.integrations as { name: string }[]).map((i) => i.name)).toContain('RequestData');
  });

  it('scrubs errors, traces and breadcrumbs on the way out', () => {
    const opts = sentryOptions(env);
    const hint = {};
    for (const send of [opts.beforeSend, opts.beforeSendTransaction] as ((e: Event, h: object) => Event)[]) {
      const sent = JSON.stringify(send(capturedEvent(), hint));
      for (const secret of SECRETS) expect(sent).not.toContain(secret);
    }
    const crumb = opts.beforeBreadcrumb!({ data: { url: '/x?near=ebzzg' } }, hint);
    expect(JSON.stringify(crumb)).not.toContain('ebzzg');
  });
});
