/**
 * A Paystack-valid customer email for a charge.
 *
 * Sua is phone-first, so most parents have no email. Paystack's transaction
 * `initialize` requires a syntactically valid email and rejects made-up TLDs
 * (e.g. `…@momo.sua`) with "Invalid Email Address Passed". When we have no real
 * email we synthesize a placeholder on the RFC-2606 reserved `example.com`
 * domain — always valid, unowned, and never delivered to — keyed by the payer's
 * phone digits so charges stay distinguishable (the real payer is also carried
 * in the transaction metadata + MoMo). A truthy check means an empty-string
 * email column falls back too (a bare `??` would let `''` through).
 */
export function paymentEmail(
  email: string | null | undefined,
  phoneE164: string | null | undefined,
  userId: string,
): string {
  const trimmed = email?.trim();
  if (trimmed) return trimmed;
  const digits = (phoneE164 ?? '').replace(/\D/g, '') || userId.replace(/-/g, '').slice(0, 12) || 'guest';
  return `sua-${digits}@example.com`;
}
