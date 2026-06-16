import { Injectable } from '@nestjs/common';
import { HealthCheckError, HealthIndicator, HealthIndicatorResult } from '@nestjs/terminus';
import { DataSource } from 'typeorm';
import { discoverMigrations } from '../database/migrator';

@Injectable()
export class MigrationsHealthIndicator extends HealthIndicator {
  constructor(private readonly dataSource: DataSource) {
    super();
  }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    try {
      const expected = discoverMigrations().map((m) => m.version);
      const rows = await this.dataSource.query<{ version: number }[]>(
        'SELECT version FROM schema_migrations',
      );
      const applied = new Set(rows.map((r) => Number(r.version)));
      const pending = expected.filter((v) => !applied.has(v));
      if (pending.length > 0) {
        throw new Error(`pending migrations: ${pending.join(', ')}`);
      }
      return this.getStatus(key, true, { applied: [...applied] });
    } catch (err) {
      throw new HealthCheckError(
        'Migrations check failed',
        this.getStatus(key, false, { message: (err as Error).message }),
      );
    }
  }
}
