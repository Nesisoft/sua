/**
 * Data-protection / Act 843 contracts (Phase 8). Data-subject rights: export
 * (DSAR), right-to-erasure (anonymize while preserving financial/audit records),
 * and consent coverage/withdrawal.
 */
import type { ConsentType, UserRole } from './enums';

export interface ConsentRecordDto {
  consentType: string;
  policyVersion: string;
  granted: boolean;
  onBehalfOfWard: string | null;
  grantedAt: string;
  withdrawnAt: string | null;
}

/** The bundle returned to a data subject. Never includes Ghana Card plaintext. */
export interface DataExportDto {
  generatedAt: string;
  user: {
    id: string;
    role: UserRole;
    phoneE164: string | null;
    email: string | null;
    fullName: string | null;
    status: string;
    createdAt: string;
  };
  teacherProfile: Record<string, unknown> | null;
  parentProfile: Record<string, unknown> | null;
  wards: Record<string, unknown>[];
  consents: ConsentRecordDto[];
  sessions: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  reviews: Record<string, unknown>[];
}

export interface EraseUserResponse {
  userId: string;
  erased: true;
  /** What was scrubbed (for the audit trail / confirmation). */
  anonymized: string[];
  anonymizedAt: string;
}

/** One user still missing a required Act 843 consent. */
export interface ConsentGapDto {
  userId: string;
  role: UserRole;
  missing: ConsentType[];
}

export interface ConsentCoverageDto {
  totalChecked: number;
  gaps: ConsentGapDto[];
}

/**
 * Why a self-serve account deletion is currently refused. Each blocker is an
 * outstanding obligation the user must resolve first — we never silently
 * forfeit money or abandon a live contract.
 */
export const ACCOUNT_DELETION_BLOCKERS = [
  'live_contracts',
  'wallet_balance',
  'pending_payouts',
  'open_disputes',
] as const;
export type AccountDeletionBlockerCode = (typeof ACCOUNT_DELETION_BLOCKERS)[number];

export interface AccountDeletionBlocker {
  code: AccountDeletionBlockerCode;
  /** Human-readable explanation, safe to show in-app. */
  message: string;
  /** How many offending rows (contracts / payouts / disputes). */
  count?: number;
  /** Outstanding money, in minor units (wallet_balance only). */
  amountMinor?: number;
}

/** Pre-flight for `POST /me/account/delete` — lets the app explain before confirming. */
export interface AccountDeletionCheckDto {
  canDelete: boolean;
  blockers: AccountDeletionBlocker[];
}

// --- published legal documents ----------------------------------------------

/** The documents a user is asked to agree to at registration. */
export const POLICY_TYPES = ['terms', 'privacy'] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];

export interface PolicySummaryDto {
  type: PolicyType;
  title: string;
  /** The version stamped onto consent records for this document. */
  version: string;
}

export interface PolicyDocumentDto extends PolicySummaryDto {
  /** Markdown. */
  body: string;
}
