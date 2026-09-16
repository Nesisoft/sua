import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  applyBps,
  splitCommission,
  type ContractParty,
  type DisputeResolution,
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
import { RedisService } from '../redis/redis.service';
import { SessionEventsService } from '../sessions/session-events.service';
import { orderHolds, pickCoveringHold } from './escrow-cover';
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
 * Consecutive failures before a session is quarantined out of the sweeps. The
 * sweeps run hourly, so this is ~5 hours of automatic retry before a human is
 * asked to look — long enough to ride out a transient gateway/DB blip, short
 * enough that a genuinely poisoned row stops burning attempts.
 */
const SETTLE_MAX_ATTEMPTS = 5;

/**
 * Session states that can still draw money out of escrow: in flight, delivered
 * and waiting on the settle sweep, or frozen by a dispute. Their funding must
 * survive a contract cancellation.
 *
 * Keep in lock-step with the sweeps in `settleDueSessions` and `settleDispute`.
 * A state that still settles but is missing here gets its funding refunded out
 * from under it, and the tutor is never paid for work they did.
 */
const UNSETTLED_EARNING_STATUSES: SessionStatus[] = [
  'teacher_arrived',
  'open',
  'closed',
  'logged',
  'verified',
  'disputed',
  'no_access',
];
/** Failure counters self-expire, so a fixed row heals without manual cleanup. */
const SETTLE_FAILURE_TTL_SECONDS = 7 * 86_400;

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
  ) {}

  private failureKey(sessionId: string): string {
    return `settle:fail:${sessionId}`;
  }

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
    const key = this.failureKey(session.id);
    const priorFailures = Number((await this.redis.client.get(key)) ?? 0);
    if (priorFailures >= SETTLE_MAX_ATTEMPTS) {
      return false; // quarantined — already alerted; needs an operator
    }
    try {
      await run();
      // Recovered after a transient failure: clear the counter so the row is
      // never quarantined for failures it has since outlived.
      if (priorFailures > 0) {
        await this.redis.client.del(key);
      }
      return true;
    } catch (err) {
      const attempts = await this.redis.client.incr(key);
      if (attempts === 1) {
        await this.redis.client.expire(key, SETTLE_FAILURE_TTL_SECONDS);
      }
      const detail = `kind=${kind} session=${session.id} attempt=${attempts}: ${
        err instanceof Error ? err.message : String(err)
      }`;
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
    const fee = await this.currentFeeRule('GHS');
    const windowMs = fee.disputeWindowHours * 3_600_000;
    const logged = await this.sessions.find({ where: { status: 'logged' } });
    let verified = 0;
    for (const s of logged) {
      const log = await this.logs.findOne({ where: { sessionId: s.id } });
      const since = (log?.submittedAt ?? s.updatedAt).getTime();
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
    const fee = await this.currentFeeRule('GHS');
    const windowMs = fee.escrowAutoreleaseHours * 3_600_000;
    let settled = 0;

    const verified = await this.sessions.find({ where: { status: 'verified' } });
    for (const s of verified) {
      if (!s.verifiedAt || now.getTime() - s.verifiedAt.getTime() < windowMs) continue;
      const ok = await this.guardRow('settle', s, () => this.settleSession(s));
      if (ok) settled++;
    }

    const noAccess = await this.sessions.find({ where: { status: 'no_access' } });
    for (const s of noAccess) {
      if (now.getTime() - s.updatedAt.getTime() < windowMs) continue;
      const ok = await this.guardRow('no_access', s, () => this.settleNoAccess(s));
      if (ok) settled++;
    }
    return settled;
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
      const hold = await this.escrow.findHoldForSession(session, m);
      if (!hold) {
        this.logger.warn(`no funded escrow for session ${session.id}; skipping settlement`);
        throw new BadRequestException('No funded escrow covers this session');
      }
      await this.ledger.post(
        `session:settle:${session.id}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -gross },
          { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: netMinor },
          { account: { type: 'platform_revenue' }, amountMinor: commissionMinor },
        ],
        { sessionId: session.id, description: 'Session settlement', currency: session.currency, manager: m },
      );
      await this.escrow.markReleased(hold.id, gross, m);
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
      payload: { sessionId: session.id, netMinor },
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
  ): Promise<void> {
    if (session.status !== 'disputed') {
      throw new BadRequestException(`Session ${session.id} is not disputed`);
    }
    const gross = session.amountMinor;
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });

    if (resolution === 'full_refund') {
      // Recorded inside the transaction so the obligation and the money that backs
      // it land together; the parent is told after it commits, because a
      // notification write must never roll back settled money.
      let owed: Payment | null = null;
      await this.dataSource.transaction(async (m) => {
        if (!(await this.lockIfStatus(m, session.id, 'disputed'))) return;
        const hold = await this.mustHold(session, m);
        await this.ledger.post(
          `dispute:refund:${disputeId}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -gross },
            { account: { type: 'refund_clearing' }, amountMinor: gross },
          ],
          { sessionId: session.id, description: 'Dispute full refund', currency: session.currency, manager: m },
        );
        await this.escrow.markRefunded(hold.id, gross, m);
        owed = await this.refunds.recordOwed(
          {
            parentId: contract.parentId,
            amountMinor: gross,
            currency: session.currency,
            reason: 'dispute_full_refund',
            sourceRef: `dispute:refund:${disputeId}`,
            contractId: contract.id,
          },
          m,
        );
        session.commissionMinor = 0;
        session.netToTeacherMinor = 0;
        session.settledAt = new Date();
        await this.events.transition(session, 'cancelled', { eventType: 'cancelled', manager: m });
      });
      await this.refunds.notifyOwed(owed);
      return;
    }

    if (resolution === 'partial_refund') {
      if (!(refundMinor > 0 && refundMinor < gross)) {
        throw new BadRequestException('Partial refund must be between 0 and the session amount');
      }
      const remainder = gross - refundMinor;
      const { commissionMinor, netMinor } = splitCommission(remainder, contract.commissionBps);
      let owed: Payment | null = null;
      await this.dataSource.transaction(async (m) => {
        if (!(await this.lockIfStatus(m, session.id, 'disputed'))) return;
        const hold = await this.mustHold(session, m);
        await this.ledger.post(
          `dispute:refund:${disputeId}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -gross },
            { account: { type: 'refund_clearing' }, amountMinor: refundMinor },
            { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: netMinor },
            { account: { type: 'platform_revenue' }, amountMinor: commissionMinor },
          ],
          { sessionId: session.id, description: 'Dispute partial refund', currency: session.currency, manager: m },
        );
        await this.escrow.markRefunded(hold.id, refundMinor, m);
        await this.escrow.markReleased(hold.id, remainder, m);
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
        await m.increment(TeacherProfile, { userId: session.teacherId }, 'completedSessions', 1);
        session.commissionMinor = commissionMinor;
        session.netToTeacherMinor = netMinor;
        session.verifiedAt = session.verifiedAt ?? new Date();
        session.settledAt = new Date();
        // ALLOWED has no disputed→settled, so pass through verified.
        await this.events.transition(session, 'verified', { eventType: 'verified', manager: m });
        await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
      });
      await this.refunds.notifyOwed(owed);
      return;
    }

    // teacher_favour | none → full settlement to the teacher (reuses settleSession).
    session.verifiedAt = session.verifiedAt ?? new Date();
    await this.events.transition(session, 'verified', { eventType: 'verified' });
    await this.settleSession(session);
  }

  private async mustHold(session: Session, m: EntityManager) {
    const hold = await this.escrow.findHoldForSession(session, m);
    if (!hold) {
      throw new BadRequestException('No funded escrow covers this session');
    }
    return hold;
  }

  /** No-access compensation: release the configured % of the session rate to the teacher. */
  async settleNoAccess(session: Session): Promise<void> {
    if (session.status !== 'no_access') {
      throw new BadRequestException(`Session ${session.id} is not in no_access`);
    }
    const fee = await this.currentFeeRule(session.currency);
    const comp = applyBps(session.amountMinor, fee.noAccessFeeBps);

    await this.dataSource.transaction(async (m) => {
      if (!(await this.lockIfStatus(m, session.id, 'no_access'))) {
        return; // settled by a concurrent run — idempotent no-op
      }
      const hold = await this.escrow.findHoldForSession(session, m);
      if (!hold) {
        throw new BadRequestException('No funded escrow covers this session');
      }
      if (comp > 0) {
        await this.ledger.post(
          `session:noaccess:${session.id}`,
          [
            { account: { type: 'escrow_holding' }, amountMinor: -comp },
            { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: comp },
          ],
          { sessionId: session.id, description: 'No-access compensation', currency: session.currency, manager: m },
        );
        await this.escrow.markReleased(hold.id, comp, m);
      }
      session.netToTeacherMinor = comp;
      session.settledAt = new Date();
      await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
    });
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
   */
  async settleContractCancellation(
    contract: Contract,
    opts: { cancelledBy: ContractParty; penaltyMinor: number; reason?: string },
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
      const owedByHold = await this.escrowOwedByHold(m, locked, holds);
      const availableOf = (h: EscrowHold): number =>
        Math.max(
          0,
          h.amountMinor - h.releasedMinor - h.refundedMinor - (owedByHold.get(h.id) ?? 0),
        );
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

      // 5. Cancel the contract.
      locked.status = 'cancelled';
      locked.cancelledBy = opts.cancelledBy;
      locked.cancelledAt = new Date();
      locked.cancelReason = opts.reason ?? `Cancelled by ${opts.cancelledBy}`;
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
  private async escrowOwedByHold(
    m: EntityManager,
    contract: Contract,
    holds: EscrowHold[],
  ): Promise<Map<string, number>> {
    const owed = new Map<string, number>();
    const pending = await m.find(Session, {
      where: { contractId: contract.id, status: In(UNSETTLED_EARNING_STATUSES) },
    });
    if (pending.length === 0) {
      return owed;
    }
    const fee = await this.currentFeeRule(contract.currency);
    for (const s of pending) {
      const hold = pickCoveringHold(holds, s.scheduledStart.toISOString().slice(0, 10));
      if (!hold) {
        continue;
      }
      const draw =
        s.status === 'no_access' ? applyBps(s.amountMinor, fee.noAccessFeeBps) : s.amountMinor;
      owed.set(hold.id, (owed.get(hold.id) ?? 0) + draw);
    }
    return owed;
  }

  private async currentFeeRule(currency: string): Promise<FeeRule> {
    const today = new Date().toISOString().slice(0, 10);
    const rules = await this.feeRules.find({ where: { currency } });
    const active = rules
      .filter((r) => !r.effectiveTo || r.effectiveTo >= today)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (!active) {
      throw new BadRequestException(`No fee rules configured for ${currency}`);
    }
    return active;
  }
}
