/**
 * Payment gateway abstraction (Phase 2). The real implementation is Paystack
 * (paystack.client.ts); tests inject a fake. Mirrors the Phase-0 OtpSender pattern.
 */
export interface InitializeParams {
  reference: string;
  amountMinor: number;
  currency: string;
  email: string;
  metadata?: Record<string, unknown>;
  callbackUrl?: string;
}

export interface InitializeResult {
  reference: string;
  authorizationUrl: string;
}

export interface VerifyResult {
  status: string;
  amountMinor: number;
  channel?: string;
  raw: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name: string;
  initialize(params: InitializeParams): Promise<InitializeResult>;
  verify(reference: string): Promise<VerifyResult>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
