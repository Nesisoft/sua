import { Injectable } from '@nestjs/common';
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { DataSource } from 'typeorm';
import { discoverMigrations } from '../database/migrator';

@Injectable()
export class MigrationsHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    private readonly dataSource: DataSource,
  ) {}

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    const indicator = this.healthIndicatorService.check(key);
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
      return indicator.up({ applied: [...applied] });
    } catch (err) {
      return indicator.down({ message: (err as Error).message });
    }
  }
}
