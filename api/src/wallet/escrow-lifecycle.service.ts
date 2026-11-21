import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { sumMinor, type ContractEscrowDto, type UnfundedContractDto } from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { Contract, ContractSubject, EscrowHold, Session, User, Ward } from '../database/entities';
import { RedisService } from '../redis/redis.service';
import { SessionEventsService } from '../sessions/session-events.service';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { pickCoveringHold } from './escrow-cover';
import { EscrowService } from './escrow.service';

/** Statuses where a session has been delivered but not yet paid out. */
const DELIVERED_UNSETTLED = ['closed', 'logged', 'verified'] as const;
/** Sessions that can still be pulled if a contract is paused for non-payment. */
const FUTURE = ['scheduled', 'reminded'] as const;

/** Set when the billing sweep pauses a contract; cleared when its lessons are put back. */
const pausedKey = (contractId: string) => `escrow:paused:${contractId}`;
/** Long enough to outlast any realistic gap between pausing and paying. */
const PAUSE_MARKER_TTL_SECONDS = 120 * 86_400;

const REMINDER_DEDUP_TTL_SECONDS = 20 * 3_600; // once a day per contract+period+kind
/** An earlier month's balance is asked about weekly: it does not get more urgent day to day. */
const BALANCE_REMINDER_TTL_SECONDS = 7 * 86_400;

/**
 * The monthly escrow billing loop — the thing that makes the revenue model
 * actually run.
 *
 * Sua's model is monthly prepay, but nothing in the product ever ASKED a parent
 * to pay: `computeMonthAmount` had exactly one caller, the parent-initiated pull.
 * So non-funding was the default failure mode, invisible until settlement died.
 *
 * The policy (decided 2026-08):
 *  - Ask ESCROW_DUE_LEAD_DAYS before the month's first session, then chase.
 *  - If the month goes unfunded, lessons CONTINUE. A family is not cut off over a
 *    late MoMo payment, and the child keeps learning.
 *  - But the tutor does not carry open-ended credit risk: once their unpaid
 *    delivered work reaches ESCROW_EXPOSURE_WEEKS of the contract's own weekly
 *    cadence, upcoming sessions pause until the month is funded.
 *
 * "Paused" is DERIVED, never stored. There is no non-safeguarding suspended
 * contract state in the schema, and inventing one would let the flag drift out of
 * step with the money. Everything keys off the same question settlement asks:
 * is there a funded hold covering this session?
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
    private readonly escrow: EscrowService,
    private readonly notifications: NotificationsService,
    private readonly events: SessionEventsService,
    private readonly scheduling: SessionSchedulingService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  private period(d: Date): string {
    return d.toISOString().slice(0, 7);
  }

  /**
   * How many sessions of unpaid delivered work this contract may accrue before
   * upcoming sessions pause. Scaled to the contract's own cadence so the promise
   * reads the same for everyone — "about a week" — whether they sit once or five
   * times a week.
   */
  async exposureCap(contractId: string): Promise<number> {
    const lines = await this.lines.find({ where: { contractId } });
    const perWeek = lines.reduce((n, l) => n + (l.sessionsPerWeek ?? 0), 0);
    return Math.max(1, perWeek * this.config.env.ESCROW_EXPOSURE_WEEKS);
  }

  /** Delivered sessions with no funded hold behind them — the tutor's exposure. */
  async unfundedDelivered(contractId: string): Promise<Session[]> {
    const [delivered, holds] = await Promise.all([
      this.sessions.find({ where: { contractId, status: In([...DELIVERED_UNSETTLED]) } }),
      this.holds.find({ where: { contractId } }),
    ]);
    return delivered.filter(
      (s) => !pickCoveringHold(holds, s.scheduledStart.toISOString().slice(0, 10)),
    );
  }

  /** Full billing picture for one contract, for both parties and for ops. */
  async statusFor(contractId: string, now: Date = new Date()): Promise<ContractEscrowDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');

    const period = this.period(now);
    const bounds = this.escrow.monthBounds(period);
    const [dueMinor, holds, unfunded, cap, creditMinor, owed] = await Promise.all([
      this.escrow.computeMonthAmount(contractId, bounds),
      this.holds.find({ where: { contractId } }),
      this.unfundedDelivered(contractId),
      this.exposureCap(contractId),
      this.escrow.creditMinor(contractId, now),
      this.escrow.monthsOwed(contractId, period, now),
    ]);
    // The same answer the Pay button charges (see `EscrowService.monthsOwed`).
    const outstandingMinor = owed.months.find((m) => m.period === period)?.outstandingMinor ?? 0;
    const earlierBalances = owed.months
      .filter((m) => m.period < period && m.outstandingMinor > 0)
      .map((m) => ({ period: m.period, amountMinor: m.outstandingMinor }));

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
    const dueOn = firstSessionOn
      ? new Date(firstSessionOn.getTime() - this.config.env.ESCROW_DUE_LEAD_DAYS * 86_400_000)
      : null;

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
      firstSessionOn: firstSessionOn ? firstSessionOn.toISOString() : null,
      overdue: !!(outstandingMinor > 0 && firstSessionOn && firstSessionOn < now),
      unfundedSessions: unfunded.length,
      unfundedMinor: sumMinor(unfunded.map((s) => s.amountMinor)),
      exposureCapSessions: cap,
      paused: unfunded.length >= cap,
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
   * One pass of the billing loop over every live contract: remind, chase, and
   * pause or resume against the exposure cap.
   */
  async sweep(now: Date = new Date()): Promise<{
    reminded: number;
    overdue: number;
    balances: number;
    paused: number;
    resumed: number;
    creditApplied: number;
  }> {
    const live = await this.contracts.find({ where: { status: In(LIVE_CONTRACT_STATUSES) } });
    let creditApplied = 0;
    let reminded = 0;
    let balances = 0;
    let overdue = 0;
    let paused = 0;
    let resumed = 0;

    for (const contract of live) {
      try {
        // First, so everything below sees the month as it really stands: credit
        // that covers lessons counts as paying for them (and lifts a pause it
        // would otherwise cause) only once its hold has moved over the month.
        if (await this.escrow.applyCredit(contract.id, now)) creditApplied++;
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
        if (status.dueMinor <= 0) {
          // Nothing owed this month. A pause takes its upcoming lessons OFF the
          // timetable, so a family that has since paid for every lesson taught
          // lands exactly here — and must still get its lessons back.
          if (!status.paused) resumed += (await this.resume(contract, now)) ? 1 : 0;
          continue;
        }

        if (!status.funded) {
          const leadMs = this.config.env.ESCROW_DUE_LEAD_DAYS * 86_400_000;
          const firstSession = status.firstSessionOn ? new Date(status.firstSessionOn) : null;
          const isOverdue = status.overdue;
          const dueSoon = !!firstSession && firstSession.getTime() - now.getTime() <= leadMs;
          if (isOverdue) {
            if (await this.once(contract.id, status.period, 'overdue')) {
              await this.notifications.record({
                userId: contract.parentId,
                template: 'escrow_overdue',
                payload: { contractId: contract.id, period: status.period, amountMinor: status.outstandingMinor, currency: contract.currency },
              });
              overdue++;
            }
          } else if (dueSoon && (await this.once(contract.id, status.period, 'due'))) {
            await this.notifications.record({
              userId: contract.parentId,
              template: 'escrow_funding_due',
              payload: { contractId: contract.id, period: status.period, amountMinor: status.outstandingMinor, currency: contract.currency },
            });
            reminded++;
          }
        }

        if (status.paused) {
          paused += (await this.pause(contract, status.period, now)) ? 1 : 0;
        } else {
          // Lessons run below the exposure cap whether or not the month is paid,
          // so the moment the contract is no longer paused, its lessons return —
          // the same predicate the hourly generate sweep uses to stop or allow them.
          resumed += (await this.resume(contract, now)) ? 1 : 0;
        }
      } catch (err) {
        // One bad contract must never stop the billing loop for everyone else
        // (the same lesson as the settlement sweep).
        this.logger.warn(
          `escrow sweep failed for contract ${contract.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return { reminded, overdue, balances, paused, resumed, creditApplied };
  }

  /**
   * Take upcoming lessons off the timetable once the tutor's unpaid work hits
   * the cap.
   *
   * Upcoming lessons are REMOVED, not cancelled (`removeUpcoming`): a cancelled
   * row blocks its slot from ever being generated again, which is how paying
   * used to bring back only the lessons past the four weeks already on the
   * timetable. Removing them also stops the family being billed for lessons that
   * are not happening. A lesson whose start has already passed is history, so it
   * is still cancelled as before.
   */
  private async pause(contract: Contract, period: string, now: Date): Promise<boolean> {
    const removed = await this.scheduling.removeUpcoming(contract.id, now);
    const stale = await this.sessions.find({
      where: { contractId: contract.id, status: In([...FUTURE]) },
    });
    for (const session of stale) {
      await this.events.transition(session, 'cancelled', {
        eventType: 'cancelled',
        payload: { reason: 'Paused — month not funded' },
      });
    }
    if (removed + stale.length === 0) return false;
    // Remembered so the lessons are put back, and the family told, once the
    // contract is no longer paused. Losing the marker costs only the message:
    // the hourly generate sweep restores the lessons on its own.
    await this.redis.client.set(pausedKey(contract.id), period, 'EX', PAUSE_MARKER_TTL_SECONDS);
    // Both sides need to know: the family so they can pay, the tutor so they do
    // not travel to a lesson that is no longer happening.
    await this.notifications.recordMany([
      {
        userId: contract.parentId,
        template: 'sessions_paused_unpaid',
        payload: { contractId: contract.id, period },
      },
      {
        userId: contract.teacherId,
        template: 'sessions_paused_unpaid',
        payload: { contractId: contract.id, period },
      },
    ]);
    this.logger.warn(`contract ${contract.id} paused for non-payment (period ${period})`);
    return true;
  }

  /**
   * Put the timetable back once the contract is no longer paused.
   *
   * Only for a contract this sweep actually paused (the marker): a contract
   * with no upcoming lessons for any other reason — newly confirmed, near its
   * end — must not be told its lessons have "resumed".
   */
  private async resume(contract: Contract, now: Date): Promise<boolean> {
    let wasPaused: string | null;
    try {
      wasPaused = await this.redis.client.get(pausedKey(contract.id));
    } catch {
      return false; // the hourly generate sweep restores the lessons regardless
    }
    if (!wasPaused) return false;
    await this.scheduling.generate(contract.id, now, new Date(now.getTime() + 28 * 86_400_000));
    await this.redis.client.del(pausedKey(contract.id));
    await this.notifications.recordMany([
      { userId: contract.parentId, template: 'sessions_resumed', payload: { contractId: contract.id } },
      { userId: contract.teacherId, template: 'sessions_resumed', payload: { contractId: contract.id } },
    ]);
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
