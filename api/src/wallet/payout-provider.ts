/**
 * Outbound payout gateway abstraction (Phase 4). Real impl = Paystack Transfers;
 * tests inject a fake. Mirrors the inbound PaymentProvider pattern.
 */
export interface TransferParams {
  reference: string;
  amountMinor: number;
  currency: string;
  momoNumber: string;
  channel: string;
}

export interface TransferResult {
  status: 'success' | 'pending' | 'failed';
  providerRef?: string;
  raw: Record<string, unknown>;
}

export interface PayoutProvider {
  readonly name: string;
  transfer(params: TransferParams): Promise<TransferResult>;
  /**
   * Look up a transfer the gateway may already hold for this reference.
   *
   * This is what makes a retry safe. `transfer()` can fail ambiguously — a
   * timeout after the gateway created the transfer looks identical to one before
   * it — so the only way to know whether money is already moving is to ask.
   * Returns `null` when the gateway has no record of the reference, which is the
   * one case where issuing a fresh attempt cannot double-send.
   */
  verifyTransfer(reference: string): Promise<TransferResult | null>;
}

export const PAYOUT_PROVIDER = Symbol('PAYOUT_PROVIDER');
