import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import {
  estimateLineMinor,
  formatMinor,
  type CancellationInitiator,
  type ContractAmendmentDto,
  type ContractParty,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import {
  Contract,
  ContractAmendment,
  ContractSchedule,
  ContractSubject,
  PricingBand,
  Session,
  Subject,
} from '../database/entities';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { SettlementService } from '../wallet/settlement.service';
import { AdminCancelContractDto } from './dto/admin-cancel-contract.dto';
import { ProposeAmendmentDto } from './dto/propose-amendment.dto';
import { RespondAmendmentDto } from './dto/respond-amendment.dto';

const GENERATION_HORIZON_DAYS = 28;
/** Contract states in which a subject-level amendment may be proposed. */
const AMENDABLE_CONTRACT_STATUSES = ['trial', 'active'];
/**
 * Contract states from which a cancellation may be requested. A confirmed
 * contract normally sits at `pending` (nothing advances it in the happy path),
 * so cancellation must be allowed from there too — but only once confirmed
 * (an unconfirmed `pending` scaffold is cancelled via the booking-cancel flow).
 */
const CANCELLABLE_CONTRACT_STATUSES = ['pending', 'trial', 'active'];

/**
 * Mutual contract amendments (Phase 7). One party proposes a change to a live
 * contract; it applies only after the counter-party approves, then updates
 * `contract_subjects` + future generated sessions. Money rule for rate_change:
 * future sessions only — the current funded month keeps its rate.
 */
@Injectable()
export class AmendmentsService {
  constructor(
    @InjectRepository(ContractAmendment)
    private readonly amendments: Repository<ContractAmendment>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject)
    private readonly contractSubjects: Repository<ContractSubject>,
    @InjectRepository(ContractSchedule)
    private readonly contractSchedules: Repository<ContractSchedule>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Subject) private readonly subjects: Repository<Subject>,
    @InjectRepository(PricingBand) private readonly pricingBands: Repository<PricingBand>,
    private readonly scheduling: SessionSchedulingService,
    private readonly settlement: SettlementService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async propose(
    userId: string,
    contractId: string,
    dto: ProposeAmendmentDto,
  ): Promise<ContractAmendmentDto> {
    const contract = await this.mustContract(contractId);
    this.assertParty(contract, userId);

    // Contract-level cancellation has no contract_subject; validate separately.
    let contractSubjectId: string | null = null;
    if (dto.amendmentType === 'contract_cancellation') {
      await this.assertCancellable(contract);
    } else {
      if (!AMENDABLE_CONTRACT_STATUSES.includes(contract.status)) {
        throw new BadRequestException(
          `A contract can only be amended while trial or active (status '${contract.status}')`,
        );
      }
      if (!dto.changePayload.contractSubjectId) {
        throw new BadRequestException(`${dto.amendmentType} requires a contractSubjectId`);
      }
      const cs = await this.mustContractSubject(contractId, dto.changePayload.contractSubjectId);
      await this.validatePayload(contract, cs, dto);
      contractSubjectId = cs.id;
    }

    const amendment = await this.amendments.save(
      this.amendments.create({
        contractId,
        contractSubjectId,
        requestedBy: userId,
        amendmentType: dto.amendmentType,
        changePayload: { ...dto.changePayload },
        status: 'proposed',
      }),
    );
    await this.notifications.record({
      userId: this.counterparty(contract, userId),
      template: 'amendment_proposed',
      payload: { amendmentId: amendment.id, contractId, amendmentType: dto.amendmentType },
    });
    await this.audit.record({
      actorId: userId,
      action: 'amendment.proposed',
      entityType: 'contract_amendments',
      entityId: amendment.id,
      changes: { amendmentType: dto.amendmentType },
    });
    return toAmendmentDto(amendment);
  }

  async respond(
    userId: string,
    amendmentId: string,
    dto: RespondAmendmentDto,
  ): Promise<ContractAmendmentDto> {
    const amendment = await this.mustAmendment(amendmentId);
    if (amendment.status !== 'proposed') {
      throw new BadRequestException('This amendment is no longer open');
    }
    const contract = await this.mustContract(amendment.contractId);
    this.assertParty(contract, userId);
    if (userId === amendment.requestedBy) {
      throw new ForbiddenException('The proposing party cannot approve their own amendment');
    }

    amendment.respondedBy = userId;
    amendment.respondedAt = new Date();
    if (dto.decision === 'approve') {
      amendment.status = 'approved';
      await this.apply(amendment, contract);
      amendment.status = 'applied';
      amendment.appliedAt = new Date();
    } else {
      amendment.status = 'rejected';
    }
    await this.amendments.save(amendment);

    await this.notifications.record({
      userId: amendment.requestedBy,
      template: 'amendment_responded',
      payload: { amendmentId: amendment.id, decision: dto.decision, status: amendment.status },
    });
    await this.audit.record({
      actorId: userId,
      action: `amendment.${dto.decision === 'approve' ? 'approved' : 'rejected'}`,
      entityType: 'contract_amendments',
      entityId: amendment.id,
    });
    return toAmendmentDto(amendment);
  }

  async withdraw(userId: string, amendmentId: string): Promise<ContractAmendmentDto> {
    const amendment = await this.mustAmendment(amendmentId);
    if (amendment.requestedBy !== userId) {
      throw new ForbiddenException('Only the proposing party can withdraw this amendment');
    }
    if (amendment.status !== 'proposed') {
      throw new BadRequestException('This amendment is no longer open');
    }
    amendment.status = 'cancelled';
    await this.amendments.save(amendment);
    await this.audit.record({
      actorId: userId,
      action: 'amendment.cancelled',
      entityType: 'contract_amendments',
      entityId: amendment.id,
    });
    return toAmendmentDto(amendment);
  }

  async listForContract(userId: string, contractId: string): Promise<ContractAmendmentDto[]> {
    const contract = await this.mustContract(contractId);
    this.assertParty(contract, userId);
    const rows = await this.amendments.find({
      where: { contractId },
      order: { createdAt: 'DESC' },
    });
    return rows.map(toAmendmentDto);
  }

  async get(userId: string, amendmentId: string): Promise<ContractAmendmentDto> {
    const amendment = await this.mustAmendment(amendmentId);
    const contract = await this.mustContract(amendment.contractId);
    this.assertParty(contract, userId);
    return toAmendmentDto(amendment);
  }

  // --- contract cancellation (Phase D) ---

  /**
   * Admin-forced contract cancellation (bypasses counter-party approval). Records
   * an `applied` amendment row for the audit trail and runs the same settlement,
   * attributing the penalty rule to `initiatedBy`.
   */
  async adminCancel(
    adminId: string,
    contractId: string,
    dto: AdminCancelContractDto,
  ): Promise<ContractAmendmentDto> {
    const contract = await this.mustContract(contractId);
    await this.assertCancellable(contract);

    await this.applyCancellation(contract, dto.initiatedBy, dto.reason);

    const amendment = await this.amendments.save(
      this.amendments.create({
        contractId,
        contractSubjectId: null,
        requestedBy: adminId,
        amendmentType: 'contract_cancellation',
        changePayload: { reason: dto.reason ?? null, initiatedBy: dto.initiatedBy, adminForced: true },
        status: 'applied',
        respondedBy: adminId,
        respondedAt: new Date(),
        appliedAt: new Date(),
      }),
    );
    for (const userId of [contract.parentId, contract.teacherId]) {
      await this.notifications.record({
        userId,
        template: 'contract_cancelled',
        payload: { contractId, by: 'admin', initiatedBy: dto.initiatedBy },
      });
    }
    await this.audit.record({
      actorId: adminId,
      action: 'contract.cancelled_by_admin',
      entityType: 'contracts',
      entityId: contractId,
      changes: { initiatedBy: dto.initiatedBy, reason: dto.reason ?? null },
    });
    return toAmendmentDto(amendment);
  }

  /** Compute the penalty + settle the cancellation (shared by approve + admin force). */
  private async applyCancellation(
    contract: Contract,
    initiatedBy: ContractParty,
    reason?: string,
  ): Promise<void> {
    const penaltyMinor = await this.cancellationPenalty(contract, initiatedBy);
    await this.settlement.settleContractCancellation(contract, {
      cancelledBy: initiatedBy,
      penaltyMinor,
      reason,
    });
  }

  /**
   * Raw 1-session penalty: only when the PARENT cancels AFTER the trial window.
   * A teacher-initiated cancel, or a parent cancel within `trial_ends_on`
   * (free trial), carries no penalty. Penalty = Σ (rate × hours) across the
   * contract's subject lines. SettlementService caps it at the refundable escrow.
   */
  private async cancellationPenalty(
    contract: Contract,
    initiatedBy: CancellationInitiator | ContractParty,
  ): Promise<number> {
    const today = new Date().toISOString().slice(0, 10);
    const withinTrial = !contract.trialEndsOn || today <= contract.trialEndsOn;
    if (initiatedBy !== 'parent' || withinTrial) {
      return 0;
    }
    const subjects = await this.contractSubjects.find({ where: { contractId: contract.id } });
    return subjects.reduce(
      (sum, cs) => sum + estimateLineMinor(cs.hourlyRateMinor, cs.hoursPerSession, 1, 1),
      0,
    );
  }

  private async assertCancellable(contract: Contract): Promise<void> {
    if (!contract.confirmedBy || !CANCELLABLE_CONTRACT_STATUSES.includes(contract.status)) {
      throw new BadRequestException(
        `This contract can't be cancelled (status '${contract.status}')`,
      );
    }
    const openCancellation = await this.amendments.existsBy({
      contractId: contract.id,
      amendmentType: 'contract_cancellation',
      status: 'proposed',
    });
    if (openCancellation) {
      throw new BadRequestException('A cancellation request is already open for this contract');
    }
  }

  private reasonOf(amendment: ContractAmendment): string | undefined {
    const payload = amendment.changePayload as { reason?: string | null };
    return payload?.reason ?? undefined;
  }

  // --- apply (post-approval) ---

  private async apply(amendment: ContractAmendment, contract: Contract): Promise<void> {
    if (amendment.amendmentType === 'contract_cancellation') {
      const initiator: ContractParty = amendment.requestedBy === contract.parentId ? 'parent' : 'teacher';
      await this.applyCancellation(contract, initiator, this.reasonOf(amendment));
      return;
    }

    const cs = await this.mustContractSubject(contract.id, amendment.contractSubjectId ?? '');
    const payload = amendment.changePayload as Record<string, unknown>;
    const now = new Date();

    if (amendment.amendmentType === 'mode_change') {
      cs.mode = payload.mode as ContractSubject['mode'];
      await this.contractSubjects.save(cs);
      await this.sessions.update(
        { contractSubjectId: cs.id, status: 'scheduled', scheduledStart: MoreThan(now) },
        { mode: cs.mode },
      );
    } else if (amendment.amendmentType === 'rate_change') {
      // Future-only: update the rate; existing (funded) sessions keep their amount.
      cs.hourlyRateMinor = payload.hourlyRateMinor as number;
      await this.contractSubjects.save(cs);
    } else if (amendment.amendmentType === 'schedule_change') {
      await this.contractSchedules.delete({ contractSubjectId: cs.id });
      const slots = (payload.schedules ?? []) as {
        weekday: number;
        startTime: string;
        durationMinutes: number;
      }[];
      await this.contractSchedules.save(
        slots.map((s) =>
          this.contractSchedules.create({
            contractSubjectId: cs.id,
            weekday: s.weekday,
            startTime: s.startTime,
            durationMinutes: s.durationMinutes,
          }),
        ),
      );
      // Drop future untouched sessions for this subject and regenerate from the new template.
      await this.sessions.delete({
        contractSubjectId: cs.id,
        status: 'scheduled',
        scheduledStart: MoreThan(now),
      });
      await this.scheduling.generate(
        contract.id,
        now,
        new Date(now.getTime() + GENERATION_HORIZON_DAYS * 86_400_000),
      );
    }
  }

  // --- validation + helpers ---

  private async validatePayload(
    contract: Contract,
    cs: ContractSubject,
    dto: ProposeAmendmentDto,
  ): Promise<void> {
    const p = dto.changePayload;
    if (dto.amendmentType === 'mode_change') {
      if (!p.mode) throw new BadRequestException('mode_change requires a mode');
      if (p.mode === cs.mode) throw new BadRequestException('The subject is already in that mode');
    } else if (dto.amendmentType === 'rate_change') {
      if (p.hourlyRateMinor == null) {
        throw new BadRequestException('rate_change requires hourlyRateMinor');
      }
      await this.assertRateWithinBand(cs, p.hourlyRateMinor, contract.currency);
    } else if (dto.amendmentType === 'schedule_change') {
      if (!p.schedules || p.schedules.length === 0) {
        throw new BadRequestException('schedule_change requires at least one schedule slot');
      }
    }
  }

  /**
   * A proposed per-session rate must sit inside the active pricing band for the
   * session line's level (per-session model). Falls back to the legacy single
   * subject's level for any pre-migration line.
   */
  private async assertRateWithinBand(
    cs: ContractSubject,
    hourlyRateMinor: number,
    currency: string,
  ): Promise<void> {
    let levelId = cs.levelId;
    if (levelId == null && cs.subjectId) {
      const subject = await this.subjects.findOne({ where: { id: cs.subjectId } });
      levelId = subject?.levelId ?? null;
    }
    if (levelId == null) {
      throw new BadRequestException('Cannot determine the level for this session');
    }
    const today = new Date().toISOString().slice(0, 10);
    const active = (await this.pricingBands.find({ where: { levelId, currency } }))
      .filter((b) => !b.effectiveTo || b.effectiveTo >= today)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (!active) {
      throw new BadRequestException(`No pricing band configured for this level in ${currency}`);
    }
    if (hourlyRateMinor < active.minRateMinor || hourlyRateMinor > active.maxRateMinor) {
      throw new BadRequestException(
        `Rate must be between ${formatMinor(active.minRateMinor, currency)} and ` +
          `${formatMinor(active.maxRateMinor, currency)} per hour`,
      );
    }
  }

  private counterparty(contract: Contract, userId: string): string {
    return userId === contract.parentId ? contract.teacherId : contract.parentId;
  }

  private assertParty(contract: Contract, userId: string): void {
    if (userId !== contract.parentId && userId !== contract.teacherId) {
      throw new ForbiddenException('Not a party to this contract');
    }
  }

  private async mustContract(contractId: string): Promise<Contract> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    return contract;
  }

  private async mustContractSubject(contractId: string, csId: string): Promise<ContractSubject> {
    const cs = await this.contractSubjects.findOne({ where: { id: csId, contractId } });
    if (!cs) throw new NotFoundException('Contract subject not found on this contract');
    return cs;
  }

  private async mustAmendment(id: string): Promise<ContractAmendment> {
    const amendment = await this.amendments.findOne({ where: { id } });
    if (!amendment) throw new NotFoundException('Amendment not found');
    return amendment;
  }
}

function toAmendmentDto(a: ContractAmendment): ContractAmendmentDto {
  return {
    id: a.id,
    contractId: a.contractId,
    contractSubjectId: a.contractSubjectId,
    requestedBy: a.requestedBy,
    amendmentType: a.amendmentType,
    changePayload: a.changePayload,
    status: a.status,
    respondedBy: a.respondedBy,
    respondedAt: a.respondedAt ? a.respondedAt.toISOString() : null,
    appliedAt: a.appliedAt ? a.appliedAt.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
  };
}
