import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthCheckResult,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { MigrationsHealthIndicator } from './migrations.health';
import { RedisHealthIndicator } from './redis.health';
import { StorageHealthIndicator } from './storage.health';

/**
 * Health endpoints are exempt from rate limiting, for two separate reasons.
 *
 * COST: the throttler is a global APP_GUARD backed by Redis, so every request
 * costs one Redis round trip. Render polls `healthCheckPath` roughly every five
 * seconds and the interval is not configurable — about 17,000 requests a day,
 * which on a per-request-billed Redis (Upstash) was consuming half the budget
 * on a platform with no users at all.
 *
 * CORRECTNESS: there is nothing here to rate-limit. This is the host's own
 * prober and liveness does no work, so a budget spent on it buys nothing and
 * can only cost something. That argument held even more sharply before
 * `TRUST_PROXY_HOPS` was set, when every caller shared one bucket and the
 * prober spent ~12 of the global 60/min before a single user arrived: a 429
 * here takes the instance out of rotation after 15s and restarts the service
 * after 60s, so the limiter could restart the service it was protecting.
 */
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly storage: StorageHealthIndicator,
    private readonly migrations: MigrationsHealthIndicator,
  ) {}

  /** Liveness — the process is up and serving. */
  @Get()
  @HealthCheck()
  live(): Promise<HealthCheckResult> {
    return this.health.check([]);
  }

  /** Readiness — all critical dependencies are reachable and migrations applied. */
  @Get('ready')
  @HealthCheck()
  ready(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.db.pingCheck('database'),
      () => this.redis.isHealthy('redis'),
      () => this.storage.isHealthy('storage'),
      () => this.migrations.isHealthy('migrations'),
    ]);
  }
}
