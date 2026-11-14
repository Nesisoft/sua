import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { sumMinor, type LedgerAccountType, type WalletDto } from '@sua/shared';
import {
  LedgerAccount,
  LedgerEntry,
  LedgerTransaction,
} from '../database/entities';

export interface LedgerLeg {
  account: { type: LedgerAccountType; ownerId?: string | null };
  amountMinor: number; // +credit / -debit
}

export interface PostOptions {
  description?: string;
  sessionId?: string | null;
  currency?: string;
  /** Run inside an existing transaction (Phase 8: atomic settlement). */
  manager?: EntityManager;
}

/**
 * The double-entry posting engine. Every money movement is one balanced
 * transaction (entries sum to zero); account balances are updated atomically in
 * the same DB transaction. Amounts are integer minor units (pesewas).
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(LedgerAccount) private readonly accounts: Repository<LedgerAccount>,
    @InjectRepository(LedgerTransaction)
    private readonly transactions: Repository<LedgerTransaction>,
    @InjectRepository(LedgerEntry) private readonly entries: Repository<LedgerEntry>,
  ) {}

  /**
   * Post one balanced transaction (entries sum to zero) and update balances
   * atomically. **Idempotent on `reference`** — if a transaction with that
   * reference already exists it is returned without re-posting, so a crash+retry
   * or a concurrent settlement never double-moves money (migration 0004 backs
   * this with a unique index). Pass `opts.manager` to enlist in an outer
   * transaction (e.g. atomic settlement).
   */
  async post(reference: string, legs: LedgerLeg[], opts: PostOptions = {}): Promise<LedgerTransaction> {
    if (legs.length < 2) {
      throw new Error('A ledger transaction needs at least two entries');
    }
    if (sumMinor(legs.map((l) => l.amountMinor)) !== 0) {
      throw new Error('Ledger transaction does not balance (entries must sum to zero)');
    }
    const currency = opts.currency ?? 'GHS';
    const run = async (m: EntityManager): Promise<LedgerTransaction> => {
      const existing = await m.findOne(LedgerTransaction, { where: { reference } });
      if (existing) {
        return existing; // already posted — idempotent no-op
      }
      const txn = await m.save(
        m.create(LedgerTransaction, {
          reference,
          description: opts.description ?? null,
          sessionId: opts.sessionId ?? null,
        }),
      );
      for (const leg of legs) {
        const account = await this.ensureAccount(
          leg.account.type,
          leg.account.ownerId ?? null,
          currency,
          m,
        );
        await m.save(
          m.create(LedgerEntry, {
            transactionId: txn.id,
            accountId: account.id,
            amountMinor: leg.amountMinor,
            currency,
          }),
        );
        await m.increment(LedgerAccount, { id: account.id }, 'balanceMinor', leg.amountMinor);
      }
      return txn;
    };
    return opts.manager ? run(opts.manager) : this.dataSource.transaction(run);
  }

  /**
   * The account for (type, owner, currency), created on first use.
   *
   * Insert-or-ignore, then read — not find-then-save. Two transactions posting to
   * a brand-new account at once both missed the find, and the second insert hit
   * the unique constraint, rolling back its whole posting (a settlement, say)
   * until the next sweep. Now the second waits on the unique index and reads the
   * row the first one made. That needs an index to wait on, which a platform
   * account (NULL owner) only has since migration 0019: 0001's constraint treats
   * NULLs as distinct, so a find-then-save could have made a second one.
   */
  async ensureAccount(
    type: LedgerAccountType,
    ownerId: string | null,
    currency: string,
    manager?: EntityManager,
  ): Promise<LedgerAccount> {
    const repo = manager ? manager.getRepository(LedgerAccount) : this.accounts;
    const where = { accountType: type, ownerId: ownerId ?? IsNull(), currency };
    const existing = await repo.findOne({ where });
    if (existing) {
      return existing;
    }
    await repo
      .createQueryBuilder()
      .insert()
      .values({ accountType: type, ownerId: ownerId ?? null, currency, balanceMinor: 0 })
      .orIgnore()
      .execute();
    return repo.findOneOrFail({ where });
  }

  /**
   * Every account of one type, summed.
   *
   * `balanceOf` answers for ONE account, which is right for a single tutor's
   * wallet but cannot answer "what do we owe all tutors" — and that platform-wide
   * figure is what a treasury check needs. Nothing computed it before. Pass
   * `manager` to read inside the caller's transaction.
   */
  async totalByType(type: LedgerAccountType, currency = 'GHS', manager?: EntityManager): Promise<number> {
    const repo = manager ? manager.getRepository(LedgerAccount) : this.accounts;
    const row = await repo
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.balance_minor), 0)', 'sum')
      .where('a.account_type = :type', { type })
      .andWhere('a.currency = :currency', { currency })
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0);
  }

  /**
   * The net of every entry posted to one account type under transactions whose
   * reference starts with `prefix`. How the treasury card totals the gateway fees
   * booked so far — a figure an operator can hold up against the gateway's own
   * dashboard, which is what confirms the fee parsers on the first live money.
   *
   * `prefix` is matched literally: LIKE's own wildcards in it are escaped.
   */
  async totalPostedUnder(prefix: string, type: LedgerAccountType, currency = 'GHS'): Promise<number> {
    const literal = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
    const row = await this.entries
      .createQueryBuilder('e')
      .innerJoin(LedgerTransaction, 't', 't.id = e.transaction_id')
      .innerJoin(LedgerAccount, 'a', 'a.id = e.account_id')
      .select('COALESCE(SUM(e.amount_minor), 0)', 'sum')
      .where('t.reference LIKE :pattern', { pattern: `${literal}%` })
      .andWhere('a.account_type = :type', { type })
      .andWhere('e.currency = :currency', { currency })
      .getRawOne<{ sum: string }>();
    return Number(row?.sum ?? 0);
  }

  async balanceOf(type: LedgerAccountType, ownerId: string | null, currency = 'GHS'): Promise<number> {
    const acct = await this.accounts.findOne({
      where: { accountType: type, ownerId: ownerId ?? IsNull(), currency },
    });
    return acct?.balanceMinor ?? 0;
  }

  /**
   * Read an account's balance under a `FOR UPDATE` row lock so concurrent
   * spenders (e.g. two simultaneous payout requests) serialise on it and can't
   * both spend the same funds. MUST be called inside a transaction (`manager`).
   */
  async lockBalance(
    type: LedgerAccountType,
    ownerId: string | null,
    currency: string,
    manager: EntityManager,
  ): Promise<number> {
    const acct = await manager.findOne(LedgerAccount, {
      where: { accountType: type, ownerId: ownerId ?? IsNull(), currency },
      lock: { mode: 'pessimistic_write' },
    });
    return acct?.balanceMinor ?? 0;
  }

  /** Recent entries for an account, newest first, with their transaction + sibling legs. */
  async recentTransactions(accountId: string, limit = 50): Promise<LedgerTransaction[]> {
    const myEntries = await this.entries.find({
      where: { accountId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
    if (myEntries.length === 0) {
      return [];
    }
    const txnIds = [...new Set(myEntries.map((e) => e.transactionId))];
    return this.transactions.find({ where: txnIds.map((id) => ({ id })), order: { createdAt: 'DESC' } });
  }

  entriesForTransactions(txnIds: string[]): Promise<LedgerEntry[]> {
    if (txnIds.length === 0) return Promise.resolve([]);
    return this.entries.find({ where: txnIds.map((id) => ({ transactionId: id })) });
  }

  /** Teacher wallet view: balance + recent transactions with all their legs. */
  async getWalletView(teacherId: string, currency = 'GHS'): Promise<WalletDto> {
    const account = await this.ensureAccount('teacher_wallet', teacherId, currency);
    const txns = await this.recentTransactions(account.id, 50);
    const entries = await this.entriesForTransactions(txns.map((t) => t.id));
    const typeByAccount = new Map((await this.accounts.find()).map((a) => [a.id, a.accountType]));
    const byTxn = new Map<string, typeof entries>();
    for (const e of entries) {
      const list = byTxn.get(e.transactionId) ?? [];
      list.push(e);
      byTxn.set(e.transactionId, list);
    }
    return {
      accountId: account.id,
      currency,
      balanceMinor: account.balanceMinor,
      // Overwritten by WalletController, which owns the payout side. Defaulting
      // to "nothing in flight" here would overstate what is withdrawable, so it
      // defaults to the conservative reading instead.
      pendingPayoutMinor: 0,
      availableMinor: account.balanceMinor,
      transactions: txns.map((t) => ({
        id: t.id,
        reference: t.reference,
        description: t.description,
        sessionId: t.sessionId,
        createdAt: t.createdAt.toISOString(),
        entries: (byTxn.get(t.id) ?? []).map((e) => ({
          id: e.id,
          accountId: e.accountId,
          accountType: typeByAccount.get(e.accountId) as LedgerAccountType,
          amountMinor: e.amountMinor,
          currency: e.currency,
          createdAt: e.createdAt.toISOString(),
        })),
      })),
    };
  }
}
