import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import express from 'express';
import request from 'supertest';
import { applyProxyTrust, logProxyTrust } from './trust-proxy';

/**
 * What `TRUST_PROXY_HOPS` actually buys, and what it costs when it is wrong.
 *
 * `req.ip` is the rate limiter's bucket key and the IP stored on every consent
 * and on the child-safety declaration, so this one number is a security
 * control. Asserted against real Express through the real helper, because the
 * failure modes are both silent: an undercount quietly merges every caller into
 * one bucket, and an overcount quietly lets a client choose its own identity.
 */
function appWith(hops: number) {
  const instance = express();
  applyProxyTrust(
    { getHttpAdapter: () => ({ getInstance: () => instance }) } as unknown as INestApplication,
    hops,
  );
  instance.get('/ip', (req, res) => {
    res.json({ ip: req.ip });
  });
  return instance;
}

const seenBy = async (hops: number, xff?: string): Promise<string> => {
  const req = request(appWith(hops)).get('/ip');
  const res = await (xff ? req.set('X-Forwarded-For', xff) : req).expect(200);
  return (res.body as { ip: string }).ip;
};

const LOCAL = /^(::ffff:)?127\.0\.0\.1$|^::1$/;

describe('applyProxyTrust', () => {
  it('ignores X-Forwarded-For entirely when nothing is trusted', async () => {
    // The state this was in: behind a proxy every caller resolves to the edge,
    // so the global limit is a platform-wide cap and one busy client 429s all.
    expect(await seenBy(0, '203.0.113.9')).toMatch(LOCAL);
  });

  it('resolves the real caller behind one proxy', async () => {
    expect(await seenBy(1, '203.0.113.9')).toBe('203.0.113.9');
  });

  it('is NOT spoofable when the count is right', async () => {
    // The client prepends its own header; the real proxy appends the address it
    // actually saw. Trusting exactly one hop reads the proxy's entry, so the
    // forged value is ignored — it can neither dodge its own limit nor pin the
    // bucket of the address it named.
    expect(await seenBy(1, '66.66.66.66, 203.0.113.9')).toBe('203.0.113.9');
  });

  it('falls back to the socket address when a trusted proxy sends no header', async () => {
    expect(await seenBy(1, undefined)).toMatch(LOCAL);
  });

  it('walks back one entry per additional hop', async () => {
    expect(await seenBy(2, '203.0.113.9, 10.0.0.5')).toBe('203.0.113.9');
  });

  it('HAZARD: an overcount hands the client its own identity', async () => {
    // Not an endorsement — an executable warning. With one real proxy but a
    // count of two, the forged entry is the one believed. This is why the env
    // comment says to count the hops rather than pick a number that "works".
    expect(await seenBy(2, '66.66.66.66, 203.0.113.9')).toBe('66.66.66.66');
  });
});

describe('logProxyTrust', () => {
  afterEach(() => jest.restoreAllMocks());

  it('warns in production when nothing is trusted', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logProxyTrust(0, true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('one rate-limit bucket'));
  });

  it('does not nag in development, and states the count when there is one', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    logProxyTrust(0, false);
    logProxyTrust(2, true);
    expect(warn).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('2 proxy hop(s)'));
  });
});
