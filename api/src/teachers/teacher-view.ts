import type {
  ChildSafetyRenewalDto,
  PublicTeacherDto,
  TeacherAvailabilityWindow,
  TeacherBadgeDto,
  TeacherDocumentDto,
  TeacherLevelDto,
  TeacherPhotoReviewDto,
  TeacherProfileDto,
  TeacherReferenceDto,
  TeacherSubjectDto,
  VerificationReviewDto,
} from '@sua/shared';
import type {
  SafetyDeclaration,
  TeacherAvailability,
  TeacherBadge,
  TeacherDocument,
  TeacherLevel,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import { teacherPhotoUrl } from './teacher-photo-url';

/** Map a stored availability row to the 'HH:MM' window shape used by the DTOs. */
export function toAvailabilityWindow(av: TeacherAvailability): TeacherAvailabilityWindow {
  return { weekday: av.weekday, startTime: av.startTime.slice(0, 5), endTime: av.endTime.slice(0, 5) };
}

/** Subject display metadata, keyed by subject id, for enriching teacher_subjects. */
export interface SubjectMeta {
  name: string;
  levelId: number;
  levelCode: string;
}

/** Level display metadata, keyed by level id, for enriching teacher_levels. */
export interface LevelMeta {
  code: string;
  name: string;
}

export function toTeacherLevelDto(tl: TeacherLevel, meta: LevelMeta | undefined): TeacherLevelDto {
  return {
    levelId: tl.levelId,
    levelCode: meta?.code ?? '',
    levelName: meta?.name ?? '',
    hourlyRateMinor: tl.hourlyRateMinor,
    currency: tl.currency,
  };
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function toTeacherSubjectDto(
  sub: TeacherSubject,
  meta: SubjectMeta | undefined,
): TeacherSubjectDto {
  return {
    id: sub.id,
    subjectId: sub.subjectId,
    subjectName: meta?.name ?? 'Unknown',
    levelId: meta?.levelId ?? 0,
    levelCode: meta?.levelCode ?? '',
    mode: sub.mode,
    hourlyRateMinor: sub.hourlyRateMinor,
    currency: sub.currency,
  };
}

export function toTeacherDocumentDto(
  doc: TeacherDocument,
  downloadUrl?: string,
): TeacherDocumentDto {
  return {
    id: doc.id,
    docType: doc.docType,
    status: doc.status,
    reviewNote: doc.reviewNote,
    uploadedAt: doc.uploadedAt.toISOString(),
    reviewedAt: iso(doc.reviewedAt),
    ...(downloadUrl ? { downloadUrl } : {}),
  };
}

export function toTeacherReferenceDto(ref: TeacherReference): TeacherReferenceDto {
  return {
    id: ref.id,
    refName: ref.refName,
    refPhone: ref.refPhone,
    relationship: ref.relationship,
    contactedAt: iso(ref.contactedAt),
    outcome: ref.outcome,
  };
}

export function toTeacherBadgeDto(badge: TeacherBadge): TeacherBadgeDto {
  return {
    badge: badge.badge,
    detail: badge.detail,
    grantedAt: badge.grantedAt.toISOString(),
  };
}

export function toVerificationReviewDto(review: VerificationReview): VerificationReviewDto {
  return {
    id: review.id,
    reviewerId: review.reviewerId,
    fromStatus: review.fromStatus,
    toStatus: review.toStatus,
    note: review.note,
    createdAt: review.createdAt.toISOString(),
  };
}

export interface ProfileParts {
  profile: TeacherProfile;
  user: User | null;
  levels: TeacherLevelDto[];
  subjects: TeacherSubjectDto[];
  documents: TeacherDocumentDto[];
  references: TeacherReferenceDto[];
  badges: TeacherBadgeDto[];
  safetyDeclaration: SafetyDeclaration | null;
  kycConsentGranted: boolean;
  /** Set when an approved tutor has not signed the Child Safety policy in force. */
  childSafetyRenewal?: ChildSafetyRenewalDto | null;
  availabilityWindows: TeacherAvailabilityWindow[];
  /** Anything outstanding on their photo (pending review, or why the last was declined). */
  photoReview: TeacherPhotoReviewDto;
  /** Origin of the request, so the approved photo gets an absolute URL. */
  origin?: string;
}

export function buildTeacherProfileDto(parts: ProfileParts): TeacherProfileDto {
  const { profile, user } = parts;
  return {
    userId: profile.userId,
    fullName: user?.fullName ?? null,
    phoneE164: user?.phoneE164 ?? null,
    capability: profile.capability,
    languages: profile.languages ?? [],
    bio: profile.bio,
    yearsExperience: profile.yearsExperience,
    serviceGeohash5: profile.serviceGeohash5,
    serviceRadiusKm: profile.serviceRadiusKm,
    photoUrl: teacherPhotoUrl(profile.userId, profile.photoKey, parts.origin) ?? null,
    photoReview: parts.photoReview,
    acceptingBookings: profile.acceptingBookings,
    verificationStatus: profile.verificationStatus,
    approvedAt: iso(profile.approvedAt),
    rejectedReason: profile.rejectedReason,
    ratingAvg: profile.ratingAvg,
    completedSessions: profile.completedSessions,
    hasGhanaCard: profile.ghanaCardBlindIndex !== null,
    safetyDeclarationSigned: parts.safetyDeclaration !== null,
    kycConsentGranted: parts.kycConsentGranted,
    levels: parts.levels,
    subjects: parts.subjects,
    documents: parts.documents,
    references: parts.references,
    badges: parts.badges,
    availabilityWindows: parts.availabilityWindows,
    childSafetyRenewal: parts.childSafetyRenewal ?? null,
  };
}

export function buildPublicTeacherDto(
  profile: TeacherProfile,
  user: User | null,
  levels: TeacherLevelDto[],
  subjects: TeacherSubjectDto[],
  badges: TeacherBadgeDto[],
  availabilityWindows: TeacherAvailabilityWindow[] = [],
  origin?: string,
): PublicTeacherDto {
  return {
    id: profile.userId,
    fullName: user?.fullName ?? null,
    capability: profile.capability,
    languages: profile.languages ?? [],
    bio: profile.bio,
    yearsExperience: profile.yearsExperience,
    serviceGeohash5: profile.serviceGeohash5,
    serviceRadiusKm: profile.serviceRadiusKm,
    // The APPROVED photo only — `pendingPhotoKey` is never reachable from here.
    photoUrl: teacherPhotoUrl(profile.userId, profile.photoKey, origin) ?? null,
    ratingAvg: profile.ratingAvg,
    completedSessions: profile.completedSessions,
    levels,
    subjects,
    badges,
    availabilityWindows,
  };
}
