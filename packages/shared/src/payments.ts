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
  'goodwill',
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
    case 'goodwill':
      return 'Goodwill refund from Sua';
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
  /**
   * Why a send failed, as ops typed it. Recorded on the row since the queue was
   * built and never returned, so the operator picking it up again could not see
   * what went wrong — which is the one thing they need before trying again.
   */
  failReason: string | null;
  /**
   * Where ops sent the money from, when they recorded it. `null` on a refund not
   * yet paid, and on one paid before the question was asked.
   */
  sentFrom: RefundSentFrom | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Where a refund was sent from. It decides the books, so the operator says so
 * every time (a decision, 2026-11):
 *
 *  - `company_momo` — Sua's own mobile money number. The family's money is still
 *    sitting at the gateway, and it is now Sua's: Sua fronted the cash.
 *  - `paystack` — a transfer out of the gateway balance itself.
 */
export const REFUND_SENT_FROM = ['company_momo', 'paystack'] as const;
export type RefundSentFrom = (typeof REFUND_SENT_FROM)[number];

export interface MarkRefundPaidRequest {
  /** The MoMo/bank reference for the transfer that was actually sent. */
  providerRef: string;
  /** Required: the books follow where the money came from. */
  sentFrom: RefundSentFrom;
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
  /** Refunds still to send: `pending`/`initiated`. The active worklist. */
  owedCount: number;
  owedMinor: number;
  /**
   * Refunds ops tried to send and could not (a dead MoMo number, a rejected
   * transfer). Counted SEPARATELY but still owed — `markFailed` moves no money,
   * so the cash is still in `refund_clearing` and the family is still due it.
   * They are broken out because they need a different action: chase the family
   * for a working number, not send a transfer.
   */
  stuckCount: number;
  stuckMinor: number;
  /** Owed refunds older than the ageing threshold — a family waiting too long. */
  staleCount: number;
  ledgerBalanceMinor: number;
  /**
   * `refund_clearing` minus everything this queue accounts for (owed + stuck).
   *
   * Non-zero means money was credited with no obligation row behind it, or left
   * without being recorded — i.e. the worklist is INCOMPLETE. Stuck refunds are
   * subtracted for exactly this reason: they are accounted for, so marking one
   * failed must not permanently pin the drift alarm on and destroy the only
   * signal that proves the queue is complete.
   */
  driftMinor: number;
  oldestOwedAt: string | null;
}
