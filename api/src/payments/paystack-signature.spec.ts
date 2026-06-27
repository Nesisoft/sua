import { createHmac } from 'crypto';
import { mapPaystackChannel, verifyPaystackSignature } from './paystack-signature';

const SECRET = 'sk_test_secret';

function sign(body: string, secret = SECRET): string {
  return createHmac('sha512', secret).update(body).digest('hex');
}

describe('verifyPaystackSignature', () => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'r1' } });

  it('accepts a correct HMAC-SHA512 signature', () => {
    expect(verifyPaystackSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyPaystackSignature(Buffer.from(body), sign(body), SECRET)).toBe(true);
  });

  it('rejects a wrong signature, wrong secret, or missing inputs', () => {
    expect(verifyPaystackSignature(body, sign(body, 'other'), SECRET)).toBe(false);
    expect(verifyPaystackSignature(body, 'deadbeef', SECRET)).toBe(false);
    expect(verifyPaystackSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyPaystackSignature(body, sign(body), '')).toBe(false);
  });

  it('rejects a tampered body', () => {
    const sig = sign(body);
    const tampered = body.replace('r1', 'r2');
    expect(verifyPaystackSignature(tampered, sig, SECRET)).toBe(false);
  });
});

describe('mapPaystackChannel', () => {
  it('maps known channels and falls back to null', () => {
    expect(mapPaystackChannel('card')).toBe('card');
    expect(mapPaystackChannel('mobile_money')).toBe('mtn_momo');
    expect(mapPaystackChannel('bank')).toBe('bank');
    expect(mapPaystackChannel('crypto')).toBeNull();
    expect(mapPaystackChannel(undefined)).toBeNull();
  });
});
