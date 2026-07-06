import * as dotenv from 'dotenv';
import { ensureDatabaseExists, resetDatabase, runMigrations } from './migrator';

dotenv.config();

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to run migrations');
  }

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
