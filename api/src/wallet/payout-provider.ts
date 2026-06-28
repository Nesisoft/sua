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
}

export const PAYOUT_PROVIDER = Symbol('PAYOUT_PROVIDER');
