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
  /**
   * Where in-person lessons take place, per arrangement. Only ever the
   * requester's own — a tutor's export never carries a family's coordinates.
   */
  lessonLocations: LessonLocationExportDto[];
}

export interface LessonLocationExportDto {
  contractId: string;
  latitude: number | null;
  longitude: number | null;
  label: string | null;
}

export interface EraseUserResponse {
  userId: string;
  erased: true;
  /** What was scrubbed (for the audit trail / confirmation). */
  anonymized: string[];
  anonymizedAt: string;
}

/**
 * A consent this user did give, but against text we have since replaced.
 *
 * Distinct from `missing` on purpose: there IS a record of agreement, so the
 * remedy is re-consent rather than a first-time capture. Reporting the two the
 * same way would hide the far more common case after a policy revision.
 */
export interface OutdatedConsentGapDto {
  type: ConsentType;
  /** The version this user last agreed to. */
  acceptedVersion: string;
}

/** One user whose Act 843 consents are not current. */
export interface ConsentGapDto {
  userId: string;
  role: UserRole;
  /** Never granted, or withdrawn — no lawful basis at all. */
  missing: ConsentType[];
  /** Granted, but against a superseded policy version. */
  outdated: OutdatedConsentGapDto[];
}

export interface ConsentCoverageDto {
  totalChecked: number;
  /**
   * The published version each versioned consent is measured against, so the
   * console shows what "covered" is being judged by rather than asserting it.
   */
  currentVersions: Partial<Record<ConsentType, string>>;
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

// --- re-consent (Act 843) ----------------------------------------------------

/**
 * One document whose published version has moved past what the user agreed to.
 *
 * This exists because the 2026-09-10 revision was a MATERIAL change to what Sua
 * processes: the previous Privacy Policy said "we do not store your home address
 * or precise coordinates", and now Sua stores a lesson pin and shares phone
 * numbers on a confirmed contract. Everyone who consented to the old text
 * consented to something different, so a silent version bump would leave every
 * existing consent row pointing at wording that no longer describes reality.
 */
export interface OutdatedConsentDto {
  type: PolicyType;
  title: string;
  /** The version now published — what a fresh acceptance will be stamped with. */
  currentVersion: string;
  /** What this user last agreed to; null if they never did. */
  acceptedVersion: string | null;
}

export interface ConsentStatusDto {
  /** True when nothing is outstanding — the app proceeds straight to its tabs. */
  upToDate: boolean;
  outdated: OutdatedConsentDto[];
}

/** What changed, so the re-consent screen can say more than "please accept again". */
export interface ReacceptConsentsRequest {
  /** Must name every outstanding type — accepting one of two is not consent. */
  types: PolicyType[];
}
