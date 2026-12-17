import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  SYSTEM_SENTINEL_USER_ID,
  type MeetingRoomBy,
  type MeetingRoomStatusDto,
  type NotificationTemplate,
} from '@sua/shared';
import { AuditService } from '../../common/audit.service';
import { NotificationsService } from '../../comms/notifications.service';
import { AppConfigService } from '../../config/app-config.service';
import { Contract, ContractSubject, User, Ward } from '../../database/entities';
import { RedisService } from '../../redis/redis.service';
import { MEETING_ROOM_PROVIDER, type MeetingRoomProvider } from './meeting-room-provider';
import { contractIsLive, LIVE_CONTRACT_STATUSES, roomBy, visibleRoomLink } from './room-visibility';

/** What one call to `reconcile` did. */
export type RoomOutcome = 'created' | 'opened' | 'locked' | 'unchanged' | 'failed';

export interface RoomSweepReport {
  checked: number;
  created: number;
  opened: number;
  locked: number;
  failed: number;
}

/** Most contracts one sweep looks at; the next sweep picks up the rest. */
const SWEEP_LIMIT = 200;
/** How long a run of failures is remembered for. */
const FAILURE_TTL_SECONDS = 7 * 24 * 3600;

/**
 * Sua's own lesson rooms (MEETING_ROOM_PROVIDER=google, migration 0020).
 *
 * One rule, applied to one contract at a time: a contract that is live and has
 * an online lesson line gets an OPEN room; every other contract that has a room
 * gets it LOCKED. `reconcile` brings one contract in line with that rule, and is
 * called wherever a contract changes in a way that matters (a match confirmed, a
 * mode change, a safeguarding freeze or reinstatement, an admin reset). The
 * 15-minute sweep calls it for every contract that is out of line, so a call
 * that failed — Google down, a deploy mid-request — corrects itself.
 *
 * Deliberately idempotent and order-free: it re-reads the contract after every
 * step and stops only when nothing is left to do, so two runs racing each other
 * (a confirmation and the sweep, a freeze and a reinstatement) end with Google
 * in the state the contract's CURRENT status calls for.
 *
 * It never throws from `reconcile` or `sweep`: a failure to create or lock a
 * room must not undo the confirmation or the freeze that asked for it. Failures
 * are logged, retried by the sweep, and reported to admins.
 */
@Injectable()
export class MeetingRoomService {
  private readonly logger = new Logger(MeetingRoomService.name);

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject) private readonly lines: Repository<ContractSubject>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @Optional() @Inject(MEETING_ROOM_PROVIDER) private readonly provider: MeetingRoomProvider | null,
    private readonly config: AppConfigService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  /** Whether new online arrangements get a Sua room. */
  get createsRooms(): boolean {
    return this.config.env.MEETING_ROOM_PROVIDER === 'google' && !!this.provider;
  }

  /** Who provides a contract's room under the current setting. */
  by(contract: Pick<Contract, 'meetingSpace'>): MeetingRoomBy {
    return roomBy(contract, this.config.env.MEETING_ROOM_PROVIDER);
  }

  /** Bring one contract's room in line with its state. Never throws. */
  async reconcile(contractId: string): Promise<RoomOutcome> {
    // With no Google keys there is nothing Sua can open or lock.
    if (!this.provider) return 'unchanged';
    let outcome: RoomOutcome = 'unchanged';
    try {
      // Three passes is ample: each pass either finds nothing to do or does one
      // thing and looks again, and a contract changes state rarely.
      for (let pass = 0; pass < 3; pass++) {
        const c = await this.contracts.findOne({ where: { id: contractId } });
        if (!c) return outcome;
        const wantOpen = contractIsLive(c) && (await this.isOnline(c.id));
        let step: RoomOutcome | null = null;
        let action: 'create' | 'open' | 'lock' = 'create';
        try {
          if (!c.meetingSpace) {
            if (!wantOpen || !this.createsRooms) return outcome;
            action = 'create';
            step = await this.createFor(c);
          } else {
            // A room whose link Sua no longer holds (the tutor's account was
            // erased, say) is closed: nobody should be sent to it.
            const shouldBeOpen = wantOpen && !!c.meetingLink;
            if (shouldBeOpen && c.meetingSpaceLockedAt) {
              action = 'open';
              step = await this.open(c);
            } else if (!shouldBeOpen && !c.meetingSpaceLockedAt) {
              action = 'lock';
              step = await this.lock(c);
            }
          }
        } catch (err) {
          await this.recordFailure(c.id, action, err);
          return 'failed';
        }
        if (step === null) return outcome;
        if (step !== 'unchanged') outcome = step;
      }
      return outcome;
    } catch (err) {
      // A database error: leave it to the sweep.
      this.logger.error(`Lesson room check failed for contract ${contractId}: ${(err as Error).message}`);
      return 'failed';
    }
  }

  /** The 15-minute sweep: every contract whose room is not as it should be. */
  async sweep(): Promise<RoomSweepReport> {
    const report: RoomSweepReport = { checked: 0, created: 0, opened: 0, locked: 0, failed: 0 };
    if (!this.provider) return report;
    const live = LIVE_CONTRACT_STATUSES.map((s) => `'${s}'`).join(', ');
    const online = `EXISTS (SELECT 1 FROM contract_subjects cs WHERE cs.contract_id = c.id AND cs.mode = 'virtual')`;
    const rows: { id: string }[] = await this.contracts.query(
      `SELECT c.id FROM contracts c
        WHERE c.confirmed_by IS NOT NULL AND (
              ($1 AND c.meeting_space IS NULL AND c.status IN (${live}) AND ${online})
           OR (c.meeting_space IS NOT NULL AND c.meeting_space_locked_at IS NOT NULL
               AND c.meeting_link IS NOT NULL AND c.status IN (${live}) AND ${online})
           OR (c.meeting_space IS NOT NULL AND c.meeting_space_locked_at IS NULL
               AND NOT (c.meeting_link IS NOT NULL AND c.status IN (${live}) AND ${online})))
        ORDER BY c.id
        LIMIT ${SWEEP_LIMIT}`,
      [this.createsRooms],
    );
    for (const { id } of rows) {
      report.checked++;
      const outcome = await this.reconcile(id);
      if (outcome !== 'unchanged') report[outcome]++;
    }
    return report;
  }

  /** The admin console's view of one contract's room. Never the link itself. */
  async status(contractId: string): Promise<MeetingRoomStatusDto> {
    const c = await this.contracts.findOne({ where: { id: contractId } });
    if (!c) throw new NotFoundException('Contract not found');
    const online = await this.isOnline(c.id);
    const by = this.by(c);
    const live = contractIsLive(c);
    let status: MeetingRoomStatusDto['status'];
    if (c.meetingSpace) {
      status = c.meetingSpaceLockedAt ? 'locked' : !live || !c.meetingLink ? 'hidden' : 'ready';
    } else if (c.meetingLink) {
      status = !live ? 'hidden' : visibleRoomLink(c) ? 'ready' : 'missing';
    } else if (online && live) {
      status = by === 'sua' ? 'pending' : 'missing';
    } else {
      status = 'none';
    }
    return {
      contractId: c.id,
      by,
      online,
      status,
      setAt: c.meetingLinkSetAt ? c.meetingLinkSetAt.toISOString() : null,
      lockedAt: c.meetingSpaceLockedAt ? c.meetingSpaceLockedAt.toISOString() : null,
    };
  }

  /**
   * Admin: give a live arrangement a new room — when a link has been shared
   * with someone it should not have been, say. Under the Google setting Sua
   * creates a new room and locks the old one; under the tutor setting the
   * tutor's link is cleared and the tutor is asked for a new one.
   */
  async reset(adminId: string, contractId: string, reason: string): Promise<MeetingRoomStatusDto> {
    const c = await this.contracts.findOne({ where: { id: contractId } });
    if (!c) throw new NotFoundException('Contract not found');
    if (!contractIsLive(c)) {
      throw new BadRequestException('This arrangement is not live, so its room is already closed.');
    }
    if (!(await this.isOnline(c.id)) && !c.meetingLink && !c.meetingSpace) {
      throw new BadRequestException('This arrangement has no online lessons.');
    }
    const oldSpace = c.meetingSpace;
    const hadRoom = !!c.meetingLink;

    if (this.createsRooms && this.provider) {
      let room;
      try {
        room = await this.provider.create();
      } catch (err) {
        this.logger.error(`Lesson room reset failed for contract ${c.id}: ${(err as Error).message}`);
        throw new BadGatewayException('Google Meet could not create a new room. Please try again in a few minutes.');
      }
      const qb = this.contracts
        .createQueryBuilder()
        .update(Contract)
        .set({ meetingLink: room.uri, meetingLinkSetAt: new Date(), meetingSpace: room.space, meetingSpaceLockedAt: null })
        .where('id = :id', { id: c.id });
      if (oldSpace) qb.andWhere('meeting_space = :old', { old: oldSpace });
      else qb.andWhere('meeting_space IS NULL');
      const result = await qb.execute();
      if (result.affected !== 1) {
        await this.provider.setOpen(room.space, false).catch(() => undefined);
        throw new ConflictException('The room changed while you were resetting it. Reload and try again.');
      }
      if (oldSpace) await this.closeQuietly(c.id, oldSpace);
    } else {
      // Tutor setting: forget the link (and any Sua room left from when the
      // Google setting was on, closing it if the keys still allow), so the
      // tutor is asked for a new one.
      if (oldSpace) await this.closeQuietly(c.id, oldSpace);
      await this.contracts.update(
        { id: c.id },
        { meetingLink: null, meetingLinkSetAt: null, meetingSpace: null, meetingSpaceLockedAt: null },
      );
    }

    await this.audit.record({
      actorId: adminId,
      action: 'contract.meeting_room_reset',
      entityType: 'contracts',
      entityId: c.id,
      // The reason and what happened — never the link, which is a key to a
      // child's lesson. The old room's id is kept so it can be found at Google.
      changes: { reason, by: this.createsRooms ? 'sua' : 'tutor', hadRoom, oldSpace },
    });
    await this.notifyParties(c, 'lesson_room_changed', { byTutor: !this.createsRooms });
    return this.status(c.id);
  }

  private async createFor(c: Contract): Promise<RoomOutcome> {
    const room = await this.provider!.create();
    const result = await this.contracts
      .createQueryBuilder()
      .update(Contract)
      .set({ meetingLink: room.uri, meetingLinkSetAt: new Date(), meetingSpace: room.space, meetingSpaceLockedAt: null })
      .where('id = :id AND meeting_space IS NULL', { id: c.id })
      .execute();
    if (result.affected !== 1) {
      // Another run attached a room first. This one was never given to anyone;
      // a room cannot be deleted, so close it.
      await this.provider!.setOpen(room.space, false).catch((err: Error) =>
        this.logger.warn(`Could not close a spare room ${room.space}: ${err.message}`),
      );
      return 'unchanged';
    }
    // A tutor's link the room replaces (when the setting is switched on with
    // live arrangements that already have one): both parties must learn that
    // the old link is no longer where the lesson is.
    const replaced = !!c.meetingLink;
    await this.audit.record({
      actorId: SYSTEM_SENTINEL_USER_ID,
      action: 'contract.meeting_room_created',
      entityType: 'contracts',
      entityId: c.id,
      changes: { space: room.space, replacedTutorLink: replaced },
    });
    await this.notifyParties(c, replaced ? 'lesson_room_changed' : 'lesson_room_ready', { byTutor: false });
    await this.clearFailures(c.id);
    return 'created';
  }

  private async lock(c: Contract): Promise<RoomOutcome> {
    const space = c.meetingSpace!;
    await this.provider!.setOpen(space, false);
    // Anyone still in a call (a suspended tutor mid-lesson) is removed. The room
    // is already closed by the line above, so a failure here is logged, not fatal.
    await this.provider!.endCall(space).catch((err: Error) =>
      this.logger.warn(`Could not end the call in ${space}: ${err.message}`),
    );
    await this.contracts.update({ id: c.id, meetingSpace: space }, { meetingSpaceLockedAt: new Date() });
    await this.audit.record({
      actorId: SYSTEM_SENTINEL_USER_ID,
      action: 'contract.meeting_room_locked',
      entityType: 'contracts',
      entityId: c.id,
      changes: { space, status: c.status },
    });
    await this.clearFailures(c.id);
    return 'locked';
  }

  private async open(c: Contract): Promise<RoomOutcome> {
    const space = c.meetingSpace!;
    await this.provider!.setOpen(space, true);
    await this.contracts.update({ id: c.id, meetingSpace: space }, { meetingSpaceLockedAt: null });
    await this.audit.record({
      actorId: SYSTEM_SENTINEL_USER_ID,
      action: 'contract.meeting_room_opened',
      entityType: 'contracts',
      entityId: c.id,
      changes: { space },
    });
    await this.clearFailures(c.id);
    return 'opened';
  }

  /** Close a room that is being replaced. A failure is reported, never thrown. */
  private async closeQuietly(contractId: string, space: string): Promise<void> {
    if (!this.provider) return;
    try {
      await this.provider.setOpen(space, false);
      await this.provider.endCall(space).catch(() => undefined);
    } catch (err) {
      await this.recordFailure(contractId, 'lock', err);
    }
  }

  private async isOnline(contractId: string): Promise<boolean> {
    return (await this.lines.count({ where: { contractId, mode: 'virtual' } })) > 0;
  }

  /**
   * A room that will not CLOSE is a safeguarding matter — the arrangement has
   * ended or the tutor is suspended, and the room is still open — so admins are
   * told at once. A room that will not be CREATED gets one more try (the next
   * sweep, 15 minutes later) before anyone is paged.
   */
  private async recordFailure(contractId: string, action: 'create' | 'open' | 'lock', err: unknown): Promise<void> {
    this.logger.error(`Lesson room ${action} failed for contract ${contractId}: ${(err as Error)?.message ?? err}`);
    let failures = 1;
    try {
      const key = `meetroom:fail:${contractId}`;
      failures = await this.redis.client.incr(key);
      await this.redis.client.expire(key, FAILURE_TTL_SECONDS);
    } catch {
      // No Redis: treat it as the first failure and fall through.
    }
    if (action === 'create' && failures < 2) return;
    try {
      const day = new Date().toISOString().slice(0, 10);
      const fresh = await this.redis.client.set(`meetroom:alert:${contractId}:${action}:${day}`, '1', 'EX', 86_400, 'NX');
      if (fresh !== 'OK') return;
    } catch {
      // No Redis to de-duplicate with: an extra alert beats a missing one.
    }
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    await this.notifications.recordMany(
      admins.map((a) => ({ userId: a.id, template: 'ops_meeting_room_failed', payload: { contractId, action } })),
    );
  }

  private async clearFailures(contractId: string): Promise<void> {
    await this.redis.client.del(`meetroom:fail:${contractId}`).catch(() => undefined);
  }

  private async notifyParties(c: Contract, template: NotificationTemplate, extra: Record<string, unknown>): Promise<void> {
    const line = await this.lines.findOne({ where: { contractId: c.id }, order: { id: 'ASC' } });
    const ward = line ? await this.wards.findOne({ where: { id: line.wardId } }) : null;
    // First name only: this text can go out by SMS.
    const wardName = ward?.fullName?.trim().split(/\s+/)[0];
    const base = { contractId: c.id, ...(wardName ? { wardName } : {}), ...extra };
    await this.notifications.recordMany([
      { userId: c.parentId, template, payload: { ...base, audience: 'parent' } },
      { userId: c.teacherId, template, payload: { ...base, audience: 'teacher' } },
    ]);
  }
}
