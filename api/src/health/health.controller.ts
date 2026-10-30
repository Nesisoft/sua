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
 * CORRECTNESS, which matters more: `trust proxy` is not set, so the throttler's
 * tracker (`req.ip`) is the edge proxy's address for EVERY caller — one shared
 * bucket. Render's own prober therefore spends ~12 of the global 60/min before
 * a single user arrives. If real traffic pushed that bucket over, the health
 * check itself would get a 429 — and Render drops an instance from rotation
 * after 15s of failures and restarts the service after 60s. A rate limiter that
 * can restart the service it protects is worse than none here, and there is
 * nothing to protect anyway: this is the host's own prober, and liveness does
 * no work.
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
