import {
  clampMinor,
  estimateLineMinor,
  wardDiscountBps,
  weeksForMonths,
} from './booking';

describe('booking math', () => {
  it('converts whole-month durations to billable weeks', () => {
    expect(weeksForMonths(3)).toBe(13); // 3 × 52/12 = 13 exactly
    expect(weeksForMonths(1)).toBe(4); // round(4.33)
    expect(weeksForMonths(12)).toBe(52);
  });

  it('estimates a line value with exact integer math (incl. fractional hours)', () => {
    // GH₵90/hr, 1h, 2 sessions/wk, 13 weeks
    expect(estimateLineMinor(9000, 1, 2, 13)).toBe(234000);
    // 1.5h per session
    expect(estimateLineMinor(9000, 1.5, 2, 13)).toBe(351000);
    // rounds half-up to the nearest pesewa: 333 × 1.5 = 499.5 → 500
    expect(estimateLineMinor(333, 1.5, 1, 1)).toBe(500);
  });

  it('clamps the booking fee to the configured band', () => {
    expect(clampMinor(0, 8000, 15000)).toBe(8000); // pct_bps=0 → floor to min
    expect(clampMinor(20000, 8000, 15000)).toBe(15000);
    expect(clampMinor(10000, 8000, 15000)).toBe(10000);
  });

  it('applies the multi-ward discount by 1-based index', () => {
    expect(wardDiscountBps(1, 1000, 1500)).toBe(0);
    expect(wardDiscountBps(2, 1000, 1500)).toBe(1000);
    expect(wardDiscountBps(3, 1000, 1500)).toBe(1500);
    expect(wardDiscountBps(5, 1000, 1500)).toBe(1500);
  });
});
