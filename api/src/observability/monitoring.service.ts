import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { RESOLVABLE_STUCK_STATUSES, type SessionStatus } from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { Payout, Session, User } from '../database/entities';
import { RedisService } from '../redis/redis.service';
import { RefundsService } from '../wallet/refunds.service';
import {
  SETTLE_FAILURE_KEY_GLOB,
  SETTLE_MAX_ATTEMPTS,
  sessionIdFromFailureKey,
  settleReasonKey,
} from '../wallet/settle-guard';

const ALERT_DEDUP_TTL_SECONDS = 86_400; // don't re-alert the same stuck session within a day
/** SCAN page size — the counter keyspace is small, this just bounds any one round trip. */
const SCAN_COUNT = 200;

/**
 * Operational monitoring (Phase 8): surfaces conditions that need a human —
 * sessions stuck `open` past their end, payouts in the failed queue, settlements
 * the sweep has abandoned, and refunds owed to families that nobody is sending.
 * Alerts are recorded as admin notifications (critical → SMS fan-out) plus a
 * structured `alert.*` log line, de-duped in Redis so a repeatable job doesn't
 * spam.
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
    private readonly refunds: RefundsService,
  ) {}

  /** Alert admins about sessions still open well past their scheduled end. */
  async detectStuckSessions(now: Date = new Date()): Promise<number> {
    // Both stuck states, not just `open`. A `closed` session is the WORSE case —
    // the state machine gives it one exit and only the tutor can take it, so a
    // removed tutor's lesson is frozen with no transition available at all — and
    // it was the one nothing ever looked at. Kept in step with the statuses
    // `adminResolveStuck` can act on, or the alert points at a session ops
    // cannot resolve, or stays silent about one they could.
    const cutoff = new Date(now.getTime() - this.config.env.STUCK_SESSION_HOURS * 3_600_000);
    const stuck = await this.sessions.find({
      where: (RESOLVABLE_STUCK_STATUSES as readonly SessionStatus[]).map((status) => ({
        status,
        scheduledEnd: LessThan(cutoff),
      })),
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
    return this.sessions.count({
      where: (RESOLVABLE_STUCK_STATUSES as readonly SessionStatus[]).map((status) => ({
        status,
        scheduledEnd: LessThan(cutoff),
      })),
    });
  }

  /**
   * Sessions the settle sweep has given up on.
   *
   * `guardRow` quarantines a row after `SETTLE_MAX_ATTEMPTS` so one poisoned
   * session cannot abort every teacher's payout — but until now that was
   * SILENT. The money simply stops: the tutor is never paid, the family's
   * escrow stays locked, and because nothing was posted **reconciliation still
   * reads zero drift**, so the one check an operator trusts says everything is
   * fine. The counter's TTL then re-admits the row a week later to fail again.
   * Nothing short of reading the log stream surfaced any of it.
   */
  async detectQuarantinedSettlements(): Promise<number> {
    const stuck = await this.quarantinedSessionIds();
    if (stuck.length === 0) {
      return 0;
    }
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    let alerted = 0;
    for (const sessionId of stuck) {
      const fresh = await this.redis.client.set(
        `alert:quarantine:${sessionId}`,
        '1',
        'EX',
        ALERT_DEDUP_TTL_SECONDS,
        'NX',
      );
      if (fresh === null) continue;
      const reason = (await this.redis.client.get(settleReasonKey(sessionId))) ?? 'unknown';
      this.logger.error(`alert.settlement_quarantined session=${sessionId} reason=${reason}`);
      await this.notifications.recordMany(
        admins.map((a) => ({
          userId: a.id,
          template: 'ops_settlement_stuck' as const,
          payload: { sessionId, reason },
        })),
      );
      alerted += 1;
    }
    return alerted;
  }

  /** Passive count of quarantined settlements (for the metrics snapshot — no alert). */
  async countQuarantined(): Promise<number> {
    return (await this.quarantinedSessionIds()).length;
  }

  /**
   * Scan the settle-failure counters for rows that have exhausted their attempts.
   *
   * SCAN rather than KEYS: KEYS blocks Redis for the whole keyspace, and this
   * runs on a schedule against the same instance that serves OTP challenges and
   * the virtual-join window.
   */
  private async quarantinedSessionIds(): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await this.redis.client.scan(
        cursor,
        'MATCH',
        SETTLE_FAILURE_KEY_GLOB,
        'COUNT',
        SCAN_COUNT,
      );
      cursor = next;
      keys.push(...batch);
    } while (cursor !== '0');
    if (keys.length === 0) return [];
    const counts = await this.redis.client.mget(...keys);
    return keys
      .filter((_, i) => Number(counts[i] ?? 0) >= SETTLE_MAX_ATTEMPTS)
      .map(sessionIdFromFailureKey);
  }

  /**
   * Money owed back to families that nobody is sending.
   *
   * Paying a refund is a MANUAL mobile-money transfer, so the queue only moves
   * when a human opens it — and nothing anywhere watched it. Three distinct ways
   * that goes wrong, all silent:
   *
   *  - **Ageing.** A refund sits owed indefinitely. The family is told it is
   *    coming and then simply waits.
   *  - **Stuck.** `markFailed` moves no money, so the obligation stands and the
   *    cash is still in `refund_clearing` — but the row leaves the active queue.
   *  - **Drift.** `refund_clearing` holds more than this queue accounts for, i.e.
   *    a credit exists with no obligation row behind it. That is the one signal
   *    that the worklist is incomplete rather than merely empty.
   *
   * Reconciliation reads green through every one of them: the books balance
   * whether or not a family is ever actually paid.
   */
  async detectRefundBacklog(now: Date = new Date()): Promise<number> {
    const s = await this.refunds.summary('GHS', now);
    const reasons: string[] = [];
    if (s.staleCount > 0) {
      reasons.push(`${s.staleCount} owed over ${this.config.env.REFUND_ALERT_AFTER_HOURS}h`);
    }
    if (s.stuckCount > 0) reasons.push(`${s.stuckCount} could not be sent`);
    if (s.driftMinor !== 0) reasons.push(`ledger drift ${s.driftMinor}`);
    if (reasons.length === 0) return 0;

    const reason = reasons.join('; ');
    // De-duped on the REASON, not just a flag: a backlog that grows or changes
    // shape raises a fresh alert, while an unchanged one stays quiet for a day.
    const fresh = await this.redis.client.set(
      `alert:refunds:${reason}`,
      '1',
      'EX',
      ALERT_DEDUP_TTL_SECONDS,
      'NX',
    );
    if (fresh === null) return 0;

    this.logger.error(`alert.refund_backlog ${reason}`);
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    await this.notifications.recordMany(
      admins.map((a) => ({
        userId: a.id,
        template: 'ops_refund_backlog' as const,
        payload: {
          reason,
          staleCount: s.staleCount,
          stuckCount: s.stuckCount,
          driftMinor: s.driftMinor,
          owedMinor: s.owedMinor,
        },
      })),
    );
    return 1;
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
  async runAll(now: Date = new Date()): Promise<{
    stuckSessions: number;
    failedPayouts: number;
    quarantinedSettlements: number;
    refundBacklog: number;
  }> {
    const [stuckSessions, failedPayouts, quarantinedSettlements, refundBacklog] = await Promise.all([
      this.detectStuckSessions(now),
      this.detectFailedPayouts(),
      this.detectQuarantinedSettlements(),
      this.detectRefundBacklog(now),
    ]);
    return { stuckSessions, failedPayouts, quarantinedSettlements, refundBacklog };
  }
}
