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
}
