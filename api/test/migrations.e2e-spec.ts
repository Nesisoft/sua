import { Client } from 'pg';
import { resetDatabase, runMigrations } from '../src/database/migrator';

const databaseUrl = process.env.DATABASE_URL as string;

describe('migrations — 0001 engine init', () => {
  let client: Client;

  beforeAll(async () => {
    await resetDatabase(databaseUrl);
  });

  beforeEach(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterEach(async () => {
    await client.end();
  });

  it('runs clean from zero and records the migration', async () => {
    const result = await runMigrations({ databaseUrl });
    expect(result.applied).toContain(1);

    const { rows } = await client.query(
      'SELECT version, name FROM schema_migrations ORDER BY version',
    );
    expect(rows[0]).toMatchObject({ version: 1, name: 'init' });
  });

  it('creates the full schema (tables, enums, helper function)', async () => {
    const expectedTables = [
      'users',
      'user_devices',
      'consents',
      'currencies',
      'curriculum_levels',
      'subjects',
      'pricing_bands',
      'fee_rules',
      'calendar_exceptions',
      'ledger_accounts',
      'audit_log',
      'teacher_profiles',
      'sessions',
      'session_events',
      'checkin_tokens',
      'contracts',
      'escrow_holds',
      'ledger_transactions',
      'ledger_entries',
      'payouts',
      'disputes',
    ];
    const { rows } = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const names = rows.map((r) => r.table_name);
    for (const table of expectedTables) {
      expect(names).toContain(table);
    }

    const { rows: enums } = await client.query(
      "SELECT typname FROM pg_type WHERE typname = 'session_status'",
    );
    expect(enums).toHaveLength(1);

    const { rows: fns } = await client.query(
      "SELECT proname FROM pg_proc WHERE proname = 'sua_touch_updated_at'",
    );
    expect(fns).toHaveLength(1);
  });

  it('seeds the reference data', async () => {
    const sentinel = await client.query(
      "SELECT role FROM users WHERE id = '00000000-0000-0000-0000-000000000001'",
    );
    expect(sentinel.rows[0].role).toBe('system');

    const counts = await client.query(`
      SELECT
        (SELECT count(*) FROM currencies)        AS currencies,
        (SELECT count(*) FROM curriculum_levels) AS levels,
        (SELECT count(*) FROM pricing_bands)     AS bands,
        (SELECT count(*) FROM ledger_accounts)   AS ledger_accounts
    `);
    expect(Number(counts.rows[0].currencies)).toBe(4);
    expect(Number(counts.rows[0].levels)).toBe(4);
    expect(Number(counts.rows[0].bands)).toBe(4);
    expect(Number(counts.rows[0].ledger_accounts)).toBe(4);

    const fee = await client.query(
      'SELECT commission_bps, no_access_fee_bps, min_contract_months FROM fee_rules',
    );
    expect(fee.rows[0]).toMatchObject({
      commission_bps: 1500,
      no_access_fee_bps: 3000, // 0012 moved the default from 40% to 30%
      min_contract_months: 3,
    });

    const platformAccounts = await client.query(
      'SELECT account_type FROM ledger_accounts WHERE owner_id IS NULL',
    );
    expect(platformAccounts.rows.map((r) => r.account_type).sort()).toEqual([
      'escrow_holding',
      'momo_clearing',
      'platform_revenue',
      'refund_clearing',
    ]);
  });

  it('is idempotent on re-run', async () => {
    const result = await runMigrations({ databaseUrl });
    expect(result.applied).toEqual([]);
    expect(result.alreadyApplied).toContain(1);
  });
});
