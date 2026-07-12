-- 0008 — Teacher weekly availability windows.
--
-- A teacher declares recurring weekly windows ("Mon 15:00–18:00") after admin
-- approval. The parent booking picker is constrained to these windows, and
-- createBooking rejects any session slot that falls outside them (or that
-- double-books an existing slot). An approved teacher with no windows is not yet
-- bookable (hidden from discovery) until they set their availability.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

CREATE TABLE IF NOT EXISTS teacher_availability (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday     SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0=Sun … 6=Sat
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time),
  UNIQUE (teacher_id, weekday, start_time)
);

CREATE INDEX IF NOT EXISTS idx_teacher_availability_teacher ON teacher_availability(teacher_id);
