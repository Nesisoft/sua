import { randomUUID } from 'crypto';
import { AppConfigService } from '../src/config/app-config.service';
import { RedisService } from '../src/redis/redis.service';
import { RedisThrottlerStorage } from '../src/common/redis-throttler.storage';

/**
 * The Lua, against a real Redis.
 *
 * This is the half a fake cannot test: a stub that returns a canned tuple passes
 * whether or not the script counts, expires or blocks correctly. The TypeScript
 * wrapper is unit-tested separately in `src/common/redis-throttler.storage.spec.ts`.
 *
 * The property that matters most is the first test: counters are SHARED. The
 * in-memory storage this replaced kept them per process, so two API instances
 * silently allowed twice the configured rate.
 *
 * No Nest app is booted — this needs Redis and nothing else.
 */
describe('RedisThrottlerStorage (real Redis)', () => {
  let redis: RedisService;
  const created: RedisService[] = [];

  const connect = (): RedisService => {
    const svc = new RedisService({
      env: { REDIS_URL: process.env.REDIS_URL },
    } as unknown as AppConfigService);
    created.push(svc);
    return svc;
  };

  beforeAll(() => {
    redis = connect();
  });

  afterAll(async () => {
    await Promise.all(created.map((c) => c.onModuleDestroy().catch(() => undefined)));
  });

  /** A key nothing else in the suite can collide with. */
  const key = () => `spec-${randomUUID()}`;

  it('shares counters across instances — the regression the in-memory store had', async () => {
    // Two storages over two SEPARATE connections: as close as this gets to two
    // API processes. With the old in-memory Map each would have had its own
    // count and the limit would have been 6, not 3.
    const a = new RedisThrottlerStorage(redis);
    const b = new RedisThrottlerStorage(connect());
    const k = key();

    const r1 = await a.increment(k, 60_000, 3, 60_000, 'default');
    const r2 = await b.increment(k, 60_000, 3, 60_000, 'default');
    const r3 = await a.increment(k, 60_000, 3, 60_000, 'default');

    expect([r1.totalHits, r2.totalHits, r3.totalHits]).toEqual([1, 2, 3]);
    expect(r3.isBlocked).toBe(false); // at the limit, not over it

    // The 4th hit exceeds the limit — and it is instance B that sees it, having
    // only sent one of the four itself.
    const r4 = await b.increment(k, 60_000, 3, 60_000, 'default');
    expect(r4.totalHits).toBe(4);
    expect(r4.isBlocked).toBe(true);
  });

  it('does not count hits while blocked, so a hammering client cannot re-arm the block forever', async () => {
    const storage = new RedisThrottlerStorage(redis);
    const k = key();

    await storage.increment(k, 60_000, 1, 2_000, 'default');
    const over = await storage.increment(k, 60_000, 1, 2_000, 'default');
    expect(over.isBlocked).toBe(true);
    expect(over.totalHits).toBe(2);

    // Further requests during the block report blocked, and the counter does NOT
    // climb — matching the in-memory storage, which only fires the counter when
    // not blocked.
    const during = await storage.increment(k, 60_000, 1, 2_000, 'default');
    expect(during.isBlocked).toBe(true);
    expect(during.totalHits).toBe(2);

    // The block window is reported in SECONDS, and it is shrinking, not fixed.
    expect(during.timeToBlockExpire).toBeGreaterThan(0);
    expect(during.timeToBlockExpire).toBeLessThanOrEqual(2);
  });

  it('lets traffic through again once the block expires', async () => {
    const storage = new RedisThrottlerStorage(redis);
    const k = key();

    await storage.increment(k, 1_000, 1, 1_000, 'default');
    expect((await storage.increment(k, 1_000, 1, 1_000, 'default')).isBlocked).toBe(true);

    await new Promise((r) => setTimeout(r, 1_300));

    const after = await storage.increment(k, 1_000, 1, 1_000, 'default');
    expect(after.isBlocked).toBe(false);
    expect(after.totalHits).toBe(1); // a fresh window, not a resumed one
  });

  it('expires the counter on its own, so a key never leaks', async () => {
    const storage = new RedisThrottlerStorage(redis);
    const k = key();

    await storage.increment(k, 800, 100, 800, 'default');
    const ttl = await redis.client.pttl(`throttle:default:${k}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(800);

    await new Promise((r) => setTimeout(r, 1_100));
    expect(await redis.client.exists(`throttle:default:${k}`)).toBe(0);
  });

  it('keeps separately-named throttlers on separate counters', async () => {
    // Defensive rather than currently exercised: the app configures a single
    // unnamed throttler (so, 'default'), and a route-level `@Throttle({ default:
    // … })` OVERRIDES that one rather than adding a second. The namespacing is
    // here so that adding a named throttler later cannot silently have two share
    // a counter. Cross-route isolation comes from the guard's own key, which
    // hashes the controller and handler alongside the tracker.
    const storage = new RedisThrottlerStorage(redis);
    const k = key();

    await storage.increment(k, 60_000, 1, 60_000, 'default');
    const other = await storage.increment(k, 60_000, 1, 60_000, 'ussd');

    expect(other.totalHits).toBe(1);
    expect(other.isBlocked).toBe(false);
  });

  it('sends EVALSHA per request, not the whole script body', async () => {
    // The guard runs on EVERY route, so the script's size is paid on every
    // request. `client.eval(INCREMENT, …)` re-sent all ~1.2KB each time, which
    // is both bandwidth and, on a per-request-billed Redis, the reason a
    // platform with no users was burning its quota. `defineCommand` primes the
    // server's script cache with one EVAL per socket and sends the 40-char sha
    // after that.
    //
    // Asserted against the server's own counters rather than by spying on
    // ioredis: this is the thing actually on the wire. `cmdstat_eval` and
    // `cmdstat_evalsha` count the OUTER call, so Lua-internal commands (which
    // Redis also tallies) do not muddy it.
    const storage = new RedisThrottlerStorage(redis);
    const k = key();

    await redis.client.config('RESETSTAT');
    for (let i = 0; i < 5; i += 1) {
      await storage.increment(k, 60_000, 100, 60_000, 'default');
    }

    const stats = await redis.client.info('commandstats');
    const calls = (cmd: string): number =>
      Number(/calls=(\d+)/.exec(new RegExp(`cmdstat_${cmd}:(.*)`).exec(stats)?.[1] ?? '')?.[1] ?? 0);

    // At most one EVAL: the first call over a given socket primes the cache.
    // Everything after is the sha. The old code produced eval=5, evalsha=0.
    expect(calls('eval')).toBeLessThanOrEqual(1);
    expect(calls('evalsha')).toBeGreaterThanOrEqual(4);
  });
});
