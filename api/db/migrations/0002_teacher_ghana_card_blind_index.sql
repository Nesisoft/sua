-- 0002 — Ghana Card deterministic blind index (Phase 1, teacher KYC).
--
-- teacher_profiles.ghana_card_number stores AES-256-GCM ciphertext with a random
-- IV, so the engine-init unique index uq_teacher_ghana_card (on the ciphertext)
-- can never detect two teachers submitting the SAME card number — every
-- encryption of the same value yields different bytes. This adds a keyed HMAC
-- "blind index" column plus a unique index over it, letting the application
-- enforce one-card-per-teacher without ever storing the number in clear.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

ALTER TABLE teacher_profiles
  ADD COLUMN IF NOT EXISTS ghana_card_blind_index TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_ghana_card_blind_index
  ON teacher_profiles (ghana_card_blind_index)
  WHERE ghana_card_blind_index IS NOT NULL;
