import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { applyBps, splitCommission, type DisputeResolution, type SessionStatus } from '@sua/shared';
import { Contract, FeeRule, Session, SessionLog, TeacherProfile } from '../database/entities';
import { SessionEventsService } from '../sessions/session-events.service';
import { EscrowService } from './escrow.service';
import { LedgerService } from './ledger.service';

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
  ) {}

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
      if (now.getTime() - since >= windowMs) {
        s.verifiedAt = now;
        await this.events.transition(s, 'verified', { eventType: 'verified' });
        verified++;
      }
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
      if (s.verifiedAt && now.getTime() - s.verifiedAt.getTime() >= windowMs) {
        await this.settleSession(s);
        settled++;
      }
    }

    const noAccess = await this.sessions.find({ where: { status: 'no_access' } });
    for (const s of noAccess) {
      if (now.getTime() - s.updatedAt.getTime() >= windowMs) {
        await this.settleNoAccess(s);
        settled++;
      }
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
        session.commissionMinor = 0;
        session.netToTeacherMinor = 0;
        session.settledAt = new Date();
        await this.events.transition(session, 'cancelled', { eventType: 'cancelled', manager: m });
      });
      return;
    }

    if (resolution === 'partial_refund') {
      if (!(refundMinor > 0 && refundMinor < gross)) {
        throw new BadRequestException('Partial refund must be between 0 and the session amount');
      }
      const remainder = gross - refundMinor;
      const { commissionMinor, netMinor } = splitCommission(remainder, contract.commissionBps);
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
        await m.increment(TeacherProfile, { userId: session.teacherId }, 'completedSessions', 1);
        session.commissionMinor = commissionMinor;
        session.netToTeacherMinor = netMinor;
        session.verifiedAt = session.verifiedAt ?? new Date();
        session.settledAt = new Date();
        // ALLOWED has no disputed→settled, so pass through verified.
        await this.events.transition(session, 'verified', { eventType: 'verified', manager: m });
        await this.events.transition(session, 'settled', { eventType: 'settled', manager: m });
      });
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
