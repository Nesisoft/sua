import { GatewayTimeoutException } from '@nestjs/common';
import { fetchWithTimeout } from './fetch-with-timeout';

/**
 * Node's fetch has NO default timeout, so a half-open socket to Paystack or
 * Hubtel hangs forever — holding whatever called it, most acutely the OTP login
 * path. Tight test timeouts so a regression fails instead of stalling CI.
 */
describe('fetchWithTimeout', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('gives up on a socket that never answers', async () => {
    global.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    await expect(fetchWithTimeout('http://x', {}, 50, 'Hubtel')).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
  }, 2000);

  it('blames the upstream service by name', async () => {
    global.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    await expect(fetchWithTimeout('http://x', {}, 50, 'Paystack')).rejects.toThrow(/Paystack/);
  }, 2000);

  it('passes a response straight through and leaves no timer behind', async () => {
    global.fetch = (async () => ({ ok: true, status: 200 }) as Response) as unknown as typeof fetch;
    const res = await fetchWithTimeout('http://x', {}, 50);
    expect(res.status).toBe(200);
    // If the timer were still armed it would fire during this wait; nothing
    // should happen, and a later call must still work.
    await new Promise((r) => setTimeout(r, 80));
    await expect(fetchWithTimeout('http://x', {}, 50)).resolves.toBeDefined();
  }, 2000);

  it('rethrows a real network error unchanged', async () => {
    global.fetch = (() => Promise.reject(new Error('ENOTFOUND'))) as unknown as typeof fetch;
    await expect(fetchWithTimeout('http://x', {}, 500)).rejects.toThrow('ENOTFOUND');
  }, 2000);
});
