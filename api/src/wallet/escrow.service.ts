import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, EntityManager, LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { sumMinor } from '@sua/shared';
import { EscrowHold, Payment, Session } from '../database/entities';
import { pickCoveringHold } from './escrow-cover';
import { LedgerService } from './ledger.service';

export interface MonthBounds {
  start: Date;
  end: Date;
  startStr: string;
  endStr: string;
}

@Injectable()
export class EscrowService {
  constructor(
    @InjectRepository(EscrowHold) private readonly holds: Repository<EscrowHold>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly ledger: LedgerService,
  ) {}

  /** [first-of-month, first-of-next-month) for a 'YYYY-MM' period (UTC). */
  monthBounds(period: string): MonthBounds {
    const [y, m] = period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 1));
    return { start, end, startStr: start.toISOString().slice(0, 10), endStr: end.toISOString().slice(0, 10) };
  }

  /** Gross value of the contract's sessions scheduled within the month. */
  async computeMonthAmount(contractId: string, bounds: MonthBounds): Promise<number> {
    const inMonth = await this.sessions.find({
      where: {
        contractId,
        scheduledStart: And(MoreThanOrEqual(bounds.start), LessThan(bounds.end)),
      },
    });
    return sumMinor(inMonth.map((s) => s.amountMinor));
  }

  /** On a successful escrow_funding payment: create the hold + post momo → escrow. */
  async recordFunded(payment: Payment): Promise<EscrowHold> {
    const escrow = (payment.rawResponse?.escrow ?? {}) as {
      periodStart?: string;
      periodEnd?: string;
    };
    // If this period already has a hold, the money still arrived — a second
    // charge that genuinely settled must never be dropped on the floor. Top the
    // existing hold up rather than inserting a duplicate (which the unique index
    // would reject anyway). The contract then reads as over-funded, which the
    // billing view surfaces and an admin can refund.
    const existing = escrow.periodStart
      ? await this.holdForPeriod(payment.contractId as string, escrow.periodStart)
      : null;
    const hold = existing
      ? await this.holds.save(
          Object.assign(existing, { amountMinor: existing.amountMinor + payment.amountMinor }),
        )
      : await this.holds.save(
          this.holds.create({
            contractId: payment.contractId as string,
            paymentId: payment.id,
            amountMinor: payment.amountMinor,
            currency: payment.currency,
            periodStart: escrow.periodStart ?? null,
            periodEnd: escrow.periodEnd ?? null,
          }),
        );
    await this.ledger.post(
      `escrow:fund:${payment.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -payment.amountMinor },
        { account: { type: 'escrow_holding' }, amountMinor: payment.amountMinor },
      ],
      { description: 'Monthly escrow funding', currency: payment.currency },
    );
    return hold;
  }

  /**
   * The funded hold covering a session's month with remaining balance, or null.
   * Pass a `manager` to run inside a transaction; `lock` takes a `FOR UPDATE` row
   * lock so concurrent settlements of the same hold serialise (Phase 8).
   */
  async findHoldForSession(
    session: Session,
    manager?: EntityManager,
    lock = false,
  ): Promise<EscrowHold | null> {
    const day = session.scheduledStart.toISOString().slice(0, 10);
    const repo = this.repo(manager);
    const holds = await repo.find({
      where: { contractId: session.contractId },
      ...(manager && lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    return pickCoveringHold(holds, day);
  }

  async markReleased(holdId: string, amountMinor: number, manager?: EntityManager): Promise<void> {
    await this.repo(manager).increment({ id: holdId }, 'releasedMinor', amountMinor);
  }

  async markRefunded(holdId: string, amountMinor: number, manager?: EntityManager): Promise<void> {
    await this.repo(manager).increment({ id: holdId }, 'refundedMinor', amountMinor);
  }

  private repo(manager?: EntityManager): Repository<EscrowHold> {
    return manager ? manager.getRepository(EscrowHold) : this.holds;
  }

  /** Refund all unreleased escrow for a contract into refund_clearing (e.g. cancellation). */
  async refundRemaining(contractId: string): Promise<number> {
    const holds = await this.holds.find({ where: { contractId } });
    let total = 0;
    for (const h of holds) {
      const remaining = h.amountMinor - h.releasedMinor - h.refundedMinor;
      if (remaining > 0) {
        await this.ledger.post(
          `escrow:refund:${h.id}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -remaining },
            { account: { type: 'refund_clearing' }, amountMinor: remaining },
          ],
          { description: 'Escrow refund', currency: h.currency },
        );
        await this.markRefunded(h.id, remaining);
        total += remaining;
      }
    }
    return total;
  }

  /** The hold covering an exact month, if the period has been funded at all. */
  holdForPeriod(contractId: string, periodStart: string): Promise<EscrowHold | null> {
    return this.holds.findOne({ where: { contractId, periodStart } });
  }

  listForContract(contractId: string): Promise<EscrowHold[]> {
    return this.holds.find({ where: { contractId }, order: { createdAt: 'ASC' } });
  }
}
