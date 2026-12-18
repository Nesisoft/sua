import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  BOOKING_STATUSES,
  CONTRACT_PARTIES,
  CONTRACT_STATUSES,
  DELIVERY_MODES,
  type BookingStatus,
  type ContractParty,
  type ContractStatus,
  type DeliveryMode,
} from '@sua/shared';
import { bigintTransformer, numericTransformer } from './transformers';

@Entity({ name: 'bookings' })
export class Booking {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'parent_id', type: 'uuid' })
  parentId!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({
    type: 'enum',
    enum: BOOKING_STATUSES,
    enumName: 'booking_status',
    default: 'draft',
  })
  status!: BookingStatus;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({ name: 'duration_months', type: 'smallint', default: 3 })
  durationMonths!: number;

  @Column({
    name: 'estimated_total_minor',
    type: 'bigint',
    default: 0,
    transformer: bigintTransformer,
  })
  estimatedTotalMinor!: number;

  @Column({ name: 'booking_fee_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  bookingFeeMinor!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'contracts' })
export class Contract {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId!: string;

  @Column({ name: 'parent_id', type: 'uuid' })
  parentId!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({
    type: 'enum',
    enum: CONTRACT_STATUSES,
    enumName: 'contract_status',
    default: 'pending',
  })
  status!: ContractStatus;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({ name: 'commission_bps', type: 'int', default: 1500 })
  commissionBps!: number;

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  @Column({ name: 'trial_ends_on', type: 'date', nullable: true })
  trialEndsOn!: string | null;

  @Column({ name: 'end_date', type: 'date', nullable: true })
  endDate!: string | null;

  @Column({ name: 'confirmed_by', type: 'uuid', nullable: true })
  confirmedBy!: string | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({
    name: 'cancelled_by',
    type: 'enum',
    enum: CONTRACT_PARTIES,
    enumName: 'contract_party',
    nullable: true,
  })
  cancelledBy!: ContractParty | null;

  @Column({ name: 'cancel_reason', type: 'text', nullable: true })
  cancelReason!: string | null;

  /**
   * The settlement terms agreed when this contract was confirmed (migration
   * 0014), snapshotted beside `commissionBps` for the same reason: editing
   * `fee_rules` must not retroactively change what two parties already agreed.
   *
   * NULL = confirmed before the snapshot existed, or not yet confirmed at all.
   * `SettlementService` then falls back to the rule in force today. Both are
   * set together or neither is (DB CHECK).
   */
  @Column({ name: 'dispute_window_hours', type: 'int', nullable: true })
  disputeWindowHours!: number | null;

  @Column({ name: 'escrow_autorelease_hours', type: 'int', nullable: true })
  escrowAutoreleaseHours!: number | null;

  /**
   * The no-access compensation rate agreed when this contract was confirmed
   * (migration 0017) — what the tutor is paid for a trip to a lesson that could
   * not happen. Snapshotted for the same reason as the windows above: this one
   * is a money RATE, so a later `fee_rules` edit would otherwise re-price a
   * claim that has already been made.
   *
   * NULL = confirmed before the snapshot existed, or not yet confirmed at all;
   * the readers then fall back to the rule in force today.
   */
  @Column({ name: 'no_access_fee_bps', type: 'int', nullable: true })
  noAccessFeeBps!: number | null;

  /**
   * The standing video room for this contract's virtual lessons (migration
   * 0015). Set by the assigned tutor; readable by both parties.
   *
   * A session that has already opened keeps whatever link its `session_opened`
   * payload recorded — that is what THAT lesson used, and a later change to the
   * standing room must not rewrite history.
   */
  @Column({ name: 'meeting_link', type: 'text', nullable: true })
  meetingLink!: string | null;

  @Column({ name: 'meeting_link_set_at', type: 'timestamptz', nullable: true })
  meetingLinkSetAt!: Date | null;

  /**
   * Google's id for a room Sua created (`spaces/<id>`, migration 0020). NULL
   * for a link a tutor pasted, which Sua cannot lock or replace.
   */
  @Column({ name: 'meeting_space', type: 'text', nullable: true })
  meetingSpace!: string | null;

  /** When Sua closed its room because the arrangement stopped being live. */
  @Column({ name: 'meeting_space_locked_at', type: 'timestamptz', nullable: true })
  meetingSpaceLockedAt!: Date | null;

  /**
   * Where an in-person lesson happens (migration 0013). Revealed ONLY to the
   * assigned tutor on a confirmed, live contract, and never in discovery —
   * search still matches on the coarse geohash. Read `ContractsService` before
   * exposing these anywhere new: every disclosure is scoped and audited.
   */
  @Column({
    name: 'location_lat',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  locationLat!: number | null;

  @Column({
    name: 'location_lng',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  locationLng!: number | null;

  @Column({ name: 'location_label', type: 'text', nullable: true })
  locationLabel!: string | null;

  @Column({ name: 'location_set_at', type: 'timestamptz', nullable: true })
  locationSetAt!: Date | null;

  @Column({ name: 'location_set_by', type: 'uuid', nullable: true })
  locationSetBy!: string | null;

  /**
   * A correction PROPOSED by the assigned tutor — never authoritative.
   *
   * The tutor writes only these; `MeetingPointService.approveSuggestion` is the
   * one thing that copies them into `location*` above. That split is what keeps
   * the published Privacy Policy's "the exact spot YOU pin on the map" true
   * without a version bump. Cleared on approve and on reject; a newer
   * suggestion overwrites an older one (one outstanding per contract).
   */
  @Column({
    name: 'suggested_location_lat',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  suggestedLocationLat!: number | null;

  @Column({
    name: 'suggested_location_lng',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  suggestedLocationLng!: number | null;

  @Column({ name: 'suggested_location_label', type: 'text', nullable: true })
  suggestedLocationLabel!: string | null;

  @Column({ name: 'suggested_location_by', type: 'uuid', nullable: true })
  suggestedLocationBy!: string | null;

  @Column({ name: 'suggested_location_at', type: 'timestamptz', nullable: true })
  suggestedLocationAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'contract_wards' })
export class ContractWard {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'ward_id', type: 'uuid' })
  wardId!: string;

  @Column({ name: 'ward_index', type: 'smallint' })
  wardIndex!: number;

  @Column({ name: 'discount_bps', type: 'int', default: 0 })
  discountBps!: number;
}

/**
 * Per-ward session line — the contract's spine (per-session model, § migration
 * 0009). One row = one recurring session plan for a ward at a level; the session
 * covers the subjects in `contract_subject_topics`. `subjectId` is a legacy
 * single-subject anchor (nullable now); `hourlyRateMinor` snapshots the tutor's
 * per-level rate, and a session bills `rate × hours_per_session`.
 */
@Entity({ name: 'contract_subjects' })
export class ContractSubject {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'ward_id', type: 'uuid' })
  wardId!: string;

  @Column({ name: 'level_id', type: 'smallint', nullable: true })
  levelId!: number | null;

  /** Legacy single-subject anchor; null for multi-subject session lines. */
  @Column({ name: 'subject_id', type: 'uuid', nullable: true })
  subjectId!: string | null;

  @Column({ type: 'enum', enum: DELIVERY_MODES, enumName: 'delivery_mode' })
  mode!: DeliveryMode;

  @Column({ name: 'hourly_rate_minor', type: 'bigint', transformer: bigintTransformer })
  hourlyRateMinor!: number;

  @Column({
    name: 'hours_per_session',
    type: 'numeric',
    precision: 4,
    scale: 2,
    default: 1.0,
    transformer: numericTransformer,
  })
  hoursPerSession!: number;

  @Column({ name: 'sessions_per_week', type: 'smallint' })
  sessionsPerWeek!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'contract_schedules' })
export class ContractSchedule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_subject_id', type: 'uuid' })
  contractSubjectId!: string;

  @Column({ type: 'smallint' })
  weekday!: number;

  @Column({ name: 'start_time', type: 'time' })
  startTime!: string;

  @Column({ name: 'duration_minutes', type: 'smallint' })
  durationMinutes!: number;
}

/** A subject a session line covers (1–3 per line, § migration 0009). */
@Entity({ name: 'contract_subject_topics' })
export class ContractSubjectTopic {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_subject_id', type: 'uuid' })
  contractSubjectId!: string;

  @Column({ name: 'subject_id', type: 'uuid' })
  subjectId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
