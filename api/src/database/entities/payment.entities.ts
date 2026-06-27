import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  PAYMENT_CHANNELS,
  PAYMENT_STATUSES,
  PAYMENT_TYPES,
  type PaymentChannel,
  type PaymentStatus,
  type PaymentType,
} from '@sua/shared';
import { bigintTransformer } from './transformers';

/**
 * Inbound money from parents (booking fee, later escrow funding) via
 * Paystack/Hubtel. Phase 2 records the booking-fee payment; the double-entry
 * ledger postings are a Phase 4 concern.
 */
@Entity({ name: 'payments' })
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'parent_id', type: 'uuid' })
  parentId!: string;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId!: string | null;

  @Column({ name: 'contract_id', type: 'uuid', nullable: true })
  contractId!: string | null;

  @Column({ name: 'payment_type', type: 'enum', enum: PAYMENT_TYPES, enumName: 'payment_type' })
  paymentType!: PaymentType;

  @Column({ type: 'enum', enum: PAYMENT_CHANNELS, enumName: 'payment_channel' })
  channel!: PaymentChannel;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor!: number;

  @Column({ type: 'char', length: 3, default: 'GHS' })
  currency!: string;

  @Column({
    type: 'enum',
    enum: PAYMENT_STATUSES,
    enumName: 'payment_status',
    default: 'initiated',
  })
  status!: PaymentStatus;

  @Column({ type: 'text', nullable: true })
  provider!: string | null;

  @Column({ name: 'provider_ref', type: 'text', nullable: true })
  providerRef!: string | null;

  @Column({ name: 'raw_response', type: 'jsonb', nullable: true })
  rawResponse!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
