import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import type {
  SessionDto,
  SessionEventDto,
  SessionEventType,
  SessionLogDto,
  SessionStatus, MeetingRoomBy } from '@sua/shared';
import { Session, SessionEvent, SessionLog } from '../database/entities';

/** Allowed session_status transitions (architecture §5.1). Phase 3 covers up to `logged`. */
const ALLOWED: Record<SessionStatus, SessionStatus[]> = {
  scheduled: ['reminded', 'teacher_arrived', 'open', 'no_access', 'teacher_no_show', 'cancelled', 'expired'],
  reminded: ['teacher_arrived', 'open', 'no_access', 'teacher_no_show', 'cancelled', 'expired'],
  teacher_arrived: ['open', 'no_access', 'teacher_no_show', 'cancelled'],
  // `verified` from open/closed is an ADMIN override only — a lesson that was
  // delivered but never written up. `closed` otherwise has a single exit that
  // only the tutor can take, so a removed tutor's session is stuck with no way
  // out at all and its escrow is frozen forever. Guarded in
  // `SessionLifecycleService.adminResolveStuck`, which is the only caller.
  open: ['closed', 'cancelled', 'verified'],
  closed: ['logged', 'cancelled', 'verified'],
  logged: ['verified', 'disputed'],
  verified: ['settled', 'disputed'],
  settled: [],
  // `disputed` from no_access is the family contesting a "nobody was home" claim:
  // it is the one money outcome that runs entirely on one party's word, so it has
  // to be questionable. The window is the auto-release one — before the sweep
  // settles it — because after that the compensation is in the tutor's wallet and
  // may already have been withdrawn.
  no_access: ['settled', 'disputed'], // no-access compensation settles in Phase 4
  teacher_no_show: [],
  cancelled: [],
  expired: [],
  // `no_access` again, so a contested claim the TUTOR wins settles at the
  // no-access share. Sending it to `verified` would pay the full lesson — more
  // than not contesting it at all.
  disputed: ['verified', 'cancelled', 'no_access'],
};

export interface TransitionOptions {
  eventType: SessionEventType;
  actorId?: string | null;
  payload?: Record<string, unknown>;
  /** Enlist the status change + event in an outer transaction (Phase 8). */
  manager?: EntityManager;
}

@Injectable()
export class SessionEventsService {
  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(SessionEvent) private readonly events: Repository<SessionEvent>,
  ) {}

  /** Persist a session (with any field mutations) under a validated status change + event. */
  async transition(session: Session, to: SessionStatus, opts: TransitionOptions): Promise<Session> {
    if (session.status !== to && !ALLOWED[session.status].includes(to)) {
      throw new BadRequestException(`Cannot move session from '${session.status}' to '${to}'`);
    }
    session.status = to;
    const sessions = opts.manager ? opts.manager.getRepository(Session) : this.sessions;
    const saved = await sessions.save(session);
    await this.recordEvent(saved.id, opts.eventType, opts.actorId ?? null, opts.payload, opts.manager);
    return saved;
  }

  recordEvent(
    sessionId: string,
    eventType: SessionEventType,
    actorId: string | null,
    payload?: Record<string, unknown>,
    manager?: EntityManager,
  ): Promise<SessionEvent> {
    const repo = manager ? manager.getRepository(SessionEvent) : this.events;
    return repo.save(repo.create({ sessionId, eventType, actorId, payload: payload ?? {} }));
  }

  hasEvent(sessionId: string, eventType: SessionEventType): Promise<boolean> {
    return this.events.existsBy({ sessionId, eventType });
  }

  /**
   * When each session FIRST recorded `eventType`, batched (never N+1).
   *
   * The immutable anchor for a waiting window. `sessions.updated_at` is an
   * `@UpdateDateColumn`, so any later touch of the row silently restarts the
   * clock — a session that leaves `no_access` for a dispute and comes back
   * would push the tutor's payment out every time. The first event happened
   * once and cannot move.
   */
  async firstEventAt(
    sessionIds: string[],
    eventType: SessionEventType,
  ): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (sessionIds.length === 0) return out;
    const rows = await this.events
      .createQueryBuilder('e')
      .select('e.session_id', 'sessionId')
      .addSelect('MIN(e.created_at)', 'firstAt')
      .where('e.session_id IN (:...sessionIds)', { sessionIds })
      .andWhere('e.event_type = :eventType', { eventType })
      .groupBy('e.session_id')
      .getRawMany<{ sessionId: string; firstAt: Date }>();
    for (const r of rows) out.set(r.sessionId, new Date(r.firstAt));
    return out;
  }

  // --- mappers ---

  toSessionDto(
    s: Session,
    subjectId: string,
    names?: {
      subjectName?: string;
      subjectNames?: string[];
      levelCode?: string;
      levelName?: string;
      wardName?: string;
      teacherName?: string;
      /** Already resolved to a URL by the caller — this mapper stays origin-free. */
      teacherPhotoUrl?: string | null;
      externalLink?: string;
      meetingRoomBy?: MeetingRoomBy;
    },
  ): SessionDto {
    return {
      id: s.id,
      contractId: s.contractId,
      contractSubjectId: s.contractSubjectId,
      teacherId: s.teacherId,
      wardId: s.wardId,
      subjectId,
      mode: s.mode,
      status: s.status,
      scheduledStart: s.scheduledStart.toISOString(),
      scheduledEnd: s.scheduledEnd.toISOString(),
      openedAt: s.openedAt ? s.openedAt.toISOString() : null,
      closedAt: s.closedAt ? s.closedAt.toISOString() : null,
      durationMinutes: s.durationMinutes,
      amountMinor: s.amountMinor,
      currency: s.currency,
      createdAt: s.createdAt.toISOString(),
      subjectName: names?.subjectName,
      subjectNames: names?.subjectNames,
      levelCode: names?.levelCode,
      levelName: names?.levelName,
      wardName: names?.wardName,
      teacherName: names?.teacherName,
      teacherPhotoUrl: names?.teacherPhotoUrl ?? null,
      externalLink: names?.externalLink,
      meetingRoomBy: s.mode === 'virtual' ? names?.meetingRoomBy : undefined,
    };
  }

  toEventDto(e: SessionEvent): SessionEventDto {
    return {
      id: e.id,
      eventType: e.eventType,
      actorId: e.actorId,
      payload: e.payload ?? {},
      createdAt: e.createdAt.toISOString(),
    };
  }

  toLogDto(l: SessionLog): SessionLogDto {
    return {
      sessionId: l.sessionId,
      topicsCovered: l.topicsCovered,
      engagement: l.engagement,
      homework: l.homework,
      parentNotes: l.parentNotes,
      submittedAt: l.submittedAt.toISOString(),
    };
  }
}
