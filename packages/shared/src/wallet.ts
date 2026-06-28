/**
 * Money-engine contracts (Phase 4): double-entry ledger, escrow holds, teacher
 * wallet, payouts. Money is always integer minor units (pesewas); every movement
 * is one balanced ledger transaction (entries sum to zero).
 */
import type { LedgerAccountType, PaymentChannel, PayoutStatus } from './enums';

export interface LedgerEntryDto {
  id: string;
  accountId: string;
  accountType: LedgerAccountType;
  amountMinor: number; // +credit / -debit
  currency: string;
  createdAt: string;
}

export interface LedgerTransactionDto {
  id: string;
  reference: string;
  description: string | null;
  sessionId: string | null;
  createdAt: string;
  entries: LedgerEntryDto[];
}

export interface WalletDto {
  accountId: string;
  currency: string;
  balanceMinor: number;
  transactions: LedgerTransactionDto[];
}

export interface EscrowHoldDto {
  id: string;
  contractId: string;
  amountMinor: number;
  releasedMinor: number;
  refundedMinor: number;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
}

export interface PayoutDto {
  id: string;
  teacherId: string;
  amountMinor: number;
  currency: string;
  channel: PaymentChannel;
  momoNumber: string;
  status: PayoutStatus;
  isAuto: boolean;
  attemptCount: number;
  lastError: string | null;
  requestedAt: string;
  completedAt: string | null;
}

export interface PayoutPreferenceDto {
  autoWithdraw: boolean;
  thresholdMinor: number;
  momoNumber: string | null;
  momoChannel: PaymentChannel;
}

// --- requests ---

export interface RequestPayoutRequest {
  amountMinor: number;
  momoNumber?: string;
  channel?: PaymentChannel;
}

export interface UpdatePayoutPreferenceRequest {
  autoWithdraw?: boolean;
  thresholdMinor?: number;
  momoNumber?: string;
  momoChannel?: PaymentChannel;
}

export interface FundEscrowRequest {
  /** Calendar month to fund, 'YYYY-MM'. Defaults to the current month. */
  period?: string;
}

export interface FundEscrowResponse {
  paymentId: string;
  reference: string;
  authorizationUrl: string;
  amountMinor: number;
  periodStart: string;
  periodEnd: string;
}

// --- reconciliation ---

export interface ReconciliationAccountDto {
  accountId: string;
  accountType: LedgerAccountType;
  ownerId: string | null;
  currency: string;
  balanceMinor: number;
  computedMinor: number;
  driftMinor: number;
}

export interface ReconciliationReportDto {
  ok: boolean;
  checkedAt: string;
  accounts: ReconciliationAccountDto[];
}
