import { createRequire } from 'node:module';
import { schedulerRedisConnection } from './redis-connection';

/**
 * ioredis resolved THROUGH bullmq, because bullmq pins it exactly (`"ioredis":
 * "5.10.1"`) and therefore loads its own nested copy rather than the app's root
 * one (5.11.1 today). The connection the scheduler opens is built by bullmq's
 * copy, so that is the copy these assertions have to exercise — and resolving it
 * this way keeps working if a future install hoists the two together.
 *
 * It also sidesteps a type clash: the two copies' `RedisOptions` are nominally
 * incompatible (`Connector` has protected members), so importing the root
 * `ioredis` here would not compile against bullmq's option type.
 */
const requireFromBullMq = createRequire(createRequire(__filename).resolve('bullmq'));

/** Only the fields asserted below — avoids depending on either copy's types. */
interface ResolvedOptions {
  tls?: unknown;
  username?: string | null;
  password?: string | null;
  host?: string;
  port?: number;
  db?: number;
  family?: number;
  maxRetriesPerRequest?: number | null;
}
interface TestClient {
  options: ResolvedOptions;
  status: string;
  disconnect(): void;
}
const Redis = requireFromBullMq('ioredis') as new (...args: unknown[]) => TestClient;

/**
 * Builds the connection the way BullMQ does, so these assertions are about the
 * socket the scheduler would actually open — not about the shape of the object
 * we hand over, which would be tautological.
 *
 * Verbatim from `bullmq/dist/cjs/classes/redis-connection.js` (`init`):
 *
 *   const { url, ...rest } = this.opts;
 *   const ioredisClient = url ? new Redis(url, rest) : new Redis(rest);
 *
 * Both branches are kept deliberately. The bug being pinned lived in the `else`
 * one: the old implementation returned `{ host, port, db, password }` with no
 * `url`, so a test that only ever took the `url` branch would pass against the
 * broken code too.
 *
 * `lazyConnect` resolves every option without opening a socket, so this runs
 * offline and needs no Redis.
 */
function asBullMqWouldBuildIt(opts: ReturnType<typeof schedulerRedisConnection>): TestClient {
  const { url, ...rest } = opts;
  return url
    ? new Redis(url, { ...rest, lazyConnect: true })
    : new Redis({ ...rest, lazyConnect: true });
}

/** Resolve a URL to the options ioredis settles on, then drop the client. */
function resolve(url: string): ResolvedOptions {
  const client = asBullMqWouldBuildIt(schedulerRedisConnection(url));
  const { options, status } = client;
  client.disconnect();
  // Guards the harness itself: an eagerly-connecting client would make these
  // assertions depend on a reachable Redis, and would leak a handle into Jest.
  expect(status).toBe('wait');
  return options;
}

describe('schedulerRedisConnection', () => {
  it('enables TLS for rediss://, so a TLS-only managed Redis is reachable', () => {
    // The regression. Render's Key Value is plain `redis://` on the internal
    // network, so this never bit in production — it would have bitten on the
    // first move to Upstash / Redis Cloud / Aiven, and silently: the API boots,
    // /health/ready stays green (that probe goes through RedisService, which was
    // always correct), and only the money sweeps stop.
    expect(resolve('rediss://default:secret@eu1-example.upstash.io:6379').tls).toBeTruthy();
  });

  it('leaves plain redis:// without TLS (Render today, and local docker compose)', () => {
    expect(resolve('redis://127.0.0.1:6379').tls).toBeFalsy();
  });

  it('percent-decodes the password, so a generated one with @ or / can authenticate', () => {
    // `URL.password` hands back the ENCODED form; ioredis's own parser decodes
    // it. Managed providers routinely issue passwords containing these.
    expect(resolve('rediss://default:p%40ss%2Fword@host:6379').password).toBe('p@ss/word');
  });

  it('keeps the username, so a Redis 6 ACL user other than default works', () => {
    expect(resolve('rediss://sua-worker:secret@host:6379').username).toBe('sua-worker');
  });

  it('carries host, port and the database from the path', () => {
    const o = resolve('redis://127.0.0.1:6380/3');
    expect(o.host).toBe('127.0.0.1');
    expect(o.port).toBe(6380);
    expect(o.db).toBe(3);
  });

  it('honours query parameters such as family=6 (IPv6-only private networks)', () => {
    const o = resolve('redis://[fdaa::3]:6379?family=6');
    expect(o.family).toBe(6);
    expect(o.host).toBe('fdaa::3'); // brackets stripped
  });

  it('always sets maxRetriesPerRequest to null, which BullMQ workers require', () => {
    // A worker blocked on BZPOPMIN must not have the command timed out from
    // under it; BullMQ refuses to start a worker without this.
    expect(schedulerRedisConnection('redis://127.0.0.1:6379').maxRetriesPerRequest).toBeNull();
    expect(resolve('rediss://default:secret@host:6379').maxRetriesPerRequest).toBeNull();
  });
});
