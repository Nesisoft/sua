-- A tutor's face, shown to families — held for review before anyone sees it.
--
-- `photo_url` has been in the schema since 0001 with the entity, both DTOs, the
-- write path and the erasure scrub all built, and NO CLIENT HAS EVER TOUCHED IT
-- (`grep photoUrl mobile/ admin/src` returns nothing). It is dark, so it is
-- NULL everywhere, which is what makes the rename below free.
--
-- RENAMED photo_url -> photo_key because we now store the OBJECT KEY, not a
-- URL, and that is a security decision rather than a tidiness one. The old
-- UpdateTeacherProfileDto.photoUrl was `@IsString() @MaxLength(1024)` — any
-- string — written straight through and emitted raw by buildPublicTeacherDto
-- on the UNAUTHENTICATED GET /teachers. Wiring a client to render that would
-- have let a tutor point it at any third-party URL: every parent browsing
-- search silently fetches it, handing that host their IP (an undisclosed
-- processor under Act 843, the exact class the boot-time check guards), with
-- arbitrary imagery rendering in front of families on a child-safety product.
-- A key cannot name a host. The URL families receive is now minted by us.
--
-- THE PENDING PAIR — the decision that shapes this table (user, 2026-10):
-- every photo is reviewed by an admin before any family sees it, AND the
-- already-approved photo stays live until the new one is approved. So a tutor
-- changing their photo is never punished with a blank card while they wait,
-- and a rejected change leaves them exactly as they were. This is the same
-- shape as contracts.suggested_location_* in 0016: a proposal column set beside
-- a live column, where approving is what copies it across.
--
-- photo_key           = APPROVED. Public. The only key GET /teachers/:id/photo
--                       will ever sign.
-- pending_photo_key   = AWAITING REVIEW. Visible to the tutor who sent it and
--                       to admins reviewing it. Never public.
--
-- ONE pending photo per tutor, not a history: what matters is "is there one
-- waiting?". A re-upload overwrites; approve and reject both clear.
--
-- The content type is STORED because it is what we pin as ResponseContentType
-- when signing the download, so what we serve is a type we validated on the way
-- in rather than whatever the uploader declared to S3. The allowlist is raster
-- only — image/svg+xml is refused, because an SVG is a document that can carry
-- script, and this one would be served to an admin's browser on the storage
-- origin during review.

ALTER TABLE teacher_profiles RENAME COLUMN photo_url TO photo_key;

ALTER TABLE teacher_profiles
  ADD COLUMN photo_content_type         TEXT,
  ADD COLUMN pending_photo_key          TEXT,
  ADD COLUMN pending_photo_content_type TEXT,
  ADD COLUMN pending_photo_at           TIMESTAMPTZ,
  -- Why the last change was turned down, in words the tutor reads. A rejection
  -- they cannot act on just produces the same photo again.
  ADD COLUMN photo_review_note          TEXT;

-- A key with no content type cannot be served safely (we would be back to
-- trusting whatever was declared at upload), and a content type with no key
-- describes nothing. Both or neither, on each side.
ALTER TABLE teacher_profiles ADD CONSTRAINT teacher_profiles_photo_typed
  CHECK ((photo_key IS NULL) = (photo_content_type IS NULL));

ALTER TABLE teacher_profiles ADD CONSTRAINT teacher_profiles_pending_photo_typed
  CHECK (
    (pending_photo_key IS NULL) = (pending_photo_content_type IS NULL)
    AND (pending_photo_key IS NULL) = (pending_photo_at IS NULL)
  );

COMMENT ON COLUMN teacher_profiles.photo_key IS
  'Object key of the APPROVED profile photo. Public via GET /teachers/:id/photo. Never a URL: a client-supplied URL would let a tutor aim every searching parent''s browser at a host of their choosing.';

COMMENT ON COLUMN teacher_profiles.pending_photo_key IS
  'Object key of a photo AWAITING admin review. Never served publicly. The approved photo_key stays live until this one is approved, so a tutor is never blank while they wait.';
