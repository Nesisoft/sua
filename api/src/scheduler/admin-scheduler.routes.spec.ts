import { PATH_METADATA } from '@nestjs/common/constants';
import { SCHEDULER_JOBS } from '@sua/shared';
import { AdminSchedulerController } from './admin-scheduler.controller';
import { MAX_TIMER_MS } from './job-schedule';
import { JOBS } from './scheduler-jobs.service';

/**
 * The admin console renders one card per `SCHEDULER_JOBS` entry, so a route the
 * list does not name has no button — which is exactly what happened to
 * `escrow-billing` and `advance-contracts`: both shipped as endpoints and were
 * invisible to ops until someone read the controller. Nothing failed, because a
 * hand-maintained copy of a route table cannot fail; it just goes quiet.
 *
 * Reading the `@Post()` metadata off the class (rather than walking the Express
 * router) keeps this independent of the adapter's internals.
 */
describe('admin scheduler routes', () => {
  const declaredRoutes = (): string[] => {
    const proto = AdminSchedulerController.prototype as unknown as Record<string, unknown>;
    return Object.getOwnPropertyNames(proto)
      .filter((name) => name !== 'constructor')
      .map((name) => Reflect.getMetadata(PATH_METADATA, proto[name] as object) as string | undefined)
      .filter((path): path is string => typeof path === 'string' && path !== '/');
  };

  it('exposes exactly the jobs the console offers', () => {
    expect([...declaredRoutes()].sort()).toEqual([...SCHEDULER_JOBS].sort());
  });

  it('names every job once', () => {
    expect(new Set(SCHEDULER_JOBS).size).toBe(SCHEDULER_JOBS.length);
  });

  it('schedules every job the console offers', () => {
    // The third copy of this list. Dropping BullMQ merged the queue's job names
    // into these, so there is no longer a separate `autopayouts`/`notifications`
    // spelling — but a route could still be added without a schedule, which
    // would give ops a button for something that never runs on its own.
    for (const job of SCHEDULER_JOBS) expect(Object.keys(JOBS)).toContain(job);
  });

  it('schedules reconcile, which deliberately has no route', () => {
    // `GET /admin/reconciliation` already runs the same check on demand, so the
    // schedule is a superset of the routes by exactly this one job. Asserted so
    // nobody "fixes" the asymmetry by deleting the scheduled alarm.
    expect(Object.keys(JOBS)).toContain('reconcile');
    expect(SCHEDULER_JOBS as readonly string[]).not.toContain('reconcile');
  });

  it('gives every job an interval a timer can actually hold', () => {
    for (const [name, def] of Object.entries(JOBS)) {
      expect({ name, ms: def.everyMs }).toMatchObject({ name });
      expect(def.everyMs).toBeGreaterThan(0);
      expect(def.everyMs).toBeLessThanOrEqual(MAX_TIMER_MS);
    }
  });
});
