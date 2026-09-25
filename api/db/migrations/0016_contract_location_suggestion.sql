-- A tutor who has BEEN to the door can say where the door actually is.
--
-- The report that drove this: a tutor followed the pin, reached the right
-- building, and was led to the opposite side of the house. He knew the correct
-- spot — he was standing on it — and the product had no way for him to say so.
-- Today `PUT /contracts/:id/location` is the ONLY writer of location_*, and it
-- is parent-only (a tutor gets 404, so a non-party cannot even learn the
-- contract exists). His only outs were ringing the parent or a chat message,
-- where maskPii passes an address through but redacts a phone number.
--
-- It carries money, which is why it is worth a migration: a house the tutor
-- cannot find becomes `no_access`, and that releases no_access_fee_bps of the
-- lesson out of the family's escrow for a lesson nobody taught.
--
-- THE TUTOR NEVER WRITES location_*. They write only the suggested_* columns
-- below; the parent approving is what copies them across. That is not a
-- nicety — docs/legal/privacy-policy.md says in three places that the parent
-- chooses the spot ("the exact spot YOU pin on the map", "the lesson spot YOU
-- pin yourself", "The parent's lesson location"). Keeping the tutor's hand off
-- location_* is what lets that published text stay true with no version bump,
-- and so with no second forced re-consent days after the 2026-09-10 one.
--
-- Stored HERE, next to location_*, rather than in contract_amendments (which
-- has a free-TEXT amendment_type and would have needed no migration):
-- contract_amendments is touched by NEITHER the DSAR export NOR eraseUser, so
-- coordinates in its change_payload would outlive a right-to-erasure request
-- from either party. data-rights.service has already had to close exactly that
-- gap twice (location_* scoped by parent_id, meeting_link by teacher_id). One
-- table for precise coordinates keeps the scrub one line away and obvious.
--
-- ONE outstanding suggestion per contract, not a history: what matters is "is
-- there a correction waiting?", and a log of where a family's home ISN'T is a
-- third copy of the most sensitive coordinate we hold, for no operational gain.
-- A superseded suggestion is overwritten; an approved one is cleared.
--
-- NUMERIC(9,6) matches location_* and sessions.open_lat/lng.

ALTER TABLE contracts
  ADD COLUMN suggested_location_lat   NUMERIC(9,6),
  ADD COLUMN suggested_location_lng   NUMERIC(9,6),
  -- The tutor's own words for the last few metres ("the blue gate is on the
  -- Ring Road side, not the lane behind"). This is usually the part that
  -- actually solves it — coordinates alone were already roughly right.
  ADD COLUMN suggested_location_label TEXT,
  ADD COLUMN suggested_location_by    UUID REFERENCES users(id),
  ADD COLUMN suggested_location_at    TIMESTAMPTZ;

-- Both-or-neither, mirroring contracts_location_complete: a half-set pair would
-- offer the parent a correction pointing at the equator.
ALTER TABLE contracts ADD CONSTRAINT contracts_suggested_location_complete
  CHECK ((suggested_location_lat IS NULL) = (suggested_location_lng IS NULL));

-- A suggestion always has an author and a time, or it is not a suggestion —
-- the parent is shown who proposed it and when, and a row with coordinates but
-- no author cannot be presented honestly.
ALTER TABLE contracts ADD CONSTRAINT contracts_suggested_location_attributed
  CHECK (
    suggested_location_lat IS NULL
    OR (suggested_location_by IS NOT NULL AND suggested_location_at IS NOT NULL)
  );

-- Same typo guard as contracts_location_plausible. The service additionally
-- applies isPlausibleCoordinate(), which rejects 0,0 by name — it is ~380km off
-- the coast, looks real on a map of Ghana, and is what a device returns when it
-- never got a fix.
ALTER TABLE contracts ADD CONSTRAINT contracts_suggested_location_plausible
  CHECK (
    suggested_location_lat IS NULL
    OR (suggested_location_lat BETWEEN -90 AND 90
        AND suggested_location_lng BETWEEN -180 AND 180)
  );

COMMENT ON COLUMN contracts.suggested_location_lat IS
  'A correction PROPOSED by the assigned tutor. Never authoritative: the parent approving is what copies it into location_lat. Cleared on approve or reject.';
