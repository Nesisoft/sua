import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Verify a Paystack webhook signature: `x-paystack-signature` is the
 * HMAC-SHA512 of the raw request body, keyed by the secret key. Constant-time
 * comparison; the RAW body (not re-serialised JSON) must be used.
 */
export function verifyPaystackSignature(
  rawBody: Buffer | string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) {
    return false;
  }
  const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Map a Paystack channel to our payment_channel enum (best-effort). */
export function mapPaystackChannel(channel: unknown): string | null {
  switch (channel) {
    case 'card':
      return 'card';
    case 'mobile_money':
      return 'mtn_momo';
    case 'bank':
    case 'bank_transfer':
      return 'bank';
    default:
      return null;
  }
}
