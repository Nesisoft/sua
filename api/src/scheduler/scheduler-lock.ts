import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * Namespace for Sua's advisory locks — ASCII "SUAS", so it cannot collide with
 * a key some other tool picked. Postgres takes this pair as two int4s, which is
 * deliberate: the single-bigint form would need a key above 2^53 to be as
 * distinctive, and JavaScript cannot carry that precisely.
 */
export const LOCK_NAMESPACE = 0x53554153;
/** Object 1 in that namespace: "the scheduler is running somewhere". */
export const SCHEDULER_LOCK_ID = 1;
/**
 * Object 2: "someone is recording money moved in or out of the gateway". Taken
 * per transaction (`pg_advisory_xact_lock`) by `TreasuryMovementsService`. Listed
 * here so every object in the namespace is in one place.
 */
export const TREASURY_MOVEMENT_LOCK_ID = 2;

/**
 * Only one process runs scheduled jobs, even if two have the scheduler enabled.
 *
 * This replaces the one thing BullMQ gave us beyond timing. Its single
 * concurrency-1 worker meant a job never ran twice at once, and at least one
 * job depends on that: `NotificationsService.dispatchQueued` reads
 * `{ status: 'queued' }` and dispatches, with **no atomic claim** — so two
 * concurrent sweeps select the same rows and send the same SMS twice. Dropping
 * the queue without replacing this would have been a regression, not a saving.
 *
 * A Postgres advisory lock is the cheap form of that: no table, no migration,
 * no polling, and — unlike BullMQ's Redis locking — no cost at all while idle,
 * which is the entire point of this change. The lock is released when the
 * holder's connection closes, so an instance that dies mid-job frees it with no
 * lease, heartbeat or expiry to tune.
 *
 * **Session-level, not transaction-level, on purpose.** `pg_try_advisory_xact_lock`
 * would release itself at commit, but it needs a transaction open around the
 * whole job — and the jobs run their own transactions on their own pooled
 * connections, so the wrapper would not nest with them. It would merely hold a
 * connection `idle in transaction` for minutes, pinning a snapshot and blocking
 * vacuum.
 *
 * **It fails in the safe direction.** Anything unexpected means the run is
 * skipped, never doubled: every job is an idempotent catch-up sweep, so a
 * skipped tick costs latency and the next one does the work.
 */
@Injectable()
export class SchedulerLock {
  private readonly logger = new Logger('SchedulerLock');

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Runs `fn` iff this process can take the lock. Returns false when another
   * holder has it — which is a normal outcome, not an error.
   */
  async runExclusively(fn: () => Promise<unknown>): Promise<boolean> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const rows = (await runner.query('SELECT pg_try_advisory_lock($1, $2) AS locked', [
        LOCK_NAMESPACE,
        SCHEDULER_LOCK_ID,
      ])) as { locked: boolean }[];
      if (rows[0]?.locked !== true) return false;

      try {
        await fn();
        return true;
      } finally {
        // Its own catch: an unlock that throws must not mask the job's own
        // error, and the connection it failed on is already broken. The lock is
        // advisory, so the worst case is that this instance stops scheduling
        // until it restarts — the skip direction, not the double-run one.
        try {
          await runner.query('SELECT pg_advisory_unlock($1, $2)', [
            LOCK_NAMESPACE,
            SCHEDULER_LOCK_ID,
          ]);
        } catch (err) {
          this.logger.error(`could not release the scheduler lock: ${(err as Error).message}`);
        }
      }
    } finally {
      await runner.release();
    }
  }
}
