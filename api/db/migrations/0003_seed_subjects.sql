-- 0003 — Seed the GES-aligned subjects catalog (Phase 1 baseline).
--
-- The engine init seeds curriculum_levels and pricing_bands but intentionally
-- leaves `subjects` empty. Teacher onboarding (Gate 1) needs subjects to exist,
-- so this seeds a representative, level-scoped set. Subjects carry a level_id
-- (rate validation uses that level's pricing band), so the same name recurs per
-- level as distinct rows.
--
-- Idempotent via the UNIQUE (name, level_id) constraint, so it never clobbers
-- subjects an admin adds later (full catalog management arrives in Phase 2).
-- The migration runner applies this in its own transaction — no BEGIN/COMMIT.

-- Level 1 — Primary
INSERT INTO subjects (name, level_id) VALUES
  ('English Language', 1),
  ('Mathematics', 1),
  ('Science', 1),
  ('Computing', 1),
  ('Creative Arts', 1),
  ('Our World Our People', 1),
  ('Religious & Moral Education', 1),
  ('Ghanaian Language', 1),
  ('History', 1),
  ('French', 1)
ON CONFLICT (name, level_id) DO NOTHING;

-- Level 2 — Junior High School (BECE)
INSERT INTO subjects (name, level_id) VALUES
  ('English Language', 2),
  ('Mathematics', 2),
  ('Integrated Science', 2),
  ('Social Studies', 2),
  ('Computing', 2),
  ('Career Technology', 2),
  ('Creative Arts & Design', 2),
  ('Religious & Moral Education', 2),
  ('Ghanaian Language', 2),
  ('French', 2)
ON CONFLICT (name, level_id) DO NOTHING;

-- Level 3 — Senior High School (WASSCE): core + common electives
INSERT INTO subjects (name, level_id) VALUES
  ('English Language', 3),
  ('Core Mathematics', 3),
  ('Integrated Science', 3),
  ('Social Studies', 3),
  ('Elective Mathematics', 3),
  ('Physics', 3),
  ('Chemistry', 3),
  ('Biology', 3),
  ('Economics', 3),
  ('Geography', 3),
  ('Government', 3),
  ('History', 3),
  ('Literature-in-English', 3),
  ('Financial Accounting', 3),
  ('Business Management', 3),
  ('Information & Communication Technology', 3),
  ('French', 3)
ON CONFLICT (name, level_id) DO NOTHING;

-- Level 4 — University / Remedial
INSERT INTO subjects (name, level_id) VALUES
  ('Mathematics', 4),
  ('Statistics', 4),
  ('Physics', 4),
  ('Chemistry', 4),
  ('Biology', 4),
  ('Economics', 4),
  ('Accounting', 4),
  ('Programming', 4),
  ('Academic Writing', 4),
  ('English', 4)
ON CONFLICT (name, level_id) DO NOTHING;
