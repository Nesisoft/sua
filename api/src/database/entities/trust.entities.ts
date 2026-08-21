import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import {
  CONTRACT_PARTIES,
  DISPUTE_RESOLUTIONS,
  DISPUTE_STATUSES,
  type ContractParty,
  type DisputeResolution,
  type DisputeStatus,
} from '@sua/shared';
import { bigintTransformer } from './transformers';

/** Verified review, tied to a real contract (one per contract per parent). */
@Entity({ name: 'reviews' })
export class Review {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'parent_id', type: 'uuid' })
  parentId!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ type: 'smallint' })
  rating!: number;

  @Column({ type: 'text', nullable: true })
  comment!: string | null;

  @Column({ name: 'is_published', type: 'boolean', default: true })
  isPublished!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** A dispute raised by a party on a contract/session; ruled on by an admin. */
@Entity({ name: 'disputes' })
export class Dispute {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'session_id', type: 'uuid', nullable: true })
  sessionId!: string | null;

  @Column({ name: 'raised_by', type: 'uuid' })
  raisedBy!: string;

  @Column({
    name: 'raised_role',
    type: 'enum',
    enum: CONTRACT_PARTIES,
    enumName: 'contract_party',
  })
  raisedRole!: ContractParty;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'enum', enum: DISPUTE_STATUSES, enumName: 'dispute_status', default: 'open' })
  status!: DisputeStatus;

  @Column({
    type: 'enum',
    enum: DISPUTE_RESOLUTIONS,
    enumName: 'dispute_resolution',
    default: 'none',
  })
  resolution!: DisputeResolution;

  @Column({ name: 'refund_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  refundMinor!: number;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy!: string | null;

  @Column({ name: 'ruling_note', type: 'text', nullable: true })
  rulingNote!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;
}

/** Immutable evidence snapshot auto-pulled at dispute creation. */
@Entity({ name: 'dispute_evidence' })
export class DisputeEvidence {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'dispute_id', type: 'uuid' })
  disputeId!: string;

  @Column({ name: 'evidence_type', type: 'text' })
  evidenceType!: string;

  @Column({ name: 'ref_id', type: 'uuid', nullable: true })
  refId!: string | null;

  @Column({ type: 'jsonb' })
  snapshot!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** Conduct/welfare complaint feeding the safeguarding triggers. */
@Entity({ name: 'conduct_complaints' })
export class ConductComplaint {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'complainant_id', type: 'uuid', nullable: true })
  complainantId!: string | null;

  @Column({ type: 'text' })
  category!: string;

  @Column({ type: 'text', nullable: true })
  detail!: string | null;

  @Column({ name: 'is_welfare', type: 'boolean', default: false })
  isWelfare!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** A safeguarding case: 3+ complaints in 30d, or a welfare report. */
@Entity({ name: 'safeguarding_cases' })
export class SafeguardingCase {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ type: 'text' })
  trigger!: string;

  @Column({ type: 'text', default: 'standard' })
  severity!: string;

  @Column({ type: 'text', default: 'open' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  outcome!: string | null;

  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;
}

/**
 * A welfare concern raised BY a tutor (or parent) ABOUT a child or household —
 * the opposite subject relationship to `conduct_complaints`, which is strictly
 * teacher-as-subject and drives the tutor auto-pause. Migration 0010.
 *
 * `detail` is stored AES-256-GCM encrypted (see WelfareReportsService): it is a
 * free-text narrative that can contain a minor's personal data.
 */
@Entity({ name: 'welfare_reports' })
export class WelfareReport {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'reporter_id', type: 'uuid' })
  reporterId!: string;

  @Column({ name: 'contract_id', type: 'uuid', nullable: true })
  contractId!: string | null;

  @Column({ name: 'ward_id', type: 'uuid', nullable: true })
  wardId!: string | null;

  @Column({ type: 'text' })
  category!: string;

  @Column({ type: 'text' })
  detail!: string;

  @Column({ type: 'text', default: 'open' })
  status!: string;

  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo!: string | null;

  @Column({ type: 'text', nullable: true })
  outcome!: string | null;

  @Column({ name: 'resolution_note', type: 'text', nullable: true })
  resolutionNote!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;
}
