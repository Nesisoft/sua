import { readBalance } from './paystack-transfer.client';

/**
 * The balance parser is the one piece of this feature that talks to a contract
 * I could NOT verify: api.paystack.co and paystack.com/docs are both refused by
 * the egress proxy here. So these cases pin the behaviour that makes that safe —
 * it reads the documented shape and REFUSES everything else, rather than
 * coercing a number out of whatever arrives.
 *
 * A wrong balance is worse than no balance: no balance fails open and says so,
 * while a wrong one silently holds every tutor's withdrawal or hides that the
 * platform is empty.
 */
describe('readBalance', () => {
  it('reads the documented shape', () => {
    expect(readBalance([{ currency: 'GHS', balance: 1234500 }], 'GHS')).toEqual({
      currency: 'GHS',
      amountMinor: 1234500,
    });
  });

  it('picks the requested currency out of a multi-currency response', () => {
    const data = [
      { currency: 'NGN', balance: 999 },
      { currency: 'GHS', balance: 5000 },
    ];
    expect(readBalance(data, 'GHS')?.amountMinor).toBe(5000);
  });

  it('matches the currency case-insensitively', () => {
    expect(readBalance([{ currency: 'ghs', balance: 700 }], 'GHS')?.amountMinor).toBe(700);
  });

  it('returns null when the currency is absent — never another currency’s money', () => {
    expect(readBalance([{ currency: 'NGN', balance: 999 }], 'GHS')).toBeNull();
  });

  it('refuses a float — that would be a major-unit field, not pesewas', () => {
    expect(readBalance([{ currency: 'GHS', balance: 1234.56 }], 'GHS')).toBeNull();
  });

  it('refuses a numeric string rather than coercing it', () => {
    expect(readBalance([{ currency: 'GHS', balance: '5000' }], 'GHS')).toBeNull();
  });

  it('refuses a negative balance', () => {
    expect(readBalance([{ currency: 'GHS', balance: -1 }], 'GHS')).toBeNull();
  });

  it('refuses a shape it does not recognise', () => {
    expect(readBalance({ balance: 5000 }, 'GHS')).toBeNull();
    expect(readBalance(null, 'GHS')).toBeNull();
    expect(readBalance([null, 'x', 7], 'GHS')).toBeNull();
  });

  it('distinguishes a real zero from an unreadable response', () => {
    // A genuine zero is a fact and must be reported as one — it is what holds a
    // payout. `null` means "could not say", which must NOT.
    expect(readBalance([{ currency: 'GHS', balance: 0 }], 'GHS')).toEqual({
      currency: 'GHS',
      amountMinor: 0,
    });
    expect(readBalance([{ currency: 'GHS' }], 'GHS')).toBeNull();
  });
});
