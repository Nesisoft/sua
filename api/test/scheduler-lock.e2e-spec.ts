import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SchedulerLock } from '../src/scheduler/scheduler-lock';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

/**
 * The Postgres advisory lock, against a real Postgres.
 *
 * This is the half a fake cannot test. The lock is what replaced BullMQ's
 * single concurrency-1 worker when the queue was removed, and it is not
 * decoration: `NotificationsService.dispatchQueued` selects
 * `{ status: 'queued' }` and dispatches with **no atomic claim**, so two
 * overlapping sweeps read the same rows and send the same SMS twice.
 *
 * Each `runExclusively` takes its own pooled connection — which is what makes
 * this a faithful stand-in for two instances, since Postgres advisory locks are
 * re-entrant *within* a session and would not exclude at all on one connection.
 * The first holder keeps its connection for the whole body, so the second is
 * necessarily served a different one.
 */
describe('SchedulerLock (real Postgres)', () => {
  let app: INestApplication;
  let a: SchedulerLock;
  let b: SchedulerLock;

  beforeAll(async () => {
    await resetAndMigrate();
    ({ app } = await createTestApp());
    const ds = app.get(DataSource);
    a = new SchedulerLock(ds);
    b = new SchedulerLock(ds);
  });

  afterAll(async () => {
    await app.close();
  });

  it('never lets two holders run at once', async () => {
    let inFlight = 0;
    let peak = 0;
    let completed = 0;
    const body = async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 100));
      inFlight -= 1;
      completed += 1;
    };

    const [first, second] = await Promise.all([a.runExclusively(body), b.runExclusively(body)]);

    expect(peak).toBe(1);
    expect(completed).toBe(1);
    // try_advisory_lock does not wait: the loser is refused and the tick is
    // skipped, which is the safe direction — every job is a catch-up sweep.
    expect([first, second].filter(Boolean)).toHaveLength(1);
  });

  it('hands the lock on once the holder is finished', async () => {
    expect(await a.runExclusively(async () => undefined)).toBe(true);
    expect(await b.runExclusively(async () => undefined)).toBe(true);
    expect(await a.runExclusively(async () => undefined)).toBe(true);
  });

  it('releases the lock when the job throws', async () => {
    // A job that throws is ordinary (the runner logs and carries on). If the
    // lock leaked on that path, the FIRST failure would stop the scheduler for
    // the life of the process.
    await expect(a.runExclusively(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await b.runExclusively(async () => undefined)).toBe(true);
  });

  it('holds the lock in the database, not in this process', async () => {
    // Asserting on pg_locks is what distinguishes a working advisory lock from
    // an in-memory flag that would do nothing across instances.
    const ds = app.get(DataSource);
    const held = async () =>
      Number(
        (
          (await ds.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted",
          )) as { n: number }[]
        )[0].n,
      );

    const before = await held();
    let during = -1;
    await a.runExclusively(async () => {
      during = await held();
    });

    expect(during).toBe(before + 1);
    expect(await held()).toBe(before);
  });
});
