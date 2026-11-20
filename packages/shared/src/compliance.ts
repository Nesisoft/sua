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
  /**
   * A correction the tutor proposed and the family has not yet answered.
   *
   * It is about the requester's own home, so it is their personal data and
   * belongs in their export even though someone else authored it.
   */
  suggested: {
    latitude: number;
    longitude: number;
    label: string | null;
    at: string;
  } | null;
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

/**
 * WHO can clear a blocker. Without this the app told everyone to "resolve the
 * following", including people who have no power to: withdrawing a dispute is
 * raiser-only, so a dispute the OTHER party opened blocks deletion indefinitely
 * — nothing times one out — and the only exit is an admin, which the app never
 * mentioned. A right you cannot exercise and are not told how to exercise is
 * not a right.
 *
 *  - `you`      — there is something the person can go and do.
 *  - `waiting`  — it clears itself; come back later.
 *  - `support`  — only Sua can clear it. Say so, and give them the route.
 */
export const DELETION_BLOCKER_RESOLVERS = ['you', 'waiting', 'support'] as const;
export type DeletionBlockerResolver = (typeof DELETION_BLOCKER_RESOLVERS)[number];

export interface AccountDeletionBlocker {
  code: AccountDeletionBlockerCode;
  /** Human-readable explanation, safe to show in-app. */
  message: string;
  /** Who can actually clear this one. */
  resolution: DeletionBlockerResolver;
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

/**
 * Every document Sua publishes at `GET /policies/:type` and `/legal/:type`.
 *
 * `terms` and `privacy` are agreed to by everyone, at registration and again
 * through the re-consent gate when they are revised. The other three are
 * published so the person agreeing can read them, but each is agreed to in its
 * own place, by its own people:
 *  - `child_safety` is signed once per version through the tutor verification
 *    flow (`safety_declarations`), not ticked at registration;
 *  - `kyc_processing` is the consent a tutor gives when they save their Ghana
 *    Card;
 *  - `child_data` is the consent a parent gives, on a child's behalf, when they
 *    add that child. It is ALSO in the re-consent gate, but only for a parent
 *    who has children, and it is recorded once per child (decision 3B).
 *
 * The last two are named after the consent types they back, so the version a
 * consent row is stamped with names a document anyone can read. Before they
 * were published, both consents were stamped with a version that had no text
 * behind it at all.
 */
export const POLICY_TYPES = ['terms', 'privacy', 'child_safety', 'kyc_processing', 'child_data'] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];

/**
 * The documents whose revision makes an existing user re-accept before the app
 * will let them continue. A strict subset of the published set — see above.
 *
 * `terms` and `privacy` concern everyone. `child_data` concerns only a parent
 * with children, and covers each child separately: a consent row carries the
 * child it was given for (`on_behalf_of_ward`), so a parent who added one child
 * before a revision and one after is outstanding for the first child only.
 */
export const RECONSENT_POLICY_TYPES = ['terms', 'privacy', 'child_data'] as const;
export type ReconsentPolicyType = (typeof RECONSENT_POLICY_TYPES)[number];

/**
 * The human title of each published document, for a screen that must label the
 * page before the document itself has loaded.
 *
 * A `Record<PolicyType, …>` on purpose: both apps used a two-branch ternary
 * (`privacy ? 'Privacy Policy' : 'Terms of Service'`), so `/legal/child_safety`
 * rendered the Child Safety text under the heading "Terms of Service" — the
 * header lied about which document you were reading. Exhaustive typing means a
 * new PolicyType cannot be added without a title. `policy-titles.spec` pins
 * these against each document's own front matter so they cannot drift.
 */
export const POLICY_TITLES: Record<PolicyType, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  child_safety: 'Child Safety & Code of Conduct',
  kyc_processing: 'Identity Verification Notice',
  child_data: "Children's Data Notice",
};

export interface PolicySummaryDto {
  type: PolicyType;
  title: string;
  /** The version stamped onto consent records for this document. */
  version: string;
  /**
   * Earlier versions that can still be read, oldest first. A consent row is
   * stamped with the version a person agreed to, so that exact text has to stay
   * readable after it is replaced — otherwise "you agreed to version 2026-01-01"
   * points at nothing.
   */
  previousVersions: string[];
}

export interface PolicyDocumentDto extends PolicySummaryDto {
  /** Markdown. */
  body: string;
  /**
   * False when this is a superseded version, read by asking for it. `version`
   * is then the version shown, and `currentVersion` the one now in force.
   */
  current: boolean;
  currentVersion: string;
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
  // Not PolicyType: a re-consent row becomes a `consents` row, and `child_safety`
  // is published without being a consent type (it is signed per version through
  // the tutor verification flow instead).
  type: ReconsentPolicyType;
  title: string;
  /** The version now published — what a fresh acceptance will be stamped with. */
  currentVersion: string;
  /** What this user last agreed to; null if they never did. */
  acceptedVersion: string | null;
  /**
   * `child_data` only: the children this acceptance would cover, which are the
   * ones whose consent is behind the published version. Accepting records one
   * consent per child listed here. First names only.
   */
  wards?: OutdatedConsentWardDto[];
}

export interface OutdatedConsentWardDto {
  wardId: string;
  firstName: string;
  /** The version last agreed to for this child; null if never. */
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
  types: ReconsentPolicyType[];
}
