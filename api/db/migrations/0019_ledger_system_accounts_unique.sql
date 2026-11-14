-- One platform ledger account per (account type, currency) — enforced.
--
-- THE GAP. 0001 declares `UNIQUE (account_type, owner_id, currency)`. Platform
-- accounts (escrow_holding, momo_clearing, platform_revenue, refund_clearing)
-- have `owner_id = NULL`, and Postgres treats NULLs as distinct, so that
-- constraint never stopped a SECOND "momo_clearing". Once one exists:
--
--  - `LedgerService.ensureAccount` and `balanceOf` look the account up with
--    `findOne`, which returns whichever row Postgres hands back — so postings can
--    split across the two and a single-account read understates the balance;
--  - nothing reports it: reconciliation compares each account with its OWN
--    entries, and both rows reconcile.
--
-- The app does not create one today (0001 seeds the four GHS rows, so the
-- lookup always finds them), but any script, fix-up or future code path could —
-- and in a development database a hand-written seed did exactly that.
--
-- (a) MERGE any duplicates that already exist, losing nothing. For each
--     (account_type, currency) with more than one NULL-owner row, the OLDEST row
--     (created_at, then id) is kept; every ledger entry on the others is
--     re-pointed to it; their balances are added to it; then they are deleted.
--     The rows being merged are indistinguishable — same type, no owner, same
--     currency — so which one an entry pointed at carried no meaning. Every
--     entry survives, every transaction still sums to zero, and per type both the
--     balance and the sum of entries are unchanged, so reconciliation reads the
--     same before and after. `ledger_entries` is the only table that references
--     `ledger_accounts` (0001 through 0018).
--
--     Merging rather than refusing is deliberate: a refusal would block the
--     deploy over a fact whose only remedy is this same merge done by hand.
--     On a database without duplicates — the expected case — it does nothing.
--
--     To look before deploying:
--
--       SELECT account_type, currency, COUNT(*), SUM(balance_minor)
--       FROM ledger_accounts WHERE owner_id IS NULL
--       GROUP BY account_type, currency HAVING COUNT(*) > 1;
--
-- (b) INDEX: a partial unique index, so it can never happen again. Partial, like
--     0011's escrow index: owned accounts (tutor wallets) are already covered by
--     0001's constraint, which is left alone.

WITH ranked AS (
  SELECT id,
         FIRST_VALUE(id) OVER (
           PARTITION BY account_type, currency ORDER BY created_at, id
         ) AS keep_id
  FROM ledger_accounts
  WHERE owner_id IS NULL
)
SELECT id, keep_id INTO TEMP TABLE ledger_account_merge
FROM ranked WHERE id <> keep_id;

UPDATE ledger_entries e
SET account_id = m.keep_id
FROM ledger_account_merge m
WHERE e.account_id = m.id;

UPDATE ledger_accounts a
SET balance_minor = a.balance_minor + s.extra
FROM (
  SELECT m.keep_id, SUM(d.balance_minor) AS extra
  FROM ledger_account_merge m
  JOIN ledger_accounts d ON d.id = m.id
  GROUP BY m.keep_id
) s
WHERE a.id = s.keep_id;

DELETE FROM ledger_accounts a
USING ledger_account_merge m
WHERE a.id = m.id;

DROP TABLE ledger_account_merge;

CREATE UNIQUE INDEX idx_ledger_accounts_system
  ON ledger_accounts (account_type, currency)
  WHERE owner_id IS NULL;
