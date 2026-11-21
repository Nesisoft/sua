import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { ContractStopDto } from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { AuditLog, Contract, User } from '../database/entities';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';

const STOP_SCHEDULED = 'contract.stop_scheduled';
const STOP_WITHDRAWN = 'contract.stop_withdrawn';
/** Arrangements that can be stopped this way: confirmed and running. */
const STOPPABLE = ['trial', 'active'];

type Party = 'parent' | 'teacher';

/**
 * "Stop after this month" (decision 2026-11). Arrangements roll month to month
 * with no term, so either side may choose to stop at the end of the current
 * month without asking the other: lessons carry on until then, and the
 * lifecycle sweep ends the arrangement the day after and refunds any money not
 * used (`ContractLifecycleService`). Stopping straight away is still the
 * request-and-agree cancellation, now penalty-free.
 *
 * The decision is `contracts.end_date` — the column the generator and the
 * lifecycle already honour. Who chose it, and what it replaced, live in the
 * audit trail (the payout switch's pattern): the setting and its history can
 * never disagree, and no column is invented for it.
 */
@Injectable()
export class ContractStopService {
  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(AuditLog) private readonly auditLog: Repository<AuditLog>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly scheduling: SessionSchedulingService,
  ) {}

  async status(userId: string, contractId: string, now: Date = new Date()): Promise<ContractStopDto> {
    const { contract, role } = await this.party(userId, contractId);
    return this.toDto(contract, role, await this.lastStop(contract), now);
  }

  async stop(userId: string, contractId: string, now: Date = new Date()): Promise<ContractStopDto> {
    const { contract, role } = await this.party(userId, contractId);
    const monthEnd = lastDayOfMonth(now);
    if (!contract.confirmedBy || !STOPPABLE.includes(contract.status)) {
      throw new ConflictException('This arrangement is not running, so there is nothing to stop.');
    }
    if (contract.endDate && contract.endDate <= monthEnd) {
      throw new ConflictException(`This arrangement already ends on ${contract.endDate}.`);
    }
    const previousEndDate = contract.endDate;
    contract.endDate = monthEnd;
    await this.contracts.save(contract);
    // Lessons after the last day are taken off now, so nobody is billed for
    // them or reminded about them. Deleted, so an undo can bring them back.
    await this.scheduling.removeUpcomingFrom(contract.id, nextDay(monthEnd));
    await this.audit.record({
      actorId: userId,
      action: STOP_SCHEDULED,
      entityType: 'contracts',
      entityId: contract.id,
      changes: { endDate: monthEnd, previousEndDate, by: role },
    });
    await this.tellOtherSide(contract, role, userId, 'contract_stopping', { endDate: monthEnd });
    return this.toDto(contract, role, await this.lastStop(contract), now);
  }

  async undo(userId: string, contractId: string, now: Date = new Date()): Promise<ContractStopDto> {
    const { contract, role } = await this.party(userId, contractId);
    const last = await this.lastStop(contract);
    if (!last || last.actorId !== userId || !this.stillPending(contract, last, now)) {
      throw new ConflictException('There is no stop of yours to undo on this arrangement.');
    }
    const changes = (last.changes ?? {}) as { previousEndDate?: string | null };
    contract.endDate = changes.previousEndDate ?? null;
    await this.contracts.save(contract);
    // The month the stop cut off: put its lessons back.
    await this.scheduling.generate(contract.id, now, new Date(now.getTime() + 28 * 86_400_000));
    await this.audit.record({
      actorId: userId,
      action: STOP_WITHDRAWN,
      entityType: 'contracts',
      entityId: contract.id,
      changes: { endDate: contract.endDate, by: role },
    });
    await this.tellOtherSide(contract, role, userId, 'contract_stop_withdrawn', {});
    return this.toDto(contract, role, await this.lastStop(contract), now);
  }

  private async party(userId: string, contractId: string): Promise<{ contract: Contract; role: Party }> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId === userId) return { contract, role: 'parent' };
    if (contract.teacherId === userId) return { contract, role: 'teacher' };
    throw new ForbiddenException('Not a party to this contract');
  }

  /** The newest stop or undo on this contract. */
  private lastStop(contract: Contract): Promise<AuditLog | null> {
    return this.auditLog.findOne({
      where: { entityType: 'contracts', entityId: contract.id, action: In([STOP_SCHEDULED, STOP_WITHDRAWN]) },
      order: { createdAt: 'DESC' },
    });
  }

  /** The stop still stands and its last day has not passed. */
  private stillPending(contract: Contract, last: AuditLog, now: Date): boolean {
    if (last.action !== STOP_SCHEDULED) return false;
    const endDate = (last.changes as { endDate?: string } | null)?.endDate;
    return (
      STOPPABLE.includes(contract.status) &&
      !!endDate &&
      contract.endDate === endDate &&
      endDate >= now.toISOString().slice(0, 10)
    );
  }

  private toDto(contract: Contract, role: Party, last: AuditLog | null, now: Date): ContractStopDto {
    const pending = !!last && this.stillPending(contract, last, now);
    const by = pending ? ((last!.changes as { by?: Party } | null)?.by ?? null) : null;
    const monthEnd = lastDayOfMonth(now);
    return {
      contractId: contract.id,
      stopsOn: contract.endDate,
      requestedBy: by,
      canStop:
        !!contract.confirmedBy &&
        STOPPABLE.includes(contract.status) &&
        (!contract.endDate || contract.endDate > monthEnd),
      canUndo: pending && last!.actorId !== null && by === role,
    };
  }

  private async tellOtherSide(
    contract: Contract,
    role: Party,
    userId: string,
    template: 'contract_stopping' | 'contract_stop_withdrawn',
    extra: Record<string, unknown>,
  ): Promise<void> {
    const me = await this.users.findOne({ where: { id: userId } });
    const other = role === 'parent' ? contract.teacherId : contract.parentId;
    await this.notifications.record({
      userId: other,
      template,
      payload: {
        contractId: contract.id,
        counterpartName: me?.fullName ?? null,
        audience: role === 'parent' ? 'teacher' : 'parent',
        ...extra,
      },
    });
  }
}

/** The last day of `now`'s calendar month (UTC, which is Accra's time). */
export function lastDayOfMonth(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
