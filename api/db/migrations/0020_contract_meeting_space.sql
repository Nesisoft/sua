-- Sua's own lesson rooms (MEETING_ROOM_PROVIDER=google).
--
-- Until now Sua created no video rooms: for an online lesson the tutor pasted a
-- link to a room on their own account (0015 gave it a durable place,
-- `contracts.meeting_link`). That room belonged to the tutor, so Sua could not
-- close it. A tutor suspended over a safeguarding concern, or whose arrangement
-- had ended, could go on using it to meet the child.
--
-- With the Google setting on, Sua creates a Google Meet room for each online
-- arrangement from its own Google Workspace account and keeps the link in the
-- same `meeting_link` column, so every reader is unchanged. These two columns
-- are what let Sua manage the room afterwards:
--
--   meeting_space            Google's id for the room (`spaces/<id>`). Needed
--                            to lock, reopen or replace it. NULL for a link a
--                            tutor pasted, which Sua cannot manage.
--   meeting_space_locked_at  When Sua closed the room, because the arrangement
--                            stopped being live (ended, cancelled, the tutor
--                            suspended). Cleared when it is reopened.
--
-- A Google room cannot be deleted (the API has create, get, patch and "end the
-- call in progress" only), so "closing" it means switching who may enter: only
-- invited people, and nobody is invited. A replaced room stays locked at Google
-- and is forgotten here; it is no longer anyone's room.
ALTER TABLE contracts
  ADD COLUMN meeting_space           TEXT,
  ADD COLUMN meeting_space_locked_at TIMESTAMPTZ;

-- A lock without a room is meaningless.
ALTER TABLE contracts ADD CONSTRAINT contracts_meeting_space_lock_needs_space
  CHECK (meeting_space_locked_at IS NULL OR meeting_space IS NOT NULL);

-- One room, one arrangement. Two contracts sharing a room would let two families
-- walk into each other's lesson, which is exactly what per-contract rooms exist
-- to prevent (see 0015). Partial, so the many contracts with no room are fine.
CREATE UNIQUE INDEX idx_contracts_meeting_space
  ON contracts (meeting_space)
  WHERE meeting_space IS NOT NULL;
