/**
 * Ledger references for the gateway's own cut — one place, so the code that
 * books a fee and the treasury figure that totals them can never disagree about
 * which rows they mean.
 *
 * Both are posted as `platform_revenue −fee / momo_clearing +fee`.
 *
 * The two prefixes must not overlap: `gateway:fee:` is not a prefix of
 * `gateway:transfer-fee:`, so a LIKE on one never counts the other.
 */
export const CHARGE_FEE_PREFIX = 'gateway:fee:';
export const TRANSFER_FEE_PREFIX = 'gateway:transfer-fee:';

/** The fee on one incoming charge, keyed by payment. */
export const chargeFeeReference = (paymentId: string): string => `${CHARGE_FEE_PREFIX}${paymentId}`;

/**
 * The fee on one outgoing transfer, keyed by PAYOUT rather than attempt: only one
 * attempt can ever succeed, so every report of that success lands on one row.
 */
export const transferFeeReference = (payoutId: string): string => `${TRANSFER_FEE_PREFIX}${payoutId}`;
