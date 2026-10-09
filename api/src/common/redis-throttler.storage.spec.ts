import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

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
  /** A client whose `eval` returns a fixed script reply. */
  const replying = (reply: [number, number, number, number]) => {
    const evalFn = jest.fn(async () => reply);
    const redis = { client: { eval: evalFn } } as unknown as RedisService;
    return { storage: new RedisThrottlerStorage(redis), evalFn };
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

  it('passes ttl, limit and blockDuration through, and namespaces by throttler', async () => {
    const { storage, evalFn } = replying([1, 60_000, 0, 0]);
    await storage.increment('tracker-key', 60_000, 20, 90_000, 'ussd');

    const args = evalFn.mock.calls[0] as unknown as unknown[];
    expect(args[1]).toBe(2); // two KEYS
    expect(args[2]).toBe('throttle:ussd:tracker-key');
    expect(args[3]).toBe('throttle:block:ussd:tracker-key');
    // Two throttlers on one route must not share a counter.
    expect(args[2]).not.toBe(args[3]);
    expect(args.slice(4)).toEqual(['60000', '20', '90000']);
  });

  it('FAILS OPEN when Redis is unreachable — a blip must not 500 every route', async () => {
    // The guard throws on isBlocked, so a throwing storage would reject every
    // request on every route. Allowing traffic is the lesser failure: the
    // limiter is protective, not correctness-critical.
    const redis = {
      client: {
        eval: jest.fn(async () => {
          throw new Error('ECONNREFUSED');
        }),
      },
    } as unknown as RedisService;
    const storage = new RedisThrottlerStorage(redis);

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
