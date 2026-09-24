-- Snapshot the two settlement windows onto the contract, alongside commission_bps.
--
-- THE BUG THIS CLOSES: `verifyDueSessions` and `settleDueSessions` resolved
-- `fee_rules` at SWEEP time and applied the result to every already-`logged`
-- session on the platform. So one `PUT /admin/catalog/fee-rules/:id` did not
-- just change the terms for future bookings — it RETROACTIVELY shortened the
-- window families had already been told they had to contest a lesson, for every
-- live contract at once. Setting both to 0 (which the DTOs deliberately accept,
-- as an instant-settlement testing shortcut) pays every outstanding tutor
-- immediately and strips every outstanding dispute right, platform-wide, with
-- no migration and no deploy.
--
-- `contracts.commission_bps` has been snapshotted since 0001 for exactly this
-- reason. These two are the same kind of term and were simply never treated as
-- one. "The terms in force when you booked" is the rule both parties expect.
--
-- NULLABLE, NOT `DEFAULT 48/72`, deliberately: a default would claim a snapshot
-- exists for every pre-existing row, taken from this file's guess rather than
-- from the rule that was actually in force. NULL means "no snapshot — fall back
-- to the rule in force today", which is exactly the behaviour those rows have
-- now. An unconfirmed booking scaffold (confirmed_by IS NULL) genuinely has no
-- snapshot yet: nobody has agreed terms.
ALTER TABLE contracts
  ADD COLUMN dispute_window_hours     INT,
  ADD COLUMN escrow_autorelease_hours INT;

-- Both or neither. A half-set snapshot would silently mix an agreed dispute
-- window with a live, editable auto-release window — the worst of both, and
-- invisible.
ALTER TABLE contracts ADD CONSTRAINT contracts_settlement_windows_paired
  CHECK ((dispute_window_hours IS NULL) = (escrow_autorelease_hours IS NULL));

-- 0 is valid (no dispute buffer — the instant-settlement shortcut); negative is
-- not. A negative window would make every session immediately overdue.
ALTER TABLE contracts ADD CONSTRAINT contracts_settlement_windows_non_negative
  CHECK (
    dispute_window_hours IS NULL
    OR (dispute_window_hours >= 0 AND escrow_autorelease_hours >= 0)
  );

-- Backfill every CONFIRMED contract from the rule in force today.
--
-- This is an approximation — it is today's rule, not necessarily the one in
-- force on the day each contract was confirmed — but it is the same value those
-- contracts are being settled under right now, so it changes nothing today while
-- closing the retroactive exposure from here on. Leaving them NULL would leave
-- precisely the bug this migration exists to fix.
--
-- The subquery mirrors `activeOn()` in @sua/shared exactly: in force today, and
-- the newest effective_from wins. Keep the two in step.
UPDATE contracts c
SET dispute_window_hours     = f.dispute_window_hours,
    escrow_autorelease_hours = f.escrow_autorelease_hours
FROM (
  SELECT DISTINCT ON (currency)
         currency, dispute_window_hours, escrow_autorelease_hours
  FROM fee_rules
  WHERE effective_from <= CURRENT_DATE
    AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
  ORDER BY currency, effective_from DESC
) f
WHERE c.currency = f.currency
  AND c.confirmed_by IS NOT NULL
  AND c.dispute_window_hours IS NULL;

COMMENT ON COLUMN contracts.dispute_window_hours IS
  'Hours after a session is logged during which either party may dispute it. Snapshotted from fee_rules at match confirmation (0014) so a later fee-rule edit cannot retroactively shorten it. NULL = confirmed before the snapshot existed, or not yet confirmed; the sweeps then fall back to the rule in force today.';
COMMENT ON COLUMN contracts.escrow_autorelease_hours IS
  'Hours after a session is verified before escrow auto-releases to the tutor. Snapshotted alongside dispute_window_hours — see that column.';
