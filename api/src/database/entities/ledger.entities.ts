import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { LEDGER_ACCOUNT_TYPES, type LedgerAccountType } from '@sua/shared';
import { bigintTransformer } from './transformers';

/**
 * Internal double-entry accounts. Phase 0 only provisions the platform-level
 * singletons (escrow_holding, platform_revenue, momo_clearing, refund_clearing)
 * via the seed; teacher wallets and ledger movements arrive in later phases.
 */
@Entity({ name: 'ledger_accounts' })
export class LedgerAccount {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({
    name: 'account_type',
    type: 'enum',
    enum: LEDGER_ACCOUNT_TYPES,
    enumName: 'ledger_account_type',
  })
  accountType!: LedgerAccountType;

  @Column({ name: 'owner_id', type: 'uuid', nullable: true })
  ownerId!: string | null;

  @Column({ type: 'char', length: 3 })
  currency!: string;

  @Column({ name: 'balance_minor', type: 'bigint', default: 0, transformer: bigintTransformer })
  balanceMinor!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/** One double-entry transaction; its entries must sum to zero (enforced in LedgerService). */
@Entity({ name: 'ledger_transactions' })
export class LedgerTransaction {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  reference!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'session_id', type: 'uuid', nullable: true })
  sessionId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity({ name: 'ledger_entries' })
export class LedgerEntry {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'transaction_id', type: 'uuid' })
  transactionId!: string;

  @Column({ name: 'account_id', type: 'uuid' })
  accountId!: string;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor!: number; // +credit / -debit

  @Column({ type: 'char', length: 3 })
  currency!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
