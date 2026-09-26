import { gatewayFeeMinor } from './payments.service';

/**
 * The gateway keeps a cut of every charge and the ledger never knew, so the books
 * permanently overstated the cash on hand. Recording it is a money movement on
 * every single charge — and the field name could NOT be verified from this
 * environment (the proxy refuses Paystack). These pin the guards that make
 * reading it safe: anything not obviously a fee posts NOTHING.
 */
describe('gatewayFeeMinor', () => {
  const charge = (fees: unknown) => ({ charge: { fees } });

  it('reads a plain integer fee', () => {
    expect(gatewayFeeMinor(charge(195), 10000)).toBe(195);
  });

  it('treats a zero fee as zero, not as missing', () => {
    expect(gatewayFeeMinor(charge(0), 10000)).toBe(0);
  });

  it('posts nothing when there is no fee on the payload', () => {
    expect(gatewayFeeMinor(charge(undefined), 10000)).toBeNull();
    expect(gatewayFeeMinor(charge(null), 10000)).toBeNull();
    expect(gatewayFeeMinor({ charge: {} }, 10000)).toBeNull();
    expect(gatewayFeeMinor({}, 10000)).toBeNull();
    expect(gatewayFeeMinor(null, 10000)).toBeNull();
  });

  it('refuses a fee at or above the charge — that is a different field', () => {
    // The guard that matters most: a major/minor mix-up or the wrong key would
    // otherwise take real money off Sua's revenue on every charge.
    expect(gatewayFeeMinor(charge(10000), 10000)).toBeNull();
    expect(gatewayFeeMinor(charge(20000), 10000)).toBeNull();
  });

  it('refuses a float, a string and a negative', () => {
    expect(gatewayFeeMinor(charge(1.95), 10000)).toBeNull();
    expect(gatewayFeeMinor(charge('195'), 10000)).toBeNull();
    expect(gatewayFeeMinor(charge(-5), 10000)).toBeNull();
  });
});
