import type {
  PublicTeacherDto,
  TeacherBadgeDto,
  TeacherDocumentDto,
  TeacherProfileDto,
  TeacherReferenceDto,
  TeacherSubjectDto,
  VerificationReviewDto,
} from '@sua/shared';
import type {
  SafetyDeclaration,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';

/** Subject display metadata, keyed by subject id, for enriching teacher_subjects. */
export interface SubjectMeta {
  name: string;
  levelId: number;
  levelCode: string;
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
  subjects: TeacherSubjectDto[];
  documents: TeacherDocumentDto[];
  references: TeacherReferenceDto[];
  badges: TeacherBadgeDto[];
  safetyDeclaration: SafetyDeclaration | null;
  kycConsentGranted: boolean;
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
    photoUrl: profile.photoUrl,
    acceptingBookings: profile.acceptingBookings,
    verificationStatus: profile.verificationStatus,
    approvedAt: iso(profile.approvedAt),
    rejectedReason: profile.rejectedReason,
    ratingAvg: profile.ratingAvg,
    completedSessions: profile.completedSessions,
    hasGhanaCard: profile.ghanaCardBlindIndex !== null,
    safetyDeclarationSigned: parts.safetyDeclaration !== null,
    kycConsentGranted: parts.kycConsentGranted,
    subjects: parts.subjects,
    documents: parts.documents,
    references: parts.references,
    badges: parts.badges,
  };
}

export function buildPublicTeacherDto(
  profile: TeacherProfile,
  user: User | null,
  subjects: TeacherSubjectDto[],
  badges: TeacherBadgeDto[],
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
    photoUrl: profile.photoUrl,
    ratingAvg: profile.ratingAvg,
    completedSessions: profile.completedSessions,
    subjects,
    badges,
  };
}
