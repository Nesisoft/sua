import { describe, expect, it } from 'vitest';
import { bpsToPct, ghsToMinor, pctToBps } from './format';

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

describe('cedis as typed → pesewas (money entry)', () => {
  it('reads plain amounts, with or without thousands separators', () => {
    expect(ghsToMinor('60')).toBe(6000);
    expect(ghsToMinor('60.5')).toBe(6050);
    expect(ghsToMinor('0.05')).toBe(5);
    expect(ghsToMinor(' 1,250.50 ')).toBe(125050);
    expect(ghsToMinor('1250.50')).toBe(125050);
  });

  it('refuses anything that is not plainly an amount, rather than guessing', () => {
    for (const bad of ['', '12abc', '1.2.3', '1.234', '-5', '1,25', '12,', ',5', 'GH₵60', '1e3', '.5']) {
      expect(ghsToMinor(bad)).toBeNull();
    }
  });
});
