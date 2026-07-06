import {
  addMinor,
  applyBps,
  assertMinor,
  formatMinor,
  splitCommission,
  subMinor,
  sumMinor,
} from './money';

describe('money (integer minor units)', () => {
  it('validates integer safe amounts', () => {
    expect(() => assertMinor(100)).not.toThrow();
    expect(() => assertMinor(0)).not.toThrow();
    expect(() => assertMinor(1.5)).toThrow();
    expect(() => assertMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });

  it('adds and subtracts without drift', () => {
    expect(addMinor(8500, 1500)).toBe(10000);
    expect(subMinor(10000, 1500)).toBe(8500);
    expect(sumMinor([1000, 2000, 3000])).toBe(6000);
    // classic float trap: 0.1 + 0.2 — in minor units it is exact
    expect(addMinor(10, 20)).toBe(30);
  });

  it('applies basis points with half-up rounding', () => {
    expect(applyBps(10000, 1500)).toBe(1500); // 15% of GH₵100
    expect(applyBps(10000, 4000)).toBe(4000); // 40% no-access fee
    expect(applyBps(333, 1500)).toBe(50); // 49.95 -> 50
    expect(applyBps(0, 1500)).toBe(0);
    expect(() => applyBps(-1, 1500)).toThrow();
    expect(() => applyBps(100, -1)).toThrow();
  });

  it('splits commission so parts always reconcile to the gross', () => {
    const { commissionMinor, netMinor } = splitCommission(10000, 1500);
    expect(commissionMinor).toBe(1500);
    expect(netMinor).toBe(8500);
    expect(commissionMinor + netMinor).toBe(10000);

    // odd amount still reconciles exactly
    const odd = splitCommission(9999, 1500);
    expect(odd.commissionMinor + odd.netMinor).toBe(9999);
  });

  it('formats minor units to a currency string', () => {
    expect(formatMinor(10000, 'GHS')).toBe('GH₵100.00');
    expect(formatMinor(8500, 'GHS')).toBe('GH₵85.00');
    expect(formatMinor(5, 'GHS')).toBe('GH₵0.05');
    expect(formatMinor(-2500, 'GHS')).toBe('-GH₵25.00');
    expect(() => formatMinor(100, 'XXX')).toThrow();
  });
});
