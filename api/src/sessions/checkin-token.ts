import { createHmac, randomInt, timingSafeEqual } from 'crypto';

export type CheckinKind = 'open' | 'close';

/**
 * Crockford base32: no I, L, O or U. Chosen so the code can be READ OFF A SCREEN
 * AND TYPED when the camera won't cooperate — a hard-denied permission, a
 * cracked lens or a flat battery must not end a lesson that is actually
 * happening.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 8;

/**
 * The nonce encoded into the QR — and typable as a fallback.
 *
 * 8 Crockford characters is ~40 bits. That is not a secret from either party
 * (the tutor generates it and shows it to the family), and it is single-use,
 * bound to one session, and expires in five minutes behind a global rate limit,
 * so guessing is infeasible. Its job is to prove the family SAW the tutor's
 * screen, not to withstand offline attack.
 */
export function generateNonce(): string {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += ALPHABET[randomInt(0, ALPHABET.length)];
  }
  return out;
}

/**
 * Accept what a human actually types: lower case, the dash we show for
 * readability, stray spaces, and the letters Crockford treats as digits
 * (I and L look like 1, O looks like 0). A code that fails because someone typed
 * "O" for zero would defeat the point of having a fallback.
 */
export function normaliseNonce(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
}

/** How the code is shown to a human: `ABCD-EFGH`. */
export function formatNonce(nonce: string): string {
  return nonce.length === CODE_LENGTH ? `${nonce.slice(0, 4)}-${nonce.slice(4)}` : nonce;
}

/** token_hash = HMAC-SHA256(secret, nonce|session_id|kind) — architecture §6. */
export function checkinTokenHash(
  secret: string,
  sessionId: string,
  kind: CheckinKind,
  nonce: string,
): string {
  return createHmac('sha256', secret).update(`${nonce}|${sessionId}|${kind}`).digest('hex');
}

/** Constant-time verification of a scanned or typed nonce against the stored hash. */
export function verifyCheckinToken(
  secret: string,
  sessionId: string,
  kind: CheckinKind,
  nonce: string,
  storedHash: string,
): boolean {
  const expected = Buffer.from(checkinTokenHash(secret, sessionId, kind, normaliseNonce(nonce)));
  const actual = Buffer.from(storedHash);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
