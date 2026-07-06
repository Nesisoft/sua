import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { ContractParty, DisputeDetailDto, DisputeDto, DisputeStatus } from '@sua/shared';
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
    if (!['logged', 'verified'].includes(session.status)) {
      throw new BadRequestException(
        `A dispute can only be raised on a logged or verified session (status '${session.status}')`,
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
    await this.events.transition(session, 'disputed', {
      eventType: 'dispute_opened',
      actorId: userId,
      payload: { disputeId: dispute.id, reason: dto.reason },
    });
    await this.snapshotEvidence(dispute.id, session, dto.reason, raisedRole);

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
    await this.releaseSessionToVerified(dispute, userId);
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
      await this.settlement.settleDispute(
        session,
        dto.resolution,
        dispute.id,
        dto.refundMinor ?? 0,
      );
      refundApplied =
        dto.resolution === 'full_refund'
          ? session.amountMinor
          : dto.resolution === 'partial_refund'
            ? (dto.refundMinor ?? 0)
            : 0;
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

  detail(disputeId: string): Promise<DisputeDetailDto> {
    return this.mustDispute(disputeId).then(async (d) => {
      const evidence = await this.evidence.find({
        where: { disputeId },
        order: { createdAt: 'ASC' },
      });
      return toDisputeDetailDto(d, evidence);
    });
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

  private async releaseSessionToVerified(dispute: Dispute, actorId: string): Promise<void> {
    if (!dispute.sessionId) return;
    const session = await this.sessions.findOne({ where: { id: dispute.sessionId } });
    if (session && session.status === 'disputed') {
      session.verifiedAt = session.verifiedAt ?? new Date();
      await this.events.transition(session, 'verified', { eventType: 'verified', actorId });
    }
  }

  /** Auto-pull an immutable evidence snapshot at dispute creation. */
  private async snapshotEvidence(
    disputeId: string,
    session: Session,
    statement: string,
    by: ContractParty,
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
          statusAtDispute: session.status,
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
