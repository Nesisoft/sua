/**
 * Teacher onboarding & verification contracts (Phase 1).
 *
 * Single source of truth for the request/response shapes exchanged between the
 * API, the admin console, and the mobile app. The API returns objects that
 * satisfy these interfaces; the clients type their API calls against them.
 */
import type {
  BadgeType,
  DocumentStatus,
  DocumentType,
  TeacherVerifStatus,
  TeachingCapability,
} from './enums';
import type { TeacherAvailabilityWindow } from './availability';

// --- Onboarding business rules (Phase 1 defaults) --------------------------

/** Documents a teacher MUST upload before submitting for review (Gate 2). */
export const REQUIRED_TEACHER_DOCUMENTS: readonly DocumentType[] = [
  'ghana_card_front',
  'ghana_card_back',
  'academic_certificate',
] as const;

/** Optional credential boosters — accepted, but not required to submit. */
export const OPTIONAL_TEACHER_DOCUMENTS: readonly DocumentType[] = [
  'ges_licence',
  'degree_certificate',
  'professional_cert',
] as const;

/** Minimum referees required before a teacher can submit for review. */
export const MIN_TEACHER_REFERENCES = 2;

/** A rejected teacher may re-apply only after this cooling-off period. */
export const TEACHER_REAPPLY_AFTER_DAYS = 30;

// --- Shared sub-shapes ------------------------------------------------------

export interface TeacherSubjectDto {
  id: string;
  subjectId: string;
  subjectName: string;
  levelId: number;
  levelCode: string;
  mode: TeachingCapability;
  hourlyRateMinor: number;
  currency: string;
}

export interface TeacherDocumentDto {
  id: string;
  docType: DocumentType;
  status: DocumentStatus;
  reviewNote: string | null;
  uploadedAt: string;
  reviewedAt: string | null;
  /** Short-lived signed download URL — present only in the admin detail view. */
  downloadUrl?: string;
}

export interface TeacherReferenceDto {
  id: string;
  refName: string;
  refPhone: string;
  relationship: string;
  contactedAt: string | null;
  outcome: string | null;
}

export interface TeacherBadgeDto {
  badge: BadgeType;
  detail: string | null;
  grantedAt: string;
}

// --- Teacher self-service view (GET /teachers/me) ---------------------------

export interface TeacherProfileDto {
  userId: string;
  fullName: string | null;
  phoneE164: string | null;
  capability: TeachingCapability;
  languages: string[];
  bio: string | null;
  yearsExperience: number | null;
  serviceGeohash5: string | null;
  serviceRadiusKm: number;
  photoUrl: string | null;
  /** Teacher-owned pause switch: when false, hidden from discovery and un-bookable (existing contracts unaffected). */
  acceptingBookings: boolean;
  verificationStatus: TeacherVerifStatus;
  approvedAt: string | null;
  rejectedReason: string | null;
  ratingAvg: number;
  completedSessions: number;
  /** True once a Ghana Card number has been captured (the number is never returned). */
  hasGhanaCard: boolean;
  safetyDeclarationSigned: boolean;
  kycConsentGranted: boolean;
  subjects: TeacherSubjectDto[];
  documents: TeacherDocumentDto[];
  references: TeacherReferenceDto[];
  badges: TeacherBadgeDto[];
  /** Recurring weekly availability windows (Phase: availability). */
  availabilityWindows: TeacherAvailabilityWindow[];
}

/** Compact onboarding progress used by the mobile status screen. */
export interface TeacherVerificationStatusDto {
  verificationStatus: TeacherVerifStatus;
  rejectedReason: string | null;
  /** Gate-2 completeness checklist — drives the "what's left" UI. */
  checklist: {
    hasProfile: boolean;
    hasSubjects: boolean;
    hasGhanaCard: boolean;
    requiredDocuments: { docType: DocumentType; uploaded: boolean; status: DocumentStatus | null }[];
    referencesProvided: number;
    safetyDeclarationSigned: boolean;
    kycConsentGranted: boolean;
    canSubmit: boolean;
  };
  /** Reviewer notes on rejected documents (shown when more_info_required). */
  documentNotes: { docType: DocumentType; status: DocumentStatus; reviewNote: string | null }[];
}

// --- Public discovery view (GET /teachers, GET /teachers/:id) ---------------

export interface PublicTeacherDto {
  id: string;
  fullName: string | null;
  capability: TeachingCapability;
  languages: string[];
  bio: string | null;
  yearsExperience: number | null;
  serviceGeohash5: string | null;
  serviceRadiusKm: number;
  photoUrl: string | null;
  ratingAvg: number;
  completedSessions: number;
  subjects: TeacherSubjectDto[];
  badges: TeacherBadgeDto[];
  /** Recurring weekly availability windows — constrains the parent's schedule picker. */
  availabilityWindows: TeacherAvailabilityWindow[];
  /** Approximate distance from the search location, when `near` was supplied (Phase 2 discovery). */
  distanceKm?: number;
}

// --- Admin verification views ----------------------------------------------

export interface VerificationQueueItemDto {
  teacherId: string;
  fullName: string | null;
  phoneE164: string | null;
  verificationStatus: TeacherVerifStatus;
  subjectCount: number;
  documentCount: number;
  referenceCount: number;
  submittedAt: string | null;
  createdAt: string;
}

export interface VerificationReviewDto {
  id: string;
  reviewerId: string;
  fromStatus: TeacherVerifStatus;
  toStatus: TeacherVerifStatus;
  note: string | null;
  createdAt: string;
}

export interface VerificationDetailDto extends TeacherProfileDto {
  reviews: VerificationReviewDto[];
}

export interface ApprovalTimeKpiDto {
  /** Number of approved teachers contributing to the average. */
  sampleSize: number;
  /** Mean admin review turnaround (claim → approval) in seconds. */
  averageSeconds: number;
  /** Slowest single turnaround in the sample, in seconds. */
  maxSeconds: number;
}

// --- Request bodies (client typing; API validates with class-validator) ----

export interface UpdateTeacherProfileRequest {
  fullName?: string;
  capability?: TeachingCapability;
  languages?: string[];
  bio?: string;
  yearsExperience?: number;
  serviceGeohash5?: string;
  serviceRadiusKm?: number;
  photoUrl?: string;
}

export interface AddTeacherSubjectRequest {
  subjectId: string;
  mode: TeachingCapability;
  hourlyRateMinor: number;
  currency?: string;
}

/** Teacher pauses/resumes new bookings (PUT /teachers/me/availability). */
export interface SetAvailabilityRequest {
  acceptingBookings: boolean;
}

/** Teacher replaces their weekly availability windows (PUT /teachers/me/availability/windows). */
export interface SetAvailabilityWindowsRequest {
  windows: TeacherAvailabilityWindow[];
}

export interface SetGhanaCardRequest {
  number: string;
}

export interface AddTeacherDocumentRequest {
  docType: DocumentType;
  /** Object-store key returned by POST /storage/uploads after the file PUT. */
  fileKey: string;
}

export interface AddTeacherReferenceRequest {
  refName: string;
  refPhone: string;
  relationship: string;
}

export interface SignSafetyDeclarationRequest {
  policyVersion: string;
}

export interface ReviewDocumentRequest {
  status: Extract<DocumentStatus, 'accepted' | 'rejected'>;
  note?: string;
}

export interface LogReferenceContactRequest {
  outcome: string;
}

export type VerificationDecision = 'approved' | 'more_info_required' | 'rejected';

export interface VerificationDecisionRequest {
  decision: VerificationDecision;
  note?: string;
}

export interface GrantBadgeRequest {
  badge: BadgeType;
  detail?: string;
}
