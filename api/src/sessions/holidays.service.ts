import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, DataSource, EntityManager, In, LessThan, MoreThan, MoreThanOrEqual, Not, IsNull, Repository } from 'typeorm';
import type {
  HolidayAddedDto,
  HolidayDto,
  HolidayImpactDto,
  HolidayRemovedDto,
  NotificationTemplate,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import {
  CalendarException,
  Contract,
  ContractSchedule,
  ContractSubject,
  Session,
  Ward,
} from '../database/entities';
import { SessionSchedulingService } from './session-scheduling.service';
import type { CreateHolidayDto } from './dto/create-holiday.dto';

/** Lessons that have not started and nothing has happened to. */
const UNTOUCHED = ['scheduled', 'reminded'] as const;
/** Contracts whose timetable is live — the only ones `generate` will fill. */
const LIVE = ['pending', 'trial', 'active'] as const;
/** How far ahead the hourly sweep keeps the timetable filled. */
const CREATION_WINDOW_DAYS = 28;

const toDto = (h: CalendarException): HolidayDto => ({
  id: h.id,
  date: h.exceptionDate,
  label: h.label,
});

/**
 * Public holidays.
 *
 * `calendar_exceptions` has been honoured by lesson creation since Phase 3 —
 * `generate` skips its dates — but nothing could ever add a row, so the list was
 * empty and lessons were created for Christmas Day like any other.
 *
 * Adding a holiday also takes that day's upcoming lessons OFF the timetable.
 * Removed, not cancelled, for the same two reasons as a paused timetable
 * (`SessionSchedulingService.removeUpcoming`): a cancelled row would block the
 * slot from ever being created again, so removing the holiday could not put the
 * lesson back; and a family is billed for every session row in a month, so a
 * cancelled holiday lesson would still be charged.
 *
 * The dates are entered by people, never pre-loaded: Ghana's public holidays
 * move (Eid follows the moon, and the statutory list has been amended), and a
 * wrong date would silently cancel real lessons.
 */
@Injectable()
export class HolidaysService {
  constructor(
    @InjectRepository(CalendarException) private readonly holidays: Repository<CalendarException>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject) private readonly lines: Repository<ContractSubject>,
    @InjectRepository(ContractSchedule) private readonly schedules: Repository<ContractSchedule>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    private readonly ds: DataSource,
    private readonly scheduling: SessionSchedulingService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<HolidayDto[]> {
    const rows = await this.holidays.find({ order: { exceptionDate: 'ASC' } });
    return rows.map(toDto);
  }

  /** What adding `date` would take off the timetable — shown before anyone confirms. */
  async impact(date: string, now: Date = new Date()): Promise<HolidayImpactDto> {
    assertCalendarDay(date);
    const affected = await this.upcomingOn(date, now, this.sessions.manager);
    return { date, lessons: affected.length, arrangements: new Set(affected.map((s) => s.contractId)).size };
  }

  async add(adminId: string, dto: CreateHolidayDto, now: Date = new Date()): Promise<HolidayAddedDto> {
    assertCalendarDay(dto.date);
    if (dto.date < now.toISOString().slice(0, 10)) {
      throw new BadRequestException("A holiday can't be in the past.");
    }
    const label = dto.label.trim();
    if (await this.holidays.findOne({ where: { exceptionDate: dto.date } })) {
      throw new ConflictException(`${dto.date} is already a holiday.`);
    }

    let holiday: CalendarException;
    let removed: Session[];
    try {
      [holiday, removed] = await this.ds.transaction(async (manager) => {
        const row = await manager.save(
          manager.create(CalendarException, { exceptionDate: dto.date, label }),
        );
        const affected = await this.upcomingOn(dto.date, now, manager);
        if (affected.length) {
          await manager.delete(Session, { id: In(affected.map((s) => s.id)) });
        }
        await this.audit.record(
          {
            actorId: adminId,
            action: 'calendar.holiday_added',
            entityType: 'calendar_exceptions',
            entityId: row.id,
            changes: { date: dto.date, label, lessonsRemoved: affected.length },
          },
          manager,
        );
        return [row, affected] as const;
      });
    } catch (err) {
      // Two admins adding the same day at once: the UNIQUE on exception_date
      // decides, and the loser hears the same thing as if it had been there.
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException(`${dto.date} is already a holiday.`);
      }
      throw err;
    }

    // Told after commit, so a notification write can never undo the holiday.
    const arrangements = await this.tell(removed, 'holiday_no_lessons', { date: dto.date, label });
    return { holiday: toDto(holiday), lessonsRemoved: removed.length, arrangements };
  }

  /**
   * Remove a holiday and put that day's lessons back.
   *
   * Only days inside the creation window are filled here; later days are
   * created by the hourly sweep like any other, now that nothing skips them.
   */
  async remove(adminId: string, id: string, now: Date = new Date()): Promise<HolidayRemovedDto> {
    const holiday = await this.holidays.findOne({ where: { id } });
    if (!holiday) throw new NotFoundException('Holiday not found');
    const date = holiday.exceptionDate;

    await this.ds.transaction(async (manager) => {
      await manager.delete(CalendarException, { id });
      await this.audit.record(
        {
          actorId: adminId,
          action: 'calendar.holiday_removed',
          entityType: 'calendar_exceptions',
          entityId: id,
          changes: { date, label: holiday.label },
        },
        manager,
      );
    });

    const dayStart = dayStartOf(date);
    const dayEnd = nextDayStart(date);
    const horizon = new Date(now.getTime() + CREATION_WINDOW_DAYS * 86_400_000);
    if (dayEnd <= now || dayStart > horizon) return { lessonsRestored: 0, arrangements: 0 };

    // Only arrangements that actually meet on that weekday can get a lesson back.
    const weekday = dayStart.getUTCDay();
    const slots = await this.schedules.find({ where: { weekday } });
    if (slots.length === 0) return { lessonsRestored: 0, arrangements: 0 };
    const lines = await this.lines.find({ where: { id: In(slots.map((s) => s.contractSubjectId)) } });
    const contracts = await this.contracts.find({
      where: {
        id: In([...new Set(lines.map((l) => l.contractId))]),
        status: In([...LIVE]),
        confirmedBy: Not(IsNull()),
      },
    });

    const restored: Session[] = [];
    for (const contract of contracts) {
      const from = dayStart > now ? dayStart : now;
      // `generate` treats its upper bound as inclusive; stop a millisecond short
      // of the next day so a lesson at midnight is not pulled in with this one.
      if ((await this.scheduling.generate(contract.id, from, new Date(dayEnd.getTime() - 1))) === 0) continue;
      restored.push(
        ...(await this.sessions.find({
          where: {
            contractId: contract.id,
            status: In([...UNTOUCHED]),
            scheduledStart: And(MoreThanOrEqual(from), LessThan(dayEnd)),
          },
        })),
      );
    }
    const arrangements = await this.tell(restored, 'holiday_lessons_restored', { date });
    return { lessonsRestored: restored.length, arrangements };
  }

  /** That day's lessons that have not started yet. */
  private upcomingOn(date: string, now: Date, manager: EntityManager): Promise<Session[]> {
    const dayStart = dayStartOf(date);
    const dayEnd = nextDayStart(date);
    const from = dayStart > now ? dayStart : now;
    return manager.find(Session, {
      where: {
        status: In([...UNTOUCHED]),
        scheduledStart: And(MoreThan(from), LessThan(dayEnd)),
      },
    });
  }

  /**
   * One notification per arrangement, to the family and the tutor — not one
   * per lesson. Non-critical: a holiday touches every arrangement at once, and
   * SMS-ing them all would spend the gateway minute budget that OTP logins
   * share. The child is named (first name only) when exactly one is affected.
   */
  private async tell(
    sessions: Session[],
    template: NotificationTemplate,
    facts: Record<string, string>,
  ): Promise<number> {
    if (sessions.length === 0) return 0;
    const byContract = new Map<string, Set<string>>();
    for (const s of sessions) {
      const wards = byContract.get(s.contractId) ?? new Set<string>();
      wards.add(s.wardId);
      byContract.set(s.contractId, wards);
    }
    const contracts = await this.contracts.find({ where: { id: In([...byContract.keys()]) } });
    const wardIds = [...new Set(sessions.map((s) => s.wardId))];
    const wards = new Map(
      (await this.wards.find({ where: { id: In(wardIds) } })).map((w) => [w.id, w.fullName.trim().split(/\s+/)[0]]),
    );
    const rows = contracts.flatMap((c) => {
      const children = [...(byContract.get(c.id) ?? [])];
      const wardName = children.length === 1 ? wards.get(children[0]) : undefined;
      const payload = { contractId: c.id, ...facts, ...(wardName ? { wardName } : {}) };
      return [
        { userId: c.parentId, template, payload },
        { userId: c.teacherId, template, payload },
      ];
    });
    await this.notifications.recordMany(rows);
    return contracts.length;
  }
}

/** A real calendar day in YYYY-MM-DD — 2026-02-30 is refused, not rolled into March. */
function assertCalendarDay(date: string): void {
  const at = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? dayStartOf(date) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== date) {
    throw new BadRequestException('date must be a calendar day, YYYY-MM-DD');
  }
}

/** Midnight at the start of a calendar day. Ghana is UTC+0, so this is also Accra midnight. */
function dayStartOf(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** Midnight at the START of the next day — an exclusive upper bound. */
function nextDayStart(date: string): Date {
  const d = dayStartOf(date);
  d.setUTCDate(d.getUTCDate() + 1);
  return d;
}
