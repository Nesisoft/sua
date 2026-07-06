import { resetDatabase, runMigrations } from '../../src/database/migrator';

/** Drop everything and re-apply migrations — a clean schema from zero. */
export async function resetAndMigrate(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL as string;
  await resetDatabase(databaseUrl);
  await runMigrations({ databaseUrl });
}
