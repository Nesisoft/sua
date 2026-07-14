import { activePricingBand, type PricingBandLike } from './catalog';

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
