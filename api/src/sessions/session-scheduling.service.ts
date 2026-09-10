import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, In, IsNull, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { estimateLineMinor } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import {
  CalendarException,
  Contract,
  ContractSchedule,
  ContractSubject,
  EscrowHold,
  Session,
  SessionEvent,
} from '../database/entities';
import { pickCoveringHold } from '../wallet/escrow-cover';
import { NotificationsService } from '../comms/notifications.service';
import { SessionEventsService } from './session-events.service';

export interface SweepResult {
  late: number;
  noShow: number;
}

@Injectable()
export class SessionSchedulingService {
  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject)
    private readonly contractSubjects: Repository<ContractSubject>,
    @InjectRepository(ContractSchedule)
    private readonly contractSchedules: Repository<ContractSchedule>,
    @InjectRepository(CalendarException)
    private readonly calendarExceptions: Repository<CalendarException>,
    @InjectRepository(EscrowHold) private readonly holds: Repository<EscrowHold>,
    @InjectRepository(SessionEvent) private readonly sessionEvents: Repository<SessionEvent>,
    private readonly events: SessionEventsService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Has this contract's tutor delivered more unpaid work than the exposure cap
   * allows? Derived from the same question settlement asks — is there a funded
   * hold covering this session? — so the timetable and the money can never
   * disagree. Duplicated here rather than injected because WalletModule already
   * imports SessionsModule; only the pure predicate crosses the boundary.
   */
  private async pausedForNonPayment(contractId: string): Promise<boolean> {
    const [delivered, holds, lines] = await Promise.all([
      this.sessions.find({
        where: { contractId, status: In(['closed', 'logged', 'verified']) },
      }),
      this.holds.find({ where: { contractId } }),
      this.contractSubjects.find({ where: { contractId } }),
    ]);
    if (delivered.length === 0) return false;
    const unfunded = delivered.filter(
      (s) => !pickCoveringHold(holds, s.scheduledStart.toISOString().slice(0, 10)),
    ).length;
    const perWeek = lines.reduce((n, l) => n + (l.sessionsPerWeek ?? 0), 0);
    const cap = Math.max(1, perWeek * this.config.env.ESCROW_EXPOSURE_WEEKS);
    return unfunded >= cap;
  }

  /** Materialise concrete sessions from a contract's schedules within [from, to]. */
  async generate(contractId: string, from: Date, to: Date): Promise<number> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract || !contract.confirmedBy || !contract.startDate) {
      return 0; // not a confirmed, started contract
    }
    if (await this.pausedForNonPayment(contractId)) {
      // The billing sweep pauses a contract by cancelling its upcoming sessions.
      // Without this guard the hourly generate sweep would put them straight
      // back and the two would fight, so the same check lives on both sides.
      return 0;
    }
    const windowFrom = maxDay(from, new Date(`${contract.startDate}T00:00:00Z`));
    const windowTo = contract.endDate
      ? minDay(to, new Date(`${contract.endDate}T23:59:59Z`))
      : to;
    if (windowFrom > windowTo) {
      return 0;
    }

    const subjects = await this.contractSubjects.find({ where: { contractId } });
    if (subjects.length === 0) {
      return 0;
    }
    const schedules = await this.contractSchedules.find({
      where: { contractSubjectId: In(subjects.map((s) => s.id)) },
    });
    const schedulesByCs = new Map<string, ContractSchedule[]>();
    for (const sch of schedules) {
      const list = schedulesByCs.get(sch.contractSubjectId) ?? [];
      list.push(sch);
      schedulesByCs.set(sch.contractSubjectId, list);
    }

    const exceptions = new Set(
      (await this.calendarExceptions.find()).map((e) => e.exceptionDate),
    );
    const existing = await this.sessions.find({ where: { contractId } });
    const existingKeys = new Set(
      existing.map((s) => `${s.contractSubjectId}|${s.scheduledStart.toISOString()}`),
    );

    const toCreate: Session[] = [];
    for (const cs of subjects) {
      for (const sch of schedulesByCs.get(cs.id) ?? []) {
        for (const day of eachDay(windowFrom, windowTo)) {
          if (day.getUTCDay() !== sch.weekday) continue;
          const dayStr = day.toISOString().slice(0, 10);
          if (exceptions.has(dayStr)) continue;
          const start = new Date(`${dayStr}T${normalizeTime(sch.startTime)}Z`);
          if (start < windowFrom || start > windowTo) continue;
          const key = `${cs.id}|${start.toISOString()}`;
          if (existingKeys.has(key)) continue;
          existingKeys.add(key);
          toCreate.push(
            this.sessions.create({
              contractId,
              contractSubjectId: cs.id,
              teacherId: contract.teacherId,
              wardId: cs.wardId,
              mode: cs.mode,
              status: 'scheduled',
              scheduledStart: start,
              scheduledEnd: new Date(start.getTime() + sch.durationMinutes * 60_000),
              amountMinor: estimateLineMinor(cs.hourlyRateMinor, cs.hoursPerSession, 1, 1),
              currency: contract.currency,
            }),
          );
        }
      }
    }
    if (toCreate.length) {
      await this.sessions.save(toCreate);
    }
    return toCreate.length;
  }

  /** Generate sessions for every confirmed, live contract over a rolling window. */
  async generateForActiveContracts(from: Date, to: Date): Promise<number> {
    const contracts = await this.contracts.find({
      where: { status: In(['pending', 'trial', 'active']) },
    });
    let total = 0;
    for (const c of contracts) {
      if (c.confirmedBy) {
        total += await this.generate(c.id, from, to);
      }
    }
    return total;
  }

  /** T-lead reminder: scheduled sessions within the lead window → reminded + notify. */
  async runDueReminders(now: Date = new Date()): Promise<number> {
    const windowEnd = new Date(now.getTime() + this.config.env.SESSION_REMINDER_LEAD_HOURS * 3_600_000);
    const due = await this.sessions.find({
      where: { status: 'scheduled', scheduledStart: And(MoreThan(now), LessThanOrEqual(windowEnd)) },
    });
    // One query for every contract in this batch, not one per session.
    const links = await this.contractLinks(due);
    const missingPin = await this.contractsMissingPin(due);
    for (const s of due) {
      await this.events.transition(s, 'reminded', { eventType: 'reminder_sent' });
      // Sua does not create meeting rooms — the tutor supplies the URL. A virtual
      // lesson whose contract has no room yet simply cannot happen, and the family
      // sees only "your tutor has not shared one yet". So the tutor gets an
      // actionable prompt in place of the generic reminder; the family still gets
      // the ordinary one.
      const needsLink = s.mode === 'virtual' && !links.get(s.contractId);
      // The in-person mirror: an in-person lesson whose contract has no pin
      // leaves the tutor with nowhere to go. Here it is the PARENT who has to
      // act, so they get the actionable prompt and the tutor gets the ordinary
      // reminder — the reverse of the missing-link case above.
      const needsPin = s.mode === 'in_person' && missingPin.has(s.contractId);
      await this.notifyBoth(s, 'session_reminder', {
        teacherTemplate: needsLink ? 'meeting_link_missing' : undefined,
        parentTemplate: needsPin ? 'lesson_location_needed' : undefined,
      });
    }
    return due.length;
  }

  /**
   * contractId → the room that contract has been using, for the contracts in
   * `rows`. Mirrors SessionLifecycleService's resolution (the most recent
   * `session_opened` payload), which is what a virtual session inherits.
   */
  private async contractLinks(rows: Session[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const contractIds = [...new Set(rows.filter((r) => r.mode === 'virtual').map((r) => r.contractId))];
    if (contractIds.length === 0) return out;

    const found = await this.sessionEvents
      .createQueryBuilder('e')
      .innerJoin(Session, 's', 's.id = e.session_id')
      .where('s.contract_id IN (:...contractIds)', { contractIds })
      .andWhere("e.event_type = 'session_opened'")
      .andWhere("e.payload ->> 'externalLink' IS NOT NULL")
      .orderBy('e.created_at', 'DESC')
      .select(['s.contract_id AS "contractId"', "e.payload ->> 'externalLink' AS link"])
      .getRawMany<{ contractId: string; link: string }>();

    for (const row of found) {
      if (!out.has(row.contractId)) out.set(row.contractId, row.link); // newest wins
    }
    return out;
  }

  /**
   * Contracts in `rows` whose in-person lessons still have no pin. One query for
   * the batch, mirroring contractLinks — never one per session.
   */
  private async contractsMissingPin(rows: Session[]): Promise<Set<string>> {
    const contractIds = [...new Set(rows.filter((r) => r.mode === 'in_person').map((r) => r.contractId))];
    if (contractIds.length === 0) return new Set();
    const found = await this.contracts.find({
      where: { id: In(contractIds), locationLat: IsNull() },
      select: ['id'],
    });
    return new Set(found.map((c) => c.id));
  }

  /** T+late → teacher_late event (once); T+no-show → teacher_no_show + notify. */
  async sweepTimeouts(now: Date = new Date()): Promise<SweepResult> {
    const noShowBefore = new Date(now.getTime() - this.config.env.SESSION_NO_SHOW_MINUTES * 60_000);
    const lateBefore = new Date(now.getTime() - this.config.env.SESSION_LATE_MINUTES * 60_000);

    const noShow = await this.sessions.find({
      where: { status: In(['scheduled', 'reminded']), scheduledStart: LessThanOrEqual(noShowBefore) },
    });
    for (const s of noShow) {
      await this.events.transition(s, 'teacher_no_show', { eventType: 'teacher_no_show' });
      await this.notifyBoth(s, 'teacher_no_show');
    }

    // A tutor who checked in but was never scanned in used to sit in
    // `teacher_arrived` forever — no sweep touched it, so the session never
    // reached a terminal state and the family's money never moved.
    //
    // It now resolves as `no_access`, the same outcome as the tutor's own
    // "Parent not home" button, which releases the configured compensation for
    // the wasted trip. Measured from WHEN THEY ARRIVED, not the scheduled start,
    // so a tutor who turns up late still gets the full waiting window.
    // Anchored on the immutable `teacher_arrived` EVENT, not the row's
    // updated_at: that is an @UpdateDateColumn, so any later touch of the
    // session would silently restart the tutor's waiting window.
    const arrived = await this.sessions.find({ where: { status: 'teacher_arrived' } });
    const arrivalAt = new Map<string, Date>();
    if (arrived.length > 0) {
      const rows = await this.sessionEvents.find({
        where: { sessionId: In(arrived.map((a) => a.id)), eventType: 'teacher_arrived' },
        order: { createdAt: 'DESC' },
      });
      for (const r of rows) if (!arrivalAt.has(r.sessionId)) arrivalAt.set(r.sessionId, r.createdAt);
    }
    const arrivedStuck = arrived.filter((a) => (arrivalAt.get(a.id) ?? a.updatedAt) <= noShowBefore);
    for (const s of arrivedStuck) {
      await this.events.transition(s, 'no_access', {
        eventType: 'parent_not_available',
        payload: { auto: true, reason: 'No check-in scan after the tutor arrived' },
      });
      await this.notifyBoth(s, 'session_no_access');
    }

    const lateCandidates = await this.sessions.find({
      where: {
        status: In(['scheduled', 'reminded']),
        scheduledStart: And(MoreThan(noShowBefore), LessThanOrEqual(lateBefore)),
      },
    });
    let late = 0;
    for (const s of lateCandidates) {
      if (await this.events.hasEvent(s.id, 'teacher_late')) continue;
      await this.events.recordEvent(s.id, 'teacher_late', null);
      await this.notifyBoth(s, 'teacher_late');
      late++;
    }
    return { late, noShow: noShow.length + arrivedStuck.length };
  }

  /**
   * Notify both parties. `teacherTemplate` overrides the tutor's copy only —
   * used when the tutor has something to DO that the family does not.
   */
  private async notifyBoth(
    session: Session,
    template: string,
    opts: { teacherTemplate?: string; parentTemplate?: string } = {},
  ): Promise<void> {
    const contract = await this.contracts.findOne({ where: { id: session.contractId } });
    const payload = { sessionId: session.id, scheduledStart: session.scheduledStart.toISOString() };
    const rows: { userId: string; template: string; payload: typeof payload }[] = [
      { userId: session.teacherId, template: opts.teacherTemplate ?? template, payload },
    ];
    if (contract?.parentId) {
      rows.push({ userId: contract.parentId, template: opts.parentTemplate ?? template, payload });
    }
    await this.notifications.recordMany(rows);
  }
}

function* eachDay(from: Date, to: Date): Generator<Date> {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
  while (d <= end) {
    yield new Date(d);
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

function normalizeTime(t: string): string {
  // 'HH:MM' or 'HH:MM:SS' → 'HH:MM:SS'
  return t.length === 5 ? `${t}:00` : t;
}

function maxDay(a: Date, b: Date): Date {
  return a > b ? a : b;
}

function minDay(a: Date, b: Date): Date {
  return a < b ? a : b;
}
