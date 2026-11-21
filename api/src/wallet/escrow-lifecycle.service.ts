import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, DataSource, In, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import {
  halfOfMinor,
  sumMinor,
  type ContractEscrowDto,
  type UnfundedContractDto,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import {
  Contract,
  ContractSubject,
  EscrowHold,
  Payment,
  Session,
  User,
  Ward,
} from '../database/entities';
import { RedisService } from '../redis/redis.service';
import { SessionEventsService } from '../sessions/session-events.service';
import { pickCoveringHold } from './escrow-cover';
import { EscrowService } from './escrow.service';
import { SettlementService } from './settlement.service';

/** Statuses where a session has been delivered but not yet paid out. */
const DELIVERED_UNSETTLED = ['closed', 'logged', 'verified'] as const;
/** Lessons that have not happened yet. */
const UPCOMING = ['scheduled', 'reminded'] as const;
/**
 * A lesson that went ahead, in any state. One of these after a called-off lesson
 * ends the run: the family paid, and lessons are happening again.
 */
const WENT_AHEAD = [
  'teacher_arrived',
  'open',
  'closed',
  'logged',
  'verified',
  'disputed',
  'settled',
  'no_access',
] as const;

/** `session_events.payload.cause` on a lesson called off because it was not paid for. */
export const NOT_PAID_CAUSE = 'not_paid';

const REMINDER_DEDUP_TTL_SECONDS = 20 * 3_600; // once a day per contract+period+kind
/** An earlier month's balance is asked about weekly: it does not get more urgent day to day. */
const BALANCE_REMINDER_TTL_SECONDS = 7 * 86_400;

const DAY_MS = 86_400_000;
/** How far ahead to look for the next month a family must pay — past the 28 days generated. */
const BILLING_LOOKAHEAD_DAYS = 35;

/**
 * The monthly billing loop.
 *
 * Every lesson is paid for before it happens (decision 2026-11). Arrangements
 * roll month to month; a family is asked to pay ESCROW_DUE_LEAD_DAYS before the
 * month's first lesson, may pay any time after, and a lesson still unpaid
 * LESSON_PAYMENT_CUTOFF_HOURS before it starts is called off — both sides told,
 * so the tutor does not travel to it, and the family is not billed for it. If
 * lessons keep being called off for UNPAID_ARRANGEMENT_END_DAYS with nothing
 * paid, the arrangement ends and any money left is refunded.
 *
 * This replaces the earlier rule (2026-08): lessons carried on unpaid until the
 * tutor had about a week of unpaid work behind them, then paused. A tutor now
 * never teaches a lesson nobody has paid for.
 *
 * "Paid for" is the same question settlement asks: does the shared plan
 * (`planReserve`) meet the whole lesson, money covering lessons in date order?
 * "Paused" and the end date are DERIVED, never stored: from the lessons called
 * off (a `cancelled` event whose payload says `cause: 'not_paid'`) and what has
 * happened since.
 */
/** Contracts the billing loop acts on: confirmed and not yet finished. */
const LIVE_CONTRACT_STATUSES = ['trial', 'active'] as const;

@Injectable()
export class EscrowLifecycleService {
  private readonly logger = new Logger('EscrowLifecycle');

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject) private readonly lines: Repository<ContractSubject>,
    @InjectRepository(EscrowHold) private readonly holds: Repository<EscrowHold>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    private readonly escrow: EscrowService,
    private readonly settlement: SettlementService,
    private readonly notifications: NotificationsService,
    private readonly events: SessionEventsService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
    private readonly dataSource: DataSource,
  ) {}

  private period(d: Date): string {
    return d.toISOString().slice(0, 7);
  }

  private cutoffMs(): number {
    return this.config.env.LESSON_PAYMENT_CUTOFF_HOURS * 3_600_000;
  }

  /** Delivered sessions with no funded hold behind them. */
  async unfundedDelivered(contractId: string): Promise<Session[]> {
    const [delivered, holds] = await Promise.all([
      this.sessions.find({ where: { contractId, status: In([...DELIVERED_UNSETTLED]) } }),
      this.holds.find({ where: { contractId } }),
    ]);
    return delivered.filter(
      (s) => !pickCoveringHold(holds, s.scheduledStart.toISOString().slice(0, 10)),
    );
  }

  /**
   * The current run of lessons called off for not being paid for: when the
   * first of them was, and so when the arrangement ends if nothing changes.
   * Null when there is none — nothing called off, or a lesson has gone ahead
   * since (the family paid).
   */
  async unpaidRun(contractId: string): Promise<{ firstAt: Date; endsOn: string } | null> {
    const row = await this.sessions
      .createQueryBuilder('s')
      .select('MIN(s.scheduled_start)', 'firstAt')
      .where('s.contract_id = :contractId', { contractId })
      .andWhere("s.status = 'cancelled'")
      .andWhere(
        `EXISTS (SELECT 1 FROM session_events e WHERE e.session_id = s.id
           AND e.event_type = 'cancelled' AND e.payload->>'cause' = :cause)`,
        { cause: NOT_PAID_CAUSE },
      )
      .andWhere(
        `s.scheduled_start > COALESCE((SELECT MAX(d.scheduled_start) FROM sessions d
           WHERE d.contract_id = :contractId AND d.status IN (:...wentAhead)), '-infinity'::timestamptz)`,
        { wentAhead: [...WENT_AHEAD] },
      )
      .getRawOne<{ firstAt: Date | string | null }>();
    if (!row?.firstAt) return null;
    const firstAt = new Date(row.firstAt);
    const endsOn = new Date(firstAt.getTime() + this.config.env.UNPAID_ARRANGEMENT_END_DAYS * DAY_MS)
      .toISOString()
      .slice(0, 10);
    return { firstAt, endsOn };
  }

  /**
   * The month a family is asked to pay: this month while anything in it is
   * still owed, otherwise the month of the next lesson the money does not
   * cover. Every lesson is paid for before it happens, and near a month's end
   * the next lesson is often in the NEXT month — asking only about this month
   * would say "all paid" right up to the day it is called off.
   */
  private async billingPeriod(contractId: string, now: Date): Promise<string> {
    const current = this.period(now);
    const owed = await this.escrow.monthsOwed(contractId, current, now);
    if ((owed.months.find((m) => m.period === current)?.outstandingMinor ?? 0) > 0) return current;
    const horizon = new Date(now.getTime() + BILLING_LOOKAHEAD_DAYS * DAY_MS);
    const unpaid = await this.escrow.unpaidUpcoming(contractId, now, horizon);
    const first = unpaid.reduce<Session | null>(
      (a, b) => (!a || b.scheduledStart < a.scheduledStart ? b : a),
      null,
    );
    const firstPeriod = first ? this.period(first.scheduledStart) : null;
    return firstPeriod && firstPeriod > current ? firstPeriod : current;
  }

  /** The next lesson on the timetable and whether the money in covers it. */
  private async nextLesson(
    contractId: string,
    now: Date,
  ): Promise<{ session: Session; paid: boolean } | null> {
    const session = await this.sessions.findOne({
      where: { contractId, status: In([...UPCOMING]), scheduledStart: MoreThan(now) },
      order: { scheduledStart: 'ASC' },
    });
    if (!session) return null;
    // A minute past it, not the instant itself: Postgres keeps microseconds and
    // a JS Date only milliseconds, so a window ending exactly at the start read
    // back here can stop just short of the row and leave the lesson out — which
    // reads as "paid". A later lesson in that minute cannot take money from this
    // one (money covers lessons in date order).
    const until = new Date(session.scheduledStart.getTime() + 60_000);
    const unpaid = await this.escrow.unpaidUpcoming(contractId, now, until);
    return { session, paid: !unpaid.some((s) => s.id === session.id) };
  }

  /**
   * The successful payments made for one month: how many, and when the last one
   * landed. Failed and abandoned attempts are not payments.
   */
  private async monthPayments(
    contractId: string,
    periodStart: string,
  ): Promise<{ count: number; lastAt: Date | null }> {
    const row = await this.payments
      .createQueryBuilder('p')
      .select('COUNT(*)', 'count')
      .addSelect('MAX(p.updated_at)', 'lastAt')
      .where('p.contract_id = :contractId', { contractId })
      .andWhere("p.payment_type = 'escrow_funding'")
      .andWhere("p.status = 'success'")
      .andWhere("p.raw_response->'escrow'->>'periodStart' = :periodStart", { periodStart })
      .getRawOne<{ count: string; lastAt: Date | string | null }>();
    return { count: Number(row?.count ?? 0), lastAt: row?.lastAt ? new Date(row.lastAt) : null };
  }

  /**
   * How a family may pay `period` (decision 2026-11): in full, or — as the
   * month's FIRST payment only — in two halves. Half is half of what is still
   * owed, rounded up, and is offered only when it pays for at least the next
   * unpaid lesson in full: money covers lessons in date order, so a half that
   * cannot reach the first one would pay for nothing that happens. Never for a
   * month already over: those lessons were taught, and are paid in one go.
   *
   * After any payment the only choice is the rest (everything still owed), so a
   * month takes at most two payments — unless its bill grows afterwards (a new
   * timetable adds lessons), when one more is accepted rather than calling the
   * new lessons off.
   */
  async payOptions(
    contractId: string,
    period: string,
    outstandingMinor: number,
    now: Date = new Date(),
  ): Promise<{
    halfMinor: number | null;
    /** Why half is not on offer, in words a parent can act on. Null when it is. */
    halfRefusal: string | null;
    paymentsMade: number;
    lastPaidAt: Date | null;
    firstUncovered: Session | null;
  }> {
    const bounds = this.escrow.monthBounds(period);
    const [made, unmet] = await Promise.all([
      this.monthPayments(contractId, bounds.startStr),
      bounds.end > now
        ? this.escrow.unmetUpcoming(contractId, now, bounds.end)
        : Promise.resolve([] as Array<{ session: Session; unmetMinor: number }>),
    ]);
    const inMonth = unmet.filter((u) => u.session.scheduledStart >= bounds.start);
    const first = inMonth[0] ?? null;
    const half = halfOfMinor(outstandingMinor);
    let halfRefusal: string | null = null;
    if (outstandingMinor <= 0) halfRefusal = 'Nothing is owed for that month.';
    else if (period < this.period(now)) halfRefusal = "An earlier month's balance is paid in one go.";
    else if (made.count > 0) halfRefusal = 'Part of this month is paid already — please pay the rest.';
    else if (!first || half < first.unmetMinor) {
      halfRefusal = "Half of this month wouldn't pay for its next lesson, so it can't be split.";
    }
    return {
      halfMinor: halfRefusal ? null : half,
      halfRefusal,
      paymentsMade: made.count,
      lastPaidAt: made.lastAt,
      firstUncovered: first?.session ?? null,
    };
  }

  /**
   * Money is still owed for the month and a lesson in it has been called off for
   * that since the family last paid for it. It used to mean "the month's first
   * lesson has passed", which a family paying in two halves meets the moment
   * their first (paid) lesson happens — they would be chased as overdue for
   * doing exactly what was offered.
   */
  private async calledOffSince(
    contractId: string,
    bounds: { start: Date; end: Date },
    since: Date | null,
  ): Promise<boolean> {
    const hit = await this.sessions
      .createQueryBuilder('s')
      .select('1')
      .where('s.contract_id = :contractId', { contractId })
      .andWhere("s.status = 'cancelled'")
      .andWhere('s.scheduled_start >= :start AND s.scheduled_start < :end', {
        start: bounds.start,
        end: bounds.end,
      })
      .andWhere(
        `EXISTS (SELECT 1 FROM session_events e WHERE e.session_id = s.id
           AND e.event_type = 'cancelled' AND e.payload->>'cause' = :cause
           AND e.created_at > COALESCE(CAST(:since AS timestamptz), '-infinity'::timestamptz))`,
        { cause: NOT_PAID_CAUSE, since: since ? since.toISOString() : null },
      )
      .limit(1)
      .getRawOne();
    return !!hit;
  }

  /** Full billing picture for one contract, for both parties and for ops. */
  async statusFor(contractId: string, now: Date = new Date()): Promise<ContractEscrowDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');

    const period = await this.billingPeriod(contractId, now);
    const bounds = this.escrow.monthBounds(period);
    const [dueMinor, holds, unfunded, creditMinor, owed, next, run] = await Promise.all([
      this.escrow.computeMonthAmount(contractId, bounds),
      this.holds.find({ where: { contractId } }),
      this.unfundedDelivered(contractId),
      this.escrow.creditMinor(contractId, now),
      this.escrow.monthsOwed(contractId, period, now),
      this.nextLesson(contractId, now),
      this.unpaidRun(contractId),
    ]);
    // Lessons are off while a run of call-offs is going and the next lesson is
    // not paid for either. Paying lets the next one go ahead.
    const paused = !!run && (!next || !next.paid);
    // The same answer the Pay button charges (see `EscrowService.monthsOwed`).
    const outstandingMinor = owed.months.find((m) => m.period === period)?.outstandingMinor ?? 0;
    const earlierBalances = owed.months
      .filter((m) => m.period < period && m.outstandingMinor > 0)
      .map((m) => ({ period: m.period, amountMinor: m.outstandingMinor }));
    const options = await this.payOptions(contractId, period, outstandingMinor, now);

    const monthHolds = holds.filter((h) => h.periodStart === bounds.startStr);
    const fundedMinor = sumMinor(monthHolds.map((h) => h.amountMinor));
    const heldMinor = sumMinor(
      holds.map((h) => Math.max(0, h.amountMinor - h.releasedMinor - h.refundedMinor)),
    );

    const firstSession = await this.sessions.findOne({
      where: { contractId },
      order: { scheduledStart: 'ASC' },
      // the earliest session inside this month
    });
    const monthFirst = await this.sessions
      .createQueryBuilder('s')
      .where('s.contract_id = :contractId', { contractId })
      .andWhere('s.scheduled_start >= :start AND s.scheduled_start < :end', {
        start: bounds.start,
        end: bounds.end,
      })
      .orderBy('s.scheduled_start', 'ASC')
      .getOne();

    const firstSessionOn = (monthFirst ?? firstSession)?.scheduledStart ?? null;
    // Due a few days before the first lesson the money in does not reach: the
    // month's first lesson when nothing is paid, and after a half payment (or
    // credit) the lesson the rest pays for. Falls back to the month's first
    // lesson when no upcoming lesson is short — the bill is then for work
    // already taught.
    const firstUncoveredAt = options.firstUncovered?.scheduledStart ?? null;
    const dueFrom = firstUncoveredAt ?? firstSessionOn;
    const dueOn = dueFrom
      ? new Date(dueFrom.getTime() - this.config.env.ESCROW_DUE_LEAD_DAYS * 86_400_000)
      : null;
    const overdue =
      outstandingMinor > 0 && (await this.calledOffSince(contractId, bounds, options.lastPaidAt));

    return {
      contractId,
      period,
      dueMinor,
      fundedMinor,
      outstandingMinor,
      earlierBalances,
      heldMinor,
      currency: contract.currency,
      creditMinor,
      // Paid up when nothing is left to pay, however the money got there: paid
      // for this month, carried forward as credit, or freed by a lesson that is no
      // longer happening. Comparing "this month's lessons" with "the hold for this
      // month" read a month paid partly with credit as unpaid, and the Pay button
      // then charged the whole month again.
      funded: dueMinor > 0 && outstandingMinor === 0,
      dueOn: dueOn ? dueOn.toISOString().slice(0, 10) : null,
      halfMinor: options.halfMinor,
      paidInPart: options.paymentsMade > 0 && outstandingMinor > 0,
      firstUncoveredAt: firstUncoveredAt ? firstUncoveredAt.toISOString() : null,
      firstSessionOn: firstSessionOn ? firstSessionOn.toISOString() : null,
      overdue,
      unfundedSessions: unfunded.length,
      unfundedMinor: sumMinor(unfunded.map((s) => s.amountMinor)),
      nextLessonAt: next ? next.session.scheduledStart.toISOString() : null,
      nextLessonPaid: next ? next.paid : null,
      callOffAt: next ? new Date(next.session.scheduledStart.getTime() - this.cutoffMs()).toISOString() : null,
      paused,
      endsOn: paused && run ? run.endsOn : null,
      contractStatus: contract.status,
    };
  }

  /** Either party to the contract may see its billing state. */
  async statusForParty(contractId: string, userId: string): Promise<ContractEscrowDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId !== userId && contract.teacherId !== userId) {
      throw new ForbiddenException('Not a party to this contract');
    }
    return this.statusFor(contractId);
  }

  /**
   * Every live contract this user is a party to, with its escrow state — so the
   * app can tell a parent what is owed and when WITHOUT them having to open each
   * arrangement to find out. Reminders alone were not enough: the notification is
   * easy to miss, and nothing on any screen carried the answer.
   *
   * Labelled with the counterpart's name and the children's first names, because
   * a contract UUID is not something a parent can act on.
   */
  async listForParty(userId: string, now: Date = new Date()): Promise<ContractEscrowDto[]> {
    const live = await this.contracts.find({
      where: [
        { parentId: userId, status: In(LIVE_CONTRACT_STATUSES) },
        { teacherId: userId, status: In(LIVE_CONTRACT_STATUSES) },
      ],
    });
    if (live.length === 0) return [];

    // Batched: one query for the counterpart names, one for the ward links, one
    // for the ward names — never per contract.
    const counterpartIds = live.map((c) => (c.parentId === userId ? c.teacherId : c.parentId));
    const people = await this.users.find({ where: { id: In(counterpartIds) } });
    const nameById = new Map(people.map((u) => [u.id, u.fullName]));

    // Ward names come from contract_subjects, not contract_wards: under the
    // per-session model that IS the per-ward billing line, so it is present for
    // anything that can be owed on — it is the same table the amount is computed
    // from. contract_wards carries the multi-ward discount and is not needed here.
    const lines = await this.lines.find({ where: { contractId: In(live.map((c) => c.id)) } });
    const wardIds = [...new Set(lines.map((l) => l.wardId).filter(Boolean))];
    const wardRows = wardIds.length ? await this.wards.find({ where: { id: In(wardIds) } }) : [];
    // First name only — the minimum a parent needs to recognise the arrangement.
    const wardFirstName = new Map(wardRows.map((w) => [w.id, (w.fullName ?? '').split(' ')[0] ?? '']));
    const wardsByContract = new Map<string, string[]>();
    for (const line of lines) {
      const list = wardsByContract.get(line.contractId) ?? [];
      const name = wardFirstName.get(line.wardId);
      if (name && !list.includes(name)) list.push(name);
      wardsByContract.set(line.contractId, list);
    }

    const out: ContractEscrowDto[] = [];
    for (const contract of live) {
      const status = await this.statusFor(contract.id, now);
      out.push({
        ...status,
        counterpartName:
          nameById.get(contract.parentId === userId ? contract.teacherId : contract.parentId) ?? null,
        wardNames: wardsByContract.get(contract.id) ?? [],
      });
    }
    // Worst first: paused, then overdue (an earlier month still owing is overdue
    // by definition), then simply due — the order a parent should deal with them in.
    const rank = (e: ContractEscrowDto) =>
      e.paused ? 0 : e.overdue || (e.earlierBalances?.length ?? 0) > 0 ? 1 : !e.funded && e.dueMinor > 0 ? 2 : 3;
    return out.sort((a, b) => rank(a) - rank(b) || (b.outstandingMinor ?? 0) - (a.outstandingMinor ?? 0));
  }

  /**
   * One daily pass of the billing loop over every live contract: apply credit,
   * remind, chase, and end an arrangement that has gone unpaid too long.
   * Calling off an unpaid lesson is time-critical, so it runs on its own,
   * more often (`callOffUnpaid`).
   */
  async sweep(now: Date = new Date()): Promise<{
    reminded: number;
    overdue: number;
    balances: number;
    ended: number;
    creditApplied: number;
  }> {
    const live = await this.contracts.find({ where: { status: In(LIVE_CONTRACT_STATUSES) } });
    let creditApplied = 0;
    let reminded = 0;
    let balances = 0;
    let overdue = 0;
    let ended = 0;

    for (const contract of live) {
      try {
        // First, so everything below sees the month as it really stands: credit
        // that covers lessons counts as paying for them only once its hold has
        // moved over the month.
        if (await this.escrow.applyCredit(contract.id, now)) creditApplied++;
        if (await this.endIfUnpaid(contract, now)) {
          ended++;
          continue;
        }
        const status = await this.statusFor(contract.id, now);
        // An earlier month still owing for lessons already taught: the tutor cannot
        // be paid for them until it is settled (decision 2026-11, 1C). Asked about
        // once a week per month, not daily — it is not getting any more urgent,
        // and the card on Home carries it in between.
        for (const balance of status.earlierBalances ?? []) {
          if (await this.once(contract.id, balance.period, 'balance', BALANCE_REMINDER_TTL_SECONDS)) {
            await this.notifications.record({
              userId: contract.parentId,
              template: 'escrow_balance_due',
              payload: {
                contractId: contract.id,
                period: balance.period,
                amountMinor: balance.amountMinor,
                currency: contract.currency,
              },
            });
            balances++;
          }
        }
        if (status.dueMinor <= 0 || status.funded) continue;

        const leadMs = this.config.env.ESCROW_DUE_LEAD_DAYS * DAY_MS;
        // Measured to the first lesson the money does not cover, as `dueOn` is.
        const dueFrom = status.firstUncoveredAt ?? status.firstSessionOn;
        const firstSession = dueFrom ? new Date(dueFrom) : null;
        const dueSoon = !!firstSession && firstSession.getTime() - now.getTime() <= leadMs;
        // The rest of a month paid in part has its own once-a-day key: the
        // month's `due` key was spent asking for the first payment, and sharing it
        // would mean no reminder ever went out for the rest.
        const rest = !!status.paidInPart;
        if (status.overdue) {
          if (await this.once(contract.id, status.period, 'overdue')) {
            await this.notifications.record({
              userId: contract.parentId,
              template: 'escrow_overdue',
              payload: { contractId: contract.id, period: status.period, amountMinor: status.outstandingMinor, currency: contract.currency },
            });
            overdue++;
          }
        } else if (dueSoon && (await this.once(contract.id, status.period, rest ? 'rest' : 'due'))) {
          await this.notifications.record({
            userId: contract.parentId,
            template: 'escrow_funding_due',
            payload: {
              contractId: contract.id,
              period: status.period,
              amountMinor: status.outstandingMinor,
              currency: contract.currency,
              ...(rest ? { rest: true } : {}),
            },
          });
          reminded++;
        }
      } catch (err) {
        // One bad contract must never stop the billing loop for everyone else
        // (the same lesson as the settlement sweep).
        this.logger.warn(
          `escrow sweep failed for contract ${contract.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return { reminded, overdue, balances, ended, creditApplied };
  }

  /**
   * Call off every lesson starting within LESSON_PAYMENT_CUTOFF_HOURS that is
   * still not paid for, and tell both sides — the tutor so they do not travel,
   * the family so they know the lesson is off and what happens next.
   *
   * Runs every few minutes (`call-off-unpaid`). A called-off lesson is
   * `cancelled` with `cause: 'not_paid'` on its event, so it costs the family
   * nothing and counts towards the end date. Each lesson is re-read under a row
   * lock: a tutor checking in at the same moment must not be overwritten.
   */
  async callOffUnpaid(now: Date = new Date()): Promise<{ calledOff: number; arrangements: number }> {
    const until = new Date(now.getTime() + this.cutoffMs());
    const soon = await this.sessions.find({
      where: { status: In([...UPCOMING]), scheduledStart: And(MoreThan(now), LessThanOrEqual(until)) },
      select: { id: true, contractId: true },
    });
    const contractIds = [...new Set(soon.map((s) => s.contractId))];
    if (contractIds.length === 0) return { calledOff: 0, arrangements: 0 };
    const live = await this.contracts.find({
      where: { id: In(contractIds), status: In(LIVE_CONTRACT_STATUSES) },
    });

    let calledOff = 0;
    let arrangements = 0;
    for (const contract of live) {
      try {
        // Credit left in a finished month counts as paying; moving its hold now
        // means settlement can reach the money once the lesson has happened.
        await this.escrow.applyCredit(contract.id, now);
        const unpaid = await this.escrow.unpaidUpcoming(contract.id, now, until);
        if (unpaid.length === 0) continue;
        const runBefore = await this.unpaidRun(contract.id);

        const off: Session[] = [];
        for (const candidate of unpaid) {
          const done = await this.dataSource.transaction(async (m) => {
            const locked = await m.findOne(Session, {
              where: { id: candidate.id },
              lock: { mode: 'pessimistic_write' },
            });
            if (!locked || !(UPCOMING as readonly string[]).includes(locked.status)) return null;
            return this.events.transition(locked, 'cancelled', {
              eventType: 'cancelled',
              manager: m,
              payload: { cause: NOT_PAID_CAUSE, reason: 'Not paid for before the lesson' },
            });
          });
          if (done) off.push(done);
        }
        if (off.length === 0) continue;
        calledOff += off.length;
        arrangements++;

        const first = off.reduce((a, b) => (a.scheduledStart <= b.scheduledStart ? a : b));
        const endsOn =
          runBefore?.endsOn ??
          new Date(first.scheduledStart.getTime() + this.config.env.UNPAID_ARRANGEMENT_END_DAYS * DAY_MS)
            .toISOString()
            .slice(0, 10);
        // First name only: this goes out over SMS in clear.
        const ward = first.wardId ? await this.wards.findOne({ where: { id: first.wardId } }) : null;
        const payload = {
          contractId: contract.id,
          sessionId: first.id,
          scheduledStart: first.scheduledStart.toISOString(),
          lessons: off.length,
          endsOn,
          wardName: ward?.fullName?.split(' ')[0] || null,
        };
        await this.notifications.recordMany([
          { userId: contract.parentId, template: 'lesson_called_off_unpaid', payload: { ...payload, audience: 'parent' } },
          { userId: contract.teacherId, template: 'lesson_called_off_unpaid', payload: { ...payload, audience: 'teacher' } },
        ]);
      } catch (err) {
        this.logger.warn(
          `call-off failed for contract ${contract.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (calledOff) this.logger.log(`called off ${calledOff} unpaid lesson(s) on ${arrangements} arrangement(s)`);
    return { calledOff, arrangements };
  }

  /**
   * End an arrangement whose lessons have been called off for not being paid
   * for since UNPAID_ARRANGEMENT_END_DAYS ago, when the next lesson is not paid
   * for either. Everything not owed for lessons already taught is refunded —
   * there is no penalty for ending (decision 2026-11). Both sides are told.
   */
  async endIfUnpaid(contract: Contract, now: Date = new Date()): Promise<boolean> {
    const run = await this.unpaidRun(contract.id);
    if (!run || run.endsOn > now.toISOString().slice(0, 10)) return false;
    const next = await this.nextLesson(contract.id, now);
    if (next?.paid) return false;
    const result = await this.settlement.settleContractCancellation(contract, {
      cancelledBy: null,
      penaltyMinor: 0,
      reason: 'Ended — lessons not paid for',
    });
    const payload = { contractId: contract.id, refundedMinor: result.refundedMinor, currency: contract.currency };
    await this.notifications.recordMany([
      { userId: contract.parentId, template: 'contract_ended_unpaid', payload: { ...payload, audience: 'parent' } },
      { userId: contract.teacherId, template: 'contract_ended_unpaid', payload: { ...payload, audience: 'teacher' } },
    ]);
    this.logger.warn(`contract ${contract.id} ended: lessons not paid for since ${run.firstAt.toISOString()}`);
    return true;
  }

  /** Redis de-dupe so a daily sweep doesn't nag on every run. */
  private async once(
    contractId: string,
    period: string,
    kind: string,
    ttlSeconds = REMINDER_DEDUP_TTL_SECONDS,
  ): Promise<boolean> {
    const fresh = await this.redis.client.set(
      `escrow:notify:${kind}:${contractId}:${period}`,
      '1',
      'EX',
      ttlSeconds,
      'NX',
    );
    return fresh !== null;
  }

  /** Ops queue: every live contract whose current month is not paid for. */
  async listUnfunded(now: Date = new Date()): Promise<UnfundedContractDto[]> {
    const live = await this.contracts.find({ where: { status: In(LIVE_CONTRACT_STATUSES) } });
    const out: UnfundedContractDto[] = [];
    for (const contract of live) {
      const status = await this.statusFor(contract.id, now);
      const shortfallMinor = await this.escrow.shortfallMinor(contract.id);
      // A contract whose CURRENT month is paid can still be carrying a short
      // hold from an earlier one — the case that was invisible, since the old
      // condition only ever looked at this month. Either reason lists it.
      if ((status.dueMinor > 0 && !status.funded) || shortfallMinor > 0) {
        out.push({
          shortfallMinor,
          outstandingMinor: status.outstandingMinor ?? 0,
          earlierBalanceMinor: sumMinor((status.earlierBalances ?? []).map((b) => b.amountMinor)),
          contractId: contract.id,
          parentId: contract.parentId,
          teacherId: contract.teacherId,
          period: status.period,
          dueMinor: status.dueMinor,
          fundedMinor: status.fundedMinor,
          currency: status.currency,
          overdue: status.overdue,
          paused: status.paused,
          unfundedSessions: status.unfundedSessions,
          unfundedMinor: status.unfundedMinor,
        });
      }
    }
    // Worst first: paused, then overdue, then by the work that cannot be paid
    // for, then by the size of this month's bill.
    return out.sort(
      (a, b) =>
        Number(b.paused) - Number(a.paused) ||
        Number(b.overdue) - Number(a.overdue) ||
        b.shortfallMinor - a.shortfallMinor ||
        b.dueMinor - a.dueMinor,
    );
  }
}
