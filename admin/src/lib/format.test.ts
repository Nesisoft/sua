import { describe, expect, it } from 'vitest';
import { bpsToPct, pctToBps } from './format';

describe('percent ↔ basis points (commission entry)', () => {
  it('converts whole percents to bps', () => {
    expect(pctToBps('15')).toBe(1500); // the bug: "15" must mean 15%, not 0.15%
    expect(pctToBps('0')).toBe(0);
    expect(pctToBps('100')).toBe(10000);
  });

  it('supports fractional percents', () => {
    expect(pctToBps('15.5')).toBe(1550);
    expect(pctToBps('12.5')).toBe(1250);
  });

  it('treats blank as 0 (so an empty field falls back to the fee-rule default upstream)', () => {
    expect(pctToBps('')).toBe(0);
  });

  it('round-trips bps → percent → bps', () => {
    expect(bpsToPct(1500)).toBe('15');
    expect(pctToBps(bpsToPct(1500))).toBe(1500);
    expect(pctToBps(bpsToPct(1250))).toBe(1250);
  });
});
