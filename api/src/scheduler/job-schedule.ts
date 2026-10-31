import type { SchedulerJob } from '@sua/shared';

/**
 * Every job the in-process scheduler runs.
 *
 * All but one are also `POST /admin/scheduler/*` triggers, so the names come
 * from the shared `SchedulerJob` union and the HTTP route and the timed run are
 * the same identifier. Before this they were two tables with two spellings —
 * the queue said `autopayouts` and `notifications` where the routes said
 * `auto-payouts` and `dispatch-notifications` — which is the hand-maintained
 * copy this codebase keeps having to re-sync.
 *
 * `reconcile` is the one addition: the console already has
 * `GET /admin/reconciliation`, which runs the identical check on demand, so a
 * POST trigger would be a second button for the same thing. The scheduled run
 * exists for the periodic ALERT, not for the check.
 */
export type ScheduledJob = SchedulerJob | 'reconcile';

/**
 * `setTimeout` stores its delay in a signed 32-bit int. Anything larger
 * overflows and fires IMMEDIATELY — a one-week job would become a hot loop.
 * Nothing here is close (the longest is 24h), but the clamp is what stops that
 * from being a trap for whoever adds the first weekly job.
 */
export const MAX_TIMER_MS = 2_147_483_647;

/**
 * The next wall-clock slot at or after `fromMs`, strictly in the future.
 *
 * This reproduces BullMQ's own `getNextMillis` for `repeat: { every }`, read
 * out of the installed source and then executed to confirm it:
 *
 *     Math.floor(millis / every) * every + every
 *
 * so slots are anchored to the UNIX epoch, not to boot time. Hourly jobs fire
 * on the hour and daily jobs at 00:00 UTC, whichever minute the process
 * happened to start.
 *
 * That anchoring is the reason this is not a plain `setInterval(fn, every)`.
 * With interval-from-boot, a service that restarts more often than its longest
 * job — a deploy, a crash, a host moving the container — would run the four
 * DAILY sweeps (progress, retention, advance-contracts, escrow-billing)
 * **never**, because the clock restarts before it ever reaches 24h. Anchoring
 * to the slot makes the schedule a property of the calendar instead of the
 * uptime.
 *
 * A slot missed while the process was down is NOT backfilled, which is also
 * what BullMQ did: every job here is an idempotent catch-up sweep that asks the
 * database what is due, so the following run picks up whatever the missed one
 * would have done. The cost of a missed slot is latency, never a lost effect.
 */
export function nextSlot(fromMs: number, everyMs: number): number {
  return Math.floor(fromMs / everyMs) * everyMs + everyMs;
}
