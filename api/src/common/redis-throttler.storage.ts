import { Injectable, Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { RedisService } from '../redis/redis.service';

/**
 * Counts one hit and reports the window, atomically.
 *
 * Atomic because the alternative — INCR, read PTTL, maybe SET the block — is
 * three round trips that two concurrent requests interleave, which is exactly
 * the race a rate limiter must not have. Redis runs a script to completion, so
 * the count, the expiry and the block decision are one step.
 *
 * KEYS: hits, block.   ARGV: ttlMs, limit, blockMs.
 * Returns: { hits, hitsPttlMs, blocked, blockPttlMs }.
 */
const INCREMENT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

-- Already blocked: do NOT count the hit. Mirrors the in-memory storage, which
-- only fires the counter when not blocked — otherwise a client hammering during
-- a block would keep re-arming it forever.
local blockPttl = redis.call('PTTL', blockKey)
if blockPttl > 0 then
  local current = tonumber(redis.call('GET', hitsKey) or '0')
  local pttl = redis.call('PTTL', hitsKey)
  if pttl < 0 then pttl = 0 end
  return { current, pttl, 1, blockPttl }
end

local hits = redis.call('INCR', hitsKey)
if hits == 1 then
  redis.call('PEXPIRE', hitsKey, ttl)
end
local pttl = redis.call('PTTL', hitsKey)
-- -1 means the key exists with no expiry, which can only happen if a PEXPIRE was
-- lost. Re-arm it rather than leaking a key that never clears.
if pttl < 0 then
  redis.call('PEXPIRE', hitsKey, ttl)
  pttl = ttl
end

local blocked = 0
local blockRemaining = 0
if hits > limit then
  redis.call('SET', blockKey, '1', 'PX', blockMs)
  blocked = 1
  blockRemaining = blockMs
end

return { hits, pttl, blocked, blockRemaining }
`;

/**
 * Rate-limit counters in Redis instead of in this process's memory.
 *
 * `ThrottlerModule` defaults to an in-memory `Map`, which means every limit is
 * PER INSTANCE: two API instances silently allow twice the configured rate, and
 * a restart forgets every counter. That was invisible only because the scheduler
 * pins the API to one instance — the global 60/min, the `POST /ussd` 20/min and
 * the student-join 10/min guards would all have weakened the moment it scaled.
 * The SMS budget and the OTP daily cap were already in Redis for the same
 * reason; this brings the HTTP limiter in line.
 *
 * No new dependency: `nestjs-throttler-storage-redis` exists, but the house
 * pattern is a small service over the shared ioredis client (see
 * `SmsRateLimiter`), and this is ~40 lines of Lua and glue.
 *
 * ## Units, which the interface does not make obvious
 * `ttl` and `blockDuration` arrive in MILLISECONDS, but `timeToExpire` and
 * `timeToBlockExpire` must be returned in SECONDS — the guard puts the latter
 * straight into `Retry-After`. Verified against the built-in
 * `ThrottlerStorageService`, which does `Math.ceil((expiresAt - now) / 1000)`.
 *
 * ## It fails OPEN, deliberately
 * If Redis is unreachable the request is allowed rather than rejected. The guard
 * throws on `isBlocked`, so a throwing storage would turn a Redis blip into a
 * 500 on EVERY route — taking the whole API down to protect a rate limit. The
 * limiter is a protective control, not a correctness one, and the abuse it
 * guards is already mostly dead during such an outage (OTP challenges live in
 * the same Redis, so logins are failing anyway). Same reasoning as the
 * re-consent gate and the treasury pre-check.
 */
/**
 * The script is registered on the shared client so ioredis sends EVALSHA.
 *
 * `client.eval(INCREMENT, …)` re-sends the whole script body on EVERY request —
 * over a kilobyte per rate-limit check, on a global guard that runs for every
 * route. `defineCommand` sends the full EVAL exactly once per socket to prime
 * the server's script cache (ioredis tracks that in a WeakSet keyed on the
 * socket) and the 40-character sha thereafter, re-priming automatically on
 * NOSCRIPT. That also composes with the reconnect-on-timeout heal in
 * RedisService: a fresh socket simply primes once more.
 */
const SCRIPT = 'suaThrottleIncrement';

type ThrottleScript = (
  hitsKey: string,
  blockKey: string,
  ttlMs: string,
  limit: string,
  blockMs: string,
) => Promise<[number, number, number, number]>;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger('RedisThrottlerStorage');

  constructor(private readonly redis: RedisService) {
    // Guarded because the client is shared: several storages may be built over
    // one connection (the e2e does exactly that), and redefining is pointless.
    const client = this.redis.client as unknown as Record<string, unknown>;
    if (typeof client[SCRIPT] !== 'function') {
      this.redis.client.defineCommand(SCRIPT, { numberOfKeys: 2, lua: INCREMENT });
    }
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    // The throttler's own key already encodes the tracker (IP) and route; the
    // name keeps separately-configured throttlers from sharing one counter.
    const hitsKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `throttle:block:${throttlerName}:${key}`;

    try {
      // Read the script off the client at call time rather than caching a bound
      // reference, so this keeps working if the command is ever redefined.
      const run = (this.redis.client as unknown as Record<string, ThrottleScript>)[SCRIPT];
      const raw = await run.call(
        this.redis.client,
        hitsKey,
        blockKey,
        String(ttl),
        String(limit),
        String(blockDuration),
      );

      const [hits, hitsPttlMs, blocked, blockPttlMs] = raw;
      return {
        totalHits: hits,
        timeToExpire: msToSeconds(hitsPttlMs),
        isBlocked: blocked === 1,
        timeToBlockExpire: msToSeconds(blockPttlMs),
      };
    } catch (err) {
      // Fail open — see the class comment. Logged at warn, not error: this is a
      // degraded-but-serving state, and at error it would page on a blip.
      this.logger.warn(
        `Rate-limit store unreachable, allowing request (${(err as Error).message})`,
      );
      return {
        totalHits: 0,
        timeToExpire: msToSeconds(ttl),
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }
}

/** Milliseconds to whole seconds, matching the built-in storage's `Math.ceil`. */
function msToSeconds(ms: number): number {
  return Math.ceil(Math.max(0, ms) / 1000);
}
