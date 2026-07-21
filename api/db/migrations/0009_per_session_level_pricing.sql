-- 0009 — Per-session, per-level pricing model.
--
-- Business pivot (2026-07): parents book a SESSION per LEVEL, not a tutor per
-- subject. A session covers up to 3 subjects and is billed once as the tutor's
-- per-level rate × session-hours (not per subject). Discovery matches on the
-- child's LEVEL only; the parent's chosen subjects are the session's content.
--
-- Schema effects:
--   1. teacher_levels — the tutor's per-level session rate (also = "levels I
--      teach", which drives discovery). Validated against pricing_bands.
--   2. contract_subjects becomes the per-ward SESSION LINE: it gains level_id,
--      its subject_id is relaxed to nullable (a line is no longer one subject),
--      and the (contract, ward, subject) uniqueness is dropped.
--   3. contract_subject_topics — the 1–3 subjects a session line covers.
--
-- Sessions still point at contract_subjects (no sessions FK change) and
-- amount_minor stays rate × hours, so escrow/ledger/settlement are untouched.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

-- 1. Per-level session rate (per-session model). One row per (teacher, level).
CREATE TABLE IF NOT EXISTS teacher_levels (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level_id          SMALLINT NOT NULL REFERENCES curriculum_levels(id),
  hourly_rate_minor BIGINT NOT NULL CHECK (hourly_rate_minor >= 0),
  currency          CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, level_id)
);
CREATE INDEX IF NOT EXISTS idx_teacher_levels_level ON teacher_levels(level_id);

-- 3. Subjects a session line covers (1–3). Created before the backfill below.
CREATE TABLE IF NOT EXISTS contract_subject_topics (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_subject_id UUID NOT NULL REFERENCES contract_subjects(id) ON DELETE CASCADE,
  subject_id          UUID NOT NULL REFERENCES subjects(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_subject_id, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_contract_subject_topics_cs ON contract_subject_topics(contract_subject_id);

-- 2. contract_subjects → session line: add level, relax the single-subject shape.
ALTER TABLE contract_subjects ADD COLUMN IF NOT EXISTS level_id SMALLINT REFERENCES curriculum_levels(id);

-- Backfill level_id from each existing line's subject.
UPDATE contract_subjects cs
   SET level_id = s.level_id
  FROM subjects s
 WHERE cs.subject_id = s.id
   AND cs.level_id IS NULL;

-- Backfill topics: each existing single-subject line becomes a one-topic line.
INSERT INTO contract_subject_topics (contract_subject_id, subject_id)
SELECT id, subject_id FROM contract_subjects WHERE subject_id IS NOT NULL
ON CONFLICT (contract_subject_id, subject_id) DO NOTHING;

-- A session line is no longer bound to exactly one subject.
ALTER TABLE contract_subjects ALTER COLUMN subject_id DROP NOT NULL;
ALTER TABLE contract_subjects
  DROP CONSTRAINT IF EXISTS contract_subjects_contract_id_ward_id_subject_id_key;
