-- 0006 — Soft-deactivation flag for curriculum levels (admin catalog CRUD).
--
-- Subjects and currencies already carry `is_active`; levels didn't. Admin catalog
-- management uses soft-deactivation (never hard delete) so existing subjects,
-- pricing bands, wards and contracts that reference a level stay intact. Defaults
-- to true so every seeded level stays active exactly as before.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

ALTER TABLE curriculum_levels
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
