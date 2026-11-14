import { transferFeeMinor } from './paystack-transfer.client';

/**
 * Paystack takes a fee from the balance on every transfer and the ledger only
 * recorded the amount sent. Booking it moves real money on every payout, and the
 * field could NOT be fully verified from this environment — so these pin the
 * guards: anything not obviously a fee books NOTHING.
 */
describe('transferFeeMinor', () => {
  const t = (fee_charged: unknown) => ({ status: 'success', fee_charged });

  it('reads a plain integer fee', () => {
    expect(transferFeeMinor(t(100), 50000)).toBe(100);
  });

  it('treats a zero fee as zero, not as missing', () => {
    expect(transferFeeMinor(t(0), 50000)).toBe(0);
  });

  it('books nothing when the response carries no fee', () => {
    expect(transferFeeMinor(t(undefined), 50000)).toBeNull();
    expect(transferFeeMinor(t(null), 50000)).toBeNull();
    expect(transferFeeMinor({ status: 'success' }, 50000)).toBeNull();
    expect(transferFeeMinor({}, 50000)).toBeNull();
    expect(transferFeeMinor(null, 50000)).toBeNull();
    expect(transferFeeMinor('fee_charged', 50000)).toBeNull();
  });

  it('refuses a fee at or above the amount sent — that is a different field', () => {
    expect(transferFeeMinor(t(50000), 50000)).toBeNull();
    expect(transferFeeMinor(t(90000), 50000)).toBeNull();
  });

  it('refuses a float, a string and a negative', () => {
    expect(transferFeeMinor(t(1.5), 50000)).toBeNull();
    expect(transferFeeMinor(t('100'), 50000)).toBeNull();
    expect(transferFeeMinor(t(-100), 50000)).toBeNull();
  });

  it('does not read the charge-side `fees` field', () => {
    // A transfer object is not a charge: the two parsers must not cross-read.
    expect(transferFeeMinor({ fees: 100 }, 50000)).toBeNull();
  });
});
