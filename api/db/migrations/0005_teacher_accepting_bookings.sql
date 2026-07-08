-- 0005 — Teacher self-managed booking availability (UI-phase gap fill).
--
-- Teachers need a way to pause new bookings without an admin suspension. This
-- adds a self-owned flag: when false, the teacher is hidden from discovery
-- (GET /teachers) and cannot be freshly booked, but existing contracts and
-- scheduled sessions are unaffected (unlike users.status='suspended', which is
-- a safeguarding action). Defaults to true so every existing teacher stays
-- discoverable exactly as before.
--
-- The migration runner applies this inside its own transaction and records it in
-- schema_migrations; do not add BEGIN/COMMIT here.

ALTER TABLE teacher_profiles
  ADD COLUMN IF NOT EXISTS accepting_bookings BOOLEAN NOT NULL DEFAULT true;
