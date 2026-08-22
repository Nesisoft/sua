import {
  checkinTokenHash,
  formatNonce,
  generateNonce,
  verifyCheckinToken,
} from './checkin-token';

const SECRET = 'unit-test-checkin-secret-0000000000';
const SESSION = 'sess-1';

describe('check-in token (HMAC, single-use, expiry are enforced by the service)', () => {
  it('generates distinct nonces', () => {
    const a = generateNonce();
    const b = generateNonce();
    // Crockford base32, not hex — the code has to be typable when the camera
    // fails. See generateNonce for why ~40 bits is enough here.
    expect(a).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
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

describe('typable check-in codes', () => {
  it('mints a short code from an unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const n = generateNonce();
      expect(n).toHaveLength(8);
      // No I, L, O or U — the characters people misread when typing.
      expect(n).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
    }
  });

  it('accepts what a human actually types', () => {
    const nonce = generateNonce();
    const hash = checkinTokenHash(SECRET, SESSION, 'open', nonce);
    const shown = formatNonce(nonce); // ABCD-EFGH
    for (const typed of [shown, shown.toLowerCase(), ` ${shown} `, nonce.toLowerCase()]) {
      expect(verifyCheckinToken(SECRET, SESSION, 'open', typed, hash)).toBe(true);
    }
  });

  it('forgives the characters Crockford treats as digits', () => {
    // Someone reading "0" off a screen may well type "O".
    const nonce = '0123456M';
    const hash = checkinTokenHash(SECRET, SESSION, 'open', nonce);
    expect(verifyCheckinToken(SECRET, SESSION, 'open', 'O123456M', hash)).toBe(true);
    // ...but a genuinely different code is still rejected.
    expect(verifyCheckinToken(SECRET, SESSION, 'open', '0123456N', hash)).toBe(false);
  });

  it('still rejects a wrong code', () => {
    const hash = checkinTokenHash(SECRET, SESSION, 'open', generateNonce());
    expect(verifyCheckinToken(SECRET, SESSION, 'open', 'ZZZZZZZZ', hash)).toBe(false);
  });
});
