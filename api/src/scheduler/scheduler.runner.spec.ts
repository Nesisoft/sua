import { Logger } from '@nestjs/common';
import { JOBS, SchedulerJobsService } from './scheduler-jobs.service';
import type { SchedulerLock } from './scheduler-lock';
import { SchedulerRunner } from './scheduler.runner';

const MINUTE = 60_000;
const HOUR = 3_600_000;

/**
 * The behaviour BullMQ was providing, now that nothing external provides it.
 *
 * The fake job service is built from the REAL class's prototype, so a renamed
 * method cannot quietly leave a job calling nothing — the counts would drop to
 * zero and every test here would fail.
 */
const METHODS = Object.getOwnPropertyNames(SchedulerJobsService.prototype).filter(
  (n) => n !== 'constructor',
);

function fakeJobs(impl: () => Promise<unknown> = async () => ({})) {
  const calls: Record<string, number> = {};
  const obj: Record<string, unknown> = {};
  for (const name of METHODS) {
    obj[name] = () => {
      calls[name] = (calls[name] ?? 0) + 1;
      return impl();
    };
  }
  return {
    jobs: obj as unknown as SchedulerJobsService,
    calls,
    total: () => Object.values(calls).reduce((a, b) => a + b, 0),
  };
}

const allowingLock = () => ({
  runExclusively: jest.fn(async (fn: () => Promise<unknown>) => {
    await fn();
    return true;
  }),
});

describe('SchedulerRunner', () => {
  let runner: SchedulerRunner | undefined;
  let errors: string[];
  let warns: string[];

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(Date.parse('2026-01-01T00:00:00.000Z'));
    errors = [];
    warns = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m) => void warns.push(String(m)));
    jest.spyOn(Logger.prototype, 'error').mockImplementation((m) => void errors.push(String(m)));
  });

  afterEach(async () => {
    await runner?.onModuleDestroy();
    runner = undefined;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('wires every job to its own distinct service method', () => {
    // A copy-paste in the JOBS table would silently run the wrong sweep on a
    // job's schedule, and nothing else here would notice: the counts would
    // still add up, only the names would collapse.
    const f = fakeJobs();
    for (const def of Object.values(JOBS)) void def.run(f.jobs, new Date());
    expect(Object.keys(f.calls).sort()).toHaveLength(Object.keys(JOBS).length);
    expect(f.total()).toBe(Object.keys(JOBS).length);
  });

  it('does not run anything on boot, then fires on the slot', async () => {
    // Running on boot would turn a crash-loop into a sweep storm, and BullMQ
    // did not do it either: a repeatable job's first fire is the next slot.
    const f = fakeJobs();
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();
    expect(f.total()).toBe(0);

    await jest.advanceTimersByTimeAsync(MINUTE - 1);
    expect(f.total()).toBe(0);

    await jest.advanceTimersByTimeAsync(1);
    expect(f.calls.dispatchNotifications).toBe(1);
    expect(f.total()).toBe(1); // nothing else is due a minute in
  });

  it('fires the daily jobs at the next 00:00 UTC, not 24h after boot', async () => {
    // THE regression this port could introduce. With setInterval-from-boot a
    // service that restarts more often than daily would run these never; the
    // four of them are progress, retention, advance-contracts and escrow-billing.
    jest.setSystemTime(Date.parse('2026-01-01T23:00:00.000Z'));
    const f = fakeJobs();
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(HOUR);

    expect(f.calls.progressSummaries).toBe(1);
    expect(f.calls.retentionPurge).toBe(1);
    expect(f.calls.advanceContracts).toBe(1);
    expect(f.calls.escrowBilling).toBe(1);
  }, 30_000);

  it('runs one job at a time, as the concurrency-1 worker did', async () => {
    // All four daily jobs share the 00:00 UTC slot, so overlapping them would
    // be a change of behaviour, not a port.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const f = fakeJobs(() => gate);
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(HOUR);
    expect(f.total()).toBe(1); // an hour of due slots, one job actually started

    release();
    await jest.advanceTimersByTimeAsync(0);
  }, 30_000);

  it('does not stack a slow job behind itself', async () => {
    // Stands in for the fixed `jobId` the repeatable jobs carried.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const f = fakeJobs(() => gate);
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(5 * MINUTE);

    expect(f.calls.dispatchNotifications).toBe(1);
    expect(warns.some((w) => /dispatch-notifications.*last run/.test(w))).toBe(true);
    release();
    await jest.advanceTimersByTimeAsync(0);
  });

  it('keeps running after a job throws, and never rejects out of the timer', async () => {
    // An unhandled rejection inside a timer takes the process down, and every
    // later job is queued behind this promise.
    const f = fakeJobs(() => Promise.reject(new Error('boom')));
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(3 * MINUTE);

    expect(f.calls.dispatchNotifications).toBe(3); // it kept its slot each minute
    expect(errors.some((e) => /dispatch-notifications failed: boom/.test(e))).toBe(true);
  });

  it('runs nothing when another instance holds the lock, and keeps trying', async () => {
    const refusing = { runExclusively: jest.fn(async () => false) };
    const f = fakeJobs();
    runner = new SchedulerRunner(f.jobs, refusing as unknown as SchedulerLock);
    runner.onModuleInit();

    await jest.advanceTimersByTimeAsync(2 * MINUTE);

    expect(f.total()).toBe(0);
    expect(refusing.runExclusively).toHaveBeenCalledTimes(2); // still armed
  });

  it('stops completely on shutdown', async () => {
    const f = fakeJobs();
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();
    await runner.onModuleDestroy();

    await jest.advanceTimersByTimeAsync(HOUR);
    expect(f.total()).toBe(0);
  }, 30_000);

  it('waits for an in-flight job before shutting down', async () => {
    // Otherwise a redeploy can tear a settlement off mid-transaction.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const f = fakeJobs(() => gate);
    runner = new SchedulerRunner(f.jobs, allowingLock() as unknown as SchedulerLock);
    runner.onModuleInit();
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(f.total()).toBe(1);

    let done = false;
    const stopping = runner.onModuleDestroy().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);

    release();
    await stopping;
    expect(done).toBe(true);
    runner = undefined;
  });
});
