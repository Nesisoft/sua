import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, EntityManager, In, LessThan, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { activeFeeRule, applyBps, sumMinor, type RefundReason, type SessionStatus } from '@sua/shared';
import { Contract, EscrowHold, FeeRule, Payment, Session } from '../database/entities';
import {
  canStretchTo,
  holdPeriodContains,
  nextDay,
  orderHolds,
  owedByMonth,
  pickCoveringHold,
  planReserve,
  reserveByHold,
  spareMinor,
  type EscrowDraw,
  type MonthOwed,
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

/** Lessons that have not happened yet: what a month's funding must still cover. */
const UPCOMING_STATUSES: SessionStatus[] = ['scheduled', 'reminded'];

/** What every month of a contract still owes (see `EscrowService.monthsOwed`). */
export interface ContractOwed {
  months: MonthOwed[];
  /** Loose credit left after it has been applied to every month that owes. */
  creditLeftMinor: number;
  /**
   * True when the answer relies on carrying a finished month's money forward
   * onto a later lesson. That money only becomes reachable by settlement once
   * the hold's period actually moves (`carryForward`).
   */
  needsCarryForward: boolean;
}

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
    // A top-up adds to the amount and touches nothing else. Saving the row read
    // above would write back its released amount and period too, undoing a
    // settlement that drew from it meanwhile, or a period the nightly billing
    // run had just moved.
    if (existing) {
      await this.holds.increment({ id: existing.id }, 'amountMinor', payment.amountMinor);
    }
    const hold = existing
      ? await this.holds.findOneByOrFail({ id: existing.id })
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
   * Which holds pay `amountMinor` for this session, and how much from each.
   *
   * Exactly what the shared plan (`planReserve`) gives this lesson, with every
   * other unsettled lesson on the contract in the plan beside it. That is the
   * whole point: it is the same calculation every refund reserves against, so
   * what settlement takes and what a refund holds back can never disagree.
   *
   * It used to take the oldest money covering the day, ignoring other lessons.
   * Carrying credit forward stretches an old month's hold over the new month,
   * money for a lesson still settling in the old month included. So a new
   * month's lesson that settled first could drain it, and the earlier lesson
   * then failed every settle sweep until it was quarantined. In the plan the
   * earlier lesson has the first claim, and the later one is paid from the
   * money that is actually free (usually its own month's).
   *
   * Only money in a hold whose period already covers the lesson's day can be
   * taken. Money the plan finds by stretching a finished period forward is
   * reachable only once that period has moved (`carryForward`, applied by the
   * nightly billing run; `coverDeliveredWork` at cancellation).
   *
   * Throws when the plan cannot pay the lesson in full. Rows are locked FOR
   * UPDATE: the caller is about to increment them, and a concurrent settlement
   * on the same contract must see this one's draw before it plans its own.
   */
  async allocateForSession(
    session: Session,
    amountMinor: number,
    manager: EntityManager,
  ): Promise<{ holdId: string; minor: number }[]> {
    if (amountMinor <= 0) return [];
    const holds = orderHolds(
      await manager.getRepository(EscrowHold).find({
        where: { contractId: session.contractId },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    const others = await this.pendingDraws(session.contractId, manager, session.id);
    // This lesson at the amount actually being paid out, which can differ from
    // what `pendingDraws` would say (a dispute paying out only a share, say).
    const self: EscrowDraw = {
      id: session.id,
      at: session.scheduledStart.toISOString(),
      day: session.scheduledStart.toISOString().slice(0, 10),
      minor: amountMinor,
    };
    const plan = planReserve(holds, [...others, self]);
    const parts = (plan.allocations.get(session.id) ?? []).filter((p) => !p.stretched);
    const covered = sumMinor(parts.map((p) => p.minor));
    if (covered < amountMinor) {
      // Distinguished deliberately: an unfunded month is the family's to pay,
      // a short one is an ops question about how it came to be under-funded.
      throw new BadRequestException(
        parts.length === 0
          ? 'No funded escrow covers this session'
          : 'The escrow covering this session is short of its value',
      );
    }
    return parts.map((p) => ({ holdId: p.holdId, minor: p.minor }));
  }

  /**
   * Take up to `upToMinor` for this session out of the holds covering its day,
   * without touching what any OTHER unsettled lesson is relying on.
   *
   * A full refund (decision 2026-11, 7B) returns "whatever escrow actually holds
   * for that lesson". `allocateForSession` is the wrong tool for that twice
   * over: it demands the whole amount and refuses when the month was paid
   * short, so the dispute could never be settled; and when it does succeed it
   * takes the first money it finds in the month, which in a short month may be
   * what another lesson already taught is waiting on.
   *
   * So the other lessons' claims are reserved first, through the same
   * `planReserve` every refund path asks, and only what is left over in the
   * holds covering this day is taken. That can be the whole lesson (a month
   * paid in full), part of it, or nothing. Never throws for want of money.
   * Rows are locked FOR UPDATE: the caller is about to increment them.
   */
  async allocateHeldFor(
    session: Session,
    upToMinor: number,
    manager: EntityManager,
  ): Promise<{ holdId: string; minor: number }[]> {
    if (upToMinor <= 0) return [];
    const day = session.scheduledStart.toISOString().slice(0, 10);
    const holds = orderHolds(
      await manager.getRepository(EscrowHold).find({
        where: { contractId: session.contractId },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    const others = await this.pendingDraws(session.contractId, manager, session.id);
    const { reserved } = planReserve(holds, others);
    const allocation: { holdId: string; minor: number }[] = [];
    let unmet = upToMinor;
    for (const h of holds) {
      if (unmet <= 0) break;
      if (!holdPeriodContains(h, day)) continue;
      const take = Math.min(spareMinor(h, reserved), unmet);
      if (take <= 0) continue;
      allocation.push({ holdId: h.id, minor: take });
      unmet -= take;
    }
    return allocation;
  }

  /**
   * What `allocateHeldFor` would return, without locking or moving anything —
   * for the admin's ruling preview, so the dialog says what a full refund will
   * actually return before anyone presses it.
   */
  async heldFor(session: Session, upToMinor: number): Promise<number> {
    if (upToMinor <= 0) return 0;
    const day = session.scheduledStart.toISOString().slice(0, 10);
    const holds = orderHolds(await this.holds.find({ where: { contractId: session.contractId } }));
    const { reserved } = planReserve(holds, await this.pendingDraws(session.contractId, undefined, session.id));
    let total = 0;
    for (const h of holds) {
      if (!holdPeriodContains(h, day)) continue;
      total += spareMinor(h, reserved);
    }
    return Math.min(total, upToMinor);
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
  async pendingDraws(
    contractId: string,
    manager?: EntityManager,
    /** Leave this session out: the caller is working out what is held for IT. */
    exceptSessionId?: string,
  ): Promise<EscrowDraw[]> {
    const repo = manager ? manager.getRepository(Session) : this.sessions;
    const pending = (
      await repo.find({
        where: { contractId, status: In(UNSETTLED_EARNING_STATUSES) },
      })
    ).filter((s) => s.id !== exceptSessionId);
    if (pending.length === 0) return [];
    const contract = await (manager ? manager.getRepository(Contract) : this.contracts).findOneByOrFail({
      id: contractId,
    });
    const rate = await this.noAccessRate(contract);
    const contestedNoAccess = await this.disputedFromNoAccess(
      pending.filter((s) => s.status === 'disputed').map((s) => s.id),
      manager,
    );
    return pending.map((s) => ({
      id: s.id,
      at: s.scheduledStart.toISOString(),
      day: s.scheduledStart.toISOString().slice(0, 10),
      // A wasted trip draws only its compensation share — and so does one the
      // family is CONTESTING: whichever way the ruling goes, no more than that
      // share is ever paid to the tutor (`settleDispute`), and a full refund
      // returns only what is left over. Holding back the whole lesson would ask
      // the family to pay for a lesson nobody says happened.
      minor:
        s.status === 'no_access' || contestedNoAccess.has(s.id) ? applyBps(s.amountMinor, rate) : s.amountMinor,
    }));
  }

  /**
   * Which of these disputed sessions were "nobody was home" claims when the
   * dispute was raised. Read off the latest `dispute_opened` event — written in
   * the same transition that changed the status, and the only record of it once
   * the session reads `disputed`. One query for the lot.
   */
  private async disputedFromNoAccess(ids: string[], manager?: EntityManager): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows: { session_id: string; from: string | null }[] = await (manager ?? this.sessions.manager).query(
      `SELECT DISTINCT ON (session_id) session_id, payload ->> 'from' AS "from"
         FROM session_events
        WHERE event_type = 'dispute_opened' AND session_id = ANY($1)
        ORDER BY session_id, created_at DESC`,
      [ids],
    );
    return new Set(rows.filter((r) => r.from === 'no_access').map((r) => r.session_id));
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
   * What each month of this contract still owes, with the lessons still to come
   * in `period` included as well as work already delivered.
   *
   * THE ONE ANSWER to "how much does this family still have to pay?", used both
   * by what the app shows and by what the Pay button charges, so the two can
   * never disagree.
   *
   * It replaced a comparison of "this month's lessons" against "the hold for
   * this month", which was wrong whenever money reached a month any other way.
   * Credit carried forward from a previous month extends that month's hold
   * rather than adding to this one, so a month paid partly with credit still
   * read as unpaid, and the Pay button charged the WHOLE month a second time.
   * Asking the reserve plan instead counts every hold that can actually pay for
   * a lesson, however it got there.
   *
   * Only months up to and including `period` are reported. A month counts as
   * owing only for lessons that escrow cannot cover; a lesson that was
   * cancelled, expired or already settled is not counted.
   */
  async monthsOwed(contractId: string, period: string, now: Date = new Date()): Promise<ContractOwed> {
    const bounds = this.monthBounds(period);
    // The lessons still on the timetable count only for a month that is not over.
    // A `scheduled` lesson left in a FINISHED month never happened — the timeout
    // sweep is about to resolve it, usually to a no-show — so it must not be
    // billed. A month that is over owes only for work actually delivered, which is
    // what the earlier-month balance asks for.
    const upcoming =
      bounds.end > now
        ? await this.sessions.find({
            where: {
              contractId,
              status: In(UPCOMING_STATUSES),
              scheduledStart: And(MoreThanOrEqual(bounds.start), LessThan(bounds.end)),
            },
          })
        : [];
    const draws = [
      ...(await this.pendingDraws(contractId)),
      ...upcoming.map((s) => ({
        id: s.id,
        at: s.scheduledStart.toISOString(),
        day: s.scheduledStart.toISOString().slice(0, 10),
        minor: s.amountMinor,
      })),
    ];
    const holds = orderHolds(await this.holds.find({ where: { contractId } }));
    const plan = planReserve(holds, draws);
    const { months, creditLeftMinor } = owedByMonth(plan, holds, now.toISOString().slice(0, 10));
    return {
      months: months.filter((m) => m.period <= period),
      creditLeftMinor,
      needsCarryForward:
        plan.stretchedThrough !== null || months.some((m) => m.creditAppliedMinor > 0),
    };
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
      // Only the period, and only ever lengthened. Saving the whole row would
      // write back the `released_minor` read above, undoing a settlement that
      // drew from this hold in between; and this now runs every night as well
      // as when a parent taps Pay, so the window is real.
      await this.holds
        .createQueryBuilder()
        .update(EscrowHold)
        .set({ periodEnd: toPeriodEnd })
        .where('id = :id AND period_end < :to', { id: hold.id, to: toPeriodEnd })
        .execute();
    }
    return carried;
  }

  /**
   * Apply credit from finished months to this month, without waiting for the
   * family to tap Pay.
   *
   * Credit only becomes spendable once the old hold's period is moved over the
   * new month (`carryForward`). That used to happen only when the parent tapped
   * Pay, so a month covered entirely by credit, where the app rightly says
   * nothing is owed, never moved: its lessons failed every settle sweep, and
   * after the exposure cap they paused. Run nightly by the billing sweep, so
   * the credit is in place before any of the month's lessons settles.
   *
   * Applied whenever the month needs it, part-credit included: then the
   * credit pays for the month's first lessons, the same way a payment would.
   * Safe since settlement follows the plan (`allocateForSession`): moving a
   * hold that still holds money for an earlier lesson can no longer let a
   * later lesson take it.
   *
   * Returns true when it moved anything.
   */
  async applyCredit(contractId: string, now: Date = new Date()): Promise<boolean> {
    const period = now.toISOString().slice(0, 7);
    const owed = await this.monthsOwed(contractId, period, now);
    if (!owed.needsCarryForward) return false;
    await this.carryForward(contractId, this.monthBounds(period).endStr, now);
    return true;
  }

  /**
   * The lessons starting in `(now, until]` that are NOT paid for.
   *
   * "Every lesson is paid for before it happens" (decision 2026-11) asked
   * through the same plan settlement pays from: money covers lessons in date
   * order, work already delivered first, so a lesson is paid for exactly when
   * the plan meets all of it. Lessons after `until` cannot take money from one
   * before it (`drawOrder`), so they are left out; every lesson still on the
   * timetable up to `until` is included, a late-running one too, since it may
   * yet happen and would come first.
   *
   * Surplus from a finished month counts as paid: it is the family's credit.
   * Settlement reaches it once its period moves (`applyCredit`, nightly).
   */
  async unpaidUpcoming(contractId: string, now: Date, until: Date): Promise<Session[]> {
    return (await this.unmetUpcoming(contractId, now, until)).map((u) => u.session);
  }

  /**
   * `unpaidUpcoming` with how much of each lesson the money does not reach, in
   * date order. A lesson half-covered by a part payment is still unpaid, and
   * `unmetMinor` says by how much.
   */
  async unmetUpcoming(
    contractId: string,
    now: Date,
    until: Date,
  ): Promise<Array<{ session: Session; unmetMinor: number }>> {
    const upcoming = await this.sessions.find({
      where: { contractId, status: In(UPCOMING_STATUSES), scheduledStart: LessThanOrEqual(until) },
    });
    const inWindow = upcoming.filter((s) => s.scheduledStart > now);
    if (inWindow.length === 0) return [];
    const draws = [
      ...(await this.pendingDraws(contractId)),
      ...upcoming.map((s) => ({
        id: s.id,
        at: s.scheduledStart.toISOString(),
        day: s.scheduledStart.toISOString().slice(0, 10),
        minor: s.amountMinor,
      })),
    ];
    const holds = orderHolds(await this.holds.find({ where: { contractId } }));
    const unmet = new Map(planReserve(holds, draws).unmet.map((d) => [d.id, d.minor]));
    return inWindow
      .filter((s) => unmet.has(s.id))
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime() || a.id.localeCompare(b.id))
      .map((session) => ({ session, unmetMinor: unmet.get(session.id) as number }));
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
