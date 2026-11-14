import * as dotenv from 'dotenv';
import { logDatabaseUrlWarnings } from './database-url-warnings';
import { ensureDatabaseExists, resetDatabase, runMigrations } from './migrator';

dotenv.config();

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to run migrations');
  }
  // The pre-deploy log is the one an operator reads when a deploy goes wrong, so
  // the same warnings the API raises at boot belong here too.
  logDatabaseUrlWarnings(databaseUrl, (process.env.SCHEDULER_ENABLED ?? 'true').toLowerCase() === 'true', (m) =>
    console.warn(`WARNING: ${m}`),
  );

  if (process.argv.includes('--reset')) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Refusing to --reset in production');
    }
    await ensureDatabaseExists(databaseUrl, console.log);
    await resetDatabase(databaseUrl, console.log);
  }

  const result = await runMigrations({ databaseUrl, logger: console.log });
  console.log(
    `Migrations complete. Newly applied: [${result.applied.join(', ') || 'none'}]; ` +
      `already up-to-date: [${result.alreadyApplied.join(', ') || 'none'}]`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
