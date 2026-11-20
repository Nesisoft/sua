/**
 * TypeScript mirrors of the PostgreSQL ENUM types defined in
 * docs/sua_engine_init.sql. These are the single source of truth for enum
 * *values* on the application side; the database remains authoritative for the
 * schema. Keep these in lock-step with the SQL — do not add values here that do
 * not exist in the database enum.
 */

export const USER_ROLES = ['parent', 'teacher', 'admin', 'super_admin', 'system'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Roles a member of the public may self-register as via phone OTP. */
export const PUBLIC_REGISTRATION_ROLES = ['parent', 'teacher'] as const;
export type PublicRegistrationRole = (typeof PUBLIC_REGISTRATION_ROLES)[number];

export const USER_STATUSES = ['pending', 'active', 'suspended', 'deactivated'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const TEACHING_CAPABILITIES = ['in_person', 'virtual', 'both'] as const;
export type TeachingCapability = (typeof TEACHING_CAPABILITIES)[number];

export const DELIVERY_MODES = ['in_person', 'virtual'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const TEACHER_VERIF_STATUSES = [
  'registered',
  'documents_submitted',
  'under_review',
  'more_info_required',
  'approved',
  'rejected',
] as const;
export type TeacherVerifStatus = (typeof TEACHER_VERIF_STATUSES)[number];

export const DOCUMENT_TYPES = [
  'ghana_card_front',
  'ghana_card_back',
  'academic_certificate',
  'ges_licence',
  'degree_certificate',
  'professional_cert',
  'address_proof',
  'other',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const BADGE_TYPES = [
  'verified',
  'school_verified',
  'community_referred',
  'ges_licensed',
] as const;
export type BadgeType = (typeof BADGE_TYPES)[number];

export const BOOKING_STATUSES = [
  'draft',
  'payment_pending',
  'paid',
  'matching',
  'matched',
  'contract_created',
  'cancelled',
  'refunded',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const CONTRACT_STATUSES = [
  'pending',
  'trial',
  'active',
  'suspended',
  'completed',
  'cancelled',
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_PARTIES = ['parent', 'teacher', 'admin'] as const;
export type ContractParty = (typeof CONTRACT_PARTIES)[number];

export const SESSION_MODES = ['in_person', 'virtual'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const SESSION_STATUSES = [
  'scheduled',
  'reminded',
  'teacher_arrived',
  'open',
  'closed',
  'logged',
  'verified',
  'settled',
  'no_access',
  'teacher_no_show',
  'cancelled',
  'expired',
  'disputed',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_EVENT_TYPES = [
  'reminder_sent',
  'teacher_arrived',
  'qr_generated',
  'qr_scanned',
  'session_opened',
  'parent_not_available',
  'teacher_late',
  'teacher_no_show',
  'close_code_generated',
  'session_closed',
  'log_submitted',
  'verified',
  'settled',
  'cancelled',
  'expired',
  'dispute_opened',
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

export const PAYMENT_TYPES = ['booking_fee', 'escrow_funding', 'top_up', 'refund'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export const PAYMENT_STATUSES = ['initiated', 'pending', 'success', 'failed', 'reversed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_CHANNELS = [
  'mtn_momo',
  'telecel_cash',
  'airteltigo_money',
  'card',
  'bank',
  'wallet',
] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const PAYOUT_STATUSES = [
  'requested',
  'processing',
  'paid',
  'failed',
  'cancelled',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const LEDGER_ACCOUNT_TYPES = [
  'teacher_wallet',
  'platform_revenue',
  'escrow_holding',
  'momo_clearing',
  'refund_clearing',
] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];

export const DISPUTE_STATUSES = [
  'open',
  'evidence_gathering',
  'under_review',
  'resolved',
  'withdrawn',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_RESOLUTIONS = [
  'full_refund',
  'partial_refund',
  'teacher_favour',
  'none',
] as const;
export type DisputeResolution = (typeof DISPUTE_RESOLUTIONS)[number];

/**
 * Trust & safeguarding vocabularies (Phase 5). `conduct_complaints.category`,
 * `safeguarding_cases.trigger/severity/status/outcome` are free TEXT in the
 * schema; these are the controlled vocabularies the application uses.
 */
export const CONDUCT_COMPLAINT_CATEGORIES = [
  'conduct',
  'welfare',
  'safety',
  'inappropriate',
] as const;
export type ConductComplaintCategory = (typeof CONDUCT_COMPLAINT_CATEGORIES)[number];

/** Categories that count as a child-welfare/safety report (same-day senior escalation). */
export const WELFARE_COMPLAINT_CATEGORIES = ['welfare', 'safety'] as const;

export const SAFEGUARDING_TRIGGERS = ['3_complaints_30d', 'welfare_report'] as const;
export type SafeguardingTrigger = (typeof SAFEGUARDING_TRIGGERS)[number];

export const SAFEGUARDING_SEVERITIES = ['standard', 'senior_escalation'] as const;
export type SafeguardingSeverity = (typeof SAFEGUARDING_SEVERITIES)[number];

export const SAFEGUARDING_STATUSES = ['open', 'investigating', 'resolved'] as const;
export type SafeguardingStatus = (typeof SAFEGUARDING_STATUSES)[number];

export const SAFEGUARDING_OUTCOMES = ['reinstated', 'suspended', 'legally_referred'] as const;
export type SafeguardingOutcome = (typeof SAFEGUARDING_OUTCOMES)[number];

export const NOTIFICATION_CHANNELS = ['push', 'sms', 'in_app', 'email', 'ussd'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'failed',
  'read',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/**
 * Consent types (consents.consent_type) — Act 843. Free text in the schema; this
 * is the controlled vocabulary the application uses.
 */
export const CONSENT_TYPES = [
  'terms',
  'privacy',
  'kyc_processing',
  'child_data',
  'marketing',
] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

/**
 * The consent types Sua actually asks for. `marketing` is a permitted value in
 * the schema (`consents.consent_type`) but nothing ever records it — Sua sends
 * no marketing — so offering to withdraw it would be offering to withdraw
 * something nobody gave. Add a type here only together with the screen that
 * collects it.
 */
export const COLLECTED_CONSENT_TYPES = [
  'terms',
  'privacy',
  'kyc_processing',
  'child_data',
] as const satisfies readonly ConsentType[];
export type CollectedConsentType = (typeof COLLECTED_CONSENT_TYPES)[number];

/**
 * Consents Sua cannot run an account without (decision 4B). Withdrawing one is
 * therefore not a setting that leaves the account in place: on its own it only
 * locked the app behind the re-consent gate, whose one exit was to accept again,
 * so "withdraw" really meant "lock yourself out". The honest withdrawal is
 * closing the account, which records the withdrawal itself. The API refuses a
 * bare withdrawal of these and names that route instead.
 */
export const ACCOUNT_CONSENT_TYPES = ['terms', 'privacy'] as const satisfies readonly CollectedConsentType[];

/**
 * A consent that can be withdrawn on its own. `child_data` is not one: a child's
 * details cannot be kept without it, so withdrawing it means removing the child
 * (which ends that child's consent) or closing the account.
 */
export const WITHDRAWABLE_CONSENT_TYPES = ['kyc_processing'] as const satisfies readonly CollectedConsentType[];
export type WithdrawableConsentType = (typeof WITHDRAWABLE_CONSENT_TYPES)[number];

/** Categories for a welfare concern raised BY a tutor/parent ABOUT a child or household. */
export const WELFARE_REPORT_CATEGORIES = ['welfare', 'safety', 'neglect', 'other'] as const;
export type WelfareReportCategory = (typeof WELFARE_REPORT_CATEGORIES)[number];

export const WELFARE_REPORT_STATUSES = ['open', 'reviewing', 'resolved'] as const;
export type WelfareReportStatus = (typeof WELFARE_REPORT_STATUSES)[number];

export const WELFARE_REPORT_OUTCOMES = ['no_action', 'supported', 'referred_externally'] as const;
export type WelfareReportOutcome = (typeof WELFARE_REPORT_OUTCOMES)[number];
