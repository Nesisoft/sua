import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

type Reply = [number, number, number, number];

/**
 * The TypeScript half of the storage: how the script's reply is mapped onto the
 * record the guard reads, and what happens when Redis is unreachable.
 *
 * The Lua itself is exercised against a REAL Redis in
 * `api/test/throttler-storage.e2e-spec.ts` — a fake cannot execute it, and a
 * fake that returned a canned tuple would pass against a broken script, which
 * is no test at all.
 */
describe('RedisThrottlerStorage', () => {
  /**
   * A client that models ioredis's `defineCommand`: registering a script
   * installs a method of that name, and calling THAT is what puts EVALSHA on
   * the wire.
   *
   * The fake deliberately exposes no `eval`. A regression to
   * `client.eval(SCRIPT, …)` — which re-sends the whole ~1.2KB body on every
   * request, on a guard that runs for every route — therefore fails here loudly
   * instead of passing quietly.
   */
  const fakeClient = (run: jest.Mock) => {
    const registered: Array<{ name: string; numberOfKeys: number; lua: string }> = [];
    const client: Record<string, unknown> = {
      defineCommand(name: string, opts: { numberOfKeys: number; lua: string }) {
        registered.push({ name, ...opts });
        client[name] = run;
      },
    };
    return { redis: { client } as unknown as RedisService, registered, run };
  };

  const replying = (reply: Reply) => {
    const ctx = fakeClient(jest.fn(async () => reply));
    return { ...ctx, storage: new RedisThrottlerStorage(ctx.redis) };
  };

  it('converts the script reply from milliseconds to whole seconds', async () => {
    // The guard puts timeToBlockExpire straight into `Retry-After`, which is a
    // seconds header — milliseconds there would tell a client to back off for
    // 45 000 seconds. Ceil matches the built-in ThrottlerStorageService.
    const { storage } = replying([61, 30_500, 1, 45_200]);
    const r = await storage.increment('k', 60_000, 60, 60_000, 'default');

    expect(r.totalHits).toBe(61);
    expect(r.timeToExpire).toBe(31); // ceil(30.5)
    expect(r.isBlocked).toBe(true);
    expect(r.timeToBlockExpire).toBe(46); // ceil(45.2)
  });

  it('reports not-blocked when the script says so', async () => {
    const { storage } = replying([3, 57_000, 0, 0]);
    const r = await storage.increment('k', 60_000, 60, 60_000, 'default');
    expect(r.isBlocked).toBe(false);
    expect(r.totalHits).toBe(3);
    expect(r.timeToBlockExpire).toBe(0);
  });

  it('registers the script as a two-key command, so ioredis can send EVALSHA', () => {
    // numberOfKeys is what splits KEYS from ARGV. Get it wrong and the script
    // reads a TTL where it expects a key name — which only shows up against a
    // real Redis, so pin it here where it is cheap.
    const { registered } = replying([1, 60_000, 0, 0]);
    expect(registered).toHaveLength(1);
    expect(registered[0].numberOfKeys).toBe(2);
    expect(registered[0].lua).toContain("redis.call('INCR', hitsKey)");
  });

  it('defines the script once when several storages share one connection', () => {
    // The e2e builds two storages over one client, and the app itself builds
    // one per module that asks. Redefining is pointless and, on a real client,
    // would churn the command table.
    const ctx = fakeClient(jest.fn(async () => [1, 1, 0, 0] as Reply));
    new RedisThrottlerStorage(ctx.redis);
    new RedisThrottlerStorage(ctx.redis);
    expect(ctx.registered).toHaveLength(1);
  });

  it('passes ttl, limit and blockDuration through, and namespaces by throttler', async () => {
    const { storage, run } = replying([1, 60_000, 0, 0]);
    await storage.increment('tracker-key', 60_000, 20, 90_000, 'ussd');

    // A registered command takes KEYS then ARGV directly — no script body, no
    // key count, which is the whole saving.
    expect(run.mock.calls[0]).toEqual([
      'throttle:ussd:tracker-key',
      'throttle:block:ussd:tracker-key',
      '60000',
      '20',
      '90000',
    ]);
    // Two throttlers on one route must not share a counter.
    expect(run.mock.calls[0][0]).not.toBe(run.mock.calls[0][1]);
  });

  it('FAILS OPEN when Redis is unreachable — a blip must not 500 every route', async () => {
    // The guard throws on isBlocked, so a throwing storage would reject every
    // request on every route. Allowing traffic is the lesser failure: the
    // limiter is protective, not correctness-critical.
    const ctx = fakeClient(
      jest.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    const storage = new RedisThrottlerStorage(ctx.redis);

    const r = await storage.increment('k', 60_000, 60, 60_000, 'default');
    expect(r.isBlocked).toBe(false);
    expect(r.totalHits).toBe(0);
    expect(r.timeToExpire).toBe(60);
  });

  it('never returns a negative time, even if a key reports no TTL', async () => {
    // PTTL yields -1 (no expiry) or -2 (missing). Either must not become a
    // negative Retry-After.
    const { storage } = replying([1, -2, 0, -1]);
    const r = await storage.increment('k', 60_000, 60, 60_000, 'default');
    expect(r.timeToExpire).toBe(0);
    expect(r.timeToBlockExpire).toBe(0);
  });
});
