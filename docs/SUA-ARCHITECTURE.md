# Sua — System Architecture & Design

*Companion to `Sua_Platform_Design_Strategy.docx`, the five journey SVGs, `sua_engine_init.sql`, and `SUA-DEVELOPMENT-PLAN.md`. The gap-closures and refinements below are **adopted decisions**, encoded in the schema and reflected in the development plan.*

---

## 1. Where the strategy is already strong

Before the critique, it is worth naming what is solid, because the architecture builds on it:

- The **three-gate teacher onboarding** model (frictionless register → document submission → admin review) is the right shape. Trust is the product; gating it correctly is correct.
- The **mutual-QR-scan check-in** is the single best idea in the document. Reversing the code generation to the device (rather than a sticker at the home) is genuinely clever and side-steps both the install problem and the address-privacy problem.
- The **payment-contingent-on-verified-session** principle is the correct incentive design. It is the same proof-of-execution pattern as Meko, applied to tutoring.
- The **wallet + on-demand MoMo withdrawal** payout model directly dissolves the monthly-stipend pain point that motivated the platform.
- The **Ghana/Africa grounding** — GES curriculum mapping, MoMo as primary, USSD/SMS fallback, multi-currency from day one — is the kind of thing most decks bolt on later and pay for.

The gaps below are not signs of a weak document. They are the next layer of resolution.

---

## 2. Adopted design decisions (gap closures)

The document's own §3 gap analysis caught seven issues and §5–9 resolved most of them. The decisions below close the gaps that remained open after that treatment. **All of them are now adopted and encoded** — in `sua_engine_init.sql` (schema) and `SUA-DEVELOPMENT-PLAN.md` (phasing). They are recorded here with their rationale so the "why" is not lost.

### 2.1 (Critical) Session-funding / escrow model — ADOPTED
The document defines the booking fee clearly (platform revenue) and says teacher earnings "accumulate in a wallet after each verified session." But it never says **where the session money comes from**. §7.6 mentions "no refund of remaining **prepaid** sessions" and §8.1 lists "prepaid session credits" — so a prepayment model is *intended* but never specified. Without it, the wallet has no funding source.

**Decision (adopted) — escrow-per-billing-cycle:**
- Parent prepays **one calendar month at a time** (decided), before the month's lessons. Arrangements roll month to month with no minimum term (decision 2026-11), and every lesson is paid for before it happens. One `escrow_holds` row per contract per month.
- Prepaid funds sit in a platform **escrow holding** account (`escrow_holds`), not in the teacher's wallet.
- On each **verified** session, the per-session amount is released from escrow to the teacher wallet, minus commission. This is modelled in the ledger as one balanced transaction (escrow → teacher wallet + platform revenue).
- Undelivered sessions at cycle end are rolled forward or refunded per the cancellation rules.

This is the Meko escrow pattern and reuses your installment-engine settlement math almost directly. *Encoded in:* `escrow_holds`, `ledger_*`, `fee_rules.escrow_autorelease_hours`; built in Phase 4.

### 2.2 (High) No-access compensation for teachers — ADOPTED
§6.3 says a no-access event is logged and "the system records the session did not proceed" — i.e. teacher earns nothing despite having travelled and arrived. This silently punishes reliable teachers for the parent's failure, and **teacher retention is a tracked KPI** (§8.4). High-quality teachers will churn fastest.

**Decision (adopted) — no-access compensation:** when a teacher logs a verified arrival (GPS + timestamp) and the parent does not appear within the grace window, charge the parent a **partial no-access fee** (default **30%** of the session rate, migration `0012`; was 40%) released to the teacher. This is funded from the same escrow. It converts an unfair edge case into a fair, rule-based outcome, and discourages casual parent absence. *Encoded in:* `fee_rules.no_access_fee_bps` (default 3000 bps), snapshotted onto the contract at confirmation (`0017`); applied in Phase 4 settlement. A family may **contest** the claim while it is still in its auto-release window, and a ruling divides only that compensation share — never the whole lesson, which would make objecting profitable for the tutor. Also the outcome the timeout sweep assigns when a tutor checks in and no scan ever follows.

### 2.3 (High) In-app messaging — ADOPTED
§3 flagged "no messaging system" as a gap; §5–9 never returns to it. Yet the entire reliability premise ("communicate schedule changes without sharing personal phone numbers") depends on it.

**Decision (adopted):** a per-contract conversation thread (`conversations` / `messages` in the schema), PII-masked, in-app only, with SMS fallback for offline parties. No raw phone-number exchange. *Built in Phase 6: bodies are redacted server-side via `maskPii` (redact-and-deliver); admins get audited read-only access for dispute/safeguarding review; notification fan-out is FCM push primary + Hubtel SMS fallback for critical templates; a USSD layer returns session status to feature phones; monthly progress summaries roll up from session logs.*

### 2.4 (Medium) GPS vs address-privacy contradiction — ADOPTED
§6.2 markets the QR scan as avoiding home-address storage, but the same section logs **GPS at check-in**, and §4.6 requires an **address-proof document**. These three statements are in tension.

**Decision (adopted, encoded in the schema):** store the address-proof file as an access-controlled KYC artifact; store only a **coarse geohash (~5 km)** for search/distance, never precise home coordinates; treat check-in GPS purely as a transient **co-presence signal** attached to the session event, not as a stored home location. This keeps the privacy promise honest. *Encoded in:* `parent_profiles.address_geohash5`, `teacher_profiles.service_geohash5`, `sessions.open_lat/open_lng` (transient), `session_events.payload`.

### 2.5 (Medium) Reminder / scheduling engine — ADOPTED
24-hour reminders, 10-minute and 20-minute late alerts, payout summaries, renewal alerts two weeks before expiry — these are all scheduled, time-triggered jobs. They are scattered across the document as features but never named as a subsystem.

**Decision (adopted):** a single **scheduling engine**. Originally BullMQ on Redis; replaced in 2026-10 by an **in-process scheduler** (`api/src/scheduler`) after BullMQ's idle polling was measured at ~1.06M Redis commands/month with no users. Same epoch-anchored slots, same one-job-at-a-time execution; cross-instance single-flight is a Postgres advisory lock. It also generates concrete `sessions` rows from the recurring `contract_schedules` template, skipping `calendar_exceptions` (Ghana public holidays / term breaks). *Built in Phase 3; reused by Phases 4–6.*

### 2.6 (Medium) Identity, auth, and the "ward device" delegation model — ADOPTED
The document never addresses authentication. For Ghana, **phone-first OTP login** is the right default. The trickier piece is the "ward as secondary scanner" (§6.3): a JHS/SHS student opening/closing sessions **without a full account**. That needs a delegated device-pairing model, not a user record.

**Decision (adopted, in schema):** `ward_devices` holds a parent-issued pairing token bound to a device; the ward's app can perform scan actions on the parent's behalf, and every such action notifies the parent. No login, no PII for the minor. *Auth built in Phase 0; ward pairing in Phase 3.*

### 2.7 (Medium) Offline / 3G degradation — ADOPTED
§4.4 wants the app usable on 3G and even a USSD layer, but the core flows (mutual scan, payment, GPS) are inherently online. The document doesn't say what degrades gracefully.

**Decision (adopted) — explicit online/offline split:**
- *Works offline (read + draft):* viewing schedule, drafting session logs, viewing past logs and wallet balance (cached).
- *Requires connectivity (must be online):* check-in scan validation, payments, payouts, dispute submission.
- The check-in token is server-validated; it is designed as a short HMAC nonce so that, in a future iteration, a scanned code can be queued and reconciled on reconnect without a live round-trip. *Reflected in:* `checkin_tokens` (HMAC nonce, single-use); USSD via `notification_channel = 'ussd'`.

### 2.8 (Lower) Dispute window, escrow auto-release, and refund mechanics — ADOPTED
The dispute process (§8.2) has no **time limit for raising a dispute** and no **auto-release** of held funds when no dispute occurs. Without auto-release, escrow accumulates and teacher cash-flow stalls. Also, MoMo refunds in Ghana are operationally painful (reversals).

**Decision (adopted, in `fee_rules`):** a `dispute_window_hours` (default 48) during which a verified session's funds are held, then `escrow_autorelease_hours` (default 72) after which they settle automatically. Refunds default to **wallet credit first**, MoMo reversal only on explicit request. *Encoded in:* `fee_rules.dispute_window_hours`, `fee_rules.escrow_autorelease_hours`, `ledger_account_type = 'refund_clearing'`; built in Phase 4–5.

### 2.9 (Lower) Data-protection compliance (Act 843) — ADOPTED
Sua handles **children's data** plus **Ghana Card numbers** — both sensitive under Ghana's Data Protection Act, 2012 (Act 843). The platform must register with the Data Protection Commission, capture consent, define retention, and encrypt sensitive fields.

**Decision (adopted):** consent is captured explicitly and version-tracked; for a minor's data the parent consents on the ward's behalf; Ghana Card numbers and KYC documents are encrypted at the application layer. DPC registration is a Phase-8 launch gate. *Encoded in:* `consents` table (`consent_type` incl. `child_data`, `on_behalf_of_ward`); consent capture wired in Phase 0/1, formal sign-off in Phase 8.

### 2.10 (Medium) Mid-contract mode changes — ADOPTED
§9.3 locks delivery mode at booking but allows changes via a "mutual amendment request." That flow was never modelled. Without it, a parent who needs to switch a subject from virtual to in-person has no path except cancelling.

**Decision (adopted):** a `contract_amendments` record proposed by one party (mode, schedule, rate, or ward addition) takes effect only after the counter-party approves, then is applied to the relevant `contract_subjects` row and future generated sessions. *Encoded in:* `contract_amendments`; built in Phase 7 (with hooks usable from Phase 2 onward).

---

## 3. Refinements to the existing model (all adopted)

- **Commission is not a constant.** §7.5 says multi-ward discounts are "absorbed by reduced commission," so the effective rate varies per contract and per ward. Modelled as a snapshotted `commission_bps` on the contract and `discount_bps` per `contract_ward` — not a hardcoded 15%.
- **Booking fee is a rule, not a guess.** "GHS 80–150 depending on contract value" is a `fee_rules` row with a min, max, and optional basis-point scaling (`booking_fee_pct_bps`) — adjustable without a deploy.
- **Pricing bands are versioned.** §7.4 says "reviewed quarterly," so bands carry `effective_from` / `effective_to` rather than being overwritten.
- **Mode is locked at the contract-subject level, not the contract level.** §9.3's example (Maths in-person, English virtual for the same ward) means mode lives on `contract_subjects`, which the schema reflects.
- **No-access fee is configurable, and snapshotted per contract.** The 30% default lives in `fee_rules.no_access_fee_bps`, editable in Catalog → Fee rules alongside commission and bands. Match confirmation copies the rate in force onto `contracts.no_access_fee_bps` (migration `0017`), so a later edit cannot re-price a wasted trip a tutor has already made — the same rule `commission_bps` has followed since `0001` and the two settlement windows since `0014`. A contract with no snapshot falls back to the rule in force today.

---

## 4. Technology stack (locked)

The recommendation is shaped deliberately by reuse against your existing portfolio — Sua's money layer is the *same problem* as your installment engine and Meko's escrow.

| Layer | Recommendation | Rationale |
|---|---|---|
| **Backend** | **NestJS (TypeScript) + PostgreSQL 16 + Redis 7 — locked** | Near-identical to the installment engine. Reuse the wallet ledger, MoMo retry flow, and settlement math directly. (Go via Chi/sqlc/pgx/asynq was the only alternative considered; not chosen. The schema is stack-agnostic regardless.) |
| **Async / jobs** | **In-process scheduler** (timers + a Postgres advisory lock) | Reminders, session generation, escrow auto-release, payout retries, notification fan-out. |
| **Mobile apps** | **React Native (Expo) — two apps: Sua Parent + Sua Tutor over a shared core** (decision 2026-07; supersedes the single role-aware app) | Separate store presences and role-focused UX; native camera for QR scan, push, lightweight on 3G. Shared core package holds the API client, auth, and design system. UI/UX prototype: `docs/Sua Prototype.html`. |
| **Admin panel** | **React (web)** | Consistent with RN; the live-ops dashboard can use WebSockets for real-time session monitoring. |
| **Payments** | **Paystack + Hubtel** | MoMo (MTN, Telecel, AirtelTigo) + card. Hubtel also covers SMS and USSD. |
| **Messaging fallback** | **Hubtel SMS / USSD**, Arkesel or Termii as alternates | SMS fallback for all critical alerts; USSD for feature-phone session-status checks. |
| **Push** | **Firebase Cloud Messaging** | Standard, free, reliable on Android (the dominant platform). |
| **Document storage** | **S3-compatible (Cloudflare R2 / Backblaze B2)** | Private buckets, signed URLs, encryption at rest for KYC docs. |
| **Virtual sessions (launch)** | **External video + in-app dual-tap logging.** The room is either a link the tutor pastes (Google Meet, Zoom or Teams only — `MEETING_ROOM_PROVIDER=tutor`, the default) or a Google Meet room **Sua creates** per online arrangement from its Workspace account and locks when the arrangement ends or the tutor is suspended (`google`, migration 0020, decision 2026-12) | Video is still not built into the apps. WhatsApp and any other site are refused. Embed later via Daily.co / 100ms / Jitsi. |
| **Search / distance** | **pg_trgm + PostGIS (or geohash prefix)** | Teacher discovery by subject, level, mode, distance, rating. |

---

## 5. Core state machines

### 5.1 Session lifecycle (the heart of the platform)

```
                         scheduled
                            │ (reminder job, T-24h)
                         reminded
              ┌─────────────┼──────────────┐
   in-person  │             │              │  virtual
              ▼             │              ▼
        teacher_arrived     │        (both tap Join)
         (QR generated)     │              │
              │ parent      │              │
              │ scans       │              │
              ▼             │              ▼
            open ◄──────────┴──────────► open
              │ (mutual close scan / dual tap)
              ▼
            closed
              │ teacher submits log (≤2h)
              ▼
            logged
              │ dispute window passes (no dispute)
              ▼
           verified ──► settled (escrow → wallet − commission)

   Failure branches (from scheduled/reminded/teacher_arrived):
     • parent_not_available  → no_access   (partial no-access fee, §2.2)
     • no check-in by +20m    → teacher_no_show (free cancel offered)
     • either party cancels   → cancelled
     • never opened            → expired
     • dispute raised          → disputed → (resolution) → verified/refunded
```

Every transition writes an immutable row to `session_events`. The absence of a log *is* the evidence — there is nothing to dispute when a session never opened.

### 5.2 Contract lifecycle

```
pending ──(admin confirms match, commission set)──► active   (rolling monthly: no trial, no end date)
   active ──(someone chose "stop after this month"; that day passes)──► completed   (unused money refunded)
   active ──(both agree to end now | 14 days of lessons called off unpaid)──► cancelled   (no penalty)
   active ──(3+ complaints / safeguarding)──► suspended ──► active | cancelled
```

Rolling monthly since decision 2026-11. Contracts confirmed earlier under the old model
went `pending → trial (2 weeks) → active → completed` at the end of their term; the
lifecycle sweep still serves them. Every lesson is paid for before it happens: one still
unpaid `LESSON_PAYMENT_CUTOFF_HOURS` (3) before it starts is called off.

### 5.3 Teacher verification (three-gate)

```
registered ──(docs uploaded)──► documents_submitted ──► under_review
   under_review ──► approved        (profile live, wallet activated)
   under_review ──► more_info_required ──► (resubmit) ──► under_review
   under_review ──► rejected         (reapply after 30 days)
```

### 5.4 Contract amendment (mutual change — §9.3, §2.10)

```
proposed ──(counter-party approves)──► approved ──► applied (contract_subjects + future sessions updated)
proposed ──(counter-party rejects)──► rejected
proposed ──(proposer withdraws)──► cancelled
```

Mode, schedule, rate, or ward-addition changes never take effect unilaterally — the counter-party must approve before `applied`.

---

## 6. The check-in protocol (security detail)

The mutual scan must be tamper-resistant or the whole payment-integrity model collapses.

1. Teacher taps **"I've arrived"** → server creates a `checkin_tokens` row: a random nonce, `token_hash = HMAC(secret, nonce|session_id|kind)`, 5-minute expiry, single-use.
2. The **nonce + session id** is encoded in the QR on the teacher's screen.
3. Parent (or paired ward device) scans and POSTs the nonce back. Server recomputes the HMAC, checks expiry and that it is unconsumed, records `consumed_by`, `consumed_at`, GPS, and both device IDs.
4. Both parties get a session-open confirmation. The session moves `teacher_arrived → open`.
5. Close reverses the roles (parent generates a close code, teacher scans).

This gives two-factor co-presence (both devices, physically together, within a short window) without storing the home address, and resists screenshot-replay because the nonce is single-use and short-lived.

---

## 7. Money flow (double-entry, worked example)

Contract: SHS Maths, GHS 100/hr, 1 session = GHS 100, commission 15%.

| Step | Ledger transaction (entries sum to zero) |
|---|---|
| Parent funds monthly escrow (GHS 400 for 4 sessions) | `momo_clearing −40000`, `escrow_holding +40000` |
| Session 1 verified & settled | `escrow_holding −10000`, `teacher_wallet +8500`, `platform_revenue +1500` |
| Teacher withdraws GHS 85 to MoMo | `teacher_wallet −8500`, `momo_clearing +8500` (then payout to MoMo) |
| No-access event (30% fee) | `escrow_holding −3000`, `teacher_wallet +3000` |
| Dispute → full refund | `escrow_holding −10000`, `refund_clearing +10000` |
| Teacher paid **by hand** from Sua's own MoMo number (GHS 85) | `teacher_wallet −8500`, `platform_revenue +8500` — nothing left the gateway, so the tutor's share there is now Sua's |
| Refund sent from Sua's own MoMo number (GHS 100) | `refund_clearing −10000`, `platform_revenue +10000` (sent through Paystack instead: `momo_clearing +10000`) |
| Sua takes its own earnings out of the gateway (GHS 500) | `platform_revenue −50000`, `momo_clearing +50000` — capped at Sua's own share |
| Sua tops the gateway up (GHS 1,000) | `momo_clearing −100000`, `platform_revenue +100000` |

Amounts are integer pesewas. `ledger_accounts.balance_minor` is denormalised for speed and reconciled against the sum of entries by a periodic check job. `−momo_clearing` is what the books say the gateway should hold; the treasury check compares it with the real balance, and the last four rows exist so that money Sua moves itself never shows up as an unexplained difference.

---

## 8. Suggested module / service boundaries (NestJS)

```
sua-api/
├── identity/        auth (phone OTP), users, devices, ward pairing
├── teachers/        profiles, subjects, KYC docs, references, verification, badges
├── parents/         profiles, wards, address verification
├── catalog/         curriculum levels, subjects, pricing bands, fee rules
├── discovery/       teacher search (subject, level, mode, distance, rating)
├── booking/         booking requests, fee computation, contract creation
├── contracts/       contracts, contract-subjects, schedules, amendments, cancellation
├── sessions/        scheduling engine, check-in tokens, session state machine, logs, `progress_summaries`
├── payments/        Paystack/Hubtel inbound, escrow holds, webhooks
├── wallet/          ledger (accounts, transactions, entries), settlement, payouts
├── trust/           reviews, disputes, evidence, safeguarding, complaints
├── comms/           conversations, messages, notifications (push/SMS/USSD fan-out)
├── compliance/      consents (Act 843), retention, KYC encryption helpers
├── admin/           dashboards, KPIs, ops queues
└── shared/          currency, money utils, sentinel, audit, guards
```

The `wallet/` and `payments/` modules are the candidates to lift from (or share with) the installment engine.

---

## 9. KPI instrumentation (build from day one — §8.4)

These become materialized views / scheduled aggregations over the event tables:

- **Average teacher approval time** — from `verification_reviews` transitions.
- **Session completion rate** — `verified` ÷ `scheduled` from `sessions`.
- **Parent retention** — contract renewals ÷ expiries.
- **Teacher retention** — active teachers month-over-month.
- **Dispute resolution time** — `resolved_at − created_at` from `disputes`.
- **MoMo payout success rate** — `paid` ÷ total from `payouts`.

Emit a structured event for each so the analytics layer never has to scrape transactional tables in production.
