import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { AmendmentStatus, AmendmentType } from '@sua/shared';

/**
 * Mutual contract amendment (Phase 7). Proposed by one party; applied only after
 * the counter-party approves. `amendment_type` / `status` are free TEXT in the
 * schema — the controlled vocabularies live in @sua/shared. Maps
 * `contract_amendments` in docs/sua_engine_init.sql.
 */
@Entity({ name: 'contract_amendments' })
export class ContractAmendment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'contract_subject_id', type: 'uuid', nullable: true })
  contractSubjectId!: string | null;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy!: string;

  @Column({ name: 'amendment_type', type: 'text' })
  amendmentType!: AmendmentType;

  @Column({ name: 'change_payload', type: 'jsonb' })
  changePayload!: Record<string, unknown>;

  @Column({ type: 'text', default: 'proposed' })
  status!: AmendmentStatus;

  @Column({ name: 'responded_by', type: 'uuid', nullable: true })
  respondedBy!: string | null;

  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true })
  respondedAt!: Date | null;

  @Column({ name: 'applied_at', type: 'timestamptz', nullable: true })
  appliedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
