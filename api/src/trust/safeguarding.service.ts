import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import { SYSTEM_SENTINEL_USER_ID, type SafeguardingCaseDetailDto, type SafeguardingCaseDto } from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { ConductComplaint, Contract, SafeguardingCase, Session, User } from '../database/entities';
import { SessionEventsService } from '../sessions/session-events.service';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { SettlementService } from '../wallet/settlement.service';
import { AssignCaseDto } from './dto/assign-case.dto';
import { ResolveSafeguardingDto } from './dto/resolve-safeguarding.dto';
import { toCaseDto, toComplaintDto } from './trust-view';
import { MeetingRoomService } from '../contracts/meeting-rooms/meeting-room.service';

/**
 * Safeguarding auto-pause (Phase 5, two-tier):
 *  - Welfare/safety complaint → senior-escalation case, suspend the user AND
 *    freeze their trial/active contracts (halts session generation + check-in).
 *  - N conduct complaints within the window → open a case + suspend the user
 *    only (dropped from discovery, new bookings blocked; existing scheduled
 *    sessions run until an admin rules).
 */
@Injectable()
export class SafeguardingService {
  constructor(
    @InjectRepository(SafeguardingCase) private readonly cases: Repository<SafeguardingCase>,
    @InjectRepository(ConductComplaint) private readonly complaints: Repository<ConductComplaint>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly settlement: SettlementService,
    private readonly sessionEvents: SessionEventsService,
    private readonly scheduling: SessionSchedulingService,
    private readonly rooms: MeetingRoomService,
  ) {}

  /** Evaluate the triggers after a complaint is recorded. Idempotent per open case. */
  async evaluate(teacherId: string, opts: { welfare: boolean }): Promise<void> {
    const openCase = await this.cases.findOne({
      where: { teacherId, status: In(['open', 'investigating']) },
    });

    if (opts.welfare) {
      if (!openCase) {
        await this.openCase(teacherId, 'welfare_report', 'senior_escalation');
      } else if (openCase.severity !== 'senior_escalation') {
        // Escalate the existing case but preserve the original trigger as evidence.
        const priorTrigger = openCase.trigger;
        openCase.severity = 'senior_escalation';
        await this.cases.save(openCase);
        await this.audit.record({
          actorId: SYSTEM_SENTINEL_USER_ID,
          action: 'safeguarding.escalated',
          entityType: 'safeguarding_cases',
          entityId: openCase.id,
          changes: { priorTrigger, escalatedTo: 'senior_escalation', reason: 'welfare_report' },
        });
      }
      await this.suspendUser(teacherId);
      await this.freezeContracts(teacherId);
      await this.notifyAdmins('safeguarding_welfare_escalation', teacherId);
      return;
    }

    if (openCase) {
      return; // volume trigger already tracked by the open case
    }
    const windowDays = this.config.env.SAFEGUARDING_COMPLAINT_WINDOW_DAYS;
    const threshold = this.config.env.SAFEGUARDING_COMPLAINT_THRESHOLD;
    const since = new Date(Date.now() - windowDays * 86_400_000);
    const count = await this.complaints.count({
      where: { teacherId, isWelfare: false, createdAt: MoreThanOrEqual(since) },
    });
    if (count >= threshold) {
      await this.openCase(teacherId, `${threshold}_complaints_${windowDays}d`, 'standard');
      await this.suspendUser(teacherId);
      await this.notifyAdmins('safeguarding_complaint_threshold', teacherId);
    }
  }

  listQueue(status?: string): Promise<SafeguardingCaseDto[]> {
    const where = status ? { status } : {};
    return this.cases
      .find({ where, order: { createdAt: 'DESC' } })
      .then((rows) => rows.map(toCaseDto));
  }

  async getDetail(caseId: string): Promise<SafeguardingCaseDetailDto> {
    const c = await this.cases.findOne({ where: { id: caseId } });
    if (!c) {
      throw new NotFoundException('Safeguarding case not found');
    }
    const complaints = await this.complaints.find({
      where: { teacherId: c.teacherId },
      order: { createdAt: 'DESC' },
    });
    return { ...toCaseDto(c), complaints: complaints.map(toComplaintDto) };
  }

  async assign(adminId: string, caseId: string, dto: AssignCaseDto): Promise<SafeguardingCaseDto> {
    const c = await this.cases.findOne({ where: { id: caseId } });
    if (!c) {
      throw new NotFoundException('Safeguarding case not found');
    }
    c.assignedTo = dto.assignedTo;
    if (c.status === 'open') {
      c.status = 'investigating';
    }
    await this.cases.save(c);
    await this.audit.record({
      actorId: adminId,
      action: 'safeguarding.assigned',
      entityType: 'safeguarding_cases',
      entityId: c.id,
      changes: { assignedTo: dto.assignedTo },
    });
    return toCaseDto(c);
  }

  async resolve(
    adminId: string,
    caseId: string,
    dto: ResolveSafeguardingDto,
  ): Promise<SafeguardingCaseDto> {
    const c = await this.cases.findOne({ where: { id: caseId } });
    if (!c) {
      throw new NotFoundException('Safeguarding case not found');
    }
    if (c.status === 'resolved') {
      throw new BadRequestException('Case already resolved');
    }
    c.status = 'resolved';
    c.outcome = dto.outcome;
    c.resolvedAt = new Date();
    await this.cases.save(c);

    if (dto.outcome === 'reinstated') {
      await this.users.update({ id: c.teacherId }, { status: 'active' });
      // Restore each frozen contract to its pre-freeze phase: contracts still
      // within their trial window resume `trial` (probation), not `active`.
      const today = new Date().toISOString().slice(0, 10);
      const frozen = await this.contracts.find({
        where: { teacherId: c.teacherId, status: 'suspended' },
      });
      const now = new Date();
      const horizon = new Date(now.getTime() + 28 * 86_400_000);
      for (const contract of frozen) {
        const restored =
          contract.trialEndsOn && contract.trialEndsOn >= today ? 'trial' : 'active';
        await this.contracts.update({ id: contract.id }, { status: restored });
        // Reopen the lesson room the freeze closed.
        await this.rooms.reconcile(contract.id);
        // The freeze cancelled this contract's future sessions, so put them back.
        await this.scheduling.generate(contract.id, now, horizon);
        await this.notifications.record({
          userId: contract.parentId,
          template: 'sessions_resumed',
          payload: { contractId: contract.id },
        });
      }
      await this.notifications.record({
        userId: c.teacherId,
        template: 'account_reinstated',
        payload: { caseId: c.id },
      });
    } else {
      // suspended | legally_referred → keep the user suspended and END the
      // contracts. This must SETTLE, not just set a status: a bare update left
      // every family's prepaid escrow stranded in escrow_holding with no refund
      // and no notification, which is the worst outcome the pilot could produce.
      // No penalty — the family did not cause this (mirrors a teacher-initiated
      // cancellation under the Phase-D policy).
      const affected = await this.contracts.find({
        where: { teacherId: c.teacherId, status: 'suspended' },
      });
      for (const contract of affected) {
        await this.settlement.settleContractCancellation(contract, {
          cancelledBy: 'teacher',
          penaltyMinor: 0,
          reason: `Safeguarding: ${dto.outcome}`,
        });
        await this.notifications.record({
          userId: contract.parentId,
          template: 'contract_ended_safeguarding',
          payload: { contractId: contract.id },
        });
      }
      await this.notifications.record({
        userId: c.teacherId,
        template: 'account_safeguarding_action',
        payload: { caseId: c.id, outcome: dto.outcome },
      });
    }
    await this.audit.record({
      actorId: adminId,
      action: 'safeguarding.resolved',
      entityType: 'safeguarding_cases',
      entityId: c.id,
      changes: { outcome: dto.outcome, note: dto.note ?? null },
    });
    return toCaseDto(c);
  }

  // --- internals ---

  private async openCase(
    teacherId: string,
    trigger: string,
    severity: string,
  ): Promise<SafeguardingCase> {
    const c = await this.cases.save(
      this.cases.create({ teacherId, trigger, severity, status: 'open' }),
    );
    await this.audit.record({
      actorId: SYSTEM_SENTINEL_USER_ID,
      action: 'safeguarding.case_opened',
      entityType: 'safeguarding_cases',
      entityId: c.id,
      changes: { trigger, severity },
    });
    return c;
  }

  private async suspendUser(teacherId: string): Promise<void> {
    await this.users.update({ id: teacherId }, { status: 'suspended' });
    await this.notifications.record({
      userId: teacherId,
      template: 'account_suspended',
      payload: {},
    });
  }

  /**
   * Freeze the tutor's live contracts AND stop the sessions they generate.
   *
   * Marking the contract `suspended` alone left every future session in place:
   * reminders kept firing, families kept expecting a tutor who would be 403'd at
   * check-in, and nobody told them. Money is deliberately NOT moved here — the
   * case may be dismissed and the contract reinstated, so escrow stays held until
   * the outcome is known.
   */
  private async freezeContracts(teacherId: string): Promise<void> {
    const live = await this.contracts.find({
      where: { teacherId, status: In(['trial', 'active']) },
    });
    if (live.length === 0) return;
    await this.contracts.update(
      { teacherId, status: In(['trial', 'active']) },
      { status: 'suspended' },
    );
    for (const contract of live) {
      // First, before anything that could be slow: close Sua's lesson room and
      // end any call in progress, so a tutor under review cannot carry on
      // meeting the child there. Never throws; a failure pages an admin.
      await this.rooms.reconcile(contract.id);
      await this.cancelFutureSessions(contract.id, 'Paused pending a safeguarding review');
      await this.notifications.record({
        userId: contract.parentId,
        template: 'sessions_paused_safeguarding',
        payload: { contractId: contract.id },
      });
    }
  }

  /**
   * Take a frozen contract's not-yet-delivered lessons off the timetable
   * (delivered ones are untouched).
   *
   * Upcoming lessons are REMOVED rather than cancelled, so reinstatement can put
   * them back: `generate` never re-creates a slot that still has a cancelled
   * row, so cancelling meant a cleared tutor got back only the lessons past the
   * four weeks already on the timetable. A lesson whose start has passed is
   * history and is still cancelled.
   */
  private async cancelFutureSessions(contractId: string, reason: string): Promise<number> {
    const removed = await this.scheduling.removeUpcoming(contractId);
    const future = await this.sessions.find({
      where: { contractId, status: In(['scheduled', 'reminded']) },
    });
    for (const session of future) {
      await this.sessionEvents.transition(session, 'cancelled', {
        eventType: 'cancelled',
        payload: { reason },
      });
    }
    return removed + future.length;
  }

  private async notifyAdmins(template: string, teacherId: string): Promise<void> {
    const admins = await this.users.find({
      where: [{ role: 'admin' }, { role: 'super_admin' }],
    });
    await this.notifications.recordMany(
      admins.map((a) => ({ userId: a.id, template, payload: { teacherId } })),
    );
  }
}
