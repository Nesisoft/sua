-- One escrow hold per contract per month.
--
-- A parent whose MoMo prompt seems not to have arrived taps "Fund this month"
-- again and is charged a second full month — roughly GHS 1,500–2,000 — which is
-- only recoverable by an admin escrow-refund plus a manual MoMo reversal. The
-- application now refuses a second charge for a period that is already funded,
-- and this index is the backstop that makes a duplicate hold impossible even if
-- two settlements race.
--
-- Partial, because `period_start` is nullable: a hold with no period is an
-- open-ended one and several may legitimately exist.
--
-- If this migration fails with a uniqueness violation, the database already
-- contains a real double-charge. DO NOT delete a row to make it pass — that
-- destroys the record of money the platform actually received. Find them with:
--
--   SELECT contract_id, period_start, COUNT(*), SUM(amount_minor)
--   FROM escrow_holds
--   WHERE period_start IS NOT NULL
--   GROUP BY contract_id, period_start HAVING COUNT(*) > 1;
--
-- ...then refund the surplus through the admin escrow-refund flow, which leaves
-- the ledger balanced, before re-running.

CREATE UNIQUE INDEX idx_escrow_contract_period
  ON escrow_holds(contract_id, period_start)
  WHERE period_start IS NOT NULL;
