import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { formatMinor, type TreasuryMovementDirection, type TreasuryMovementDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AuditLog, LedgerAccount, LedgerEntry, LedgerTransaction, User } from '../database/entities';
import { LOCK_NAMESPACE, TREASURY_MOVEMENT_LOCK_ID } from '../scheduler/scheduler-lock';
import { RecordTreasuryMovementDto } from './dto/treasury-movement.dto';
import { LedgerService } from './ledger.service';

/** Every movement is posted under this prefix, which is how the list finds them. */
export const TREASURY_MOVEMENT_PREFIX = 'treasury:move:';
export const treasuryMovementReference = (requestId: string): string =>
  `${TREASURY_MOVEMENT_PREFIX}${requestId}`;

const AUDIT_ACTION = 'treasury.money_moved';
const AUDIT_ENTITY = 'treasury_movement';

/**
 * Money Sua itself moves in or out of the gateway balance.
 *
 * WHY THIS EXISTS. The treasury card compares what the gateway holds with what
 * the books expect (`−momo_clearing`), and shows the difference as unexplained.
 * Sua's own earnings taken out to the bank, and top-ups put in so withdrawals
 * don't fail, are ordinary — and with nowhere to record them each one landed in
 * that difference, until it stopped meaning anything and a real shortfall could
 * no longer be seen.
 *
 *  - `out`: `platform_revenue −X / momo_clearing +X` — Sua's own money left.
 *  - `in`:  `momo_clearing −X / platform_revenue +X` — Sua put its own money in.
 *
 * Either way the expectation moves exactly as much as the real balance does.
 *
 * ONLY SUA'S OWN SHARE CAN GO OUT (a decision, 2026-11-14). Everything above
 * `platform_revenue` belongs to families (escrow, refunds owed) and tutors (their
 * wallets), and payouts draw on it. If more than that does leave — an automatic
 * sweep to a bank, say — it shows as a shortfall until it is put back, which is
 * the right alarm; recording it here would hide it.
 */
@Injectable()
export class TreasuryMovementsService {
  private readonly logger = new Logger('TreasuryMovements');

  constructor(
    private readonly dataSource: DataSource,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    @InjectRepository(LedgerTransaction) private readonly transactions: Repository<LedgerTransaction>,
    @InjectRepository(LedgerEntry) private readonly entries: Repository<LedgerEntry>,
    @InjectRepository(AuditLog) private readonly auditRows: Repository<AuditLog>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async record(actorId: string, dto: RecordTreasuryMovementDto, currency = 'GHS'): Promise<TreasuryMovementDto> {
    const reference = treasuryMovementReference(dto.requestId);
    const externalRef = dto.externalRef.trim();
    const note = dto.note.trim();

    const txnId = await this.dataSource.transaction(async (m) => {
      // One movement at a time. Two operators (or one double-click) each reading
      // Sua's share before either posts could together take out more than it.
      // Transaction-scoped, so it is released at commit or rollback whatever
      // happens — there is nothing to forget to unlock.
      await m.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK_NAMESPACE, TREASURY_MOVEMENT_LOCK_ID]);

      // The same request again — a retry or a double-click — records nothing new.
      const existing = await m.findOne(LedgerTransaction, { where: { reference } });
      if (existing) return existing.id;

      if (dto.direction === 'out') {
        // A total, not one account's balance: system accounts have no owner and
        // can exist twice, and the share is all of them.
        const share = await this.ledger.totalByType('platform_revenue', currency, m);
        if (dto.amountMinor > share) {
          throw new ConflictException(
            `Sua's own money at the gateway is ${formatMinor(Math.max(0, share), currency)}. ` +
              'Anything more belongs to families and tutors, and their withdrawals need it there.',
          );
        }
      }

      const sign = dto.direction === 'out' ? 1 : -1;
      const txn = await this.ledger.post(
        reference,
        [
          { account: { type: 'platform_revenue' }, amountMinor: -sign * dto.amountMinor },
          { account: { type: 'momo_clearing' }, amountMinor: sign * dto.amountMinor },
        ],
        {
          description:
            dto.direction === 'out'
              ? `Sua's own money taken out of the gateway (${externalRef})`
              : `Sua's own money put into the gateway (${externalRef})`,
          currency,
          manager: m,
        },
      );
      // Same transaction: the money never moves without the record of who moved
      // it and why. Nothing personal goes in it — amounts, a reference and a note.
      await this.audit.record(
        {
          actorId,
          action: AUDIT_ACTION,
          entityType: AUDIT_ENTITY,
          entityId: txn.id,
          changes: { direction: dto.direction, amountMinor: dto.amountMinor, currency, externalRef, note },
        },
        m,
      );
      this.logger.log(`${dto.direction} ${dto.amountMinor} ${currency} recorded by ${actorId} (${externalRef})`);
      return txn.id;
    });

    const [row] = await this.describe([txnId]);
    return row;
  }

  /** The most recent movements, newest first. */
  async list(limit = 50): Promise<TreasuryMovementDto[]> {
    const literal = TREASURY_MOVEMENT_PREFIX.replace(/[\\%_]/g, (c) => `\\${c}`);
    const txns = await this.transactions
      .createQueryBuilder('t')
      .where('t.reference LIKE :pattern', { pattern: `${literal}%` })
      .orderBy('t.created_at', 'DESC')
      .take(limit)
      .getMany();
    return this.describe(txns.map((t) => t.id));
  }

  /**
   * The ledger is the money truth — the amount and direction come from the
   * `momo_clearing` leg — and the audit row says who recorded it and why.
   */
  private async describe(txnIds: string[]): Promise<TreasuryMovementDto[]> {
    if (txnIds.length === 0) return [];
    const [txns, legs, notes] = await Promise.all([
      this.transactions.find({ where: { id: In(txnIds) } }),
      this.entries
        .createQueryBuilder('e')
        .innerJoin(LedgerAccount, 'a', "a.id = e.account_id AND a.account_type = 'momo_clearing'")
        .where('e.transaction_id IN (:...ids)', { ids: txnIds })
        .getMany(),
      this.auditRows.find({ where: { entityType: AUDIT_ENTITY, entityId: In(txnIds), action: AUDIT_ACTION } }),
    ]);
    const legByTxn = new Map(legs.map((e) => [e.transactionId, e]));
    const noteByTxn = new Map(notes.map((a) => [a.entityId, a]));
    const actorIds = [...new Set(notes.map((a) => a.actorId).filter((id): id is string => !!id))];
    const names = actorIds.length
      ? new Map((await this.users.find({ where: { id: In(actorIds) } })).map((u) => [u.id, u.fullName]))
      : new Map<string, string | null>();
    const byId = new Map(txns.map((t) => [t.id, t]));

    return txnIds
      .map((id) => {
        const txn = byId.get(id);
        const leg = legByTxn.get(id);
        if (!txn || !leg) return null;
        const audit = noteByTxn.get(id);
        const changes = (audit?.changes ?? {}) as Record<string, unknown>;
        const direction: TreasuryMovementDirection = leg.amountMinor > 0 ? 'out' : 'in';
        return {
          id,
          direction,
          amountMinor: Math.abs(leg.amountMinor),
          currency: leg.currency,
          externalRef: typeof changes.externalRef === 'string' ? changes.externalRef : null,
          note: typeof changes.note === 'string' ? changes.note : null,
          recordedBy: audit?.actorId ?? null,
          recordedByName: audit?.actorId ? (names.get(audit.actorId) ?? null) : null,
          recordedAt: txn.createdAt.toISOString(),
        };
      })
      .filter((row): row is TreasuryMovementDto => row !== null);
  }
}
