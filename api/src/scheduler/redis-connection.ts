import type { RedisOptions } from 'bullmq';

/**
 * BullMQ's Redis connection, derived from `REDIS_URL` by **ioredis itself**.
 *
 * When `url` is set, BullMQ does `new Redis(url, rest)`
 * (`bullmq/classes/redis-connection.js` → `RedisConnection.init`) — the identical
 * call `RedisService` already makes. So the URL is parsed once, by the library
 * that owns the format, and the scheduler's connection can never disagree with
 * the app's.
 *
 * This replaced a hand-rolled `new URL()` parse that handed BullMQ
 * `{ host, port, db, password }` and silently dropped three things. None of them
 * show up against Render's plain `redis://` Key Value — all of them break on a
 * managed provider:
 *
 *   - **`rediss://` lost its TLS.** The scheme was read and never used, so a
 *     TLS-only endpoint (Upstash, Redis Cloud, Aiven) got a plaintext socket.
 *   - **The password stayed percent-ENCODED.** `URL.password` does not decode;
 *     ioredis's own parser calls `decodeURIComponent`. A generated password
 *     containing `@`, `/` or `%` — which managed providers routinely issue —
 *     failed AUTH.
 *   - **`username` was dropped.** Any Redis 6 ACL user other than `default`
 *     could not authenticate.
 *
 * The failure mode was the dangerous one, which is why this is worth a named
 * function and a test rather than an inline literal: the API boots, `/health/ready`
 * reports green (that probe goes through `RedisService`, which was always
 * correct), OTP login and rate limiting work — and the scheduler never connects.
 * Settlement, payouts, escrow billing and notification dispatch simply stop,
 * with nothing anywhere reporting it.
 *
 * Going through ioredis also picks up the rest of the URL format for free:
 * `db` from the path, IPv6 bracket stripping, and query parameters such as
 * `?family=6` (needed on hosts whose private network is IPv6-only).
 */
export function schedulerRedisConnection(url: string): RedisOptions {
  return {
    url,
    // BullMQ workers block on BZPOPMIN; ioredis must not time that out.
    maxRetriesPerRequest: null,
  };
}
