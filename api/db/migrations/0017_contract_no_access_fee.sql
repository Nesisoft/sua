-- Snapshot the no-access compensation rate onto the contract, alongside
-- commission_bps and the two settlement windows.
--
-- THE BUG THIS CLOSES — the same one migration 0014 closed for the settlement
-- windows, on the one term it left behind. `settleNoAccess` and
-- `EscrowService.pendingDraws` both resolve `fee_rules.no_access_fee_bps` at
-- SWEEP time, so one `PUT /admin/catalog/fee-rules/:id` retroactively changes
-- what a tutor is paid for a wasted trip they already made, and what the family
-- is charged for it, on every claim already sitting in its auto-release window.
-- It is a money RATE rather than a deadline, which makes it the sharper of the
-- two: the default has already moved once in this repo's history (0012,
-- 40% -> 30%), and if it moves again every outstanding claim silently re-prices.
--
-- "The terms in force when you booked" is the rule both parties expect, and it
-- is already how commission works.
--
-- NULLABLE, NOT `DEFAULT 3000`, deliberately — the same reasoning as 0014: a
-- default would claim a snapshot exists for every pre-existing row, taken from
-- this file's guess rather than from the rule actually in force. NULL means "no
-- snapshot — fall back to the rule in force today", which is exactly what those
-- rows do now. An unconfirmed booking scaffold (confirmed_by IS NULL) genuinely
-- has no snapshot: nobody has agreed terms yet.
ALTER TABLE contracts ADD COLUMN no_access_fee_bps INT;

-- 0 is valid (a platform that pays nothing for a wasted trip is a product
-- decision, and the fee-rule DTO already accepts it); above 100% is not — it
-- would pay a tutor more for a lesson that did not happen than for one that
-- did, and `allocateForSession` would then refuse the draw and quarantine the
-- session rather than fail loudly here.
ALTER TABLE contracts ADD CONSTRAINT contracts_no_access_fee_bps_range
  CHECK (no_access_fee_bps IS NULL OR (no_access_fee_bps >= 0 AND no_access_fee_bps <= 10000));

-- Backfill every CONFIRMED contract from the rule in force today.
--
-- An approximation — today's rule, not necessarily the one in force on each
-- confirmation day — but it is the value those contracts are being settled
-- under right now, so it changes nothing today while closing the exposure from
-- here on. Leaving them NULL would leave precisely the bug this closes.
--
-- The subquery mirrors `activeOn()` in @sua/shared exactly: in force today, and
-- the newest effective_from wins. Keep the two in step.
UPDATE contracts c
SET no_access_fee_bps = f.no_access_fee_bps
FROM (
  SELECT DISTINCT ON (currency) currency, no_access_fee_bps
  FROM fee_rules
  WHERE effective_from <= CURRENT_DATE
    AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
  ORDER BY currency, effective_from DESC
) f
WHERE c.currency = f.currency
  AND c.confirmed_by IS NOT NULL
  AND c.no_access_fee_bps IS NULL;

COMMENT ON COLUMN contracts.no_access_fee_bps IS
  'Share of the session rate paid to the tutor when they travelled to a lesson that could not happen. Snapshotted from fee_rules at match confirmation (0017) so a later fee-rule edit cannot re-price a claim already made. NULL = confirmed before the snapshot existed, or not yet confirmed; settleNoAccess and EscrowService.pendingDraws then fall back to the rule in force today.';
