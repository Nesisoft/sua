-- 0007 — Parent booking-fee credit (parent-cancel policy).
--
-- When a parent cancels a booking whose fee was already paid, the fee is NOT
-- refunded to cash — it is kept as platform revenue and instead credited to the
-- parent, to be applied against their next booking's fee. This column holds the
-- available credit (integer minor units / pesewas). Accrued on cancel of a paid
-- booking; consumed when a later booking fee is fully covered by it. Defaults to
-- 0 so existing parents are unaffected.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

ALTER TABLE parent_profiles
  ADD COLUMN IF NOT EXISTS booking_fee_credit_minor BIGINT NOT NULL DEFAULT 0;
