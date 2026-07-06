import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { applyBps, splitCommission, type DisputeResolution } from '@sua/shared';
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
    @InjectRepository(TeacherProfile) private readonly teacherProfiles: Repository<TeacherProfile>,
    private readonly ledger: LedgerService,
    private readonly escrow: EscrowService,
    private readonly events: SessionEventsService,
  ) {}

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
    const hold = await this.escrow.findHoldForSession(session);
    if (!hold) {
      this.logger.warn(`no funded escrow for session ${session.id}; skipping settlement`);
      throw new BadRequestException('No funded escrow covers this session');
    }
    const gross = session.amountMinor;
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });
    const { commissionMinor, netMinor } = splitCommission(gross, contract.commissionBps);

    await this.ledger.post(
      `session:settle:${session.id}`,
      [
        { account: { type: 'escrow_holding' }, amountMinor: -gross },
        { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: netMinor },
        { account: { type: 'platform_revenue' }, amountMinor: commissionMinor },
      ],
      { sessionId: session.id, description: 'Session settlement', currency: session.currency },
    );
    await this.escrow.markReleased(hold.id, gross);
    await this.teacherProfiles.increment({ userId: session.teacherId }, 'completedSessions', 1);

    session.commissionMinor = commissionMinor;
    session.netToTeacherMinor = netMinor;
    session.settledAt = new Date();
    await this.events.transition(session, 'settled', { eventType: 'settled' });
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
    const hold = await this.escrow.findHoldForSession(session);
    if (!hold) {
      throw new BadRequestException('No funded escrow covers this session');
    }
    const gross = session.amountMinor;
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });

    if (resolution === 'full_refund') {
      await this.ledger.post(
        `dispute:refund:${disputeId}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -gross },
          { account: { type: 'refund_clearing' }, amountMinor: gross },
        ],
        { sessionId: session.id, description: 'Dispute full refund', currency: session.currency },
      );
      await this.escrow.markRefunded(hold.id, gross);
      session.commissionMinor = 0;
      session.netToTeacherMinor = 0;
      session.settledAt = new Date();
      await this.events.transition(session, 'cancelled', { eventType: 'cancelled' });
      return;
    }

    if (resolution === 'partial_refund') {
      if (!(refundMinor > 0 && refundMinor < gross)) {
        throw new BadRequestException('Partial refund must be between 0 and the session amount');
      }
      const remainder = gross - refundMinor;
      const { commissionMinor, netMinor } = splitCommission(remainder, contract.commissionBps);
      await this.ledger.post(
        `dispute:refund:${disputeId}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -gross },
          { account: { type: 'refund_clearing' }, amountMinor: refundMinor },
          { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: netMinor },
          { account: { type: 'platform_revenue' }, amountMinor: commissionMinor },
        ],
        {
          sessionId: session.id,
          description: 'Dispute partial refund',
          currency: session.currency,
        },
      );
      await this.escrow.markRefunded(hold.id, refundMinor);
      await this.escrow.markReleased(hold.id, remainder);
      await this.teacherProfiles.increment({ userId: session.teacherId }, 'completedSessions', 1);
      session.commissionMinor = commissionMinor;
      session.netToTeacherMinor = netMinor;
      session.verifiedAt = session.verifiedAt ?? new Date();
      session.settledAt = new Date();
      // ALLOWED has no disputed→settled, so pass through verified.
      await this.events.transition(session, 'verified', { eventType: 'verified' });
      await this.events.transition(session, 'settled', { eventType: 'settled' });
      return;
    }

    // teacher_favour | none → full settlement to the teacher (reuses settleSession).
    session.verifiedAt = session.verifiedAt ?? new Date();
    await this.events.transition(session, 'verified', { eventType: 'verified' });
    await this.settleSession(session);
  }

  /** No-access compensation: release the configured % of the session rate to the teacher. */
  async settleNoAccess(session: Session): Promise<void> {
    if (session.status !== 'no_access') {
      throw new BadRequestException(`Session ${session.id} is not in no_access`);
    }
    const hold = await this.escrow.findHoldForSession(session);
    if (!hold) {
      throw new BadRequestException('No funded escrow covers this session');
    }
    const fee = await this.currentFeeRule(session.currency);
    const comp = applyBps(session.amountMinor, fee.noAccessFeeBps);
    if (comp > 0) {
      await this.ledger.post(
        `session:noaccess:${session.id}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -comp },
          { account: { type: 'teacher_wallet', ownerId: session.teacherId }, amountMinor: comp },
        ],
        { sessionId: session.id, description: 'No-access compensation', currency: session.currency },
      );
      await this.escrow.markReleased(hold.id, comp);
    }
    session.netToTeacherMinor = comp;
    session.settledAt = new Date();
    await this.events.transition(session, 'settled', { eventType: 'settled' });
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
