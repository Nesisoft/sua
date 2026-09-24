-- A durable meeting room per contract, for virtual lessons.
--
-- THE BUG THIS CLOSES: Sua does not provision video rooms. For a virtual lesson
-- the tutor pastes a URL, and until now there was nowhere to keep it. The link
-- lived in exactly two transient places:
--
--   1. a Redis key that expires with the dual-tap join window, and
--   2. `session_events.payload` on the `session_opened` event — written ONLY at
--      the moment a session actually opens.
--
-- A later lesson inherited the room by reading the contract's most recent
-- `session_opened` payload. So a tutor acting on the 24h-ahead "add your meeting
-- link" reminder had nowhere to save one, a tutor who tapped join alone and
-- waited lost theirs when the window expired, and EVERY contract's first virtual
-- lesson showed the family "Your tutor has not shared one yet" — the one thing
-- they need in order to attend.
--
-- Storing it on the CONTRACT, not the session, matches how the room is actually
-- used: recurring lessons reuse one room, so the family can be shown where to go
-- before the tutor taps anything, and the tutor never re-types it. Deliberately
-- NOT per teacher: one shared room across a tutor's families would let two
-- different households walk into each other's lesson.
--
-- `session_events.payload` keeps its per-session link and stays authoritative
-- for what a GIVEN lesson used — a tutor may run one lesson somewhere else, and
-- that record must not be rewritten by a later change to the standing room.
ALTER TABLE contracts
  ADD COLUMN meeting_link        TEXT,
  ADD COLUMN meeting_link_set_at TIMESTAMPTZ;

-- Deliberately NO `meeting_link_set_by`, unlike 0013's `location_set_by`: every
-- write path proves the actor is this contract's assigned tutor, so the column
-- could only ever be NULL or equal to `teacher_id`. A field that can never carry
-- new information still looks like evidence. The `contract.meeting_link_set`
-- audit row records who acted.
--
-- Both or neither: a link with no timestamp cannot be reasoned about when two
-- people disagree about which room was current.
ALTER TABLE contracts ADD CONSTRAINT contracts_meeting_link_paired
  CHECK ((meeting_link IS NULL) = (meeting_link_set_at IS NULL));

-- Backfill from the room each contract was already using, so no live
-- arrangement loses its link on deploy. Newest `session_opened` payload per
-- contract — exactly what `lastContractLink()` resolved at read time, now
-- resolved once.
UPDATE contracts c
SET meeting_link        = f.link,
    meeting_link_set_at = f.used_at
FROM (
  SELECT DISTINCT ON (s.contract_id)
         s.contract_id,
         e.payload ->> 'externalLink' AS link,
         e.created_at                 AS used_at
  FROM session_events e
  JOIN sessions s ON s.id = e.session_id
  WHERE e.event_type = 'session_opened'
    AND e.payload ->> 'externalLink' IS NOT NULL
  ORDER BY s.contract_id, e.created_at DESC
) f
WHERE c.id = f.contract_id
  AND c.meeting_link IS NULL;

COMMENT ON COLUMN contracts.meeting_link IS
  'The standing video room for this contract''s virtual lessons (0015). Set by the assigned tutor, readable by both parties. A session that has already opened keeps whatever link its session_opened payload recorded — that is what THAT lesson used.';
