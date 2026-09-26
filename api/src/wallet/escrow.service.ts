import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, EntityManager, In, LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { activeFeeRule, applyBps, sumMinor, type RefundReason, type SessionStatus } from '@sua/shared';
import { Contract, EscrowHold, FeeRule, Payment, Session } from '../database/entities';
import {
  canStretchTo,
  holdCovers,
  nextDay,
  orderHolds,
  pickCoveringHold,
  planReserve,
  reserveByHold,
  spareMinor,
  type EscrowDraw,
} from './escrow-cover';
import { LedgerService } from './ledger.service';
import { RefundsService } from './refunds.service';

/**
 * Session states that can still draw money out of escrow: in flight, delivered
 * and waiting on the settle sweep, or frozen by a dispute. Their funding must
 * survive a contract cancellation AND a parent's surplus refund.
 *
 * Keep in lock-step with the sweeps in `settleDueSessions` and `settleDispute`.
 * A state that still settles but is missing here gets its funding refunded out
 * from under it, and the tutor is never paid for work they did.
 */
export const UNSETTLED_EARNING_STATUSES: SessionStatus[] = [
  'teacher_arrived',
  'open',
  'closed',
  'logged',
  'verified',
  'disputed',
  'no_access',
];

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
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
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

  /**
   * Split `amountMinor` across every hold whose period covers this session.
   *
   * `escrow_holds` carries `CHECK (released_minor + refunded_minor <=
   * amount_minor)`, so a hold can never be drawn past its balance — and holds
   * overlap in normal operation, because carrying credit forward extends an old
   * hold over the new month. Taking the whole draw from the first covering hold
   * therefore does not merely mis-attribute it: when that hold holds less than
   * one lesson's value (a carried-forward `no_access` remainder, say) the write
   * violates the constraint, the settlement rolls back, and the sweep retries it
   * to quarantine. The tutor is never paid for a lesson the family fully funded.
   *
   * So the draw cascades, oldest period first — the order `orderHolds` fixes and
   * `reserveByHold` reserves in, so what settlement takes and what a refund
   * protects are the same calculation. Rows are locked FOR UPDATE: the caller is
   * about to increment them.
   */
  async allocateForSession(
    session: Session,
    amountMinor: number,
    manager: EntityManager,
  ): Promise<{ holdId: string; minor: number }[]> {
    if (amountMinor <= 0) return [];
    const day = session.scheduledStart.toISOString().slice(0, 10);
    const holds = orderHolds(
      await manager.getRepository(EscrowHold).find({
        where: { contractId: session.contractId },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    const allocation: { holdId: string; minor: number }[] = [];
    let unmet = amountMinor;
    for (const h of holds) {
      if (unmet <= 0) break;
      if (!holdCovers(h, day)) continue;
      const take = Math.min(h.amountMinor - h.releasedMinor - h.refundedMinor, unmet);
      allocation.push({ holdId: h.id, minor: take });
      unmet -= take;
    }
    if (unmet > 0) {
      // Distinguished deliberately: an unfunded month is the family's to pay,
      // a short one is an ops question about how it came to be under-funded.
      throw new BadRequestException(
        allocation.length === 0
          ? 'No funded escrow covers this session'
          : 'The escrow covering this session is short of its value',
      );
    }
    return allocation;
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
   * What each unsettled session will draw out of escrow, and on which day.
   *
   * Lives here rather than in the settlement service because BOTH refund paths
   * — a contract cancellation and the parent's "refund my credit" — have to
   * reserve against exactly the same work, and a second copy of this list is how
   * one of them quietly stops protecting it.
   */
  async pendingDraws(contractId: string, manager?: EntityManager): Promise<EscrowDraw[]> {
    const repo = manager ? manager.getRepository(Session) : this.sessions;
    const pending = await repo.find({
      where: { contractId, status: In(UNSETTLED_EARNING_STATUSES) },
    });
    if (pending.length === 0) return [];
    const contract = await (manager ? manager.getRepository(Contract) : this.contracts).findOneByOrFail({
      id: contractId,
    });
    const rate = await this.noAccessRate(contract);
    return pending.map((s) => ({
      day: s.scheduledStart.toISOString().slice(0, 10),
      minor: s.status === 'no_access' ? applyBps(s.amountMinor, rate) : s.amountMinor,
    }));
  }

  /**
   * The no-access compensation rate that governs this contract.
   *
   * THE SINGLE SOURCE. Two places decide what a wasted trip is worth — the
   * RESERVE here (what a refund must hold back for it) and the PAYOUT in
   * `SettlementService.settleNoAccess` — and if they ever disagree, the money
   * either strands (reserve high, pay low) or the draw is refused and the
   * session quarantines (reserve low, pay high). So there is one method, and
   * settlement asks it rather than reading `fee_rules` itself.
   *
   * Snapshot first, live rule as a fallback: a contract confirmed before
   * migration 0017 has no snapshot, and falling back is exactly the behaviour
   * it has today. Once snapshotted, a later fee-rule edit cannot re-price a
   * wasted trip the tutor has already made.
   */
  async noAccessRate(contract: Contract): Promise<number> {
    if (contract.noAccessFeeBps !== null) return contract.noAccessFeeBps;
    return (await this.currentFeeRule(contract.currency)).noAccessFeeBps;
  }

  /** As `noAccessRate`, for a caller that holds only the session. */
  async noAccessRateForSession(session: Session, manager?: EntityManager): Promise<number> {
    const repo = manager ? manager.getRepository(Contract) : this.contracts;
    return this.noAccessRate(await repo.findOneByOrFail({ id: session.contractId }));
  }

  /** Per-hold reserve for this contract's unsettled work. */
  async reservedByHold(
    contractId: string,
    holds: EscrowHold[],
    manager?: EntityManager,
  ): Promise<Map<string, number>> {
    return reserveByHold(holds, await this.pendingDraws(contractId, manager));
  }

  /**
   * How much MORE escrow this contract needs before every outstanding lesson
   * can be paid for.
   *
   * `unfundedDelivered` asks whether a hold covers a lesson's day at all, so a
   * lesson whose hold holds LESS than its value reads as funded: the family is
   * never chased and the shortfall is invisible until `allocateForSession`
   * refuses it ("short of its value") and the row eventually quarantines. This
   * is the number that was missing — demand the holds cannot meet, whether the
   * gap is the whole lesson or part of one.
   *
   * Asked through the same `reserveByHold` the refunds reserve against, so the
   * shortfall and the money held back can never disagree about the same holds.
   */
  async shortfallMinor(contractId: string, manager?: EntityManager): Promise<number> {
    const draws = await this.pendingDraws(contractId, manager);
    if (draws.length === 0) return 0;
    const holds = orderHolds(await this.repo(manager).find({ where: { contractId } }));
    const reserved = reserveByHold(holds, draws);
    const demanded = sumMinor(draws.map((d) => d.minor));
    const covered = [...reserved.values()].reduce((n, v) => n + v, 0);
    return Math.max(0, demanded - covered);
  }

  /**
   * Stretch surplus from finished periods over delivered work the family never
   * funded, so settlement can actually reach it.
   *
   * `reserveByHold` already refuses to treat that surplus as loose — but a
   * reserve on its own leaves the money stranded, because `allocateForSession`
   * pays only out of a hold whose PERIOD covers the lesson's day. Without moving
   * the period the money is neither refunded to the family nor paid to the
   * tutor: the session fails to settle and eventually quarantines.
   *
   * Extending the period is exactly what `carryForward` does every month at
   * funding time. This is the same move at the end of a contract, where no
   * further funding will ever happen to trigger it.
   *
   * Only ever lengthens a period, and only onto days work was actually
   * delivered on. Returns the number of holds moved.
   */
  async coverDeliveredWork(contractId: string, manager?: EntityManager): Promise<number> {
    const repo = this.repo(manager);
    // Locked when we are inside a transaction (always, on the cancellation path):
    // a concurrent settle sweep must not draw against a period this is moving.
    const holds = orderHolds(
      await repo.find({
        where: { contractId },
        ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      }),
    );
    if (holds.length === 0) return 0;

    // The plan is taken from the SAME function the refund reserves against, so
    // the periods moved here are exactly the ones that money was held back for.
    // Deriving "which days need covering" separately is how the two would come
    // to disagree — and a disagreement here either strands the money or refunds
    // work the tutor is owed for.
    const { stretchedThrough } = planReserve(holds, await this.pendingDraws(contractId, manager));
    if (!stretchedThrough) return 0;

    // `period_end` is exclusive (`day < periodEnd`), so covering that day means
    // reaching the one after it.
    const through = nextDay(stretchedThrough);

    let moved = 0;
    for (const hold of holds) {
      if (!canStretchTo(hold, stretchedThrough)) continue;
      if (hold.amountMinor - hold.releasedMinor - hold.refundedMinor <= 0) continue;
      if (hold.periodEnd && hold.periodEnd >= through) continue;
      hold.periodEnd = through;
      await repo.save(hold);
      moved += 1;
    }
    return moved;
  }

  /**
   * Money the family has already paid that was never delivered against.
   *
   * A lesson that never happened — a tutor no-show, a cancellation, an expiry —
   * leaves its value sitting in that month's hold. Holds are period-scoped, so
   * it cannot pay for a later month by itself: without this it is simply
   * stranded. Only holds whose period has ENDED count; the current month
   * legitimately holds money for lessons still to come.
   *
   * `spare` is what is genuinely loose: a lesson already taught but not yet
   * settled is still waiting on this hold, and handing the family that portion
   * back would leave the tutor unpayable for work they did.
   */
  async surplusHolds(
    contractId: string,
    now: Date = new Date(),
  ): Promise<{ hold: EscrowHold; spareMinor: number }[]> {
    return (await this.endedHolds(contractId, now)).filter((s) => s.spareMinor > 0);
  }

  /**
   * Every hold whose period has finished but still holds money, with how much of
   * it is genuinely loose.
   *
   * The two numbers are needed separately. `spareMinor` is what the family may
   * have back or have billed off next month. `remainingMinor` includes money
   * reserved for a lesson already taught — not the family's, but still money
   * whose PERIOD may need to move before settlement can reach it.
   */
  private async endedHolds(
    contractId: string,
    now: Date = new Date(),
  ): Promise<{ hold: EscrowHold; spareMinor: number; remainingMinor: number }[]> {
    const today = now.toISOString().slice(0, 10);
    const holds = orderHolds(await this.holds.find({ where: { contractId } }));
    const reserved = await this.reservedByHold(contractId, holds);
    return holds
      .filter((h) => !!h.periodEnd && h.periodEnd <= today)
      .map((hold) => ({
        hold,
        spareMinor: spareMinor(hold, reserved),
        remainingMinor: hold.amountMinor - hold.releasedMinor - hold.refundedMinor,
      }));
  }

  /** Total of the above. */
  async creditMinor(contractId: string, now: Date = new Date()): Promise<number> {
    const surplus = await this.surplusHolds(contractId, now);
    return sumMinor(surplus.map((s) => s.spareMinor));
  }

  /**
   * Carry surplus forward so it actually backs the new month.
   *
   * Reducing what the family is asked to pay is only half of a credit — the new
   * month's sessions must still be fully covered or settlement fails on them.
   * Extending the old hold's period is what makes `findHoldForSession` reach it.
   * No ledger movement: the money is already sitting in `escrow_holding`.
   *
   * The whole hold's period moves, but only its SPARE counts towards the new
   * month: the reserved part is still owed to the tutor for the old one, and
   * billing the family less than that would spend it twice.
   */
  async carryForward(contractId: string, toPeriodEnd: string, now: Date = new Date()): Promise<number> {
    let carried = 0;
    // Every ended hold with money left moves, not only the ones with something
    // spare. Moving a period spends nothing — it only decides what settlement can
    // reach — and money held back for a lesson already taught in a month the
    // family never funded is exactly the money that needs to become reachable.
    // Filtering on spare left it protected but unpayable until the contract ended.
    for (const { hold, spareMinor: spare, remainingMinor } of await this.endedHolds(contractId, now)) {
      if (remainingMinor <= 0) continue;
      // Only what is loose comes off the family's next bill; the rest is the
      // tutor's, and billing it off would spend it twice.
      carried += spare;
      if (!hold.periodEnd || hold.periodEnd < toPeriodEnd) {
        hold.periodEnd = toPeriodEnd;
        await this.holds.save(hold);
      }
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
    const surplus = await this.surplusHolds(contractId, now);
    let total = 0;
    for (const { hold: h, spareMinor: spare } of surplus) {
      await this.ledger.post(
        `escrow:refund:${h.id}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -spare },
          { account: { type: 'refund_clearing' }, amountMinor: spare },
        ],
        { description: 'Escrow surplus refunded on request', currency: h.currency },
      );
      await this.markRefunded(h.id, spare);
      await this.owe(contractId, h.currency, spare, `escrow:refund:${h.id}`, 'escrow_credit');
      total += spare;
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

  /** The fee rule in force for a currency (for the no_access draw). */
  private async currentFeeRule(currency: string): Promise<FeeRule> {
    const active = activeFeeRule(await this.feeRules.find({ where: { currency } }), currency);
    if (!active) {
      throw new BadRequestException(
        `No fee rules in force today for ${currency} — check effective_from/effective_to`,
      );
    }
    return active;
  }
}
