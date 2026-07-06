import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  PAYMENT_CHANNELS,
  PAYOUT_STATUSES,
  type PaymentChannel,
  type PayoutStatus,
} from '@sua/shared';
import { bigintTransformer } from './transformers';

/** Escrow holds funded by parent prepayment; released to the teacher per verified session. */
@Entity({ name: 'escrow_holds' })
export class EscrowHold {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId!: string;

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId!: string | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor!: number;

  @Column({ name: 'released_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  releasedMinor!: number;

  @Column({ name: 'refunded_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  refundedMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({ name: 'period_start', type: 'date', nullable: true })
  periodStart!: string | null;

  @Column({ name: 'period_end', type: 'date', nullable: true })
  periodEnd!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'payouts' })
export class Payout {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({ type: 'enum', enum: PAYMENT_CHANNELS, enumName: 'payment_channel', default: 'mtn_momo' })
  channel!: PaymentChannel;

  @Column({ name: 'momo_number', type: 'text' })
  momoNumber!: string;

  @Column({ type: 'enum', enum: PAYOUT_STATUSES, enumName: 'payout_status', default: 'requested' })
  status!: PayoutStatus;

  @Column({ name: 'is_auto', type: 'boolean', default: false })
  isAuto!: boolean;

  @Column({ type: 'text', nullable: true })
  provider!: string | null;

  @Column({ name: 'provider_ref', type: 'text', nullable: true })
  providerRef!: string | null;

  @Column({ name: 'attempt_count', type: 'smallint', default: 0 })
  attemptCount!: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ name: 'requested_at', type: 'timestamptz' })
  requestedAt!: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'payout_preferences' })
export class PayoutPreference {
  @PrimaryColumn({ name: 'teacher_id', type: 'uuid' })
  teacherId!: string;

  @Column({ name: 'auto_withdraw', type: 'boolean', default: false })
  autoWithdraw!: boolean;

  @Column({ name: 'threshold_minor', type: 'bigint', default: 20000, transformer: bigintTransformer })
  thresholdMinor!: number;

  @Column({ name: 'momo_number', type: 'text', nullable: true })
  momoNumber!: string | null;

  @Column({
    name: 'momo_channel',
    type: 'enum',
    enum: PAYMENT_CHANNELS,
    enumName: 'payment_channel',
    default: 'mtn_momo',
  })
  momoChannel!: PaymentChannel;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
