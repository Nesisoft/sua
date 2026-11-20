import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { applyBps, DISPUTABLE_STATUSES, splitCommission } from '@sua/shared';
import type {
  ContractParty,
  DisputeDetailDto,
  DisputeDto,
  DisputeSettlementPreviewDto,
  DisputeStatus,
  SessionStatus,
} from '@sua/shared';
import { MessagingService } from '../comms/messaging.service';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import {
  Contract,
  Dispute,
  DisputeEvidence,
  Session,
  SessionEvent,
  SessionLog,
} from '../database/entities';
import { SessionEventsService } from '../sessions/session-events.service';
import { EscrowService } from '../wallet/escrow.service';
import { SettlementService } from '../wallet/settlement.service';
import { AddEvidenceDto } from './dto/add-evidence.dto';
import { OpenDisputeDto } from './dto/open-dispute.dto';
import { ResolveDisputeDto } from './dto/resolve-dispute.dto';
import { toDisputeDetailDto, toDisputeDto } from './trust-view';

/** Statuses in which a dispute is still open/active. */
const ACTIVE_STATUSES = ['open', 'evidence_gathering', 'under_review'] as const;

@Injectable()
export class DisputesService {
  constructor(
    @InjectRepository(Dispute) private readonly disputes: Repository<Dispute>,
    @InjectRepository(DisputeEvidence) private readonly evidence: Repository<DisputeEvidence>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionEvent) private readonly sessionEvents: Repository<SessionEvent>,
    @InjectRepository(SessionLog) private readonly sessionLogs: Repository<SessionLog>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly events: SessionEventsService,
    private readonly settlement: SettlementService,
    private readonly escrow: EscrowService,
    private readonly notifications: NotificationsService,
    private readonly messaging: MessagingService,
    private readonly audit: AuditService,
  ) {}

  /** A party raises a dispute on a logged/verified session; freezes settlement. */
  async open(userId: string, sessionId: string, dto: OpenDisputeDto): Promise<DisputeDetailDto> {
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    const contract = await this.contracts.findOneByOrFail({ id: session.contractId });
    const raisedRole = this.partyOf(contract, userId);
    // `no_access` is here deliberately: "nobody was home" is the only money
    // outcome on the platform decided entirely by one party's word, and until now
    // it could not be questioned by the family or even by Sua. The window is the
    // contract's auto-release window — while the session is still `no_access` and
    // the sweep has not paid the compensation out.
    if (!(DISPUTABLE_STATUSES as readonly string[]).includes(session.status)) {
      throw new BadRequestException(
        `A dispute can only be raised on a logged, verified or no-access session (status '${session.status}')`,
      );
    }
    const existing = await this.disputes.findOne({
      where: { sessionId, status: In([...ACTIVE_STATUSES]) },
    });
    if (existing) {
      throw new BadRequestException('An open dispute already exists for this session');
    }

    const dispute = await this.disputes.save(
      this.disputes.create({
        contractId: contract.id,
        sessionId,
        raisedBy: userId,
        raisedRole,
        reason: dto.reason,
        status: 'open',
        resolution: 'none',
        refundMinor: 0,
      }),
    );
    // Captured BEFORE the transition, which mutates `session.status` in place.
    // Load-bearing, not bookkeeping: once the session is `disputed` its original
    // status is gone, and the ruling has to know whether this was a no-access
    // claim (which settles at the no-access share) or a delivered lesson (which
    // settles in full).
    const statusAtDispute = session.status;
    await this.events.transition(session, 'disputed', {
      eventType: 'dispute_opened',
      actorId: userId,
      payload: { disputeId: dispute.id, reason: dto.reason, from: statusAtDispute },
    });
    await this.snapshotEvidence(dispute.id, session, dto.reason, raisedRole, statusAtDispute);

    const counterparty = raisedRole === 'parent' ? contract.teacherId : contract.parentId;
    await this.notifications.record({
      userId: counterparty,
      template: 'dispute_opened',
      payload: { disputeId: dispute.id, sessionId },
    });
    await this.audit.record({
      actorId: userId,
      action: 'dispute.opened',
      entityType: 'disputes',
      entityId: dispute.id,
      changes: { sessionId, raisedRole },
    });
    return this.detail(dispute.id);
  }

  async addEvidence(
    userId: string,
    disputeId: string,
    dto: AddEvidenceDto,
  ): Promise<DisputeDetailDto> {
    const dispute = await this.mustDispute(disputeId);
    const contract = await this.contracts.findOneByOrFail({ id: dispute.contractId });
    if (![contract.parentId, contract.teacherId].includes(userId)) {
      throw new ForbiddenException('Not a party to this dispute');
    }
    if (!(ACTIVE_STATUSES as readonly string[]).includes(dispute.status)) {
      throw new BadRequestException('This dispute is already closed');
    }
    await this.evidence.save(
      this.evidence.create({
        disputeId,
        evidenceType: 'statement',
        refId: null,
        snapshot: { statement: dto.statement, by: userId },
      }),
    );
    if (dispute.status === 'open') {
      dispute.status = 'evidence_gathering';
      await this.disputes.save(dispute);
    }
    return this.detail(disputeId);
  }

  /** The raiser withdraws; a session-scoped dispute returns to verified to settle normally. */
  async withdraw(userId: string, disputeId: string): Promise<DisputeDetailDto> {
    const dispute = await this.mustDispute(disputeId);
    if (dispute.raisedBy !== userId) {
      throw new ForbiddenException('Only the party who raised the dispute can withdraw it');
    }
    if (!(ACTIVE_STATUSES as readonly string[]).includes(dispute.status)) {
      throw new BadRequestException('This dispute is already closed');
    }
    dispute.status = 'withdrawn';
    dispute.resolvedAt = new Date();
    await this.disputes.save(dispute);
    await this.releaseSession(dispute, userId);
    await this.audit.record({
      actorId: userId,
      action: 'dispute.withdrawn',
      entityType: 'disputes',
      entityId: dispute.id,
    });
    const contract = await this.contracts.findOneByOrFail({ id: dispute.contractId });
    const counterparty = dispute.raisedRole === 'parent' ? contract.teacherId : contract.parentId;
    await this.notifications.record({
      userId: counterparty,
      template: 'dispute_withdrawn',
      payload: { disputeId: dispute.id },
    });
    return this.detail(disputeId);
  }

  /** Admin ruling: applies the resolution to the ledger + closes the dispute. */
  /**
   * What the session was before the dispute froze it.
   *
   * Read back off the `dispute_opened` event rather than stored on the dispute
   * row, because the event is written in the same transition that changed the
   * status — there is no window in which the two could disagree. Falls back to
   * the delivered case, which is what every dispute raised before no-access
   * became contestable was.
   */
  private async disputedFrom(disputeId: string, sessionId: string): Promise<SessionStatus> {
    // Matched on the disputeId in the payload, not on "the most recent
    // dispute_opened": a session can be disputed, withdrawn and disputed again,
    // and reading the wrong one would settle a delivered lesson at the
    // no-access share or vice versa.
    const opened = await this.sessionEvents
      .createQueryBuilder('e')
      .where('e.session_id = :sessionId', { sessionId })
      .andWhere("e.event_type = 'dispute_opened'")
      .andWhere("e.payload ->> 'disputeId' = :disputeId", { disputeId })
      .getOne();
    const from = (opened?.payload as { from?: string } | null)?.from;
    return from === 'no_access' ? 'no_access' : 'verified';
  }

  async resolve(
    adminId: string,
    disputeId: string,
    dto: ResolveDisputeDto,
  ): Promise<DisputeDetailDto> {
    const dispute = await this.mustDispute(disputeId);
    if (!(ACTIVE_STATUSES as readonly string[]).includes(dispute.status)) {
      throw new BadRequestException('This dispute is already closed');
    }
    if (dto.resolution === 'partial_refund' && !(dto.refundMinor && dto.refundMinor > 0)) {
      throw new BadRequestException('partial_refund requires a positive refundMinor');
    }

    let refundApplied = 0;
    if (dispute.sessionId) {
      const session = await this.sessions.findOne({ where: { id: dispute.sessionId } });
      if (!session) {
        throw new NotFoundException('Session not found');
      }
      if (session.status !== 'disputed') {
        throw new BadRequestException('Session is not in dispute');
      }
      // What actually went back to the family, as settled — not the lesson's
      // value: a full refund in a month paid short returns only what escrow held
      // for it (decision 2026-11, 7B), and the record and the family's message
      // must say the amount that really moved.
      const { refundedMinor } = await this.settlement.settleDispute(
        session,
        dto.resolution,
        dispute.id,
        dto.refundMinor ?? 0,
        await this.disputedFrom(dispute.id, session.id),
      );
      refundApplied = refundedMinor;
    } else {
      // Contract-level dispute: no automatic ledger effect (ops-handled).
      refundApplied = dto.refundMinor ?? 0;
    }

    dispute.resolution = dto.resolution;
    dispute.refundMinor = refundApplied;
    dispute.status = 'resolved';
    dispute.resolvedBy = adminId;
    dispute.rulingNote = dto.rulingNote ?? null;
    dispute.resolvedAt = new Date();
    await this.disputes.save(dispute);

    const contract = await this.contracts.findOneByOrFail({ id: dispute.contractId });
    await this.notifications.recordMany([
      {
        userId: contract.parentId,
        template: 'dispute_resolved',
        payload: { disputeId: dispute.id, resolution: dto.resolution, refundMinor: refundApplied },
      },
      {
        userId: contract.teacherId,
        template: 'dispute_resolved',
        payload: { disputeId: dispute.id, resolution: dto.resolution },
      },
    ]);
    await this.audit.record({
      actorId: adminId,
      action: 'dispute.resolved',
      entityType: 'disputes',
      entityId: dispute.id,
      changes: { resolution: dto.resolution, refundMinor: refundApplied },
    });
    return this.detail(disputeId);
  }

  // --- reads ---

  listQueue(status?: DisputeStatus): Promise<DisputeDto[]> {
    const where = status ? { status } : {};
    return this.disputes
      .find({ where, order: { createdAt: 'DESC' } })
      .then((rows) => rows.map(toDisputeDto));
  }

  async listForUser(userId: string): Promise<DisputeDto[]> {
    const contracts = await this.contracts.find({
      where: [{ parentId: userId }, { teacherId: userId }],
    });
    if (contracts.length === 0) {
      return [];
    }
    const rows = await this.disputes.find({
      where: { contractId: In(contracts.map((c) => c.id)) },
      order: { createdAt: 'DESC' },
    });
    return rows.map(toDisputeDto);
  }

  /** Detail visible to a party of the dispute or an admin. */
  async detailFor(
    userId: string,
    role: string,
    disputeId: string,
  ): Promise<DisputeDetailDto> {
    const dispute = await this.mustDispute(disputeId);
    if (role !== 'admin' && role !== 'super_admin') {
      const contract = await this.contracts.findOneByOrFail({ id: dispute.contractId });
      if (![contract.parentId, contract.teacherId].includes(userId)) {
        throw new ForbiddenException('Not a party to this dispute');
      }
    }
    return this.detail(disputeId);
  }

  async detail(disputeId: string): Promise<DisputeDetailDto> {
    const d = await this.mustDispute(disputeId);
    const evidence = await this.evidence.find({
      where: { disputeId },
      order: { createdAt: 'ASC' },
    });
    return toDisputeDetailDto(d, evidence, await this.settlementPreview(d));
  }

  /**
   * What a ruling on this dispute would move, stated by the side that will
   * actually move it.
   *
   * The admin dialog needs this because the answer is not "the session amount":
   * a contested "nobody was home" divides only the no-access compensation
   * share, and an operator typing a refund against the full lesson would hand
   * the tutor most of a lesson they did not teach. Computing it in the console
   * would put a second copy of that policy somewhere no ledger test can reach
   * it — the same drift shape as every other hand-maintained copy in this repo.
   *
   * null once the dispute is closed (nothing left to rule on) or when it has no
   * session (a contract-level dispute has no automatic ledger effect).
   */
  private async settlementPreview(d: Dispute): Promise<DisputeSettlementPreviewDto | null> {
    if (!d.sessionId || !(ACTIVE_STATUSES as readonly string[]).includes(d.status)) return null;
    const session = await this.sessions.findOne({ where: { id: d.sessionId } });
    if (!session) return null;
    const contract = await this.contracts.findOneByOrFail({ id: d.contractId });
    const statusAtDispute = await this.disputedFrom(d.id, session.id);
    const gross = session.amountMinor;
    // Asked of the same escrow calculation the ruling itself draws through, so
    // the dialog cannot promise a different refund from the one that happens.
    const fullRefundMinor = await this.escrow.heldFor(session, gross);

    if (statusAtDispute === 'no_access') {
      // Only the compensation share ever leaves escrow for a wasted trip, and
      // no commission is taken on it — `settleNoAccess` takes none either.
      const pool = applyBps(gross, await this.escrow.noAccessRate(contract));
      return {
        currency: session.currency,
        sessionAmountMinor: gross,
        statusAtDispute,
        poolMinor: pool,
        maxRefundMinor: pool,
        commissionBps: 0,
        teacherFavourMinor: pool,
        fullRefundMinor,
      };
    }
    return {
      currency: session.currency,
      sessionAmountMinor: gross,
      statusAtDispute,
      poolMinor: gross,
      // Refunding the whole lesson IS `full_refund`, so a partial stops short.
      maxRefundMinor: Math.max(0, gross - 1),
      commissionBps: contract.commissionBps,
      teacherFavourMinor: splitCommission(gross, contract.commissionBps).netMinor,
      fullRefundMinor,
    };
  }

  // --- internals ---

  private partyOf(contract: Contract, userId: string): ContractParty {
    if (userId === contract.parentId) return 'parent';
    if (userId === contract.teacherId) return 'teacher';
    throw new ForbiddenException('Not a party to this contract');
  }

  private async mustDispute(id: string): Promise<Dispute> {
    const dispute = await this.disputes.findOne({ where: { id } });
    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }
    return dispute;
  }

  private async releaseSession(dispute: Dispute, actorId: string): Promise<void> {
    if (!dispute.sessionId) return;
    const session = await this.sessions.findOne({ where: { id: dispute.sessionId } });
    if (!session || session.status !== 'disputed') return;

    // A contested no-access claim goes back to `no_access`, NOT `verified`.
    // Dropping the objection cannot turn a wasted trip into a full lesson —
    // otherwise backing down would pay the tutor the whole fee, more than the
    // family never objecting at all. Everything else lands on `verified`, the
    // existing behaviour: the dispute window has been spent on the argument.
    if ((await this.disputedFrom(dispute.id, session.id)) === 'no_access') {
      // `parent_not_available` is the enum's only no-access event and
      // `session_event_type` is a fixed Postgres ENUM, so this reuses it. The
      // settle sweep anchors on the FIRST one, so restoring here does not
      // restart the tutor's wait.
      await this.events.transition(session, 'no_access', {
        eventType: 'parent_not_available',
        actorId,
        payload: { disputeId: dispute.id, restoredAfterDispute: true },
      });
      return;
    }
    session.verifiedAt = session.verifiedAt ?? new Date();
    await this.events.transition(session, 'verified', { eventType: 'verified', actorId });
  }

  /** Auto-pull an immutable evidence snapshot at dispute creation. */
  private async snapshotEvidence(
    disputeId: string,
    session: Session,
    statement: string,
    by: ContractParty,
    /**
     * The session's status before `open` froze it. Passed in rather than read
     * off `session`, whose status the transition has already overwritten with
     * `disputed` by the time this runs — so this field, which exists precisely
     * to tell the ruling admin what they are looking at, used to say nothing.
     */
    statusAtDispute: SessionStatus,
  ): Promise<void> {
    const rows: DisputeEvidence[] = [];

    const log = await this.sessionLogs.findOne({ where: { sessionId: session.id } });
    if (log) {
      rows.push(
        this.evidence.create({
          disputeId,
          evidenceType: 'session_log',
          refId: session.id,
          snapshot: {
            topicsCovered: log.topicsCovered,
            engagement: log.engagement,
            homework: log.homework,
            parentNotes: log.parentNotes,
            submittedAt: log.submittedAt.toISOString(),
          },
        }),
      );
    }

    const events = await this.sessionEvents.find({
      where: { sessionId: session.id },
      order: { createdAt: 'ASC' },
    });
    rows.push(
      this.evidence.create({
        disputeId,
        evidenceType: 'checkin',
        refId: session.id,
        snapshot: {
          statusAtDispute,
          openedAt: session.openedAt ? session.openedAt.toISOString() : null,
          closedAt: session.closedAt ? session.closedAt.toISOString() : null,
          openLat: session.openLat,
          openLng: session.openLng,
          events: events.map((e) => ({
            eventType: e.eventType,
            actorId: e.actorId,
            payload: e.payload,
            createdAt: e.createdAt.toISOString(),
          })),
        },
      }),
    );

    // Snapshot the (already PII-masked) conversation thread, if any (Phase 6).
    const messages = await this.messaging.snapshotForContract(session.contractId);
    if (messages.length > 0) {
      rows.push(
        this.evidence.create({
          disputeId,
          evidenceType: 'message',
          refId: session.contractId,
          snapshot: { messages },
        }),
      );
    }

    rows.push(
      this.evidence.create({
        disputeId,
        evidenceType: 'statement',
        refId: null,
        snapshot: { statement, by },
      }),
    );

    await this.evidence.save(rows);
  }
}
