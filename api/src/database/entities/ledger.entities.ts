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
