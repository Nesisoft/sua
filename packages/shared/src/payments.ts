/**
 * Payment contracts (Phase 2). Phase 2 records inbound booking-fee payments only;
 * all double-entry ledger postings are deferred to the Phase 4 money engine.
 */
import type { PaymentChannel, PaymentStatus, PaymentType } from './enums';

export interface PaymentDto {
  id: string;
  bookingId: string | null;
  contractId: string | null;
  paymentType: PaymentType;
  channel: PaymentChannel;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  provider: string | null;
  providerRef: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Result of re-verifying a payment against the gateway. Covers the "webhook
 * missed / delayed → payment stuck `pending` but actually paid" case: reconcile
 * calls the gateway's verify and settles idempotently if it succeeded.
 * `settled` is true only when this call flipped it to `success`.
 */
export interface ReconcilePaymentResponse extends PaymentDto {
  settled: boolean;
}

// --- refunds owed to parents -------------------------------------------------

/**
 * Why Sua owes this money back. Each value maps to one of the paths that credit
 * the `refund_clearing` ledger account.
 */
export const REFUND_REASONS = [
  'booking_no_match',
  'escrow_cancelled',
  'escrow_credit',
  'dispute_full_refund',
  'dispute_partial_refund',
  'contract_cancelled',
  'other',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export function refundReasonLabel(reason: RefundReason): string {
  switch (reason) {
    case 'booking_no_match':
      return 'No tutor match — booking fee returned';
    case 'escrow_cancelled':
      return 'Escrow refunded (arrangement cancelled)';
    case 'escrow_credit':
      return 'Unused lesson credit refunded';
    case 'dispute_full_refund':
      return 'Dispute resolved — full refund';
    case 'dispute_partial_refund':
      return 'Dispute resolved — partial refund';
    case 'contract_cancelled':
      return 'Arrangement ended — unused escrow returned';
    default:
      return 'Refund';
  }
}

/**
 * One refund obligation. Stored as a `payments` row with `payment_type='refund'`;
 * `status` is pending until ops records the manual MoMo transfer, then success.
 */
export interface RefundDto {
  id: string;
  parentId: string;
  /** Resolved for the ops queue — you cannot send MoMo to a UUID. */
  parentName: string | null;
  parentPhoneE164: string | null;
  bookingId: string | null;
  contractId: string | null;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  reason: RefundReason;
  /** The ledger reference of the credit that created this obligation. */
  sourceRef: string | null;
  /** The gateway/MoMo reference ops recorded when they sent it. */
  paidRef: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MarkRefundPaidRequest {
  /** The MoMo/bank reference for the transfer that was actually sent. */
  providerRef: string;
  channel?: PaymentChannel;
  provider?: string;
  note?: string;
}

/**
 * What is owed, and whether the worklist agrees with the ledger.
 *
 * `driftMinor` is the number that matters: `refund_clearing` holds every refund
 * credited and not yet paid, so a non-zero drift means an obligation exists in the
 * books with no row to act on (or vice versa). It is what proves the queue is
 * complete rather than merely plausible.
 */
export interface RefundsSummaryDto {
  currency: string;
  owedCount: number;
  owedMinor: number;
  ledgerBalanceMinor: number;
  driftMinor: number;
  oldestOwedAt: string | null;
}
