import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  SESSION_EVENT_TYPES,
  SESSION_MODES,
  SESSION_STATUSES,
  type SessionEventType,
  type SessionMode,
  type SessionStatus,
} from '@sua/shared';
import { bigintTransformer, numericTransformer } from './transformers';

@Entity({ name: 'sessions' })
export class Session {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'contract_subject_id', type: 'uuid' })
  contractSubjectId!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'ward_id', type: 'uuid' })
  wardId!: string;

  @Column({ type: 'enum', enum: SESSION_MODES, enumName: 'session_mode' })
  mode!: SessionMode;

  @Column({
    type: 'enum',
    enum: SESSION_STATUSES,
    enumName: 'session_status',
    default: 'scheduled',
  })
  status!: SessionStatus;

  @Column({ name: 'scheduled_start', type: 'timestamptz' })
  scheduledStart!: Date;

  @Column({ name: 'scheduled_end', type: 'timestamptz' })
  scheduledEnd!: Date;

  @Column({ name: 'opened_at', type: 'timestamptz', nullable: true })
  openedAt!: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @Column({
    name: 'open_lat',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  openLat!: number | null;

  @Column({
    name: 'open_lng',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  openLng!: number | null;

  @Column({ name: 'duration_minutes', type: 'int', nullable: true })
  durationMinutes!: number | null;

  @Column({ name: 'amount_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  amountMinor!: number;

  @Column({ name: 'commission_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  commissionMinor!: number;

  @Column({
    name: 'net_to_teacher_minor',
    type: 'bigint',
    default: 0,
    transformer: bigintTransformer,
  })
  netToTeacherMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt!: Date | null;

  @Column({ name: 'settled_at', type: 'timestamptz', nullable: true })
  settledAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'session_events' })
export class SessionEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'session_id', type: 'uuid' })
  sessionId!: string;

  @Column({
    name: 'event_type',
    type: 'enum',
    enum: SESSION_EVENT_TYPES,
    enumName: 'session_event_type',
  })
  eventType!: SessionEventType;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'checkin_tokens' })
export class CheckinToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'session_id', type: 'uuid' })
  sessionId!: string;

  @Column({ type: 'text' })
  kind!: 'open' | 'close';

  @Column({ name: 'generated_by', type: 'uuid' })
  generatedBy!: string;

  @Column({ name: 'token_hash', type: 'text' })
  tokenHash!: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt!: Date | null;

  @Column({ name: 'consumed_by', type: 'uuid', nullable: true })
  consumedBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'session_logs' })
export class SessionLog {
  @PrimaryColumn({ name: 'session_id', type: 'uuid' })
  sessionId!: string;

  @Column({ name: 'topics_covered', type: 'text' })
  topicsCovered!: string;

  @Column({ type: 'smallint', nullable: true })
  engagement!: number | null;

  @Column({ type: 'text', nullable: true })
  homework!: string | null;

  @Column({ name: 'parent_notes', type: 'text', nullable: true })
  parentNotes!: string | null;

  @CreateDateColumn({ name: 'submitted_at', type: 'timestamptz' })
  submittedAt!: Date;
}
