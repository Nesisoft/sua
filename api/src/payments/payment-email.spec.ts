import { paymentEmail } from './payment-email';

// Paystack's own validator; a made-up TLD like `.sua` or an empty string fails it.
const VALID = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

describe('paymentEmail', () => {
  it('uses a real email when present', () => {
    expect(paymentEmail('parent@gmail.com', '+233241234567', 'u1')).toBe('parent@gmail.com');
  });

  it('trims a real email', () => {
    expect(paymentEmail('  parent@gmail.com  ', null, 'u1')).toBe('parent@gmail.com');
  });

  it('falls back to a valid placeholder when email is null (phone-first)', () => {
    const email = paymentEmail(null, '+233 24 123 4567', 'u1');
    expect(email).toBe('sua-233241234567@example.com');
    expect(email).toMatch(VALID);
  });

  it('falls back when email is an empty/whitespace string (not just null)', () => {
    expect(paymentEmail('', '+233241234567', 'u1')).toBe('sua-233241234567@example.com');
    expect(paymentEmail('   ', '+233241234567', 'u1')).toBe('sua-233241234567@example.com');
  });

  it('keys off the user id when there is no phone', () => {
    const email = paymentEmail(null, null, 'a1b2c3d4-e5f6-7890-abcd-ef1234567890');
    expect(email).toBe('sua-a1b2c3d4e5f6@example.com');
    expect(email).toMatch(VALID);
  });

  it('never produces the old invalid .sua TLD', () => {
    expect(paymentEmail(null, '+233241234567', 'u1')).not.toMatch(/\.sua$/);
  });
});
