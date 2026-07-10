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
