import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export type CheckinKind = 'open' | 'close';

/** Random nonce encoded into the QR (the hash never leaves the server). */
export function generateNonce(): string {
  return randomBytes(16).toString('hex');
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

/** Constant-time verification of a scanned nonce against the stored hash. */
export function verifyCheckinToken(
  secret: string,
  sessionId: string,
  kind: CheckinKind,
  nonce: string,
  storedHash: string,
): boolean {
  const expected = Buffer.from(checkinTokenHash(secret, sessionId, kind, nonce));
  const actual = Buffer.from(storedHash);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
