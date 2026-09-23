import {
  activeFeeRule,
  activeOn,
  activePricingBand,
  type FeeRuleLike,
  type PricingBandLike,
} from './catalog';

const band = (over: Partial<PricingBandLike>): PricingBandLike => ({
  levelId: 3,
  currency: 'GHS',
  minRateMinor: 7000,
  maxRateMinor: 12000,
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  ...over,
});

describe('activePricingBand', () => {
  it('returns the band matching level + currency', () => {
    const bands = [band({ levelId: 1 }), band({ levelId: 3, minRateMinor: 7000 })];
    expect(activePricingBand(bands, 3, 'GHS', '2026-07-01')?.minRateMinor).toBe(7000);
  });

  it('filters by currency', () => {
    const bands = [band({ currency: 'USD', minRateMinor: 100 }), band({ currency: 'GHS', minRateMinor: 7000 })];
    expect(activePricingBand(bands, 3, 'GHS', '2026-07-01')?.minRateMinor).toBe(7000);
    expect(activePricingBand(bands, 3, 'NGN', '2026-07-01')).toBeNull();
  });

  it('skips a band that has expired before today', () => {
    const bands = [band({ effectiveTo: '2026-06-30' })];
    expect(activePricingBand(bands, 3, 'GHS', '2026-07-01')).toBeNull();
    // still open on/at the effectiveTo boundary
    expect(activePricingBand(bands, 3, 'GHS', '2026-06-30')?.maxRateMinor).toBe(12000);
  });

  it('picks the newest effectiveFrom when several are open', () => {
    const bands = [
      band({ effectiveFrom: '2026-01-01', maxRateMinor: 12000 }),
      band({ effectiveFrom: '2026-07-01', maxRateMinor: 15000 }),
    ];
    expect(activePricingBand(bands, 3, 'GHS', '2026-07-14')?.maxRateMinor).toBe(15000);
  });

  it('returns null when no band matches the level', () => {
    expect(activePricingBand([band({ levelId: 1 })], 9, 'GHS', '2026-07-01')).toBeNull();
  });
});

const rule = (over: Partial<FeeRuleLike & { commissionBps: number }> = {}) => ({
  currency: 'GHS',
  commissionBps: 1500,
  effectiveFrom: '2026-01-01',
  effectiveTo: null as string | null,
  ...over,
});

describe('effective dating', () => {
  // The defect this pins: every reader tested only `effectiveTo`, so a row dated
  // to START next term passed the filter AND sorted first (newest effectiveFrom
  // wins) — an operator scheduling a future fee change applied it immediately.
  it('does not apply a row before its effectiveFrom', () => {
    const scheduled = rule({ effectiveFrom: '2026-11-01', commissionBps: 2000 });
    const current = rule({ effectiveFrom: '2026-01-01', commissionBps: 1500 });
    expect(activeFeeRule([scheduled, current], 'GHS', '2026-09-23')?.commissionBps).toBe(1500);
    // …and applies on the day it starts, not before.
    expect(activeFeeRule([scheduled, current], 'GHS', '2026-10-31')?.commissionBps).toBe(1500);
    expect(activeFeeRule([scheduled, current], 'GHS', '2026-11-01')?.commissionBps).toBe(2000);
  });

  it('applies the same rule to pricing bands', () => {
    const bands = [
      band({ effectiveFrom: '2026-11-01', maxRateMinor: 20000 }),
      band({ effectiveFrom: '2026-01-01', maxRateMinor: 12000 }),
    ];
    expect(activePricingBand(bands, 3, 'GHS', '2026-09-23')?.maxRateMinor).toBe(12000);
    expect(activePricingBand(bands, 3, 'GHS', '2026-11-02')?.maxRateMinor).toBe(20000);
  });

  it('returns null when every row is still in the future', () => {
    // A misconfiguration, and the callers turn it into a readable 400 rather than
    // silently charging terms nobody has agreed to.
    expect(activeFeeRule([rule({ effectiveFrom: '2026-11-01' })], 'GHS', '2026-09-23')).toBeNull();
  });

  it('filters fee rules by currency', () => {
    const rules = [rule({ currency: 'USD', commissionBps: 900 }), rule({ commissionBps: 1500 })];
    expect(activeFeeRule(rules, 'GHS', '2026-09-23')?.commissionBps).toBe(1500);
    expect(activeFeeRule(rules, 'NGN', '2026-09-23')).toBeNull();
  });

  it('compares ISO date strings, so it cannot drift across a timezone', () => {
    // Deliberately not `new Date(...)`: UTC midnight renders as the previous day
    // anywhere behind UTC, which would start a fee change a day early in Accra.
    const rows = [{ effectiveFrom: '2026-09-23', effectiveTo: null }];
    expect(activeOn(rows, '2026-09-22')).toBeNull();
    expect(activeOn(rows, '2026-09-23')).not.toBeNull();
  });
});
