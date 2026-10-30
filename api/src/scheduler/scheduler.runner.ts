import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MAX_TIMER_MS, nextSlot, type ScheduledJob } from './job-schedule';
import { SchedulerLock } from './scheduler-lock';
import { JOBS, SchedulerJobsService } from './scheduler-jobs.service';

/**
 * The scheduler, in this process.
 *
 * It replaces BullMQ, whose idle polling was the whole Redis bill: with the
 * scheduler on, no users and no HTTP traffic, `MONITOR` recorded 49 real client
 * commands every 120s (~1.06M/month) from one worker blocking on `BZPOPMIN` and
 * re-running its scheduling scripts. Timers cost nothing.
 *
 * What the queue was actually providing, and where each part went:
 *
 *   - **timing** → `nextSlot`, which reproduces BullMQ's epoch-slot anchoring
 *     exactly (see `job-schedule.ts` for why that is not `setInterval`);
 *   - **one job at a time** → the promise chain below. BullMQ ran a single
 *     worker at concurrency 1, and the four DAILY jobs all land on the same
 *     00:00 UTC slot, so running them concurrently would be a change, not a
 *     port;
 *   - **not stacking a job behind itself** → `pending`, which stands in for the
 *     fixed `jobId` the repeatable jobs carried;
 *   - **one runner across instances** → `SchedulerLock`;
 *   - **persistence of the next fire time** → deliberately dropped. Every job
 *     is an idempotent catch-up sweep that asks the database what is due, so a
 *     slot missed while the process was down costs latency and nothing else.
 *     BullMQ did not backfill a missed repeat either.
 */
@Injectable()
export class SchedulerRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Scheduler');
  private readonly timers = new Map<ScheduledJob, NodeJS.Timeout>();
  private readonly pending = new Set<ScheduledJob>();
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly jobs: SchedulerJobsService,
    private readonly lock: SchedulerLock,
  ) {}

  onModuleInit(): void {
    const names = Object.keys(JOBS) as ScheduledJob[];
    for (const job of names) this.arm(job, Date.now());
    this.logger.log(`in-process scheduler armed: ${names.length} jobs`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    // Let an in-flight job finish rather than tearing it off mid-transaction.
    await this.chain;
  }

  /** Arm for the first slot strictly after `fromMs` (and after now). */
  private arm(job: ScheduledJob, fromMs: number): void {
    // Advance from whichever is later: the slot just served, or now. The slot
    // alone would walk every missed slot one at a time after the host suspended
    // the process; now alone would let a timer that fires a millisecond early
    // serve the same slot twice.
    this.scheduleAt(job, nextSlot(Math.max(fromMs, Date.now()), JOBS[job].everyMs));
  }

  private scheduleAt(job: ScheduledJob, slot: number): void {
    if (this.stopped) return;
    const delay = Math.min(Math.max(slot - Date.now(), 0), MAX_TIMER_MS);
    this.timers.set(
      job,
      setTimeout(() => {
        // A delay past MAX_TIMER_MS was clamped, so this wake is not the slot:
        // wait again rather than running early. Also covers a timer that fires
        // fractionally before its deadline.
        if (Date.now() < slot) {
          this.scheduleAt(job, slot);
          return;
        }
        this.arm(job, slot); // re-arm FIRST, so a job that throws still has a next run
        this.enqueue(job);
      }, delay),
    );
  }

  private enqueue(job: ScheduledJob): void {
    if (this.stopped) return;
    if (this.pending.has(job)) {
      this.logger.warn(`${job} has not finished its last run — skipping this slot`);
      return;
    }
    this.pending.add(job);
    this.chain = this.chain.then(() => this.runOne(job));
  }

  /**
   * Never rejects. Every later job is queued behind this promise, and an
   * unhandled rejection inside a timer takes the process down.
   */
  private async runOne(job: ScheduledJob): Promise<void> {
    try {
      if (this.stopped) return;
      const started = Date.now();
      const ran = await this.lock.runExclusively(() => JOBS[job].run(this.jobs, new Date()));
      if (ran) this.logger.log(`${job} ran in ${Date.now() - started}ms`);
      else this.logger.debug(`${job} skipped — another instance holds the scheduler lock`);
    } catch (err) {
      this.logger.error(`${job} failed: ${(err as Error).message}`);
    } finally {
      this.pending.delete(job);
    }
  }
}
