import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { Payout, Session, User } from '../database/entities';
import { RedisService } from '../redis/redis.service';

const ALERT_DEDUP_TTL_SECONDS = 86_400; // don't re-alert the same stuck session within a day

/**
 * Operational monitoring (Phase 8): surfaces conditions that need a human —
 * sessions stuck `open` past their end, and payouts in the failed queue. Alerts
 * are recorded as admin notifications (critical → SMS fan-out) plus a structured
 * `alert.*` log line. Stuck-session alerts are de-duped in Redis so a repeatable
 * job doesn't spam.
 */
@Injectable()
export class MonitoringService {
  private readonly logger = new Logger('Monitoring');

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly notifications: NotificationsService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  /** Alert admins about sessions still open well past their scheduled end. */
  async detectStuckSessions(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.env.STUCK_SESSION_HOURS * 3_600_000);
    const stuck = await this.sessions.find({
      where: { status: 'open', scheduledEnd: LessThan(cutoff) },
    });
    if (stuck.length === 0) {
      return 0;
    }
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    let alerted = 0;
    for (const s of stuck) {
      // NX de-dupe: only the first observation within the TTL raises an alert.
      const fresh = await this.redis.client.set(
        `alert:stuck:${s.id}`,
        '1',
        'EX',
        ALERT_DEDUP_TTL_SECONDS,
        'NX',
      );
      if (fresh === null) continue;
      this.logger.warn(`alert.stuck_session session=${s.id} scheduledEnd=${s.scheduledEnd.toISOString()}`);
      await this.notifications.recordMany(
        admins.map((a) => ({ userId: a.id, template: 'ops_stuck_session', payload: { sessionId: s.id } })),
      );
      alerted += 1;
    }
    return alerted;
  }

  /** Passive count of stuck sessions (for the metrics snapshot — no alert). */
  countStuck(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.env.STUCK_SESSION_HOURS * 3_600_000);
    return this.sessions.count({ where: { status: 'open', scheduledEnd: LessThan(cutoff) } });
  }

  /** Count payouts sitting in the manual fallback queue; log an alert if any. */
  async detectFailedPayouts(): Promise<number> {
    const failed = await this.payouts.count({ where: { status: 'failed' } });
    if (failed > 0) {
      this.logger.warn(`alert.failed_payouts count=${failed}`);
    }
    return failed;
  }

  /** Run all monitors (scheduler `monitor` job). */
  async runAll(now: Date = new Date()): Promise<{ stuckSessions: number; failedPayouts: number }> {
    const [stuckSessions, failedPayouts] = await Promise.all([
      this.detectStuckSessions(now),
      this.detectFailedPayouts(),
    ]);
    return { stuckSessions, failedPayouts };
  }
}
