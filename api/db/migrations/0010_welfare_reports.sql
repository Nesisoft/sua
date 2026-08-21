-- Welfare reports: a concern raised BY a tutor (or parent) ABOUT a child or a
-- household.
--
-- Why a new table rather than reusing conduct_complaints: that pipeline is
-- strictly teacher-as-subject (`teacher_id NOT NULL`) and drives the auto-pause
-- that suspends a tutor. A tutor reporting something they observed in a home is
-- the opposite relationship — recording it there would make the REPORTER the
-- subject of a safeguarding case. The two have different subjects, different
-- evidence and different outcomes, so they get different tables.
--
-- Triage is deliberately alert-only: filing one pages an admin for same-day
-- review and changes nothing else. Auto-pausing a family's tutoring on a single
-- unverified report could cut a child off from the adult who noticed something,
-- and the parent is NOT notified — in a genuine child-protection case they may
-- be the subject of the concern.
--
-- `detail` is stored AES-256-GCM encrypted at the application layer (same helper
-- as Ghana Card numbers): it is a free-text narrative that can contain a minor's
-- personal data, so it is protected at rest and only decrypted on the admin
-- detail view, never in the queue listing (Act 843 data minimisation).

CREATE TABLE welfare_reports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id   UUID NOT NULL REFERENCES users(id),
  -- Context, all optional: a tutor may be worried about a child they teach, or
  -- about a household generally, and must never be blocked from reporting by a
  -- field they cannot fill in.
  contract_id   UUID REFERENCES contracts(id),
  ward_id       UUID REFERENCES wards(id),
  category      TEXT NOT NULL,                  -- welfare | safety | neglect | other
  detail        TEXT NOT NULL,                  -- encrypted narrative
  status        TEXT NOT NULL DEFAULT 'open',   -- open | reviewing | resolved
  assigned_to   UUID REFERENCES users(id),
  outcome       TEXT,                           -- no_action | supported | referred_externally
  resolution_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at   TIMESTAMPTZ
);

CREATE INDEX idx_welfare_reports_status ON welfare_reports(status, created_at DESC);
CREATE INDEX idx_welfare_reports_reporter ON welfare_reports(reporter_id);
CREATE INDEX idx_welfare_reports_ward ON welfare_reports(ward_id);
