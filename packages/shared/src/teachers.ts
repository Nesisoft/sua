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

/**
 * Content types a profile photo may be uploaded as.
 *
 * Raster only, and the omission of `image/svg+xml` is deliberate: an SVG is a
 * document that can carry script, and a pending photo is opened in an admin's
 * browser during review. The type is validated here on the way in and stored,
 * then pinned as the response content type when the download is signed — so
 * what a family's device receives is a type we checked, not whatever the
 * uploader happened to declare to object storage.
 */
export const PROFILE_PHOTO_CONTENT_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const;

export function isProfilePhotoContentType(value: string | null | undefined): boolean {
  return typeof value === 'string' && PROFILE_PHOTO_CONTENT_TYPES.includes(value.toLowerCase());
}

/**
 * Where the tutor's own photo stands.
 *
 * `none` covers both "never sent one" and "the one they sent is live" — the
 * live photo itself is `TeacherProfileDto.photoUrl`, so this field only ever
 * describes something OUTSTANDING. Keeping the two apart is what lets a tutor
 * hold an approved photo and a pending replacement at the same time.
 */
export type TeacherPhotoReviewStatus = 'none' | 'pending' | 'rejected';

export interface TeacherPhotoReviewDto {
  status: TeacherPhotoReviewStatus;
  /** Short-lived signed URL for the photo awaiting review — the tutor's own, or an admin reviewing it. */
  pendingPhotoUrl: string | null;
  /** When it was sent for review. */
  pendingSince: string | null;
  /** Why the last one was turned down, in words the tutor reads. */
  reviewNote: string | null;
}

/**
 * Does this tutor's coarse (~5km) service area requirement hold?
 *
 * Families search by distance from their own area, so a tutor without one shows
 * up last with no distance beside their name, and drops out entirely the moment
 * a family filters for tutors nearby. A **virtual-only** tutor is exempt:
 * distance is meaningless to them, and gating on it would stop an online tutor
 * ever submitting for verification.
 *
 * Single source of truth for BOTH the server's gate-2 `canSubmit` and the
 * client's discovery-visibility card, so the two can never disagree about
 * whether a given tutor needs one.
 */
export function serviceAreaSatisfied(
  capability: TeachingCapability,
  serviceGeohash5: string | null | undefined,
): boolean {
  if (capability === 'virtual') return true;
  return (serviceGeohash5 ?? '').trim().length > 0;
}

// --- Shared sub-shapes ------------------------------------------------------

export interface TeacherSubjectDto {
  id: string;
  subjectId: string;
  subjectName: string;
  levelId: number;
  levelCode: string;
  mode: TeachingCapability;
  /**
   * Deprecated as a price under the per-session model — a subject is now a
   * displayed *strength*, and pricing lives on the level (see TeacherLevelDto).
   * Kept for back-compat; 0 for subjects added under the new model.
   */
  hourlyRateMinor: number;
  currency: string;
}

/**
 * The tutor's per-level price (per-session model): a session at this level is
 * billed as `hourlyRateMinor × session-hours`, covering up to 3 subjects at once.
 * The rate is validated against the level's active pricing band.
 */
export interface TeacherLevelDto {
  levelId: number;
  levelCode: string;
  levelName: string;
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
  /** The APPROVED photo, as a stable URL we mint (`/teachers/:id/photo`). Null until one is approved. */
  photoUrl: string | null;
  /** Any photo still awaiting review, plus the note from the last rejection. */
  photoReview: TeacherPhotoReviewDto;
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
  /** Per-level, per-session pricing — the levels this tutor teaches + their rate. */
  levels: TeacherLevelDto[];
  /** Subjects the tutor lists as strengths (no longer priced individually). */
  subjects: TeacherSubjectDto[];
  documents: TeacherDocumentDto[];
  references: TeacherReferenceDto[];
  badges: TeacherBadgeDto[];
  /** Recurring weekly availability windows (Phase: availability). */
  availabilityWindows: TeacherAvailabilityWindow[];
  /**
   * Set when an APPROVED tutor has not signed the Child Safety policy now in
   * force (decision 6B). Null when they have, or before approval (onboarding
   * covers it then). Optional so an older server still type-checks.
   */
  childSafetyRenewal?: ChildSafetyRenewalDto | null;
}

/**
 * A revised Child Safety policy that an approved tutor has not yet signed.
 *
 * They keep teaching for a grace period after the version is first published;
 * after `deadline` they are hidden from search and new bookings until they sign.
 * Lessons already booked carry on either way.
 */
export interface ChildSafetyRenewalDto {
  /** The version to sign. */
  currentVersion: string;
  /** The newest version this tutor signed, if any. */
  signedVersion: string | null;
  /** When Sua first published `currentVersion` (ISO). */
  publishedAt: string;
  /** When the grace ends (ISO). */
  deadline: string;
  /** True once `deadline` has passed: hidden from search and new bookings. */
  hidden: boolean;
}

/** The ops list of approved tutors who have not signed the current version. */
export interface ChildSafetyRenewalReportDto {
  currentVersion: string;
  publishedAt: string;
  deadline: string;
  graceDays: number;
  unsigned: ChildSafetyUnsignedTutorDto[];
}

export interface ChildSafetyUnsignedTutorDto {
  teacherId: string;
  fullName: string | null;
  phoneE164: string | null;
  signedVersion: string | null;
  hidden: boolean;
}

/** Compact onboarding progress used by the mobile status screen. */
export interface TeacherVerificationStatusDto {
  verificationStatus: TeacherVerifStatus;
  rejectedReason: string | null;
  /** Gate-2 completeness checklist — drives the "what's left" UI. */
  checklist: {
    hasProfile: boolean;
    /** ≥1 priced level — the gate for pricing under the per-session model. */
    hasLevels: boolean;
    hasSubjects: boolean;
    /**
     * A coarse (~5km) service area is set, OR the tutor teaches online only.
     *
     * Families search by distance from home, so a tutor with no area shows up
     * last with no distance and drops out entirely when a family filters for
     * tutors nearby. A virtual-only tutor is exempt: distance is meaningless to
     * them and gating on it would block them from ever submitting.
     */
    hasServiceArea: boolean;
    hasGhanaCard: boolean;
    requiredDocuments: { docType: DocumentType; uploaded: boolean; status: DocumentStatus | null }[];
    referencesProvided: number;
    safetyDeclarationSigned: boolean;
    kycConsentGranted: boolean;
    canSubmit: boolean;
  };
  /** Reviewer notes on rejected documents (shown when more_info_required). */
  documentNotes: { docType: DocumentType; status: DocumentStatus; reviewNote: string | null }[];
  /**
   * The note from the most recent review decision.
   *
   * `rejectedReason` is only written on a rejection, and a `more_info_required`
   * decision REQUIRES a note — which until now was recorded in
   * `verification_reviews` and sent as a notification payload, and rendered
   * nowhere. A tutor told "more information needed" had no way, anywhere in the
   * app, to learn what was missing, with their livelihood blocked meanwhile.
   */
  reviewerNote: string | null;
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
  /**
   * The tutor's approved photo, as a stable URL on this API
   * (`/teachers/:id/photo`), or null when they have none approved.
   *
   * Deliberately NOT a presigned storage URL: the bucket is private and signed
   * URLs expire in STORAGE_SIGNED_URL_TTL_SECONDS (300s), so one embedded in a
   * search result would 403 on every card a few minutes after the parent
   * searched. This URL is stable and redirects to a freshly signed one.
   */
  photoUrl: string | null;
  ratingAvg: number;
  completedSessions: number;
  /** Per-level, per-session pricing (drives discovery-by-level + booking rate). */
  levels: TeacherLevelDto[];
  /** Subjects the tutor lists as strengths (shown to parents; not a match filter). */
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

/** A photo waiting on an admin before any family sees it. */
export interface TeacherPhotoQueueItemDto {
  teacherId: string;
  fullName: string | null;
  phoneE164: string | null;
  verificationStatus: TeacherVerifStatus;
  /** Short-lived signed URL for the photo under review. */
  pendingPhotoUrl: string | null;
  pendingSince: string | null;
  /**
   * True when this tutor already has an approved photo that families can see
   * right now. The reviewer needs it: rejecting a REPLACEMENT leaves a working
   * photo in place, while rejecting a first photo leaves them with none.
   */
  hasLivePhoto: boolean;
  /** The approved photo still on show, for side-by-side comparison. */
  livePhotoUrl: string | null;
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
  /** Optional under the per-session model — a subject is a strength, not a price. */
  hourlyRateMinor?: number;
  currency?: string;
}

/** One per-level session rate the tutor sets during onboarding. */
export interface TeacherLevelRateRequest {
  levelId: number;
  hourlyRateMinor: number;
  currency?: string;
}

/** Replace-all of the tutor's per-level session rates (PUT /teachers/me/levels). */
export interface SetTeacherLevelsRequest {
  levels: TeacherLevelRateRequest[];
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

/**
 * Withdrawing a badge. The reason is required — a parent may have chosen this
 * tutor because of the badge, so taking it back is as consequential as awarding
 * it, and the audit row has to say why.
 */
/** Submit a photo for review. The key must be one this tutor uploaded. */
export interface SetTeacherPhotoRequest {
  /** Object key returned by `POST /storage/uploads` — never a URL. */
  key: string;
  contentType: string;
}

/** Turning a photo down requires saying why; the tutor only sees this note. */
export interface RejectTeacherPhotoRequest {
  note: string;
}

export interface RevokeBadgeRequest {
  reason: string;
}
