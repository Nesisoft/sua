import { getCurrency } from './currency';

/**
 * Money is always handled as integer minor units (pesewas) + an ISO currency
 * code. NEVER floats. The database stores BIGINT; on the application side we use
 * `number` constrained to JS safe integers (realistic amounts are far inside
 * that range) and validate aggressively. Ratio maths (commission, fees) is done
 * with BigInt internally to avoid any floating-point drift.
 */

export function assertMinor(amountMinor: number): void {
  if (!Number.isInteger(amountMinor)) {
    throw new Error(`Money amount must be an integer in minor units, got ${amountMinor}`);
  }
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`Money amount out of safe-integer range: ${amountMinor}`);
  }
}

export function addMinor(a: number, b: number): number {
  assertMinor(a);
  assertMinor(b);
  const result = a + b;
  assertMinor(result);
  return result;
}

export function subMinor(a: number, b: number): number {
  assertMinor(a);
  assertMinor(b);
  const result = a - b;
  assertMinor(result);
  return result;
}

export function sumMinor(amounts: number[]): number {
  return amounts.reduce((acc, n) => addMinor(acc, n), 0);
}

/**
 * Apply a basis-points rate to a non-negative minor amount, rounding half-up to
 * the nearest minor unit. e.g. applyBps(10000, 1500) === 1500 (15% of GH₵100).
 */
export function applyBps(amountMinor: number, bps: number): number {
  assertMinor(amountMinor);
  if (amountMinor < 0) {
    throw new Error(`applyBps expects a non-negative amount, got ${amountMinor}`);
  }
  if (!Number.isInteger(bps) || bps < 0) {
    throw new Error(`bps must be a non-negative integer, got ${bps}`);
  }
  const numerator = BigInt(amountMinor) * BigInt(bps);
  const denom = 10000n;
  const quotient = numerator / denom;
  const remainder = numerator % denom;
  const rounded = remainder * 2n >= denom ? quotient + 1n : quotient;
  const out = Number(rounded);
  assertMinor(out);
  return out;
}

/**
 * Split a gross amount into platform commission and teacher net, given a
 * commission rate in basis points. Guarantees commission + net === gross.
 */
export function splitCommission(
  grossMinor: number,
  commissionBps: number,
): { commissionMinor: number; netMinor: number } {
  const commissionMinor = applyBps(grossMinor, commissionBps);
  const netMinor = subMinor(grossMinor, commissionMinor);
  return { commissionMinor, netMinor };
}

/** Human-readable formatting, e.g. formatMinor(10000, 'GHS') === 'GH₵100.00'. */
export function formatMinor(amountMinor: number, currencyCode: string): string {
  assertMinor(amountMinor);
  const { symbol, minorUnit } = getCurrency(currencyCode);
  const factor = 10 ** minorUnit;
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / factor);
  const minor = abs % factor;
  const minorStr = minorUnit > 0 ? '.' + String(minor).padStart(minorUnit, '0') : '';
  return `${sign}${symbol}${major}${minorStr}`;
}
