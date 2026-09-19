import { PATH_METADATA } from '@nestjs/common/constants';
import { SCHEDULER_JOBS } from '@sua/shared';
import { AdminSchedulerController } from './admin-scheduler.controller';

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
});
