import { Injectable, Logger } from '@nestjs/common';
import type { DispatchReport } from '../comms/notifications.service';
import { NotificationsService } from '../comms/notifications.service';
import { ProgressSummaryService } from '../comms/progress-summary.service';
import { RetentionService, type RetentionReport } from '../compliance/retention.service';
import { ContractLifecycleService } from '../contracts/contract-lifecycle.service';
import { MeetingRoomService, type RoomSweepReport } from '../contracts/meeting-rooms/meeting-room.service';
import { MonitoringService } from '../observability/monitoring.service';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { ChildSafetyRenewalService } from '../teachers/child-safety-renewal.service';
import { EscrowLifecycleService } from '../wallet/escrow-lifecycle.service';
import { PayoutService } from '../wallet/payout.service';
import { ReconciliationService } from '../wallet/reconciliation.service';
import { SettlementService } from '../wallet/settlement.service';
import type { ScheduledJob } from './job-schedule';

const GENERATION_HORIZON_DAYS = 28;

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/**
 * What each scheduled job actually does.
 *
 * One definition per job, called by BOTH the timer and the matching
 * `POST /admin/scheduler/*` route — so an operator triggering a job by hand
 * runs byte-for-byte the code the schedule runs. The services themselves are
 * directly tested; this layer only decides what a "job" is.
 *
 * Every method takes `now` so a test can supply a clock. The services were
 * always written that way; only the two call sites hardcoded `new Date()`.
 */
@Injectable()
export class SchedulerJobsService {
  private readonly logger = new Logger('Scheduler');

  constructor(
    private readonly scheduling: SessionSchedulingService,
    private readonly settlement: SettlementService,
    private readonly payouts: PayoutService,
    private readonly reconciliation: ReconciliationService,
    private readonly notifications: NotificationsService,
    private readonly progress: ProgressSummaryService,
    private readonly monitoring: MonitoringService,
    private readonly retention: RetentionService,
    private readonly contractLifecycle: ContractLifecycleService,
    private readonly escrowLifecycle: EscrowLifecycleService,
    private readonly childSafety: ChildSafetyRenewalService,
    private readonly rooms: MeetingRoomService,
  ) {}

  async generate(now = new Date()): Promise<{ generated: number }> {
    const to = new Date(now.getTime() + GENERATION_HORIZON_DAYS * DAY);
    return { generated: await this.scheduling.generateForActiveContracts(now, to) };
  }

  async reminders(now = new Date()): Promise<{ reminded: number }> {
    return { reminded: await this.scheduling.runDueReminders(now) };
  }

  timeouts(now = new Date()) {
    return this.scheduling.sweepTimeouts(now);
  }

  async settle(now = new Date()): Promise<{ verified: number; settled: number }> {
    const verified = await this.settlement.verifyDueSessions(now);
    const settled = await this.settlement.settleDueSessions(now);
    return { verified, settled };
  }

  async autoPayouts(): Promise<{ auto: number; retried: number }> {
    const auto = await this.payouts.autoWithdrawDue();
    const retried = await this.payouts.retryDue();
    return { auto, retried };
  }

  /**
   * No admin route: `GET /admin/reconciliation` already runs this check on
   * demand. The scheduled run is here for the periodic alarm.
   */
  async reconcile(): Promise<{ ok: boolean }> {
    const report = await this.reconciliation.check();
    if (!report.ok) this.logger.error('ledger reconciliation drift detected');
    return { ok: report.ok };
  }

  dispatchNotifications(): Promise<DispatchReport> {
    return this.notifications.dispatchQueued();
  }

  async progressSummaries(now = new Date()): Promise<{ generated: number }> {
    return { generated: await this.progress.generateDue(now) };
  }

  monitor(now = new Date()): ReturnType<MonitoringService['runAll']> {
    return this.monitoring.runAll(now);
  }

  retentionPurge(now = new Date()): Promise<RetentionReport> {
    return this.retention.purgeDue(now);
  }

  escrowBilling(now = new Date()) {
    return this.escrowLifecycle.sweep(now);
  }

  /** Call off lessons about to start that nobody has paid for (decision 2026-11). */
  callOffUnpaid(now = new Date()): Promise<{ calledOff: number; arrangements: number }> {
    return this.escrowLifecycle.callOffUnpaid(now);
  }

  advanceContracts(
    now = new Date(),
  ): Promise<{ toTrial: number; toActive: number; toCompleted: number }> {
    return this.contractLifecycle.advanceDue(now);
  }

  /** Remind approved tutors to re-sign a revised Child Safety policy (decision 6B). */
  childSafetyRenewal(now = new Date()): Promise<{ unsigned: number; notified: number; hidden: number }> {
    return this.childSafety.sweep(now);
  }

  /**
   * Sua's Google Meet rooms (migration 0020): create any an online arrangement
   * is missing, lock any whose arrangement is no longer live, reopen any that is
   * live again. Does nothing without the Google keys.
   */
  meetingRooms(): Promise<RoomSweepReport> {
    return this.rooms.sweep();
  }
}

/**
 * The schedule, as ONE table.
 *
 * `Record<ScheduledJob, …>` is the structural guard: a job added to the union
 * cannot ship without both an interval and something to run, and a job removed
 * from the union cannot leave a dangling timer. The intervals are exactly the
 * ones the BullMQ repeatable jobs carried.
 */
export const JOBS: Record<
  ScheduledJob,
  { everyMs: number; run: (jobs: SchedulerJobsService, now: Date) => Promise<unknown> }
> = {
  'dispatch-notifications': { everyMs: MINUTE, run: (j) => j.dispatchNotifications() },
  timeouts: { everyMs: 5 * MINUTE, run: (j, now) => j.timeouts(now) },
  reminders: { everyMs: 10 * MINUTE, run: (j, now) => j.reminders(now) },
  generate: { everyMs: HOUR, run: (j, now) => j.generate(now) },
  settle: { everyMs: HOUR, run: (j, now) => j.settle(now) },
  'auto-payouts': { everyMs: HOUR, run: (j) => j.autoPayouts() },
  monitor: { everyMs: HOUR, run: (j, now) => j.monitor(now) },
  reconcile: { everyMs: 6 * HOUR, run: (j) => j.reconcile() },
  progress: { everyMs: DAY, run: (j, now) => j.progressSummaries(now) },
  retention: { everyMs: DAY, run: (j, now) => j.retentionPurge(now) },
  'advance-contracts': { everyMs: DAY, run: (j, now) => j.advanceContracts(now) },
  'escrow-billing': { everyMs: DAY, run: (j, now) => j.escrowBilling(now) },
  // Often, because it decides whether a tutor sets off: a lesson still unpaid
  // LESSON_PAYMENT_CUTOFF_HOURS before it starts is called off. Database only at
  // idle — no Redis — so the frequency costs nothing on the metered Redis.
  'call-off-unpaid': { everyMs: 10 * MINUTE, run: (j, now) => j.callOffUnpaid(now) },
  'child-safety-renewal': { everyMs: DAY, run: (j, now) => j.childSafetyRenewal(now) },
  // A room that should be closed (a suspended tutor, an ended arrangement) must
  // not stay open for long, and a failed creation is retried here. One SELECT at
  // idle, no Redis, so the frequency costs nothing on the metered Redis.
  'meeting-rooms': { everyMs: 15 * MINUTE, run: (j) => j.meetingRooms() },
};
