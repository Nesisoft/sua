import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  BADGE_TYPES,
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  TEACHER_VERIF_STATUSES,
  TEACHING_CAPABILITIES,
  type BadgeType,
  type DocumentStatus,
  type DocumentType,
  type TeacherVerifStatus,
  type TeachingCapability,
} from '@sua/shared';
import { bigintTransformer, numericTransformer } from './transformers';

/**
 * Teacher KYC / trust entities (Phase 1). Mapped 1:1 onto the tables in
 * docs/sua_engine_init.sql §3–4, plus the ghana_card_blind_index column added by
 * migration 0002. The schema is the source of truth — these mirror it.
 */
@Entity({ name: 'teacher_profiles' })
export class TeacherProfile {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId!: string;

  /** AES-256-GCM ciphertext of the Ghana Card number (never stored in clear). */
  @Column({ name: 'ghana_card_number', type: 'text', nullable: true })
  ghanaCardNumber!: string | null;

  /** Keyed HMAC blind index for one-card-per-teacher uniqueness (migration 0002). */
  @Column({ name: 'ghana_card_blind_index', type: 'text', nullable: true })
  ghanaCardBlindIndex!: string | null;

  @Column({ type: 'text', nullable: true })
  bio!: string | null;

  /**
   * Object key of the APPROVED profile photo (migration 0018) — never a URL.
   * Served only through `GET /teachers/:id/photo`, which signs it on demand.
   */
  @Column({ name: 'photo_key', type: 'text', nullable: true })
  photoKey!: string | null;

  /** Pinned as ResponseContentType when signing, so we serve a type we validated. */
  @Column({ name: 'photo_content_type', type: 'text', nullable: true })
  photoContentType!: string | null;

  /**
   * A photo awaiting admin review. Never public: `photoKey` above stays live
   * until this one is approved, so changing a photo never blanks the tutor's
   * card while they wait, and a rejection leaves them as they were.
   */
  @Column({ name: 'pending_photo_key', type: 'text', nullable: true })
  pendingPhotoKey!: string | null;

  @Column({ name: 'pending_photo_content_type', type: 'text', nullable: true })
  pendingPhotoContentType!: string | null;

  @Column({ name: 'pending_photo_at', type: 'timestamptz', nullable: true })
  pendingPhotoAt!: Date | null;

  /** Why the last photo was turned down, in words the tutor reads. */
  @Column({ name: 'photo_review_note', type: 'text', nullable: true })
  photoReviewNote!: string | null;

  @Column({ name: 'years_experience', type: 'smallint', nullable: true })
  yearsExperience!: number | null;

  @Column({
    type: 'enum',
    enum: TEACHING_CAPABILITIES,
    enumName: 'teaching_capability',
    default: 'in_person',
  })
  capability!: TeachingCapability;

  @Column({ name: 'service_geohash5', type: 'text', nullable: true })
  serviceGeohash5!: string | null;

  @Column({ name: 'service_radius_km', type: 'smallint', default: 10 })
  serviceRadiusKm!: number;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  languages!: string[];

  /** Teacher-owned pause switch — hidden from discovery + un-bookable when false (migration 0005). */
  @Column({ name: 'accepting_bookings', type: 'boolean', default: true })
  acceptingBookings!: boolean;

  @Column({
    name: 'verification_status',
    type: 'enum',
    enum: TEACHER_VERIF_STATUSES,
    enumName: 'teacher_verif_status',
    default: 'registered',
  })
  verificationStatus!: TeacherVerifStatus;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt!: Date | null;

  @Column({ name: 'rejected_reason', type: 'text', nullable: true })
  rejectedReason!: string | null;

  @Column({
    name: 'rating_avg',
    type: 'numeric',
    precision: 3,
    scale: 2,
    default: 0,
    transformer: numericTransformer,
  })
  ratingAvg!: number;

  @Column({ name: 'completed_sessions', type: 'int', default: 0 })
  completedSessions!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'teacher_subjects' })
export class TeacherSubject {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'subject_id', type: 'uuid' })
  subjectId!: string;

  @Column({
    type: 'enum',
    enum: TEACHING_CAPABILITIES,
    enumName: 'teaching_capability',
    default: 'in_person',
  })
  mode!: TeachingCapability;

  @Column({ name: 'hourly_rate_minor', type: 'bigint', transformer: bigintTransformer })
  hourlyRateMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** The tutor's per-level session rate (per-session model, § migration 0009). */
@Entity({ name: 'teacher_levels' })
export class TeacherLevel {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'level_id', type: 'smallint' })
  levelId!: number;

  @Column({ name: 'hourly_rate_minor', type: 'bigint', transformer: bigintTransformer })
  hourlyRateMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** A recurring weekly availability window for a teacher (§ migration 0008). */
@Entity({ name: 'teacher_availability' })
export class TeacherAvailability {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ type: 'smallint' })
  weekday!: number; // 0=Sun … 6=Sat

  @Column({ name: 'start_time', type: 'time' })
  startTime!: string; // 'HH:MM:SS'

  @Column({ name: 'end_time', type: 'time' })
  endTime!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'teacher_documents' })
export class TeacherDocument {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({
    name: 'doc_type',
    type: 'enum',
    enum: DOCUMENT_TYPES,
    enumName: 'document_type',
  })
  docType!: DocumentType;

  /** Private object-store key (NOT a public URL). Access via signed URL only. */
  @Column({ name: 'file_url', type: 'text' })
  fileUrl!: string;

  @Column({
    type: 'enum',
    enum: DOCUMENT_STATUSES,
    enumName: 'document_status',
    default: 'pending',
  })
  status!: DocumentStatus;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'review_note', type: 'text', nullable: true })
  reviewNote!: string | null;

  @CreateDateColumn({ name: 'uploaded_at', type: 'timestamptz' })
  uploadedAt!: Date;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;
}

@Entity({ name: 'teacher_references' })
export class TeacherReference {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'ref_name', type: 'text' })
  refName!: string;

  @Column({ name: 'ref_phone', type: 'text' })
  refPhone!: string;

  @Column({ type: 'text' })
  relationship!: string;

  @Column({ name: 'contacted_at', type: 'timestamptz', nullable: true })
  contactedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  outcome!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'verification_reviews' })
export class VerificationReview {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'reviewer_id', type: 'uuid' })
  reviewerId!: string;

  @Column({
    name: 'from_status',
    type: 'enum',
    enum: TEACHER_VERIF_STATUSES,
    enumName: 'teacher_verif_status',
  })
  fromStatus!: TeacherVerifStatus;

  @Column({
    name: 'to_status',
    type: 'enum',
    enum: TEACHER_VERIF_STATUSES,
    enumName: 'teacher_verif_status',
  })
  toStatus!: TeacherVerifStatus;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'safety_declarations' })
export class SafetyDeclaration {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'policy_version', type: 'text' })
  policyVersion!: string;

  @CreateDateColumn({ name: 'signed_at', type: 'timestamptz' })
  signedAt!: Date;

  @Column({ name: 'signature_ip', type: 'inet', nullable: true })
  signatureIp!: string | null;
}

@Entity({ name: 'teacher_badges' })
export class TeacherBadge {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ type: 'enum', enum: BADGE_TYPES, enumName: 'badge_type' })
  badge!: BadgeType;

  @Column({ type: 'text', nullable: true })
  detail!: string | null;

  @Column({ name: 'granted_by', type: 'uuid', nullable: true })
  grantedBy!: string | null;

  @CreateDateColumn({ name: 'granted_at', type: 'timestamptz' })
  grantedAt!: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
