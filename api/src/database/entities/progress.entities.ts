import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { ProgressSummaryContent } from '@sua/shared';
import { numericTransformer } from './transformers';

/**
 * Auto-generated monthly progress summary for the parent (Phase 6) — rolled up
 * from session_logs by a scheduled job. One row per (contract, ward, month);
 * schema UNIQUE (contract_id, ward_id, period_start) makes generation idempotent.
 */
@Entity({ name: 'progress_summaries' })
export class ProgressSummary {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'ward_id', type: 'uuid' })
  wardId!: string;

  @Column({ name: 'period_start', type: 'date' })
  periodStart!: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd!: string;

  @Column({ name: 'sessions_completed', type: 'int', default: 0 })
  sessionsCompleted!: number;

  @Column({
    name: 'avg_engagement',
    type: 'numeric',
    precision: 3,
    scale: 2,
    nullable: true,
    transformer: numericTransformer,
  })
  avgEngagement!: number | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  summary!: ProgressSummaryContent;

  @CreateDateColumn({ name: 'generated_at', type: 'timestamptz' })
  generatedAt!: Date;
}
