import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Repository } from 'typeorm';
import {
  RESOLVABLE_STUCK_STATUSES,
  safeguardingBreach,
  welfareReportBreach,
  type SafeguardingSlaBreach,
  type SafeguardingSlaTargets,
  type SessionStatus,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { Payout, SafeguardingCase, Session, User, WelfareReport } from '../database/entities';
import { RedisService } from '../redis/redis.service';
import { TreasuryService } from '../wallet/treasury.service';
import { PayoutControlService } from '../wallet/payout-control.service';
import { PayoutService } from '../wallet/payout.service';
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
    @InjectRepository(SafeguardingCase) private readonly cases: Repository<SafeguardingCase>,
    @InjectRepository(WelfareReport) private readonly welfareReports: Repository<WelfareReport>,
    private readonly notifications: NotificationsService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
    private readonly refunds: RefundsService,
    private readonly treasury: TreasuryService,
    private readonly payouts2: PayoutService,
    private readonly payoutControl: PayoutControlService,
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

  /**
   * Payouts sitting in the manual fallback queue — money a tutor asked for and
   * has not received.
   *
   * This was the ONLY monitor in this file that paged nobody: it counted the rows
   * and wrote one `logger.warn`, while every sibling recorded an admin
   * notification. So the one queue that represents a person waiting for their own
   * money was the one nothing told an operator about.
   */
  async detectFailedPayouts(): Promise<number> {
    const failed = await this.payouts.count({ where: { status: 'failed' } });
    if (failed === 0) return 0;
    this.logger.warn(`alert.failed_payouts count=${failed}`);
    await this.pageAdmins(`payouts:failed:${failed}`, 'ops_payouts_failed', { failedCount: failed });
    return failed;
  }

  /**
   * Can Sua actually pay the people it owes?
   *
   * Teacher payouts are gateway transfers drawn from the gateway balance, so
   * that balance is the hard ceiling on every withdrawal. Nothing watched it: a
   * dry balance produced refused transfers, a failure SMS to each tutor, and a
   * green reconciliation report, because the books balance whether or not the
   * money exists.
   *
   * Two distinct conditions, because they need different responses:
   *  - HELD PAYOUTS: someone asked for their money and it is parked. Act now.
   *  - THIN COVER: the balance is below what every tutor could withdraw today
   *    (plus `TREASURY_FLOOR_MINOR`). Nobody is stuck yet; top up before they are.
   *
   * A balance that could not be READ is deliberately NOT an alert here — the
   * treasury card reports `readError`, and paging the on-call because one HTTP
   * call failed is how an alarm gets muted.
   */
  async detectTreasuryShortfall(): Promise<number> {
    const [position, held] = await Promise.all([
      this.treasury.position(),
      this.payouts2.listHeldForFunding(),
    ]);
    if (position.balanceMinor === null) return 0; // cannot say ≠ empty
    const cover = position.withdrawableNowMinor + this.config.env.TREASURY_FLOOR_MINOR;
    const reasons: string[] = [];
    if (held.length > 0) {
      const heldMinor = held.reduce((t, p) => t + p.amountMinor, 0);
      reasons.push(`${held.length} withdrawal(s) held, ${heldMinor} waiting`);
    }
    if (position.balanceMinor < cover) {
      reasons.push(`balance ${position.balanceMinor} below the ${cover} tutors could withdraw today`);
    }
    if (reasons.length === 0) return 0;
    const reason = reasons.join('; ');
    this.logger.error(`alert.treasury_short ${reason}`);
    return this.pageAdmins(`treasury:${reason}`, 'ops_treasury_short', {
      reason,
      balanceMinor: position.balanceMinor,
      withdrawableNowMinor: position.withdrawableNowMinor,
      heldCount: held.length,
    });
  }

  /**
   * Automatic payouts left switched off.
   *
   * Switching them off pages the team once, at the time. That is not enough on
   * its own: a pause that one operator forgets stops every tutor's pay with no
   * further signal, and the tutors just see "being checked". So after the first
   * 24 hours this re-pages once a day — the dedupe key carries the day count,
   * which is what makes it fire again each day rather than once ever.
   */
  async detectPayoutsPaused(now: Date = new Date()): Promise<number> {
    const state = await this.payoutControl.state();
    if (state.automatic || !state.since) return 0;
    const hours = Math.floor((now.getTime() - new Date(state.since).getTime()) / 3_600_000);
    if (hours < 24) return 0;
    const waiting = await this.payouts2.countAwaitingReview();
    this.logger.warn(`alert.payouts_paused for ${hours}h, ${waiting} waiting`);
    return this.pageAdmins(`payouts-paused:${state.since}:day${Math.floor(hours / 24)}`, 'ops_payouts_paused', {
      byName: state.byName,
      reason: state.reason,
      hours,
      waiting,
    });
  }

  /**
   * Notify every admin once per `ALERT_DEDUP_TTL_SECONDS`, keyed on the REASON.
   *
   * Keying on the reason rather than a flag is what lets a situation that grows
   * or changes shape raise a fresh alert while an unchanged one stays quiet —
   * the pattern `detectRefundBacklog` established.
   */
  private async pageAdmins(
    key: string,
    template: 'ops_treasury_short' | 'ops_payouts_failed' | 'ops_payouts_paused',
    payload: Record<string, unknown>,
  ): Promise<number> {
    const fresh = await this.redis.client.set(`alert:${key}`, '1', 'EX', ALERT_DEDUP_TTL_SECONDS, 'NX');
    if (fresh === null) return 0;
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    await this.notifications.recordMany(admins.map((a) => ({ userId: a.id, template, payload })));
    return 1;
  }

  /** Run all monitors (scheduler `monitor` job). */
  /** The approved internal targets, read from env so ops can retune without a deploy. */
  private slaTargets(): SafeguardingSlaTargets {
    const e = this.config.env;
    return {
      safetyAckHours: e.SAFEGUARDING_ACK_HOURS_SAFETY,
      safetyReviewHours: e.SAFEGUARDING_REVIEW_HOURS_SAFETY,
      safetyDecisionWorkingDays: e.SAFEGUARDING_DECISION_WORKING_DAYS_SAFETY,
      conductAckHours: e.SAFEGUARDING_ACK_HOURS_CONDUCT,
      conductDecisionWorkingDays: e.SAFEGUARDING_DECISION_WORKING_DAYS_CONDUCT,
      welfareReportReviewHours: e.WELFARE_REPORT_REVIEW_HOURS,
    };
  }

  /**
   * Open safeguarding work that has passed its internal target.
   *
   * This is the only monitor whose subject is a child rather than money, and it
   * is the one where silence is most expensive: a welfare report nobody has
   * opened looks exactly like one nobody received. Everything else here can be
   * reconstructed from the ledger after the fact; this cannot.
   *
   * Both queues, one alert shape. The alert names the queue, the stage and the
   * age — never the category, the tutor or the child: an admin SMS is read on a
   * lock screen, and the narrative is encrypted at rest precisely so it does not
   * leak into places like this.
   */
  async detectSafeguardingOverdue(now: Date = new Date()): Promise<number> {
    const targets = this.slaTargets();
    const breaches = await this.safeguardingBreaches(targets, now);
    if (breaches.length === 0) return 0;

    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    let alerted = 0;
    for (const { kind, breach } of breaches) {
      // De-duped on the STAGE as well as the id: a case that slips from
      // `acknowledge` to `decide` is new information and should alert again,
      // while one sitting at the same stage should stay quiet for the day.
      const fresh = await this.redis.client.set(
        `alert:sla:${kind}:${breach.id}:${breach.stage}`,
        '1',
        'EX',
        ALERT_DEDUP_TTL_SECONDS,
        'NX',
      );
      if (fresh === null) continue;
      this.logger.warn(
        `alert.safeguarding_overdue kind=${kind} id=${breach.id} stage=${breach.stage} ageHours=${breach.ageHours} targetHours=${breach.targetHours}`,
      );
      await this.notifications.recordMany(
        admins.map((a) => ({
          userId: a.id,
          template: 'ops_safeguarding_overdue' as const,
          payload: {
            kind,
            stage: breach.stage,
            ageHours: breach.ageHours,
            targetHours: breach.targetHours,
          },
        })),
      );
      alerted += 1;
    }
    return alerted;
  }

  /** Passive count for the metrics snapshot — same rules, no alert, no de-dupe. */
  async countSafeguardingOverdue(now: Date = new Date()): Promise<number> {
    return (await this.safeguardingBreaches(this.slaTargets(), now)).length;
  }

  /**
   * Both queues' open work, run through the shared pure SLA rules.
   *
   * Only UNRESOLVED rows are loaded: a resolved item can never breach, and the
   * resolved set grows without bound while the open set is what an operator can
   * actually act on.
   */
  private async safeguardingBreaches(
    targets: SafeguardingSlaTargets,
    now: Date,
  ): Promise<{ kind: 'case' | 'welfare_report'; breach: SafeguardingSlaBreach }[]> {
    const [cases, reports] = await Promise.all([
      this.cases.find({ where: { resolvedAt: IsNull() } }),
      this.welfareReports.find({ where: { resolvedAt: IsNull() } }),
    ]);

    const out: { kind: 'case' | 'welfare_report'; breach: SafeguardingSlaBreach }[] = [];
    for (const c of cases) {
      const breach = safeguardingBreach(
        {
          id: c.id,
          createdAt: c.createdAt,
          assignedTo: c.assignedTo,
          resolvedAt: c.resolvedAt,
          severity: c.severity === 'senior_escalation' ? 'senior_escalation' : 'standard',
        },
        targets,
        now,
      );
      if (breach) out.push({ kind: 'case', breach });
    }
    for (const r of reports) {
      const breach = welfareReportBreach(
        { id: r.id, createdAt: r.createdAt, resolvedAt: r.resolvedAt },
        targets,
        now,
      );
      if (breach) out.push({ kind: 'welfare_report', breach });
    }
    return out;
  }

  async runAll(now: Date = new Date()): Promise<{
    stuckSessions: number;
    failedPayouts: number;
    quarantinedSettlements: number;
    refundBacklog: number;
    safeguardingOverdue: number;
    treasuryShort: number;
    payoutsPaused: number;
  }> {
    const [
      stuckSessions,
      failedPayouts,
      quarantinedSettlements,
      refundBacklog,
      safeguardingOverdue,
      treasuryShort,
      payoutsPaused,
    ] = await Promise.all([
        this.detectStuckSessions(now),
        this.detectFailedPayouts(),
        this.detectQuarantinedSettlements(),
        this.detectRefundBacklog(now),
        this.detectSafeguardingOverdue(now),
        this.detectTreasuryShortfall(),
        this.detectPayoutsPaused(now),
      ]);
    return {
      stuckSessions,
      failedPayouts,
      quarantinedSettlements,
      refundBacklog,
      safeguardingOverdue,
      treasuryShort,
      payoutsPaused,
    };
  }
}
