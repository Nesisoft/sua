-- 0004 — Unique ledger-transaction reference (Phase 8 money-engine hardening).
--
-- Every money movement posts a ledger transaction under a reference that is
-- unique per logical operation (session:settle:<id>, payout:<id>,
-- escrow:fund:<paymentId>, dispute:refund:<disputeId>, ...). Without a uniqueness
-- guarantee, a crash-then-retry or a concurrent scheduler run could post the same
-- transaction twice, double-moving money. This unique index makes `reference` an
-- idempotency key: LedgerService.post short-circuits when the reference already
-- exists, and the index is the last-line defence against a race.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_tx_reference
  ON ledger_transactions (reference);
