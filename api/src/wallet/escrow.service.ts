import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, EntityManager, LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { sumMinor, type RefundReason } from '@sua/shared';
import { Contract, EscrowHold, Payment, Session } from '../database/entities';
import { orderHolds, pickCoveringHold } from './escrow-cover';
import { LedgerService } from './ledger.service';
import { RefundsService } from './refunds.service';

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
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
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
    // Ordered: pickCoveringHold takes the first match and this find is unordered,
    // so without a stable sort two reads of the same rows can choose different
    // holds — and a cancellation reserving money against one of them would be
    // protecting the wrong bucket.
    return pickCoveringHold(orderHolds(holds), day);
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
        await this.owe(contractId, h.currency, remaining, `escrow:refund:${h.id}`, 'escrow_cancelled');
        total += remaining;
      }
    }
    return total;
  }

  /**
   * Money the family has already paid that was never delivered against.
   *
   * A lesson that never happened — a tutor no-show, a cancellation, an expiry —
   * leaves its value sitting in that month's hold. Holds are period-scoped, so
   * it cannot pay for a later month by itself: without this it is simply
   * stranded. Only holds whose period has ENDED count; the current month
   * legitimately holds money for lessons still to come.
   */
  async surplusHolds(contractId: string, now: Date = new Date()): Promise<EscrowHold[]> {
    const today = now.toISOString().slice(0, 10);
    const holds = await this.holds.find({ where: { contractId } });
    return holds.filter(
      (h) =>
        !!h.periodEnd &&
        h.periodEnd <= today &&
        h.amountMinor - h.releasedMinor - h.refundedMinor > 0,
    );
  }

  /** Total of the above. */
  async creditMinor(contractId: string, now: Date = new Date()): Promise<number> {
    const holds = await this.surplusHolds(contractId, now);
    return sumMinor(holds.map((h) => h.amountMinor - h.releasedMinor - h.refundedMinor));
  }

  /**
   * Carry surplus forward so it actually backs the new month.
   *
   * Reducing what the family is asked to pay is only half of a credit — the new
   * month's sessions must still be fully covered or settlement fails on them.
   * Extending the old hold's period is what makes `findHoldForSession` reach it.
   * No ledger movement: the money is already sitting in `escrow_holding`.
   */
  async carryForward(contractId: string, toPeriodEnd: string, now: Date = new Date()): Promise<number> {
    const holds = await this.surplusHolds(contractId, now);
    let carried = 0;
    for (const h of holds) {
      carried += h.amountMinor - h.releasedMinor - h.refundedMinor;
      h.periodEnd = toPeriodEnd;
      await this.holds.save(h);
    }
    return carried;
  }

  /**
   * Hand the carried-forward surplus back instead of applying it to next month.
   *
   * Only touches holds whose period has ended — the current month's money is
   * still backing lessons yet to come. Lands in `refund_clearing`; the MoMo
   * reversal itself remains a manual ops step, so this creates the obligation
   * rather than moving cash.
   */
  async refundSurplus(contractId: string, now: Date = new Date()): Promise<number> {
    const holds = await this.surplusHolds(contractId, now);
    let total = 0;
    for (const h of holds) {
      const remaining = h.amountMinor - h.releasedMinor - h.refundedMinor;
      if (remaining <= 0) continue;
      await this.ledger.post(
        `escrow:refund:${h.id}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -remaining },
          { account: { type: 'refund_clearing' }, amountMinor: remaining },
        ],
        { description: 'Escrow surplus refunded on request', currency: h.currency },
      );
      await this.markRefunded(h.id, remaining);
      await this.owe(contractId, h.currency, remaining, `escrow:refund:${h.id}`, 'escrow_credit');
      total += remaining;
    }
    return total;
  }

  /**
   * Name the family this refund belongs to.
   *
   * Deliberately resolved HERE rather than taken as a parameter: both refund
   * paths are reachable from more than one controller, and an optional
   * `parentId` argument is exactly how an obligation goes unrecorded again —
   * which is the bug this whole worklist exists to close. Keyed on the credit's
   * own ledger reference, so a replayed refund owes the family once.
   */
  private async owe(
    contractId: string,
    currency: string,
    amountMinor: number,
    sourceRef: string,
    reason: RefundReason,
  ): Promise<void> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) return;
    const owed = await this.refunds.recordOwed({
      parentId: contract.parentId,
      amountMinor,
      currency,
      reason,
      sourceRef,
      contractId,
    });
    await this.refunds.notifyOwed(owed);
  }

  /** The hold covering an exact month, if the period has been funded at all. */
  holdForPeriod(contractId: string, periodStart: string): Promise<EscrowHold | null> {
    return this.holds.findOne({ where: { contractId, periodStart } });
  }

  listForContract(contractId: string): Promise<EscrowHold[]> {
    return this.holds.find({ where: { contractId }, order: { createdAt: 'ASC' } });
  }
}
