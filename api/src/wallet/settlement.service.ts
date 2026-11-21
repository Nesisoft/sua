import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  activeFeeRule,
  applyBps,
  splitCommission,
  sumMinor,
  type ContractParty,
  type DisputeResolution,
  type RefundDto,
  type SessionStatus,
} from '@sua/shared';
import {
  Contract,
  EscrowHold,
  FeeRule,
  Payment,
  Session,
  SessionLog,
  TeacherProfile,
} from '../database/entities';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { RedisService } from '../redis/redis.service';
import { SessionEventsService } from '../sessions/session-events.service';
import { orderHolds, spareMinor } from './escrow-cover';
import {
  SETTLE_FAILURE_TTL_SECONDS,
  SETTLE_MAX_ATTEMPTS,
  settleFailureKey,
  settleReasonKey,
} from './settle-guard';
import { EscrowService } from './escrow.service';
import { RefundsService } from './refunds.service';
import { LedgerService, type LedgerLeg } from './ledger.service';

/** Outcome of a contract cancellation settlement. */
export interface ContractCancellationResult {
  refundedMinor: number;
  penaltyMinor: number;
  cancelledSessions: number;
}

/**
 * The two time windows that decide when a delivered lesson becomes
 * uncontestable and when its money reaches the tutor. Agreed per contract at
 * match confirmation — never re-read from `fee_rules` for a live contract.
 */
interface SettlementWindows {
  disputeWindowHours: number;
  escrowAutoreleaseHours: number;
}



@Injectable()
export class SettlementService {
  private readonly logger = new Logger('Settlement');

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionLog) private readonly logs: Repository<SessionLog>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
    private readonly ledger: LedgerService,
    private readonly escrow: EscrowService,
    private readonly events: SessionEventsService,
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly refunds: RefundsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Run one session's settlement in isolation.
   *
   * The sweeps below are shared by EVERY teacher on the platform, so an uncaught
   * throw from one row (most often an unfunded escrow month) would abort the
   * whole loop and silently stop all payouts — and the hourly job would re-hit
   * the same row forever. So: each row is isolated, failures are counted in
   * Redis (no schema for this, mirroring MonitoringService's alert de-dupe), and
   * a row that keeps failing is quarantined out of the sweep with a durable
   * `alert.*` line rather than burning attempts indefinitely.
   *
   * Returns true only if the row actually settled.
   */
  private async guardRow(
    kind: string,
    session: Session,
    run: () => Promise<void>,
  ): Promise<boolean> {
    const key = settleFailureKey(session.id);
    const priorFailures = Number((await this.redis.client.get(key)) ?? 0);
    if (priorFailures >= SETTLE_MAX_ATTEMPTS) {
      return false; // quarantined — already alerted; needs an operator
    }
    try {
      await run();
      // Recovered after a transient failure: clear the counter so the row is
      // never quarantined for failures it has since outlived.
      if (priorFailures > 0) {
        await this.redis.client.del(key, settleReasonKey(session.id));
      }
      return true;
    } catch (err) {
      const attempts = await this.redis.client.incr(key);
      if (attempts === 1) {
        await this.redis.client.expire(key, SETTLE_FAILURE_TTL_SECONDS);
      }
      const reason = err instanceof Error ? err.message : String(err);
      // Kept alongside the counter (same TTL) so the monitor can tell an operator
      // WHY a row is stuck, not merely that it is. A count alone sends them to the
      // logs, which is the failure mode this whole alert exists to remove.
      await this.redis.client.set(
        settleReasonKey(session.id),
        `${kind}: ${reason}`,
        'EX',
        SETTLE_FAILURE_TTL_SECONDS,
      );
      const detail = `kind=${kind} session=${session.id} attempt=${attempts}: ${reason}`;
      if (attempts >= SETTLE_MAX_ATTEMPTS) {
        this.logger.error(`alert.settlement_quarantined ${detail}`);
      } else {
        this.logger.warn(`alert.settlement_failed ${detail}`);
      }
      return false;
    }
  }

  /**
   * Lock the session row FOR UPDATE and re-read its status inside the current
   * transaction. Returns false if the session has already left `expected`
   * (a concurrent settlement won) — the caller then no-ops. This makes every
   * money-moving settlement atomic + idempotent under retry/concurrency.
   */
  private async lockIfStatus(
    m: EntityManager,
    sessionId: string,
    expected: SessionStatus,
  ): Promise<boolean> {
    const locked = await m.findOne(Session, {
      where: { id: sessionId },
      lock: { mode: 'pessimistic_write' },
    });
    return !!locked && locked.status === expected;
  }

  /** logged → verified once the dispute window has elapsed (from the log time). */
  async verifyDueSessions(now: Date = new Date()): Promise<number> {
    const logged = await this.sessions.find({ where: { status: 'logged' } });
    const windows = await this.windowsForSessions(logged);
    let verified = 0;
    for (const s of logged) {
      const log = await this.logs.findOne({ where: { sessionId: s.id } });
      const since = (log?.submittedAt ?? s.updatedAt).getTime();
      const windowMs = windows.get(s.id)!.disputeWindowHours * 3_600_000;
      if (now.getTime() - since < windowMs) continue;
      const ok = await this.guardRow('verify', s, async () => {
        s.verifiedAt = now;
        await this.events.transition(s, 'verified', { eventType: 'verified' });
      });
      if (ok) verified++;
    }
    return verified;
  }

  /** verified → settled (auto-release window), plus no_access compensation. */
  async settleDueSessions(now: Date = new Date()): Promise<number> {
    let settled = 0;

    const verified = await this.sessions.find({ where: { status: 'verified' } });
    const noAccess = await this.sessions.find({ where: { status: 'no_access' } });
    const windows = await this.windowsForSessions([...verified, ...noAccess]);

    for (const s of verified) {
      const windowMs = windows.get(s.id)!.escrowAutoreleaseHours * 3_600_000;
      if (!s.verifiedAt || now.getTime() - s.verifiedAt.getTime() < windowMs) continue;
      const ok = await this.guardRow('settle', s, () => this.settleSession(s));
      if (ok) settled++;
    }

    // Anchored on the FIRST `parent_not_available` event, not `updated_at`:
    // that column is an `@UpdateDateColumn`, so a session that leaves
    // `no_access` to be contested and comes back would restart the tutor's
    // wait on every round — a family could hold their payment off forever by
    // disputing and withdrawing. The event happened once and cannot move.
    // (Same reasoning as the `teacher_arrived` sweep.)
    const arrivedAt = await this.events.firstEventAt(
      noAccess.map((s) => s.id),
      'parent_not_available',
    );
    for (const s of noAccess) {
      const windowMs = windows.get(s.id)!.escrowAutoreleaseHours * 3_600_000;
      const since = (arrivedAt.get(s.id) ?? s.updatedAt).getTime();
      if (now.getTime() - since < windowMs) continue;
      const ok = await this.guardRow('no_access', s, () => this.settleNoAccess(s));
      if (ok) settled++;
    }
    return settled;
  }

  /**
   * The settlement windows that govern each of these sessions, keyed by session id.
   *
   * Read from the session's CONTRACT, not from `fee_rules` at sweep time. The
   * sweeps run over every teacher on the platform, so resolving one live rule
   * and applying it to all of them is what let a single fee-rule edit
   * retroactively shorten the dispute window on every contract at once — see
   * migration 0014.
   *
   * A contract confirmed before the snapshot existed (or not yet confirmed at
   * all) has NULL, and falls back to the rule in force today: that is exactly
   * the behaviour those rows have now, so the fix changes nothing for them
   * except that no future edit can move them once they are backfilled.
   *
   * Two bounded lookups, no N+1: one batched contract read, and at most one fee
   * rule per distinct currency actually needing a fallback.
   */
  private async windowsForSessions(
    sessions: readonly Session[],
  ): Promise<Map<string, SettlementWindows>> {
    const out = new Map<string, SettlementWindows>();
    if (sessions.length === 0) return out;

    const contractIds = [...new Set(sessions.map((s) => s.contractId))];
    const contracts = await this.contracts.find({ where: { id: In(contractIds) } });
    const byContract = new Map(contracts.map((c) => [c.id, c]));
    const fallbackByCurrency = new Map<string, FeeRule>();

    for (const s of sessions) {
      const contract = byContract.get(s.contractId);
      if (
        contract &&
        contract.disputeWindowHours !== null &&
        contract.escrowAutoreleaseHours !== null
      ) {
        out.set(s.id, {
          disputeWindowHours: contract.disputeWindowHours,
          escrowAutoreleaseHours: contract.escrowAutoreleaseHours,
        });
        continue;
      }
      const currency = contract?.currency ?? s.currency;
      let rule = fallbackByCurrency.get(currency);
      if (!rule) {
        rule = await this.currentFeeRule(currency);
        fallbackByCurrency.set(currency, rule);
      }
      out.set(s.id, {
        disputeWindowHours: rule.disputeWindowHours,
        escrowAutoreleaseHours: rule.escrowAutoreleaseHours,
      });
    }
    return out;
  }

  /** Release a verified session's funds: escrow → wallet (net) + platform revenue (commission). */
  async settleSession(session: Session): Promise<void> {
    if (session.status !== 'verified') {
      throw new BadRequestException(`Session ${session.id} is not verified`);
    }
    const gross = session.amountMinor;
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });
    const { commissionMinor, netMinor } = splitCommission(gross, contract.commissionBps);

    await this.dataSource.transaction(async (m) => {
      if (!(await this.lockIfStatus(m, session.id, 'verified'))) {
        return; // settled by a concurrent run — idempotent no-op
      }
      const draw = await this.escrow.allocateForSession(session, gross, m);
      await this.ledger.post(
        `session:settle:${session.id}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -gross },
          { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: netMinor },
          { account: { type: 'platform_revenue' }, amountMinor: commissionMinor },
        ],
        { sessionId: session.id, description: 'Session settlement', currency: session.currency, manager: m },
      );
      for (const part of draw) {
        await this.escrow.markReleased(part.holdId, part.minor, m);
      }
      await m.increment(TeacherProfile, { userId: session.teacherId }, 'completedSessions', 1);

      session.commissionMinor = commissionMinor;
      session.netToTeacherMinor = netMinor;
      session.settledAt = new Date();
      await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
    });

    // Outside the transaction: a notification must never be able to roll back a
    // settled payment, and a failure to notify must not un-pay the tutor.
    await this.notifications.record({
      userId: session.teacherId,
      template: 'session_earned',
      payload: { sessionId: session.id, netMinor, currency: session.currency },
    });
  }

  /**
   * Resolve a disputed session's money per an admin ruling. The session must be
   * in `disputed`; funds are still held in escrow (raising a dispute freezes
   * auto-settlement). Every ruling posts one balanced ledger transaction.
   *  - full_refund:        escrow → refund_clearing (gross); session → cancelled.
   *  - partial_refund(R):  escrow −G / refund_clearing +R / teacher_wallet +net(G−R) /
   *                        platform_revenue +commission(G−R); session → settled.
   *  - teacher_favour|none: normal settlement (escrow → wallet + revenue); session → settled.
   */
  async settleDispute(
    session: Session,
    resolution: DisputeResolution,
    disputeId: string,
    refundMinor = 0,
    /**
     * The status the session was in when the dispute was raised.
     *
     * Once it is `disputed` its original status is gone, and the ruling has to
     * know which it was: a contested "nobody was home" that the TUTOR wins owes
     * them the no-access share, not a full lesson. Defaults to the delivered
     * case, which is what every pre-existing caller means.
     */
    from: SessionStatus = 'verified',
  ): Promise<{ refundedMinor: number }> {
    if (session.status !== 'disputed') {
      throw new BadRequestException(`Session ${session.id} is not disputed`);
    }
    const gross = session.amountMinor;
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });

    if (resolution === 'full_refund') {
      // "Full refund" means the family pays nothing for this lesson: they get back
      // whatever escrow actually holds for it (decision 2026-11, 7B). In a month
      // paid in full that is the whole lesson. In a month paid SHORT it can be
      // less, or nothing — and the ruling must still go through. Demanding the
      // whole lesson used to make `allocateForSession` refuse, so the dispute
      // could not be settled at all. Other lessons' claims on the same holds are
      // left alone (`allocateHeldFor`), so this can never take money a lesson
      // already taught is waiting on.
      //
      // Recorded inside the transaction so the obligation and the money that backs
      // it land together; the parent is told after it commits, because a
      // notification write must never roll back settled money.
      let owed: Payment | null = null;
      let refunded = 0;
      await this.dataSource.transaction(async (m) => {
        if (!(await this.lockIfStatus(m, session.id, 'disputed'))) return;
        const draw = await this.escrow.allocateHeldFor(session, gross, m);
        const refund = sumMinor(draw.map((part) => part.minor));
        refunded = refund;
        if (refund > 0) {
          await this.ledger.post(
            `dispute:refund:${disputeId}`,
            [
              { account: { type: 'escrow_holding' }, amountMinor: -refund },
              { account: { type: 'refund_clearing' }, amountMinor: refund },
            ],
            { sessionId: session.id, description: 'Dispute full refund', currency: session.currency, manager: m },
          );
          for (const part of draw) {
            await this.escrow.markRefunded(part.holdId, part.minor, m);
          }
          owed = await this.refunds.recordOwed(
            {
              parentId: contract.parentId,
              amountMinor: refund,
              currency: session.currency,
              reason: 'dispute_full_refund',
              sourceRef: `dispute:refund:${disputeId}`,
              contractId: contract.id,
            },
            m,
          );
        }
        session.commissionMinor = 0;
        session.netToTeacherMinor = 0;
        session.settledAt = new Date();
        await this.events.transition(session, 'cancelled', { eventType: 'cancelled', manager: m });
      });
      await this.refunds.notifyOwed(owed);
      return { refundedMinor: refunded };
    }

    if (resolution === 'partial_refund') {
      // A contested "nobody was home" divides only the NO-ACCESS SHARE, not the
      // whole lesson.
      //
      // Without this, an admin typing a small refund on a contested wasted trip
      // hands the tutor `net(gross - R)` — most of a lesson they did not teach,
      // and far more than the uncontested claim would ever have paid them. That
      // makes a family's objection profitable for the tutor, which is the same
      // hole the `teacher_favour` branch below was written to close. The rest of
      // the lesson stays in escrow as the family's credit, exactly as it would
      // have uncontested; and no commission is taken, because `settleNoAccess`
      // takes none.
      const noAccess = from === 'no_access';
      const pool = noAccess
        ? applyBps(gross, await this.escrow.noAccessRateForSession(session))
        : gross;
      const maxRefund = noAccess ? pool : gross - 1;
      if (!(refundMinor > 0 && refundMinor <= maxRefund)) {
        throw new BadRequestException(
          noAccess
            ? `Partial refund on a no-access claim must be between 0 and the compensation share (${pool})`
            : 'Partial refund must be between 0 and the session amount',
        );
      }
      const remainder = pool - refundMinor;
      const { commissionMinor, netMinor } = noAccess
        ? { commissionMinor: 0, netMinor: remainder }
        : splitCommission(remainder, contract.commissionBps);
      let owed: Payment | null = null;
      await this.dataSource.transaction(async (m) => {
        if (!(await this.lockIfStatus(m, session.id, 'disputed'))) return;
        const draw = await this.escrow.allocateForSession(session, pool, m);
        await this.ledger.post(
          `dispute:refund:${disputeId}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -pool },
            { account: { type: 'refund_clearing' }, amountMinor: refundMinor },
            ...(netMinor > 0
              ? [{ account: { type: 'teacher_wallet' as const, ownerId: session.teacherId }, amountMinor: netMinor }]
              : []),
            ...(commissionMinor > 0
              ? [{ account: { type: 'platform_revenue' as const }, amountMinor: commissionMinor }]
              : []),
          ],
          { sessionId: session.id, description: 'Dispute partial refund', currency: session.currency, manager: m },
        );
        // One allocation covers the whole session; the refunded share comes off
        // the front of it and the released share off the rest, so together they
        // never exceed what each hold actually has.
        let toRefund = refundMinor;
        for (const part of draw) {
          const refundPart = Math.min(part.minor, toRefund);
          if (refundPart > 0) await this.escrow.markRefunded(part.holdId, refundPart, m);
          if (part.minor > refundPart) {
            await this.escrow.markReleased(part.holdId, part.minor - refundPart, m);
          }
          toRefund -= refundPart;
        }
        owed = await this.refunds.recordOwed(
          {
            parentId: contract.parentId,
            amountMinor: refundMinor,
            currency: session.currency,
            reason: 'dispute_partial_refund',
            sourceRef: `dispute:refund:${disputeId}`,
            contractId: contract.id,
          },
          m,
        );
        // A wasted trip is not a completed lesson — `settleNoAccess` does not
        // count one either, and the tutor's public `completedSessions` must not
        // be inflated by a trip the family successfully contested.
        if (!noAccess) {
          await m.increment(TeacherProfile, { userId: session.teacherId }, 'completedSessions', 1);
        }
        session.commissionMinor = commissionMinor;
        session.netToTeacherMinor = netMinor;
        session.settledAt = new Date();
        // ALLOWED has no disputed→settled, so pass through the status the
        // session actually came from. A contested wasted trip goes back through
        // `no_access` — marking it `verified` would record a lesson that never
        // happened, and `verifiedAt` is what the settle sweep reads.
        if (noAccess) {
          await this.events.transition(session, 'no_access', {
            eventType: 'parent_not_available',
            payload: { disputeId, restoredAfterDispute: true },
            manager: m,
          });
        } else {
          session.verifiedAt = session.verifiedAt ?? new Date();
          await this.events.transition(session, 'verified', { eventType: 'verified', manager: m });
        }
        await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
      });
      await this.refunds.notifyOwed(owed);
      return { refundedMinor: refundMinor };
    }

    // teacher_favour | none → the tutor is paid what the session was always worth.
    //
    // For a contested no-access claim that is the NO-ACCESS SHARE, not the whole
    // lesson: the ruling says the tutor's account of it stands, not that the
    // lesson happened. Sending it to `verified` and settling in full would pay
    // them more for a contested wasted trip than for an uncontested one, which
    // would make a family's objection profitable for the tutor.
    if (from === 'no_access') {
      // `parent_not_available` is the enum's no-access event — `session_event_type`
      // is a fixed Postgres ENUM, so this reuses it rather than inventing one.
      await this.events.transition(session, 'no_access', {
        eventType: 'parent_not_available',
        payload: { disputeId, restoredAfterDispute: true },
      });
      await this.settleNoAccess(session);
      return { refundedMinor: 0 };
    }
    session.verifiedAt = session.verifiedAt ?? new Date();
    await this.events.transition(session, 'verified', { eventType: 'verified' });
    await this.settleSession(session);
    return { refundedMinor: 0 };
  }

  /** No-access compensation: release the configured % of the session rate to the teacher. */
  async settleNoAccess(session: Session): Promise<void> {
    if (session.status !== 'no_access') {
      throw new BadRequestException(`Session ${session.id} is not in no_access`);
    }
    // Through EscrowService so the PAYOUT and the RESERVE (`pendingDraws`)
    // can never disagree about what this trip is worth — they are the same
    // question and one of them getting it wrong either strands the money or
    // quarantines the session. Snapshot first, live rule as a fallback (0017).
    const comp = applyBps(session.amountMinor, await this.escrow.noAccessRateForSession(session));

    await this.dataSource.transaction(async (m) => {
      if (!(await this.lockIfStatus(m, session.id, 'no_access'))) {
        return; // settled by a concurrent run — idempotent no-op
      }
      // A zero-rate compensation still has to be backed: an unfunded month is
      // reported rather than quietly settling the session for nothing.
      if (comp === 0 && !(await this.escrow.findHoldForSession(session, m))) {
        throw new BadRequestException('No funded escrow covers this session');
      }
      if (comp > 0) {
        const draw = await this.escrow.allocateForSession(session, comp, m);
        await this.ledger.post(
          `session:noaccess:${session.id}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -comp },
            { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: comp },
          ],
          { sessionId: session.id, description: 'No-access compensation', currency: session.currency, manager: m },
        );
        for (const part of draw) {
          await this.escrow.markReleased(part.holdId, part.minor, m);
        }
      }
      session.netToTeacherMinor = comp;
      // Explicit, not left to the column default: the goodwill-refund cap reads
      // `netToTeacherMinor + commissionMinor` to work out what this lesson took
      // from the family, and a stale value there would let Sua over-refund.
      // No commission is taken on a wasted trip.
      session.commissionMinor = 0;
      session.settledAt = new Date();
      await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
    });
  }

  /**
   * Pay a family back out of Sua's own revenue, after the money has already
   * settled.
   *
   * THE PROBLEM THIS SOLVES. A dispute can only be raised before a session
   * settles (`DISPUTABLE_STATUSES` + the auto-release window), because after
   * that the money is in the tutor's wallet and may already have been
   * withdrawn. So a family who comes to us a day late — most sharply on a
   * "nobody was home" claim, which runs entirely on the tutor's word — had no
   * route at all, and the only thing an operator could do was nothing.
   *
   * NO CLAW-BACK, deliberately (decision 2026-09). Debiting a tutor's wallet
   * for money they have already been paid can drive it negative, and
   * `settled` is a terminal invariant the whole money engine leans on. So Sua
   * absorbs it instead: `platform_revenue` pays, exactly as it does for a
   * no-match booking-fee refund, and the obligation joins the ordinary refunds
   * worklist where ops sends it by MoMo like any other.
   *
   * The cap is what this lesson actually took from the family and did not
   * return — `netToTeacherMinor + commissionMinor`. For a delivered lesson that
   * is the whole thing; for a wasted trip it is only the compensation share,
   * because the rest never left escrow and comes back to them as credit.
   * Refunding the full lesson there would pay them twice.
   */
  async goodwillRefund(
    adminId: string,
    sessionId: string,
    amountMinor: number,
    reason: string,
  ): Promise<RefundDto> {
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Session not found');
    if (session.status !== 'settled') {
      throw new BadRequestException(
        `Only a settled session needs a goodwill refund — this one is '${session.status}'. ` +
          'Rule on the dispute instead.',
      );
    }
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });
    const cap = (session.netToTeacherMinor ?? 0) + (session.commissionMinor ?? 0);
    if (cap === 0) {
      throw new BadRequestException('This session took nothing from the family — there is nothing to refund');
    }
    if (!(amountMinor > 0 && amountMinor <= cap)) {
      throw new BadRequestException(
        `A goodwill refund must be between 0 and what this lesson took from the family (${cap})`,
      );
    }
    const ref = `goodwill:${session.id}`;
    // Explicit 409 rather than leaning on the ledger's reference idempotency:
    // that would silently return the FIRST posting and ignore a different
    // amount, so an operator correcting a typo would be told it worked.
    if (await this.refunds.findBySourceRef(ref)) {
      throw new ConflictException('A goodwill refund has already been recorded for this lesson');
    }

    let owed: Payment | null = null;
    await this.dataSource.transaction(async (m) => {
      await this.ledger.post(
        ref,
        [
          { account: { type: 'platform_revenue' }, amountMinor: -amountMinor },
          { account: { type: 'refund_clearing' }, amountMinor },
        ],
        {
          sessionId: session.id,
          description: 'Goodwill refund',
          currency: session.currency,
          manager: m,
        },
      );
      owed = await this.refunds.recordOwed(
        {
          parentId: contract.parentId,
          amountMinor,
          currency: session.currency,
          reason: 'goodwill',
          sourceRef: ref,
          contractId: contract.id,
        },
        m,
      );
    });
    // After the money has committed — a notification write must never be able
    // to roll it back.
    await this.refunds.notifyOwed(owed);
    await this.audit.record({
      actorId: adminId,
      action: 'session.goodwill_refund',
      entityType: 'sessions',
      entityId: session.id,
      changes: { amountMinor, capMinor: cap, reason },
    });
    if (!owed) throw new BadRequestException('Could not record the refund obligation');
    return this.refunds.asDto(owed);
  }

  /**
   * Settle a contract cancellation (Phase D). Cancels the contract's future
   * `scheduled`/`reminded` sessions and returns every pesewa of escrow that is
   * not still owed for delivered work — delivered sessions are untouched and
   * keep settling via the status-based sweeps. A parent-after-trial cancellation carries a penalty
   * (already computed by the caller); it is paid to the teacher (net) with the
   * platform commission, capped at the refundable base. One balanced ledger
   * transaction, idempotent on the `contract:cancel:<id>` reference; a no-op if
   * the contract is already terminal.
   *
   * `endAs: 'completed'` is a rolling arrangement reaching the end date someone
   * chose for it ("stop after this month"): the same money rule — everything not
   * owed for delivered work goes back to the family — but it is recorded as
   * finished, not cancelled, and names no canceller.
   */
  async settleContractCancellation(
    contract: Contract,
    opts: {
      cancelledBy: ContractParty | null;
      penaltyMinor: number;
      reason?: string;
      endAs?: 'cancelled' | 'completed';
    },
  ): Promise<ContractCancellationResult> {
    // Captured inside the transaction, notified after it commits — a notification
    // write must never be able to roll back money that has already moved.
    let owed: Payment | null = null;
    const result = await this.dataSource.transaction(async (m) => {
      const locked = await m.findOne(Contract, {
        where: { id: contract.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) throw new NotFoundException('Contract not found');
      if (locked.status === 'cancelled' || locked.status === 'completed') {
        return { refundedMinor: 0, penaltyMinor: 0, cancelledSessions: 0 }; // idempotent
      }

      // 1. Cancel future (not-yet-delivered) sessions; sum their gross.
      const future = await m.find(Session, {
        where: { contractId: locked.id, status: In(['scheduled', 'reminded'] as SessionStatus[]) },
      });
      for (const s of future) {
        await this.events.transition(s, 'cancelled', {
          eventType: 'cancelled',
          manager: m,
          payload: opts.reason ? { reason: opts.reason } : undefined,
        });
      }

      // 2. Refundable escrow = everything still held that is NOT still owed to
      //    the tutor.
      //
      //    This deliberately does NOT key off the sessions cancelled in step 1.
      //    It used to (`min(futureGross, totalRemaining)`), and the safeguarding
      //    freeze cancels a contract's future sessions BEFORE the contract is
      //    ended — so by the time a removed tutor's contracts were settled there
      //    was nothing left to cancel, the refund computed to zero, and the
      //    family's entire prepayment stayed in escrow_holding with nobody's
      //    name on it. What is refundable is a fact about the MONEY: what is
      //    held, minus what delivered-but-unsettled work will still draw down.
      //    Before any of that: surplus left in a finished period is stretched
      //    over delivered work the family never funded, so the tutor can still
      //    be paid for it. Nothing further will ever fund this contract, so this
      //    is the last chance for the monthly carry-forward to happen — and
      //    without it that money is refunded to the family while the lesson it
      //    owes for can never settle. Under the hold lock, so a concurrent sweep
      //    cannot draw against a period this is moving.
      await this.escrow.coverDeliveredWork(locked.id, m);

      const holds = orderHolds(
        await m.getRepository(EscrowHold).find({
          where: { contractId: locked.id },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      //    Reserved PER HOLD, not as one contract-wide total. Holds are
      //    period-scoped, so a single number cannot protect the particular hold
      //    that backs a given session: the allocation below could satisfy the
      //    refund out of exactly the hold a delivered session still needs, and
      //    that session would then never settle.
      const owedByHold = await this.escrow.reservedByHold(locked.id, holds, m);
      const availableOf = (h: EscrowHold): number => spareMinor(h, owedByHold);
      const refundBase = holds.reduce((sum, h) => sum + availableOf(h), 0);

      // 3. Penalty (capped) → teacher (net) + platform (commission); rest refunded.
      const penaltyEff = Math.min(Math.max(0, opts.penaltyMinor), refundBase);
      const { commissionMinor, netMinor } = splitCommission(penaltyEff, locked.commissionBps);
      const refundToParent = refundBase - penaltyEff;

      if (refundBase > 0) {
        const legs: LedgerLeg[] = [{ account: { type: 'escrow_holding' }, amountMinor: -refundBase }];
        if (netMinor > 0) {
          legs.push({ account: { type: 'teacher_wallet', ownerId: locked.teacherId }, amountMinor: netMinor });
        }
        if (commissionMinor > 0) {
          legs.push({ account: { type: 'platform_revenue' }, amountMinor: commissionMinor });
        }
        if (refundToParent > 0) {
          legs.push({ account: { type: 'refund_clearing' }, amountMinor: refundToParent });
        }
        await this.ledger.post(`contract:cancel:${locked.id}`, legs, {
          description: 'Contract cancellation',
          currency: locked.currency,
          manager: m,
        });
        if (refundToParent > 0) {
          owed = await this.refunds.recordOwed(
            {
              parentId: locked.parentId,
              amountMinor: refundToParent,
              currency: locked.currency,
              reason: 'contract_cancelled',
              sourceRef: `contract:cancel:${locked.id}`,
              contractId: locked.id,
            },
            m,
          );
        }

        // 4. Allocate the release (penalty) + refund across holds greedily.
        let release = penaltyEff;
        let refund = refundToParent;
        for (const h of holds) {
          let avail = availableOf(h);
          if (avail <= 0) continue;
          const rel = Math.min(release, avail);
          if (rel > 0) {
            await this.escrow.markReleased(h.id, rel, m);
            release -= rel;
            avail -= rel;
          }
          const ref = Math.min(refund, avail);
          if (ref > 0) {
            await this.escrow.markRefunded(h.id, ref, m);
            refund -= ref;
          }
          if (release <= 0 && refund <= 0) break;
        }
      }

      // 5. End the contract.
      if (opts.endAs === 'completed') {
        locked.status = 'completed';
      } else {
        locked.status = 'cancelled';
        locked.cancelledBy = opts.cancelledBy;
        locked.cancelledAt = new Date();
        locked.cancelReason = opts.reason ?? `Cancelled by ${opts.cancelledBy ?? 'Sua'}`;
      }
      await m.save(Contract, locked);

      return { refundedMinor: refundToParent, penaltyMinor: penaltyEff, cancelledSessions: future.length };
    });
    await this.refunds.notifyOwed(owed);
    return result;
  }

  /**
   * How much of EACH hold the tutor may still legitimately draw for work already
   * done or in progress. Everything else in the contract's holds is the family's.
   *
   * Keyed by hold, because holds are period-scoped: February's hold cannot pay a
   * March lesson, so one contract-wide total would let the refund drain the very
   * hold a delivered session still needs and leave it unsettleable.
   *
   * The lookup is `pickCoveringHold` — the same question settlement asks when it
   * actually pays (`EscrowService.findHoldForSession`) and the same one the
   * billing lifecycle asks in `unfundedDelivered`. A session no hold covers
   * therefore reserves NOTHING: no escrow can pay it, so holding money back for
   * it would strand that money with nobody able to claim it — neither the tutor,
   * who cannot be paid from a hold that does not cover the day, nor the family,
   * who would not get it refunded.
   *
   * A `no_access` session only ever releases its compensation share, so
   * reserving its full amount would strand the remainder on a contract that is
   * ending — the same class of bug this whole calculation exists to avoid.
   */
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
