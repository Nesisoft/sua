import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { ReconciliationReportDto } from '@sua/shared';
import { LedgerAccount, LedgerEntry } from '../database/entities';

/** Verifies every account's denormalised balance_minor equals the sum of its entries. */
@Injectable()
export class ReconciliationService {
  constructor(
    @InjectRepository(LedgerAccount) private readonly accounts: Repository<LedgerAccount>,
    @InjectRepository(LedgerEntry) private readonly entries: Repository<LedgerEntry>,
  ) {}

  async check(): Promise<ReconciliationReportDto> {
    const accounts = await this.accounts.find();
    const sums = await this.entries
      .createQueryBuilder('e')
      .select('e.accountId', 'accountId')
      .addSelect('COALESCE(SUM(e.amountMinor), 0)', 'sum')
      .groupBy('e.accountId')
      .getRawMany<{ accountId: string; sum: string }>();
    const byAccount = new Map(sums.map((r) => [r.accountId, Number(r.sum)]));

    const rows = accounts.map((a) => {
      const computed = byAccount.get(a.id) ?? 0;
      return {
        accountId: a.id,
        accountType: a.accountType,
        ownerId: a.ownerId,
        currency: a.currency,
        balanceMinor: a.balanceMinor,
        computedMinor: computed,
        driftMinor: a.balanceMinor - computed,
      };
    });
    return {
      ok: rows.every((r) => r.driftMinor === 0),
      checkedAt: new Date().toISOString(),
      accounts: rows,
    };
  }
}
