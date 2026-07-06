import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import type { UssdRequest, UssdResponse } from '@sua/shared';
import { AuditService } from '../../common/audit.service';
import { Contract, Session, User } from '../../database/entities';
import { RedisService } from '../../redis/redis.service';

const STATE_TTL_SECONDS = 120;
const OPEN_STATUSES = ['scheduled', 'reminded', 'teacher_arrived', 'open'];

/**
 * USSD menu handler (Phase 6, tier-3 low-tech). Stateless request/response with
 * transient menu state in Redis keyed by the USSD session id. Identifies the
 * caller by MSISDN and exposes: next session status, last session status, and a
 * lightweight attendance acknowledgement (recorded to the audit log — it does
 * NOT drive the session state machine; the mutual-scan check-in remains the sole
 * co-presence mechanism).
 */
@Injectable()
export class UssdService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  async handle(req: UssdRequest): Promise<UssdResponse> {
    const user = await this.users.findOne({ where: { phoneE164: normalizeMsisdn(req.msisdn) } });
    if (!user) {
      return release('This number is not registered with Sua.');
    }

    const stateKey = `ussd:${req.sessionId}`;
    const state = (await this.redis.client.get(stateKey)) ?? 'menu';
    const input = (req.message ?? '').trim();
    const isInitiation = !req.type || req.type.toLowerCase() === 'initiation';

    if (isInitiation) {
      await this.redis.client.set(stateKey, 'menu', 'EX', STATE_TTL_SECONDS);
      return respond('Sua\n1. Next session\n2. Last session\n0. Exit');
    }

    if (state.startsWith('last:')) {
      const sessionId = state.slice('last:'.length);
      if (input === '1') {
        await this.confirmAttendance(user.id, sessionId);
        await this.redis.client.del(stateKey);
        return release('Attendance confirmed. Thank you.');
      }
      await this.redis.client.del(stateKey);
      return release('Goodbye.');
    }

    // Main menu selection.
    if (input === '1') {
      await this.redis.client.del(stateKey);
      const next = await this.nextSession(user);
      return release(
        next
          ? `Next session: ${describe(next)}`
          : 'You have no upcoming sessions scheduled.',
      );
    }
    if (input === '2') {
      const last = await this.lastSession(user);
      if (!last) {
        await this.redis.client.del(stateKey);
        return release('No past sessions found.');
      }
      await this.redis.client.set(stateKey, `last:${last.id}`, 'EX', STATE_TTL_SECONDS);
      return respond(`Last session: ${describe(last)}\n1. Confirm attendance\n0. Back`);
    }

    await this.redis.client.del(stateKey);
    return release('Goodbye.');
  }

  private async nextSession(user: User): Promise<Session | null> {
    const contractIds = await this.contractIdsFor(user);
    const where =
      user.role === 'teacher'
        ? { teacherId: user.id, status: In(OPEN_STATUSES), scheduledStart: MoreThanOrEqual(new Date()) }
        : { contractId: In(contractIds), status: In(OPEN_STATUSES), scheduledStart: MoreThanOrEqual(new Date()) };
    if (user.role !== 'teacher' && contractIds.length === 0) {
      return null;
    }
    return this.sessions.findOne({ where, order: { scheduledStart: 'ASC' } });
  }

  private async lastSession(user: User): Promise<Session | null> {
    const contractIds = await this.contractIdsFor(user);
    const where =
      user.role === 'teacher'
        ? { teacherId: user.id, scheduledStart: LessThanOrEqual(new Date()) }
        : { contractId: In(contractIds), scheduledStart: LessThanOrEqual(new Date()) };
    if (user.role !== 'teacher' && contractIds.length === 0) {
      return null;
    }
    return this.sessions.findOne({ where, order: { scheduledStart: 'DESC' } });
  }

  private async contractIdsFor(user: User): Promise<string[]> {
    if (user.role === 'teacher') {
      return [];
    }
    const rows = await this.contracts.find({ where: { parentId: user.id } });
    return rows.map((c) => c.id);
  }

  private async confirmAttendance(userId: string, sessionId: string): Promise<void> {
    await this.audit.record({
      actorId: userId,
      action: 'ussd.attendance_confirmed',
      entityType: 'sessions',
      entityId: sessionId,
      changes: { channel: 'ussd' },
    });
  }
}

function describe(s: Session): string {
  const when = s.scheduledStart.toISOString().replace('T', ' ').slice(0, 16);
  return `${when} UTC — ${s.status}`;
}

function respond(message: string): UssdResponse {
  return { type: 'Response', message };
}

function release(message: string): UssdResponse {
  return { type: 'Release', message };
}

/** Normalise a Hubtel MSISDN (233…, 0…, +233…) to stored E.164 (+233…). */
export function normalizeMsisdn(msisdn: string): string {
  const trimmed = msisdn.trim();
  if (trimmed.startsWith('+')) {
    return trimmed;
  }
  if (trimmed.startsWith('233')) {
    return `+${trimmed}`;
  }
  if (trimmed.startsWith('0')) {
    return `+233${trimmed.slice(1)}`;
  }
  return `+${trimmed}`;
}
