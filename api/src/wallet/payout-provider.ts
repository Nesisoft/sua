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

/**
 * What the gateway says it is holding, in integer minor units.
 *
 * `null` means the gateway cannot report one at all — no credential, or a
 * sender that has no concept of a balance (the log/test impls). That is NOT the
 * same as zero, and the two must never be conflated: zero stops payouts, "I
 * don't know" must not.
 */
export interface GatewayBalance {
  currency: string;
  amountMinor: number;
}

export interface PayoutProvider {
  readonly name: string;
  transfer(params: TransferParams): Promise<TransferResult>;
  /**
   * What this gateway currently holds for `currency`.
   *
   * Transfers are issued with `source: 'balance'`, so this number is the hard
   * limit on what Sua can pay out — and nothing in the product could see it.
   *
   * Returns `null` when no balance can be established (unconfigured gateway,
   * unknown currency in the response). THROWS when the call itself fails, so a
   * caller can tell "the gateway says nothing is there" from "I could not ask".
   * Every caller must fail OPEN on both: a treasury read that cannot complete
   * must never be the reason a tutor goes unpaid.
   */
  balance(currency: string): Promise<GatewayBalance | null>;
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
