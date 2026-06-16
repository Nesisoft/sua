import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { Client } from 'pg';

export interface MigrationDef {
  version: number;
  name: string;
  filePath: string;
}

type Logger = (message: string) => void;
const noopLogger: Logger = () => undefined;

/**
 * Resolve the canonical engine schema applied as migration 0001. Defaults to
 * docs/sua_engine_init.sql at the repo root so the canonical file IS the
 * migration — it can never drift from a copy. Override with SUA_ENGINE_SQL_PATH.
 */
export function resolveEngineSqlPath(): string {
  if (process.env.SUA_ENGINE_SQL_PATH) {
    return resolve(process.env.SUA_ENGINE_SQL_PATH);
  }
  // __dirname: <repo>/api/src/database (ts-node) or <repo>/api/dist/database (built)
  return resolve(__dirname, '../../../docs/sua_engine_init.sql');
}

/** Ordered list of migrations: 0001 = engine init, then any api/db/migrations/NNNN_*.sql. */
export function discoverMigrations(): MigrationDef[] {
  const migrations: MigrationDef[] = [
    { version: 1, name: 'init', filePath: resolveEngineSqlPath() },
  ];

  const dir = resolve(__dirname, '../../db/migrations');
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).sort()) {
      const match = /^(\d+)_(.+)\.sql$/.exec(file);
      if (!match) continue;
      const version = parseInt(match[1], 10);
      if (version <= 1) continue; // 0001 is reserved for the canonical engine init
      migrations.push({ version, name: match[2], filePath: join(dir, file) });
    }
  }

  return migrations.sort((a, b) => a.version - b.version);
}

/**
 * Remove only the *outer* transaction control (standalone `BEGIN;` / `COMMIT;`)
 * so we can apply the migration body inside our own transaction together with
 * the schema_migrations bookkeeping (atomic apply-and-record). PL/pgSQL block
 * keywords (`BEGIN` without a semicolon, `END;`) are deliberately not matched.
 */
export function stripOuterTransaction(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !/^\s*(BEGIN|COMMIT)\s*;\s*$/i.test(line))
    .join('\n');
}

function checksum(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function ensureMigrationsTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

async function getAppliedMigrations(client: Client): Promise<Map<number, string>> {
  const { rows } = await client.query<{ version: number; checksum: string }>(
    'SELECT version, checksum FROM schema_migrations ORDER BY version',
  );
  return new Map(rows.map((r) => [Number(r.version), r.checksum]));
}

export interface RunMigrationsOptions {
  databaseUrl: string;
  logger?: Logger;
}

export interface RunMigrationsResult {
  applied: number[];
  alreadyApplied: number[];
}

/**
 * Ensure the target database exists, creating it if missing. Lets `db:migrate`
 * work against a brand-new Postgres (or a pre-existing data volume that never had
 * it) with no manual `CREATE DATABASE`. When the target is absent we connect to
 * the `postgres` maintenance database to issue the CREATE.
 */
export async function ensureDatabaseExists(databaseUrl: string, logger?: Logger): Promise<void> {
  const log = logger ?? noopLogger;
  const dbName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
  if (!dbName) {
    throw new Error('DATABASE_URL must include a database name');
  }

  // Fast path: if we can connect to it, it exists.
  const probe = new Client({ connectionString: databaseUrl });
  try {
    await probe.connect();
    await probe.end();
    return;
  } catch (err) {
    await probe.end().catch(() => undefined);
    // 3D000 = invalid_catalog_name (database does not exist). Anything else
    // (auth, host unreachable, …) is a real problem — surface it.
    if ((err as { code?: string }).code !== '3D000') {
      throw err;
    }
  }

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      dbName,
    ]);
    if (!rowCount) {
      // Identifier can't be parameterised; quote it safely.
      await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
      log(`created database "${dbName}"`);
    }
  } finally {
    await admin.end();
  }
}

/** Apply all pending migrations. Idempotent: a fully-migrated DB is a no-op. */
export async function runMigrations(opts: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const log = opts.logger ?? noopLogger;
  await ensureDatabaseExists(opts.databaseUrl, log);
  const client = new Client({ connectionString: opts.databaseUrl });
  await client.connect();
  try {
    await ensureMigrationsTable(client);
    const applied = await getAppliedMigrations(client);
    const migrations = discoverMigrations();

    const result: RunMigrationsResult = { applied: [], alreadyApplied: [] };

    for (const migration of migrations) {
      const sql = readFileSync(migration.filePath, 'utf8');
      const sum = checksum(sql);
      const tag = `${String(migration.version).padStart(4, '0')}_${migration.name}`;

      if (applied.has(migration.version)) {
        if (applied.get(migration.version) !== sum) {
          throw new Error(
            `Migration ${tag} has already been applied but its checksum changed on disk. ` +
              'Applied migrations are immutable — create a new migration instead.',
          );
        }
        result.alreadyApplied.push(migration.version);
        continue;
      }

      const body = stripOuterTransaction(sql);
      await client.query('BEGIN');
      try {
        await client.query(body);
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.name, sum],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${tag} failed: ${(err as Error).message}`);
      }
      result.applied.push(migration.version);
      log(`applied migration ${tag}`);
    }

    return result;
  } finally {
    await client.end();
  }
}

/** Drop and recreate the public schema (dev/test only — destroys all data). */
export async function resetDatabase(databaseUrl: string, logger?: Logger): Promise<void> {
  const log = logger ?? noopLogger;
  await ensureDatabaseExists(databaseUrl, log);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    log('database reset: public schema recreated');
  } finally {
    await client.end();
  }
}

/** Pending vs applied report — used by the readiness health check. */
export async function getMigrationStatus(
  databaseUrl: string,
): Promise<{ applied: number[]; pending: number[] }> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await ensureMigrationsTable(client);
    const applied = await getAppliedMigrations(client);
    const all = discoverMigrations();
    return {
      applied: [...applied.keys()].sort((a, b) => a - b),
      pending: all.filter((m) => !applied.has(m.version)).map((m) => m.version),
    };
  } finally {
    await client.end();
  }
}
