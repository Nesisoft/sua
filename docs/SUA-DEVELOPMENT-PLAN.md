# Sua — Development Plan

*Phase-by-phase build plan. Companion to `SUA-ARCHITECTURE.md` and `sua_engine_init.sql`.*

**Stack (locked):** NestJS + PostgreSQL 16 + Redis 7 (in-process scheduler; BullMQ until 2026-10) · React Native (Expo) · React admin · Paystack + Hubtel (MoMo/SMS/USSD) · FCM push · S3-compatible doc storage. The SQL schema is stack-agnostic, but NestJS is the confirmed backend (chosen to reuse the installment engine's wallet/MoMo/settlement code).

**Guiding rule:** ship the *trust spine* before the *money spine*. A parent will not pay until they believe the teacher is vetted; a teacher will not invest until they believe they will be paid for verified work. Phases are ordered so each one is independently demoable.

> **Delivery sequencing (adopted 2026-06):** build the **API for every phase first** — each phase API-complete and tested (e2e + smoke) — and implement **all client UIs (mobile + admin) last**, in a dedicated UI phase after the API phases are done. Within each phase below, treat the **API + shared types** as the deliverable for that phase; the listed mobile/admin work is **deferred** to the final UI phase. (Phase 1's UIs were built before this decision and remain; Phase 2 onward defers UI.) Phase exit criteria are verified against the API.

> **Mobile app split (adopted 2026-07):** the mobile tier ships as **two Expo apps — Sua Parent and Sua Teacher — over a shared core package** (API client, auth, design system), not one role-aware app. This is a UI-phase deliverable; the Phase-1 mobile code is the seed to split. Design reference: `docs/Sua Prototype.html`.

---

## Phase 0 — Foundations
**Goal:** a deployable skeleton with identity, the database engine, and CI/CD.

**Scope**
- Monorepo (api / mobile / admin / shared types). Environment config, secrets management.
- Run `sua_engine_init.sql` as migration `0001`. Set up the migration runner.
- Phone-first **OTP authentication** (request OTP → verify → JWT access + refresh). Role-based guards (parent / teacher / admin / super_admin).
- Seed reference data (currencies, GES levels, pricing bands, fee rules, system-sentinel user) — already in the init script.
- Object storage with signed-URL uploads; application-layer encryption helper for Ghana Card numbers and KYC files.
- **Consent capture (Act 843):** record terms + privacy consent at registration into `consents` (version-tracked); foundation for KYC and child-data consent in later phases.
- CI/CD, linting, test harness, error tracking, structured logging.

**DB tables:** `users`, `user_devices`, `consents`, all reference/config tables, `ledger_accounts` (platform singletons), `audit_log`.

**Exit criteria:** a user can register, verify their phone, and receive a JWT. Migrations run clean from zero. Health checks green in staging.

---

## Phase 1 — Teacher onboarding & verification (the trust spine)
**Goal:** the full three-gate flow plus the admin verification panel.

**Scope**
- **Gate 1:** teacher self-registration — profile, subjects + per-subject rate (validated against `pricing_bands`), capability (in-person/virtual/both), languages, service location (geohash) and radius, availability. Status `registered`.
- **Gate 2:** document upload (Ghana Card front/back, certificate, GES licence, two references) + optional boosters. Sign the **Child Safety & Code of Conduct** declaration (version-tracked). Status → `documents_submitted`.
- **Gate 3 (admin):** review queue, document accept/reject with notes, reference call logging, decision (`approved` / `more_info_required` / `rejected`). Every transition writes `verification_reviews`. Target review time tracked as a KPI from day one.
- On approval: profile goes live and searchable; teacher wallet (`ledger_accounts`) provisioned.
- Trust badges (verified, school-verified, community-referred, GES-licensed).

**DB tables:** `teacher_profiles`, `teacher_subjects`, `teacher_documents`, `teacher_references`, `safety_declarations`, `verification_reviews`, `teacher_badges`, `consents` (`kyc_processing`).

**Exit criteria:** a teacher completes all three gates; an admin approves them; the profile is visible to a search query. Approval-time KPI is recording.

---

## Phase 2 — Discovery & booking
**Goal:** a parent can find a teacher, configure a booking, pay the fee, and an admin can turn it into a contract.

**Scope**
- Parent profile + **ward** management (name, age, level, class, school). Address-proof upload (coarse geohash only). Parent grants **child-data consent** on the ward's behalf (`consents.on_behalf_of_ward`).
- **Teacher search:** filter by subject, level, mode, distance, rate band, availability, rating. Profile view shows badges, verified reviews, rate, distance, languages, availability.
- **Booking configurator:** select subject(s) + mode **per subject per ward**, days/week, hours/session, duration (min 3 months). Add further wards (multi-ward discount preview). System computes estimated total (rate × hours × weeks) and the booking fee from `fee_rules`.
- **Booking-fee payment** (Paystack/Hubtel — MoMo, card, bank). Non-refundable after match; refundable if Sua fails to match. Booking → `paid` → `matching`.
- **Admin match confirmation:** set commission, confirm match → create `contract` + `contract_wards` + `contract_subjects` + `contract_schedules`. Status → `contract_created` / contract `pending`.

**DB tables:** `parent_profiles`, `wards`, `bookings`, `contracts`, `contract_wards`, `contract_subjects`, `contract_schedules`, `consents` (`child_data`), `payments` (booking_fee), and the inbound side of the ledger.

**Exit criteria:** end-to-end from search to a `pending` contract with a paid, recorded booking fee and a confirmed match.

---

## Phase 3 — Session lifecycle (the core differentiator)
**Goal:** the mutual-scan check-in and the full session state machine.

**Scope**
- **Scheduling engine** (BullMQ at the time; in-process since 2026-10): generate concrete `sessions` rows from `contract_schedules`, skipping `calendar_exceptions`. Reschedule and one-off exception handling.
- **Reminder jobs:** T-24h reminder to both parties; T+10min late alert; T+20min admin flag + free-cancel offer.
- **In-person check-in:** "I've arrived" → server-issued single-use HMAC `checkin_tokens` (5-min expiry) → QR on teacher screen → parent/ward scans → session `open` with GPS + both device IDs. Close reverses roles.
- **Virtual check-in:** dual "Join session" tap within a 10-min window; "Session started" tap logs the open. External video (Meet/WhatsApp) link issued.
- **Edge cases:** parent-not-home (`no_access` + alert), teacher late/no-show, ward-as-scanner (paired device, parent notified).
- **Session log:** teacher submits within 2h (topics, engagement 1–3, homework, parent notes); parent notified.
- Full state machine with `session_events` audit on every transition.

**DB tables:** `sessions`, `session_events`, `checkin_tokens`, `session_logs`, `ward_devices`.

**Exit criteria:** a scheduled session can be opened by mutual scan, closed, logged, and lands in `logged`. All edge cases produce the correct status and notifications. No payment yet — that is Phase 4.

---

## Phase 4 — Money engine (escrow, wallet, payouts)
**Goal:** verified sessions release real money; teachers withdraw to MoMo.

**Scope**
- **Escrow funding (monthly):** at the start of each calendar month of the contract, the parent prepays that month's sessions; funds enter a new `escrow_holds` row (`period_start`/`period_end` = that month) via ledger `momo_clearing → escrow_holding`. One hold row per contract per month.
- **Settlement:** on a session reaching `verified` (dispute window passed), release per-session amount from escrow to teacher wallet minus commission, as one balanced `ledger_transactions`. Session → `settled`.
- **Escrow auto-release:** scheduled job settles `logged` sessions after `dispute_window_hours` + `escrow_autorelease_hours`.
- **No-access compensation:** on a `no_access` event, charge the parent `fee_rules.no_access_fee_bps` (default 40%) of the session rate from escrow and release it to the teacher (architecture §2.2).
- **Refunds:** default to **wallet credit first** (`refund_clearing`), MoMo reversal only on explicit request.
- **Payouts:** on-demand withdrawal to MoMo; auto-withdraw threshold preference; **MoMo retry flow** with backoff and a manual fallback queue (reuse installment-engine logic). Weekly payout summary (SMS/email).
- **Reconciliation:** periodic job verifies `balance_minor` equals the sum of `ledger_entries` per account.

**DB tables:** `escrow_holds`, `ledger_transactions`, `ledger_entries`, `payouts`, `payout_preferences`, `payments` (escrow_funding, refund).

**Exit criteria:** a verified session moves money escrow → wallet − commission correctly; a teacher withdraws to MoMo; ledger reconciles to zero imbalance; a forced MoMo failure retries and surfaces in the fallback queue.

---

## Phase 5 — Trust & operations (reviews, disputes, safeguarding, admin)
**Goal:** the reputation engine and the operational nerve centre.

**Scope**
- **Reviews:** verified, tied to real contracts only; published on profiles; teacher `rating_avg` and `completed_sessions` denormalised.
- **Disputes:** either party raises a ticket; system auto-snapshots evidence (logs, check-ins, messages) into `dispute_evidence`; admin rules within 48h (full / partial refund / teacher's favour); ruling notified.
- **Safeguarding triggers:** 3+ complaints in 30 days auto-pauses the profile and opens a `safeguarding_cases` task; any welfare/safety complaint escalates same-day to a senior admin. Paused teachers drop out of search.
- **Admin dashboards:** live-ops view (active sessions, failed check-ins, late flags, parent-not-home), teacher pipeline, bookings & contracts, payments dashboard, dispute queue.
- **KPI views:** approval time, session completion rate, retention, dispute resolution time, payout success rate (architecture §9).

**DB tables:** `reviews`, `disputes`, `dispute_evidence`, `conduct_complaints`, `safeguarding_cases`.

**Exit criteria:** a parent can review after a contract; a dispute auto-pulls evidence and resolves with a ledger effect; three complaints auto-pause a teacher; every KPI populates.

---

## Phase 6 — Communication & notifications
**Goal:** parties communicate without sharing phone numbers; critical alerts reach offline users.

**Scope**
- **In-app messaging:** per-contract conversation thread, PII-masked.
- **Notification fan-out:** push (FCM) as primary; **SMS fallback** (Hubtel) for all critical alerts (reminders, payment confirmations, late alerts, payout summaries); template + payload model.
- **USSD layer (`*xyz#`):** feature-phone check of session status and attendance confirmation.
- **Monthly progress summary:** auto-generated for the parent from session logs — a headline differentiator from informal tutoring.

**DB tables:** `conversations`, `messages`, `notifications`, `progress_summaries`.

**Exit criteria:** parent and teacher exchange messages with no number leak; a critical alert falls back to SMS when push is unavailable; a USSD code returns a session status; the monthly summary generates.

---

## Phase 7 — Virtual sessions & student-device strategy
**Goal:** age-appropriate virtual delivery without forcing student accounts.

**Scope**
- Age-based device defaults (architecture & §9.1): Primary → parent device; JHS → own device with parent notifications; SHS → own device.
- **Student join without an account:** parent account generates a one-time join link/code; sent via SMS or in-app; student taps to join; session tied to the parent's account.
- Two-stage mode ownership: teacher declares capability at registration (Phase 1); parent chooses mode per subject at booking (Phase 2); mode locked on `contract_subjects`.
- **Mutual amendment flow:** a mode/schedule/rate/ward-add change is proposed by one party (`contract_amendments`), takes effect only on counter-party approval, then applies to `contract_subjects` and future generated sessions (architecture §2.10, §5.4).
- (Later) embedded video via Daily.co / 100ms / Jitsi to replace external Meet/WhatsApp.

**DB tables:** `contract_amendments`; reuses `sessions`, `ward_devices`, `contract_subjects`.

**Exit criteria:** a virtual session opens via dual-tap, a student joins by link with no login, the attendance record is preserved, and a proposed mode change applies only after the counter-party approves.

---

## Phase 8 — Hardening, compliance & pilot launch
**Goal:** production-ready, legally compliant, piloted with real users.

**Scope**
- **Data-protection compliance (Act 843):** Data Protection Commission registration; verify `consents` coverage (terms, privacy, kyc_processing, child_data) and retention policy; encryption verification for children's data and Ghana Card numbers.
- Security review: rate limiting, token replay tests on check-in, payment webhook idempotency, access control on KYC documents.
- Load and resilience: 3G/low-data testing, offline read/draft behaviour, MoMo failure scenarios.
- Observability: KPI dashboards live, alerting on payout failures and stuck sessions.
- **Closed pilot** in one Accra district: ~20 vetted teachers, ~50 parents. Instrument every KPI; weekly review.

**Exit criteria:** compliance sign-off; pilot runs a full billing cycle with verified sessions, real payouts, at least one resolved dispute, and KPI targets within range.

---

## Phase 9 — Future (post-pilot roadmap)
- **Automated verification:** NIA Ghana Card API, GES licence database, graduate verification — switchable behind the existing data model with no restructure (§5.4).
- **Multi-currency expansion:** activate NGN/KES/ZAR; the schema is already currency-first.
- **Revenue add-ons:** priority listing, school-partnership pages, premium parent subscription (analytics, priority matching, virtual session recording).
- **MoMo Direct Debit** for recurring billing if the model shifts from prepaid escrow.

---

## Build sequencing summary

| Phase | Theme | Demoable outcome |
|---|---|---|
| 0 | Foundations | Auth + DB engine live |
| 1 | Teacher trust spine | Vetted teacher goes live |
| 2 | Discovery & booking | Paid booking → contract |
| 3 | Session lifecycle | Mutual-scan verified session |
| 4 | Money engine | Verified session pays the teacher |
| 5 | Trust & ops | Reviews, disputes, admin centre |
| 6 | Comms | Masked chat + SMS/USSD fallback |
| 7 | Virtual sessions | Account-free student join |
| 8 | Hardening & pilot | Compliant, piloted, instrumented |
| 9 | Future | Automation, expansion, add-ons |

---

## Locked decisions (confirmed before Phase 1)

1. **Backend language — NestJS (locked).** The build uses NestJS to maximise reuse of the installment engine's wallet, MoMo retry, and settlement code. Go remains a theoretical alternative only; it is not the path. The SQL schema is unaffected either way.
2. **Escrow billing cadence — monthly (locked).** Parents prepay one calendar month at a time, billed at the start of each cycle within the (minimum 3-month) contract. This lowers the parent's cash barrier and caps refund exposure. It drives the `escrow_holds.period_start` / `period_end` logic in Phase 4: one `escrow_holds` row per contract per month.
