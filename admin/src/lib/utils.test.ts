import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRequestId } from './utils';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('newRequestId (idempotency key for a money action)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a v4 UUID — the API validates it as one', () => {
    expect(newRequestId()).toMatch(V4);
  });

  it('still works where randomUUID is missing (plain http on a LAN address)', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    const a = newRequestId();
    const b = newRequestId();
    expect(a).toMatch(V4);
    expect(a).not.toBe(b);
  });
});
