import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { DataSource } from 'typeorm';
import { LedgerAccount, User } from '../src/database/entities';
import { stripOuterTransaction } from '../src/database/migrator';
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const MIGRATION_0019 = resolve(__dirname, '../db/migrations/0019_ledger_system_accounts_unique.sql');

/**
 * One platform ledger account per (type, currency).
 *
 * 0001's `UNIQUE (account_type, owner_id, currency)` treats NULL owners as
 * distinct, so it never stopped a second "momo_clearing" — and once one existed,
 * `findOne` could return either row, postings could split between them, and a
 * single-account read understated the balance. Migration 0019 merges any that
 * exist and adds the index that makes a new one impossible.
 */
describe('platform ledger accounts (0019)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let ledger: LedgerService;

  const systemRows = (type: string) =>
    ds.query(
      `SELECT id, balance_minor::bigint AS balance FROM ledger_accounts
       WHERE owner_id IS NULL AND account_type = $1 AND currency = 'GHS' ORDER BY created_at, id`,
      [type],
    ) as Promise<Array<{ id: string; balance: string }>>;

  beforeAll(async () => {
    await resetAndMigrate();
    app = (await createTestApp()).app;
    ds = app.get(DataSource);
    ledger = app.get(LedgerService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses a second platform account of the same type', async () => {
    await expect(
      ds.query(`INSERT INTO ledger_accounts (account_type, owner_id, currency) VALUES ('momo_clearing', NULL, 'GHS')`),
    ).rejects.toMatchObject({ code: '23505' });
    // Owned accounts were never the problem: one wallet per tutor still holds.
    expect(await systemRows('momo_clearing')).toHaveLength(1);
  });

  it('merges duplicates that already exist, without losing an entry or a pesewa', async () => {
    // Recreate the state the index now forbids — what a hand-written seed did to
    // a development database: a second escrow_holding and momo_clearing, with
    // money posted against them, beside the seeded originals.
    await ds.query('DROP INDEX idx_ledger_accounts_system');
    const [{ id: seededEscrow }] = await systemRows('escrow_holding');
    const [{ id: seededMomo }] = await systemRows('momo_clearing');
    await ledger.post('test:dup:before', [
      { account: { type: 'escrow_holding' }, amountMinor: 7000 },
      { account: { type: 'momo_clearing' }, amountMinor: -7000 },
    ]);
    const [{ id: dupEscrow }] = await ds.query(
      `INSERT INTO ledger_accounts (account_type, owner_id, currency, created_at)
       VALUES ('escrow_holding', NULL, 'GHS', now() + interval '1 minute') RETURNING id`,
    );
    const [{ id: dupMomo }] = await ds.query(
      `INSERT INTO ledger_accounts (account_type, owner_id, currency, created_at)
       VALUES ('momo_clearing', NULL, 'GHS', now() + interval '1 minute') RETURNING id`,
    );
    const [{ id: txn }] = await ds.query(
      `INSERT INTO ledger_transactions (reference, description) VALUES ('test:dup:seed', 'dup') RETURNING id`,
    );
    await ds.query(
      `INSERT INTO ledger_entries (transaction_id, account_id, amount_minor, currency)
       VALUES ($1, $2, -90000, 'GHS'), ($1, $3, 90000, 'GHS')`,
      [txn, dupEscrow, dupMomo],
    );
    await ds.query(`UPDATE ledger_accounts SET balance_minor = -90000 WHERE id = $1`, [dupEscrow]);
    await ds.query(`UPDATE ledger_accounts SET balance_minor = 90000 WHERE id = $1`, [dupMomo]);
    expect(await systemRows('escrow_holding')).toHaveLength(2);

    const total = async (type: string) =>
      Number(
        (
          await ds.query(
            `SELECT COALESCE(SUM(balance_minor), 0) AS s FROM ledger_accounts WHERE owner_id IS NULL AND account_type = $1`,
            [type],
          )
        )[0].s,
      );
    const entryCount = async () => Number((await ds.query('SELECT COUNT(*) AS n FROM ledger_entries'))[0].n);
    const before = {
      escrow: await total('escrow_holding'),
      momo: await total('momo_clearing'),
      entries: await entryCount(),
    };

    // Apply 0019 exactly as the runner does: its body, inside one transaction.
    const runner = ds.createQueryRunner();
    await runner.startTransaction();
    try {
      await runner.query(stripOuterTransaction(readFileSync(MIGRATION_0019, 'utf8')));
      await runner.commitTransaction();
    } finally {
      await runner.release();
    }

    // One row per type, and it is the oldest — the seeded one.
    const escrow = await systemRows('escrow_holding');
    const momo = await systemRows('momo_clearing');
    expect(escrow.map((r) => r.id)).toEqual([seededEscrow]);
    expect(momo.map((r) => r.id)).toEqual([seededMomo]);

    // Nothing lost: every entry is still there, on the kept row.
    expect(await entryCount()).toBe(before.entries);
    const onDropped = await ds.query('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id IN ($1, $2)', [dupEscrow, dupMomo]);
    expect(Number(onDropped[0].n)).toBe(0);
    expect(await total('escrow_holding')).toBe(before.escrow);
    expect(await total('momo_clearing')).toBe(before.momo);

    // The kept row reconciles against its entries, and every transaction balances.
    const drift = await ds.query(
      `SELECT a.id FROM ledger_accounts a
       LEFT JOIN ledger_entries e ON e.account_id = a.id
       GROUP BY a.id, a.balance_minor HAVING a.balance_minor <> COALESCE(SUM(e.amount_minor), 0)`,
    );
    expect(drift).toEqual([]);
    const unbalanced = await ds.query(
      `SELECT transaction_id FROM ledger_entries GROUP BY transaction_id HAVING SUM(amount_minor) <> 0`,
    );
    expect(unbalanced).toEqual([]);

    // And it cannot happen again.
    await expect(
      ds.query(`INSERT INTO ledger_accounts (account_type, owner_id, currency) VALUES ('escrow_holding', NULL, 'GHS')`),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('opens a brand-new wallet once, even when another transaction is creating it', async () => {
    const tutor = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233291500001',
        fullName: 'Race Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    // Reproduce the STATE a race creates rather than hoping for the timing: a
    // second transaction has created the wallet but not yet committed. Firing
    // postings in parallel does not do it — opening each new connection takes long
    // enough that they never overlap, and that version passed against the broken
    // code.
    const other = ds.createQueryRunner();
    await other.connect();
    await other.startTransaction();
    await other.query(
      `INSERT INTO ledger_accounts (account_type, owner_id, currency) VALUES ('teacher_wallet', $1, 'GHS')`,
      [tutor.id],
    );

    const posting = ledger.post(`test:race:${tutor.id}`, [
      { account: { type: 'teacher_wallet', ownerId: tutor.id }, amountMinor: 100 },
      { account: { type: 'escrow_holding' }, amountMinor: -100 },
    ]);
    // Wait until the posting is blocked on the unique index — proof it already
    // looked for the wallet and missed it, which is the window that matters.
    const blocked = async () =>
      Number(
        (
          await ds.query(
            `SELECT COUNT(*) AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE 'INSERT INTO "ledger_accounts"%'`,
          )
        )[0].n,
      ) > 0;
    for (let i = 0; i < 100 && !(await blocked()); i++) await new Promise((r) => setTimeout(r, 50));
    expect(await blocked()).toBe(true);

    await other.commitTransaction();
    await other.release();

    // Find-then-save failed here on the unique constraint, rolling the posting
    // (a settlement, say) back. Insert-or-ignore waits, then reads the winner.
    await expect(posting).resolves.toBeDefined();
    const wallets = await ds.getRepository(LedgerAccount).find({ where: { accountType: 'teacher_wallet', ownerId: tutor.id } });
    expect(wallets).toHaveLength(1);
    expect(wallets[0].balanceMinor).toBe(100);
  });

  it('finds the seeded platform account rather than making one', async () => {
    const [{ id: seeded }] = await systemRows('refund_clearing');
    const found = await ledger.ensureAccount('refund_clearing', null, 'GHS');
    expect(found.id).toBe(seeded);
    expect(await systemRows('refund_clearing')).toHaveLength(1);
  });
});
