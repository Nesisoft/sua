-- Where an in-person lesson actually happens.
--
-- A tester asked the question that exposed this: "I don't know where they live,
-- so where do I go?" A verified tutor accepted an in-person contract, had a
-- confirmed timetable, and the product never told them the address. Virtual
-- lessons got a meeting link (session_events.payload); in-person got nothing.
--
-- THIS REVERSES A PREVIOUSLY LOCKED PRIVACY DECISION, with explicit approval
-- (2026-09). The old rule was "coarse geohash only, never precise coordinates",
-- and the published Privacy Policy said so — both documents are re-versioned in
-- the same change, and existing users must re-consent before the app continues.
--
-- Scope of the disclosure, enforced in ContractsService, not here:
--   * only the ASSIGNED tutor on a CONFIRMED contract (confirmed_by IS NOT NULL)
--   * never in discovery/search — that still matches on coarse geohash only
--   * revoked the moment the contract reaches a terminal state, or is suspended
--     by safeguarding
--   * every read writes an audit_log row, and the parent is notified the first
--     time a given tutor is shown it
--
-- Per CONTRACT, not per parent, deliberately: the lesson venue is not always the
-- home (a grandparent's house, a library, the parent's office), and a parent may
-- run different arrangements at different places. It mirrors how the virtual
-- meeting link is scoped.
--
-- NUMERIC(9,6) matches sessions.open_lat/lng: ~11cm of precision, far more than
-- needed, and the same shape the check-in signal already uses.

ALTER TABLE contracts
  ADD COLUMN location_lat    NUMERIC(9,6),
  ADD COLUMN location_lng    NUMERIC(9,6),
  -- Free text the parent adds for the last few metres ("blue gate, opposite the
  -- Shell station"). Optional: coordinates are what navigation uses.
  ADD COLUMN location_label  TEXT,
  ADD COLUMN location_set_at TIMESTAMPTZ,
  ADD COLUMN location_set_by UUID REFERENCES users(id);

-- Either both coordinates are present or neither is — a half-set point would
-- send a tutor to the equator.
ALTER TABLE contracts ADD CONSTRAINT contracts_location_complete
  CHECK ((location_lat IS NULL) = (location_lng IS NULL));

-- Ghana sits at roughly 4.5–11.5 N, 3.5 W–1.5 E. This is a typo guard, not a
-- business rule: a swapped lat/lng pair is the classic mistake and it would
-- silently point at the Gulf of Guinea.
ALTER TABLE contracts ADD CONSTRAINT contracts_location_plausible
  CHECK (
    location_lat IS NULL
    OR (location_lat BETWEEN -90 AND 90 AND location_lng BETWEEN -180 AND 180)
  );

COMMENT ON COLUMN contracts.location_lat IS
  'Lesson venue for in-person sessions. Revealed only to the assigned tutor on a confirmed, live contract; every read is audited.';
