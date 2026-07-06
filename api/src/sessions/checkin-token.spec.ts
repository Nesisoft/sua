import { checkinTokenHash, generateNonce, verifyCheckinToken } from './checkin-token';

const SECRET = 'unit-test-checkin-secret-0000000000';
const SESSION = 'sess-1';

describe('check-in token (HMAC, single-use, expiry are enforced by the service)', () => {
  it('generates distinct high-entropy nonces', () => {
    const a = generateNonce();
    const b = generateNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it('verifies a matching nonce and rejects tampering', () => {
    const nonce = generateNonce();
    const hash = checkinTokenHash(SECRET, SESSION, 'open', nonce);
    expect(verifyCheckinToken(SECRET, SESSION, 'open', nonce, hash)).toBe(true);
    // wrong nonce
    expect(verifyCheckinToken(SECRET, SESSION, 'open', generateNonce(), hash)).toBe(false);
    // wrong kind (open token can't close)
    expect(verifyCheckinToken(SECRET, SESSION, 'close', nonce, hash)).toBe(false);
    // wrong session (can't replay across sessions)
    expect(verifyCheckinToken(SECRET, 'sess-2', 'open', nonce, hash)).toBe(false);
    // wrong secret
    expect(verifyCheckinToken('other-secret-0000000000000000', SESSION, 'open', nonce, hash)).toBe(
      false,
    );
  });

  it('binds the hash to nonce|session|kind', () => {
    const nonce = generateNonce();
    expect(checkinTokenHash(SECRET, SESSION, 'open', nonce)).not.toBe(
      checkinTokenHash(SECRET, SESSION, 'close', nonce),
    );
  });
});
