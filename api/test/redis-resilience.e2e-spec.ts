import { createServer, connect, type Server, type Socket } from 'net';
import { AppConfigService } from '../src/config/app-config.service';
import { RedisService } from '../src/redis/redis.service';

/**
 * What a DEGRADED Redis does to the API.
 *
 * This is not covered by any other suite, and could not be: every existing test
 * either has a healthy Redis or none at all, and ioredis only fails fast on the
 * one fault it can see — a REFUSED connection. The dangerous shape is the other
 * one: a socket that is open and silent, which is how a failover, a partition or
 * an overloaded instance presents. Nothing about that is visible to typecheck,
 * to lint, or to a suite whose Redis is up.
 *
 * It matters because the throttler guard is a global APP_GUARD, so since that
 * landed EVERY request asks Redis a question first — `/health` included, and
 * render.yaml points the host's health check at `/health/ready`. Measured
 * against the real compiled API: before the bound below, a silent Redis meant
 * `/health` and `/support` returned nothing at all (20s, no response) where the
 * previous commit served both in ~10ms. A degraded dependency became a dead
 * service.
 *
 * The proxy here is the fault injector: it relays until `silence()`, then holds
 * the sockets open and forwards nothing in either direction.
 */
describe('Redis resilience (real Redis behind a fault injector)', () => {
  const upstream = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0');
  let proxy: Server;
  let port: number;
  let silent = false;
  const sockets: Socket[] = [];
  let redis: RedisService;

  beforeAll(async () => {
    proxy = createServer((client) => {
      const up = connect(Number(upstream.port || 6379), upstream.hostname);
      sockets.push(client, up);
      client.on('data', (d) => { if (!silent) up.write(d); });
      up.on('data', (d) => { if (!silent) client.write(d); });
      const bye = () => { up.destroy(); client.destroy(); };
      client.on('error', bye);
      up.on('error', bye);
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    port = (proxy.address() as { port: number }).port;

    redis = new RedisService({
      env: { REDIS_URL: `redis://127.0.0.1:${port}/${upstream.pathname.slice(1) || 0}` },
    } as unknown as AppConfigService);
    await redis.client.ping();
  });

  // Each case injects its own fault; leaving one set would make the next test
  // start against a connection that is already mid-reconnect.
  afterEach(() => {
    silent = false;
  });

  afterAll(async () => {
    silent = false;
    redis.client.disconnect();
    await redis.onModuleDestroy().catch(() => undefined);
    sockets.forEach((s) => s.destroy());
    await new Promise<void>((r) => proxy.close(() => r()));
  });

  it('gives up on a silent Redis instead of hanging forever', async () => {
    silent = true;
    const started = Date.now();

    // Without a commandTimeout this promise NEVER settles, and because the
    // throttler awaits it on every route, neither does any request.
    await expect(redis.client.get('resilience-probe')).rejects.toThrow(/timed out/i);

    // Bounded, and bounded by OUR number rather than by the test's patience.
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 15_000);

  it('rebuilds the connection after a timeout, rather than staying degraded forever', async () => {
    // The half-fix that is easy to ship, and the reason this asserts on an
    // EVENT rather than on status: a timeout alone leaves the un-answered
    // command at the head of ioredis's queue, so every later reply is matched
    // to the wrong request and the socket is desynced for good. The client
    // never notices — it stays 'ready' the whole time — so "is it ready again?"
    // passes whether or not anything was fixed. What actually distinguishes the
    // two is whether the socket was torn down and rebuilt.
    //
    // Measured on the real compiled API behind the same kind of fault:
    // `/support` went 11ms -> 2.0s (silent Redis: failing open, not hanging)
    // -> 4.7ms once lifted, with rate limiting counting in Redis again. With
    // only the timeout, every request was STILL taking 2.0s 36s after recovery.
    const rebuilt = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 10_000);
      redis.client.once('reconnecting', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });

    silent = true;
    await expect(redis.client.get('resilience-probe')).rejects.toThrow(/timed out/i);
    silent = false;

    expect(await rebuilt).toBe(true);
  }, 30_000);
});
