-- =============================================================================
-- SUA PLATFORM — DATABASE ENGINE INIT (v0.2.0)
-- Target: PostgreSQL 16+
-- Author: Generated for Nesisoft / Sua
--
-- v0.2.0 folds in all adopted gap-closure decisions: escrow funding model, no-access
-- compensation (fee_rules.no_access_fee_bps), coarse-geohash privacy, ward-device
-- delegation, mutual contract amendments, DPA (Act 843) consent capture, and
-- auto-generated progress summaries. See SUA-ARCHITECTURE.md for the rationale.
--
-- Design principles
--   * UUID primary keys (gen_random_uuid).
--   * "System-Sentinel" UUID for system-originated rows before real actors exist.
--   * Money stored as BIGINT minor units (pesewas) + ISO currency code. No floats.
--   * Currency is a first-class field everywhere money appears (pan-African ready).
--   * Sessions and contracts are explicit state machines (status enums + event log).
--   * Money movement is double-entry (ledger_transactions + ledger_entries sum to 0).
--   * Payment to teacher is contingent on a VERIFIED session (escrow release model).
--   * Soft, auditable: created_at / updated_at everywhere; append-only event + audit logs.
--
-- Run order: this file is idempotent-ish for a fresh DB. Run inside one transaction.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. EXTENSIONS & HELPERS
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;      -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;        -- case-insensitive email
CREATE EXTENSION IF NOT EXISTS btree_gist;    -- exclusion constraints (schedule overlap)

-- updated_at auto-touch
CREATE OR REPLACE FUNCTION sua_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 1. ENUM TYPES (fixed lifecycles — use lookup tables for things that change)
-- -----------------------------------------------------------------------------
CREATE TYPE user_role                 AS ENUM ('parent','teacher','admin','super_admin','system');
CREATE TYPE user_status               AS ENUM ('pending','active','suspended','deactivated');
CREATE TYPE teaching_capability       AS ENUM ('in_person','virtual','both');
CREATE TYPE delivery_mode             AS ENUM ('in_person','virtual');

CREATE TYPE teacher_verif_status      AS ENUM
  ('registered','documents_submitted','under_review','more_info_required','approved','rejected');
CREATE TYPE document_type             AS ENUM
  ('ghana_card_front','ghana_card_back','academic_certificate','ges_licence',
   'degree_certificate','professional_cert','address_proof','other');
CREATE TYPE document_status           AS ENUM ('pending','accepted','rejected');
CREATE TYPE badge_type                AS ENUM ('verified','school_verified','community_referred','ges_licensed');

CREATE TYPE booking_status            AS ENUM
  ('draft','payment_pending','paid','matching','matched','contract_created','cancelled','refunded');

CREATE TYPE contract_status           AS ENUM
  ('pending','trial','active','suspended','completed','cancelled');
CREATE TYPE contract_party            AS ENUM ('parent','teacher','admin');

CREATE TYPE session_mode              AS ENUM ('in_person','virtual');
CREATE TYPE session_status           AS ENUM
  ('scheduled','reminded','teacher_arrived','open','closed','logged',
   'verified','settled','no_access','teacher_no_show','cancelled','expired','disputed');
CREATE TYPE session_event_type        AS ENUM
  ('reminder_sent','teacher_arrived','qr_generated','qr_scanned','session_opened',
   'parent_not_available','teacher_late','teacher_no_show','close_code_generated',
   'session_closed','log_submitted','verified','settled','cancelled','expired','dispute_opened');

CREATE TYPE payment_type              AS ENUM ('booking_fee','escrow_funding','top_up','refund');
CREATE TYPE payment_status            AS ENUM ('initiated','pending','success','failed','reversed');
CREATE TYPE payment_channel           AS ENUM
  ('mtn_momo','telecel_cash','airteltigo_money','card','bank','wallet');

CREATE TYPE payout_status             AS ENUM ('requested','processing','paid','failed','cancelled');
CREATE TYPE ledger_account_type       AS ENUM
  ('teacher_wallet','platform_revenue','escrow_holding','momo_clearing','refund_clearing');

CREATE TYPE dispute_status            AS ENUM
  ('open','evidence_gathering','under_review','resolved','withdrawn');
CREATE TYPE dispute_resolution        AS ENUM ('full_refund','partial_refund','teacher_favour','none');

CREATE TYPE notification_channel      AS ENUM ('push','sms','in_app','email','ussd');
CREATE TYPE notification_status       AS ENUM ('queued','sent','delivered','failed','read');

-- -----------------------------------------------------------------------------
-- 2. REFERENCE / CONFIG DATA
-- -----------------------------------------------------------------------------
CREATE TABLE currencies (
  code            CHAR(3) PRIMARY KEY,           -- ISO 4217: GHS, NGN, KES, ZAR
  name            TEXT NOT NULL,
  symbol          TEXT NOT NULL,
  minor_unit      SMALLINT NOT NULL DEFAULT 2,   -- pesewas = 2 decimal places
  is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

-- GES curriculum levels (Primary, JHS, SHS, University/remedial)
CREATE TABLE curriculum_levels (
  id              SMALLINT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,          -- PRIMARY, JHS, SHS, TERTIARY
  name            TEXT NOT NULL,
  exam_context    TEXT,                          -- BECE, WASSCE, etc.
  sort_order      SMALLINT NOT NULL
);

CREATE TABLE subjects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  level_id        SMALLINT NOT NULL REFERENCES curriculum_levels(id),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (name, level_id)
);

-- Platform-defined hourly rate bands per level + currency, versioned for quarterly review
CREATE TABLE pricing_bands (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level_id        SMALLINT NOT NULL REFERENCES curriculum_levels(id),
  currency        CHAR(3) NOT NULL REFERENCES currencies(code),
  min_rate_minor  BIGINT NOT NULL CHECK (min_rate_minor >= 0),
  max_rate_minor  BIGINT NOT NULL,
  effective_from  DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to    DATE,                          -- NULL = current
  CHECK (max_rate_minor >= min_rate_minor)
);

-- Booking-fee rules + commission config (versioned, currency-aware)
CREATE TABLE fee_rules (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  currency              CHAR(3) NOT NULL REFERENCES currencies(code),
  booking_fee_min_minor BIGINT NOT NULL,         -- e.g. GHS 80.00 -> 8000
  booking_fee_max_minor BIGINT NOT NULL,
  -- booking fee scales with contract value between min and max
  booking_fee_pct_bps   INT NOT NULL DEFAULT 0,  -- basis points of contract value, capped by min/max
  commission_bps        INT NOT NULL DEFAULT 1500, -- 15.00% = 1500 bps
  ward2_discount_bps    INT NOT NULL DEFAULT 1000,  -- 10% off 2nd ward
  ward3plus_discount_bps INT NOT NULL DEFAULT 1500, -- 15% off 3rd+
  no_access_fee_bps     INT NOT NULL DEFAULT 4000,  -- 40% of session rate paid to teacher on no-access
  trial_days            INT NOT NULL DEFAULT 14,
  min_contract_months   INT NOT NULL DEFAULT 3,
  escrow_autorelease_hours INT NOT NULL DEFAULT 72, -- release if no dispute
  dispute_window_hours  INT NOT NULL DEFAULT 48,
  effective_from        DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to          DATE
);

-- Ghana public-holiday / school-calendar exceptions (skip session generation)
CREATE TABLE calendar_exceptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exception_date  DATE NOT NULL UNIQUE,
  label           TEXT NOT NULL,
  country_code    CHAR(2) NOT NULL DEFAULT 'GH'
);

-- -----------------------------------------------------------------------------
-- 3. IDENTITY & ACCOUNTS
-- -----------------------------------------------------------------------------
-- Phone-first identity (Ghana). Email optional. Auth (OTP/JWT) handled in app layer.
CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role            user_role NOT NULL,
  phone_e164      TEXT UNIQUE,                   -- +233...
  email           CITEXT UNIQUE,
  full_name       TEXT,
  status          user_status NOT NULL DEFAULT 'pending',
  phone_verified_at TIMESTAMPTZ,
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (phone_e164 IS NOT NULL OR email IS NOT NULL)
);
CREATE TRIGGER trg_users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

-- Registered devices (push tokens; also used to bind QR scans to a device).
CREATE TABLE user_devices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform        TEXT NOT NULL,                 -- ios | android | web
  push_token      TEXT,
  device_label    TEXT,
  last_seen_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_devices_user ON user_devices(user_id);

CREATE TABLE parent_profiles (
  user_id             UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  address_line        TEXT,
  city                TEXT,
  region              TEXT,
  -- Address proof is a KYC artifact; coarse geohash only (privacy — no precise home coords stored).
  address_geohash5    TEXT,                      -- ~5km precision
  address_verified_at TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_parent_touch BEFORE UPDATE ON parent_profiles
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

CREATE TABLE teacher_profiles (
  user_id             UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ghana_card_number   TEXT,                      -- encrypted at app layer; unique when present
  bio                 TEXT,
  photo_url           TEXT,
  years_experience    SMALLINT,
  capability          teaching_capability NOT NULL DEFAULT 'in_person',
  service_geohash5    TEXT,                      -- base location for distance search
  service_radius_km   SMALLINT NOT NULL DEFAULT 10,
  languages           TEXT[] NOT NULL DEFAULT '{}', -- ['English','Twi','French']
  verification_status teacher_verif_status NOT NULL DEFAULT 'registered',
  approved_at         TIMESTAMPTZ,
  rejected_reason     TEXT,
  rating_avg          NUMERIC(3,2) NOT NULL DEFAULT 0,  -- denormalized for search
  completed_sessions  INT NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_teacher_ghana_card ON teacher_profiles(ghana_card_number)
  WHERE ghana_card_number IS NOT NULL;
CREATE INDEX idx_teacher_verif ON teacher_profiles(verification_status);
CREATE TRIGGER trg_teacher_touch BEFORE UPDATE ON teacher_profiles
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

-- Wards (students) belong to a parent. NOT user accounts.
CREATE TABLE wards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name       TEXT NOT NULL,
  age             SMALLINT,
  level_id        SMALLINT REFERENCES curriculum_levels(id),
  class_label     TEXT,                          -- e.g. "JHS 2"
  school_name     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_wards_parent ON wards(parent_id);

-- Ward devices: pre-authorised "secondary scanners" for JHS/SHS — delegated, not full accounts.
CREATE TABLE ward_devices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ward_id         UUID NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
  authorised_by   UUID NOT NULL REFERENCES users(id),  -- parent
  device_label    TEXT,
  pairing_token   TEXT NOT NULL,                 -- short pairing secret (hashed in app layer)
  push_token      TEXT,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  authorised_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ
);
CREATE INDEX idx_ward_devices_ward ON ward_devices(ward_id);

-- Data-protection consents (Ghana Data Protection Act, 2012 / Act 843).
-- Captures explicit consent, version, and retention basis for sensitive data.
-- For a minor's data, the parent grants consent on the ward's behalf.
CREATE TABLE consents (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_type      TEXT NOT NULL,     -- terms | privacy | kyc_processing | child_data | marketing
  policy_version    TEXT NOT NULL,
  granted           BOOLEAN NOT NULL DEFAULT TRUE,
  on_behalf_of_ward UUID REFERENCES wards(id),
  granted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  withdrawn_at      TIMESTAMPTZ,
  source_ip         INET
);
CREATE INDEX idx_consents_user ON consents(user_id, consent_type);

-- -----------------------------------------------------------------------------
-- 4. TEACHER KYC, SUBJECTS, TRUST
-- -----------------------------------------------------------------------------
CREATE TABLE teacher_subjects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id      UUID NOT NULL REFERENCES subjects(id),
  mode            teaching_capability NOT NULL DEFAULT 'in_person',
  hourly_rate_minor BIGINT NOT NULL CHECK (hourly_rate_minor >= 0),
  currency        CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, subject_id)
);
CREATE INDEX idx_teacher_subjects_subject ON teacher_subjects(subject_id);

CREATE TABLE teacher_documents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type        document_type NOT NULL,
  file_url        TEXT NOT NULL,                 -- private object store; access-controlled
  status          document_status NOT NULL DEFAULT 'pending',
  reviewed_by     UUID REFERENCES users(id),
  review_note     TEXT,
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at     TIMESTAMPTZ
);
CREATE INDEX idx_teacher_docs_teacher ON teacher_documents(teacher_id, status);

CREATE TABLE teacher_references (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref_name        TEXT NOT NULL,
  ref_phone       TEXT NOT NULL,
  relationship    TEXT NOT NULL,                 -- school head, former employer, senior colleague
  contacted_at    TIMESTAMPTZ,
  outcome         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audit trail of every verification decision (Gate 3 transitions).
CREATE TABLE verification_reviews (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_id     UUID NOT NULL REFERENCES users(id),
  from_status     teacher_verif_status NOT NULL,
  to_status       teacher_verif_status NOT NULL,
  note            TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_verif_reviews_teacher ON verification_reviews(teacher_id);

-- Signed Child Safety & Code of Conduct declaration (version-tracked).
CREATE TABLE safety_declarations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  policy_version  TEXT NOT NULL,
  signed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  signature_ip    INET,
  UNIQUE (teacher_id, policy_version)
);

CREATE TABLE teacher_badges (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge           badge_type NOT NULL,
  detail          TEXT,                          -- e.g. school name, GES licence no.
  granted_by      UUID REFERENCES users(id),
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ,
  UNIQUE (teacher_id, badge)
);

-- -----------------------------------------------------------------------------
-- 5. BOOKING & CONTRACTS
-- -----------------------------------------------------------------------------
CREATE TABLE bookings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id           UUID NOT NULL REFERENCES users(id),
  teacher_id          UUID NOT NULL REFERENCES users(id),
  status              booking_status NOT NULL DEFAULT 'draft',
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  duration_months     SMALLINT NOT NULL DEFAULT 3,
  estimated_total_minor BIGINT NOT NULL DEFAULT 0, -- rate × hours × weeks (pre-fee)
  booking_fee_minor   BIGINT NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_bookings_parent ON bookings(parent_id);
CREATE INDEX idx_bookings_status ON bookings(status);
CREATE TRIGGER trg_bookings_touch BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

CREATE TABLE contracts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id          UUID NOT NULL REFERENCES bookings(id),
  parent_id           UUID NOT NULL REFERENCES users(id),
  teacher_id          UUID NOT NULL REFERENCES users(id),
  status              contract_status NOT NULL DEFAULT 'pending',
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  commission_bps      INT NOT NULL DEFAULT 1500, -- snapshot at contract creation
  start_date          DATE,
  trial_ends_on       DATE,
  end_date            DATE,
  confirmed_by        UUID REFERENCES users(id), -- admin who set commission & confirmed match
  cancelled_at        TIMESTAMPTZ,
  cancelled_by        contract_party,
  cancel_reason       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_contracts_parent ON contracts(parent_id);
CREATE INDEX idx_contracts_teacher ON contracts(teacher_id);
CREATE INDEX idx_contracts_status ON contracts(status);
CREATE TRIGGER trg_contracts_touch BEFORE UPDATE ON contracts
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

CREATE TABLE contract_wards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  ward_id         UUID NOT NULL REFERENCES wards(id),
  ward_index      SMALLINT NOT NULL,             -- 1,2,3.. drives multi-ward discount
  discount_bps    INT NOT NULL DEFAULT 0,
  UNIQUE (contract_id, ward_id)
);

-- Per-subject line: mode is LOCKED here; rate snapshotted. This is the contract's spine.
CREATE TABLE contract_subjects (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id         UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  ward_id             UUID NOT NULL REFERENCES wards(id),
  subject_id          UUID NOT NULL REFERENCES subjects(id),
  mode                delivery_mode NOT NULL,
  hourly_rate_minor   BIGINT NOT NULL,
  hours_per_session   NUMERIC(4,2) NOT NULL DEFAULT 1.0,
  sessions_per_week   SMALLINT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, ward_id, subject_id)
);

-- Recurring schedule template per contract_subject (drives session generation).
CREATE TABLE contract_schedules (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_subject_id UUID NOT NULL REFERENCES contract_subjects(id) ON DELETE CASCADE,
  weekday             SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0=Sun
  start_time          TIME NOT NULL,
  duration_minutes    SMALLINT NOT NULL,
  UNIQUE (contract_subject_id, weekday, start_time)
);

-- Mutual contract amendments — e.g. changing a subject's delivery mode mid-contract (§9.3).
-- A change is proposed by one party and only takes effect once the counter-party approves.
CREATE TABLE contract_amendments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id         UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  contract_subject_id UUID REFERENCES contract_subjects(id),
  requested_by        UUID NOT NULL REFERENCES users(id),
  amendment_type      TEXT NOT NULL,   -- mode_change | schedule_change | rate_change | ward_add
  change_payload      JSONB NOT NULL,  -- proposed new values
  status              TEXT NOT NULL DEFAULT 'proposed', -- proposed | approved | rejected | applied | cancelled
  responded_by        UUID REFERENCES users(id),
  responded_at        TIMESTAMPTZ,
  applied_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_amendments_contract ON contract_amendments(contract_id, status);

-- -----------------------------------------------------------------------------
-- 6. SESSIONS (the core state machine)
-- -----------------------------------------------------------------------------
CREATE TABLE sessions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id         UUID NOT NULL REFERENCES contracts(id),
  contract_subject_id UUID NOT NULL REFERENCES contract_subjects(id),
  teacher_id          UUID NOT NULL REFERENCES users(id),
  ward_id             UUID NOT NULL REFERENCES wards(id),
  mode                session_mode NOT NULL,
  status              session_status NOT NULL DEFAULT 'scheduled',
  scheduled_start     TIMESTAMPTZ NOT NULL,
  scheduled_end       TIMESTAMPTZ NOT NULL,
  opened_at           TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  open_lat            NUMERIC(9,6),              -- co-presence signal (not stored as home address)
  open_lng            NUMERIC(9,6),
  duration_minutes    INT,                       -- computed at close
  amount_minor        BIGINT NOT NULL DEFAULT 0, -- earned for this session (gross)
  commission_minor    BIGINT NOT NULL DEFAULT 0,
  net_to_teacher_minor BIGINT NOT NULL DEFAULT 0,
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  verified_at         TIMESTAMPTZ,
  settled_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_contract ON sessions(contract_id);
CREATE INDEX idx_sessions_teacher_status ON sessions(teacher_id, status);
CREATE INDEX idx_sessions_scheduled ON sessions(scheduled_start);
CREATE INDEX idx_sessions_status ON sessions(status) WHERE status IN ('scheduled','open','teacher_arrived');
CREATE TRIGGER trg_sessions_touch BEFORE UPDATE ON sessions
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

-- Append-only audit of every transition / signal on a session.
CREATE TABLE session_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  event_type      session_event_type NOT NULL,
  actor_id        UUID REFERENCES users(id),     -- NULL for system events
  payload         JSONB NOT NULL DEFAULT '{}',   -- gps, device id, code id, etc.
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_session_events_session ON session_events(session_id, created_at);

-- One-time check-in/out codes (mutual scan). Server-generated, single-use, short expiry.
CREATE TABLE checkin_tokens (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('open','close')),
  generated_by    UUID NOT NULL REFERENCES users(id),
  token_hash      TEXT NOT NULL,                 -- HMAC of nonce; QR encodes the nonce
  expires_at      TIMESTAMPTZ NOT NULL,
  consumed_at     TIMESTAMPTZ,
  consumed_by     UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_checkin_tokens_session ON checkin_tokens(session_id);

CREATE TABLE session_logs (
  session_id      UUID PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  topics_covered  TEXT NOT NULL,
  engagement      SMALLINT CHECK (engagement BETWEEN 1 AND 3),
  homework        TEXT,
  parent_notes    TEXT,
  submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Auto-generated monthly progress summary for the parent (§6.5) — a key differentiator
-- over informal tutoring. Rolled up from session_logs by a scheduled job.
CREATE TABLE progress_summaries (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id        UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  ward_id            UUID NOT NULL REFERENCES wards(id),
  period_start       DATE NOT NULL,
  period_end         DATE NOT NULL,
  sessions_completed INT NOT NULL DEFAULT 0,
  avg_engagement     NUMERIC(3,2),
  summary            JSONB NOT NULL DEFAULT '{}', -- topics, homework, narrative
  generated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, ward_id, period_start)
);
CREATE INDEX idx_progress_contract ON progress_summaries(contract_id);

-- -----------------------------------------------------------------------------
-- 7. MONEY ENGINE — double-entry ledger, payments, escrow, payouts
-- -----------------------------------------------------------------------------
-- Internal accounts. Teacher wallet is per-teacher; platform/escrow/clearing are singletons per currency.
CREATE TABLE ledger_accounts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_type    ledger_account_type NOT NULL,
  owner_id        UUID REFERENCES users(id),     -- NULL for platform-level accounts
  currency        CHAR(3) NOT NULL REFERENCES currencies(code),
  balance_minor   BIGINT NOT NULL DEFAULT 0,     -- denormalized; derived from entries
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_type, owner_id, currency)
);
CREATE INDEX idx_ledger_accounts_owner ON ledger_accounts(owner_id);

CREATE TABLE ledger_transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference       TEXT NOT NULL,                 -- e.g. session:settle:<id>, payout:<id>
  description     TEXT,
  session_id      UUID REFERENCES sessions(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_tx_session ON ledger_transactions(session_id);

-- Entries must sum to zero per transaction (enforced in service layer + verified by a CHECK job).
CREATE TABLE ledger_entries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id  UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE CASCADE,
  account_id      UUID NOT NULL REFERENCES ledger_accounts(id),
  amount_minor    BIGINT NOT NULL,               -- +credit / -debit
  currency        CHAR(3) NOT NULL REFERENCES currencies(code),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_entries_account ON ledger_entries(account_id);
CREATE INDEX idx_ledger_entries_tx ON ledger_entries(transaction_id);

-- Inbound money from parents (booking fee + escrow funding) via Paystack/Hubtel.
CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id           UUID NOT NULL REFERENCES users(id),
  booking_id          UUID REFERENCES bookings(id),
  contract_id         UUID REFERENCES contracts(id),
  payment_type        payment_type NOT NULL,
  channel             payment_channel NOT NULL,
  amount_minor        BIGINT NOT NULL CHECK (amount_minor > 0),
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  status              payment_status NOT NULL DEFAULT 'initiated',
  provider            TEXT,                       -- paystack | hubtel
  provider_ref        TEXT,                       -- gateway reference (idempotency)
  raw_response        JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_payments_provider_ref ON payments(provider, provider_ref)
  WHERE provider_ref IS NOT NULL;
CREATE INDEX idx_payments_contract ON payments(contract_id);
CREATE TRIGGER trg_payments_touch BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

-- Escrow holds funded by parent prepayment; released to teacher wallet per verified session.
CREATE TABLE escrow_holds (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id         UUID NOT NULL REFERENCES contracts(id),
  payment_id          UUID REFERENCES payments(id),
  amount_minor        BIGINT NOT NULL CHECK (amount_minor >= 0),
  released_minor      BIGINT NOT NULL DEFAULT 0,
  refunded_minor      BIGINT NOT NULL DEFAULT 0,
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  period_start        DATE,
  period_end          DATE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (released_minor + refunded_minor <= amount_minor)
);
CREATE INDEX idx_escrow_contract ON escrow_holds(contract_id);

-- Outbound payouts to teacher MoMo (with retry — reuse installment-engine MoMo retry flow).
CREATE TABLE payouts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id          UUID NOT NULL REFERENCES users(id),
  amount_minor        BIGINT NOT NULL CHECK (amount_minor > 0),
  currency            CHAR(3) NOT NULL DEFAULT 'GHS' REFERENCES currencies(code),
  channel             payment_channel NOT NULL DEFAULT 'mtn_momo',
  momo_number         TEXT NOT NULL,
  status              payout_status NOT NULL DEFAULT 'requested',
  is_auto             BOOLEAN NOT NULL DEFAULT FALSE,
  provider            TEXT,
  provider_ref        TEXT,
  attempt_count       SMALLINT NOT NULL DEFAULT 0,
  last_error          TEXT,
  requested_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_payouts_teacher ON payouts(teacher_id, status);
CREATE TRIGGER trg_payouts_touch BEFORE UPDATE ON payouts
  FOR EACH ROW EXECUTE FUNCTION sua_touch_updated_at();

-- Teacher auto-withdraw preference.
CREATE TABLE payout_preferences (
  teacher_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  auto_withdraw       BOOLEAN NOT NULL DEFAULT FALSE,
  threshold_minor     BIGINT NOT NULL DEFAULT 20000, -- GHS 200.00
  momo_number         TEXT,
  momo_channel        payment_channel NOT NULL DEFAULT 'mtn_momo',
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 8. TRUST & OPERATIONS — reviews, disputes, safeguarding
-- -----------------------------------------------------------------------------
-- Reviews are tied to real contracts only (verified reputation).
CREATE TABLE reviews (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     UUID NOT NULL REFERENCES contracts(id),
  parent_id       UUID NOT NULL REFERENCES users(id),
  teacher_id      UUID NOT NULL REFERENCES users(id),
  rating          SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment         TEXT,
  is_published    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, parent_id)               -- one review per contract
);
CREATE INDEX idx_reviews_teacher ON reviews(teacher_id) WHERE is_published;

CREATE TABLE disputes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     UUID NOT NULL REFERENCES contracts(id),
  session_id      UUID REFERENCES sessions(id),
  raised_by       UUID NOT NULL REFERENCES users(id),
  raised_role     contract_party NOT NULL,
  reason          TEXT NOT NULL,
  status          dispute_status NOT NULL DEFAULT 'open',
  resolution      dispute_resolution NOT NULL DEFAULT 'none',
  refund_minor    BIGINT NOT NULL DEFAULT 0,
  resolved_by     UUID REFERENCES users(id),
  ruling_note     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);
CREATE INDEX idx_disputes_status ON disputes(status);

-- Auto-pulled evidence snapshot at dispute creation.
CREATE TABLE dispute_evidence (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id      UUID NOT NULL REFERENCES disputes(id) ON DELETE CASCADE,
  evidence_type   TEXT NOT NULL,                 -- session_log | checkin | message | statement
  ref_id          UUID,
  snapshot        JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Conduct complaints feed the safeguarding triggers (3+/30d auto-pause; welfare = same-day).
CREATE TABLE conduct_complaints (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id),
  complainant_id  UUID REFERENCES users(id),
  category        TEXT NOT NULL,                 -- conduct | welfare | safety | inappropriate
  detail          TEXT,
  is_welfare      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_complaints_teacher_time ON conduct_complaints(teacher_id, created_at);

CREATE TABLE safeguarding_cases (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      UUID NOT NULL REFERENCES users(id),
  trigger         TEXT NOT NULL,                 -- '3_complaints_30d' | 'welfare_report'
  severity        TEXT NOT NULL DEFAULT 'standard', -- standard | senior_escalation
  status          TEXT NOT NULL DEFAULT 'open',
  outcome         TEXT,                          -- reinstated | suspended | legally_referred
  assigned_to     UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);

-- -----------------------------------------------------------------------------
-- 9. COMMS & NOTIFICATIONS
-- -----------------------------------------------------------------------------
-- In-app conversations keep PII (phone numbers) private between parties.
CREATE TABLE conversations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     UUID NOT NULL REFERENCES contracts(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id)
);

CREATE TABLE messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       UUID NOT NULL REFERENCES users(id),
  body            TEXT NOT NULL,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE notifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel         notification_channel NOT NULL,
  template        TEXT NOT NULL,                 -- session_reminder, teacher_late, payout_summary...
  payload         JSONB NOT NULL DEFAULT '{}',
  status          notification_status NOT NULL DEFAULT 'queued',
  provider_ref    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ
);
CREATE INDEX idx_notifications_user ON notifications(user_id, status);

-- -----------------------------------------------------------------------------
-- 10. SYSTEM AUDIT LOG (cross-cutting)
-- -----------------------------------------------------------------------------
CREATE TABLE audit_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id        UUID REFERENCES users(id),
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       UUID,
  changes         JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);

-- =============================================================================
-- 11. SEED DATA
-- =============================================================================
-- System-Sentinel user: owns system-originated rows in early phases (before real actors).
INSERT INTO users (id, role, full_name, status, email)
VALUES ('00000000-0000-0000-0000-000000000001', 'system', 'Sua System', 'active', 'system@sua.local');

-- Currencies (pan-African ready; only GHS active at launch)
INSERT INTO currencies (code, name, symbol, minor_unit, is_active) VALUES
  ('GHS','Ghana Cedi','GH₵',2,TRUE),
  ('NGN','Nigerian Naira','₦',2,FALSE),
  ('KES','Kenyan Shilling','KSh',2,FALSE),
  ('ZAR','South African Rand','R',2,FALSE);

-- GES curriculum levels
INSERT INTO curriculum_levels (id, code, name, exam_context, sort_order) VALUES
  (1,'PRIMARY','Primary (Class 1–6)',NULL,1),
  (2,'JHS','Junior High School (JHS 1–3)','BECE',2),
  (3,'SHS','Senior High School (SHS 1–3)','WASSCE',3),
  (4,'TERTIARY','University / Remedial',NULL,4);

-- Pricing bands (GHS, launch) — from strategy §7.4
INSERT INTO pricing_bands (level_id, currency, min_rate_minor, max_rate_minor) VALUES
  (1,'GHS',3000,6000),     -- Primary GHS 30–60
  (2,'GHS',5000,9000),     -- JHS     GHS 50–90
  (3,'GHS',7000,12000),    -- SHS     GHS 70–120
  (4,'GHS',8000,15000);    -- Tertiary GHS 80–150

-- Fee rules (GHS, launch defaults)
INSERT INTO fee_rules
  (currency, booking_fee_min_minor, booking_fee_max_minor, booking_fee_pct_bps,
   commission_bps, ward2_discount_bps, ward3plus_discount_bps, no_access_fee_bps,
   trial_days, min_contract_months, escrow_autorelease_hours, dispute_window_hours)
VALUES
  ('GHS', 8000, 15000, 0, 1500, 1000, 1500, 4000, 14, 3, 72, 48);

-- Platform-level ledger accounts (GHS)
INSERT INTO ledger_accounts (account_type, owner_id, currency) VALUES
  ('platform_revenue', NULL, 'GHS'),
  ('escrow_holding',   NULL, 'GHS'),
  ('momo_clearing',    NULL, 'GHS'),
  ('refund_clearing',  NULL, 'GHS');

COMMIT;

-- =============================================================================
-- END OF ENGINE INIT
-- Next migrations (out of scope for init): search indexes (pg_trgm / PostGIS for
-- distance), partitioning of session_events & audit_log, materialized KPI views.
-- =============================================================================
