# Sua — Project Guide for Claude Code

Sua is a verified home-tutoring marketplace for Ghana (built by Nesisoft).
It has three delivery tiers:
1. **Mobile apps** — React Native (Expo). **Two separate apps** (decision 2026-07):
   **Sua Parent** and **Sua Tutor**, over a shared core package. (Supersedes the
   original single role-aware app; the Phase-1 mobile code is the seed to split.)
2. **Web admin** (operations) — React (web).
3. **Low-tech tier** (USSD + SMS fallback) — implemented INSIDE the API via Hubtel.
   This is NOT a separate app; do not scaffold one.

The UI/UX prototype (brand green `#0F6B4F`, serif "s" logo) lives at
`docs/Sua Prototype.html` (bundled artifact — design reference, not a code spec).

## Canonical sources — read before coding; these override any assumption
- `docs/SUA-DEVELOPMENT-PLAN.md` — phase order (0–9) and per-phase exit criteria. **Build in this order.**
- `docs/SUA-UI-DEVELOPMENT-PLAN.md` — the **client tier** plan (Teacher/Parent/Admin/Ward), slice order UI‑1→UI‑10, every screen mapped to an API endpoint.
- `docs/sua_engine_init.sql` — the **authoritative data model**. Generate migrations and ORM entities FROM this file. Do not invent, rename, or drop tables/columns.
- `docs/SUA-ARCHITECTURE.md` — locked decisions, state machines (session, contract, verification, amendment), the check-in protocol, the double-entry money flow, and the NestJS module map (§8).
- `docs/journey/*.svg` — user-journey diagrams for each flow.
- `docs/Sua_Business_Proposal.docx` — business context (rates, fees, market). Context, not a code spec.
- `docs/SUA-API-REFERENCE.md` — **descriptive** reference for **every** REST endpoint (method/path/auth/payloads/description), grouped by audience. Update it in the same change as a route: `api-reference.spec` fails the build when it and the controllers disagree, in either direction. The controllers/DTOs remain the source of truth.
- `docs/legal/*.md` — the **published** Terms, Privacy Policy and Child Safety policy. The API (`/legal/:type`) and the site render these exact files, and every consent row is stamped with the version in their front matter — so a wording change is a **version bump**, and a bump of Terms/Privacy forces every user to re-consent. Each ends with a "NOT YET LEGALLY REVIEWED" checklist.
- Runbooks: `docs/SUA-LOCAL-SETUP.md` (a fresh machine), `docs/SUA-DEPLOYMENT.md` (hosting, env, webhooks), `docs/SUA-GO-LIVE-CHECKLIST.md` (the ordered launch sequence), `docs/SUA-STORE-SUBMISSION.md` (the two store listings), `docs/SUA-STORE-LISTINGS.md` (the text and store-form answers to paste), `docs/SUA-PHONE-TEST.md` (what to check on real phones, on every preview build).

## Locked technical decisions — do not change without explicit approval
- Backend: **NestJS (TypeScript) + PostgreSQL 16 + Redis 7**. Async/scheduled jobs: an **in-process
  scheduler** (decision 2026-10, replacing BullMQ — it was costing ~1.06M Redis commands/month while idle;
  see the changelog entry). Redis is still required for OTP, the refresh allowlist, rate limiting and dedupe.
  **Hosted outside Render (decision 2026-11):** Postgres on **Supabase** (session pooler, port **5432** — never the
  6543 transaction pooler — with an `sslmode`) and Redis on **Upstash** (`rediss://`), both set by hand on the API
  (`sync: false`) and **never declared in `render.yaml`** — see "Render's Blueprint kept overwriting the database URL".
- Mobile: **React Native (Expo)** — **two apps** (**Sua Parent** + **Sua Tutor**) over a shared core (decision 2026-07). Build in the deferred UI phase.
  The tutor app is **"Sua Tutor"** everywhere a user or a store can see it: slug `sua-tutor`, scheme `suatutor`,
  Android package + iOS bundle id `com.nesisoftinc.suatutor`. Only the pnpm workspace `@sua/teacher`, its directory
  `mobile/apps/teacher` and `users.role = 'teacher'` keep the old word — none are user-visible, and every filter and
  CI path depends on them (see the store-submission doc §1a/§1b for the migrations).
- Admin: **React (web)**.
- Payments: **Paystack + Hubtel** — MoMo (MTN, Telecel, AirtelTigo), card, bank. SMS + USSD via Hubtel.
- Push: **Firebase Cloud Messaging** for Android; **Apple (APNs) directly for iPhones** (decision 2026-11 — the
  app's iOS token is an APNs token FCM cannot use). See "iOS push sent to Apple directly".
- Auth: **phone-first OTP + JWT** (access + refresh) with role guards. No email/password as the primary path.
- Money: **integer minor units (pesewas) + ISO currency code. NEVER floats.** Every money movement is ONE balanced double-entry ledger transaction (entries sum to zero).
- Escrow: **monthly** cadence — one `escrow_holds` row per contract per calendar month. Arrangements **roll month to
  month** with no term or trial, and **every lesson is paid for before it happens** (decision 2026-11).
- Commission: 15% (1500 bps), configurable via `fee_rules`. It is **snapshotted per contract** at confirmation,
  and so are the dispute window, the auto-release window (`0014`) and the no-access compensation rate (`0017`):
  editing a fee rule never re-prices a live contract.
- Privacy: discovery uses a **coarse geohash only** (a parent's area, a tutor's service area — about 5km). The
  **one precise location** Sua holds is the per-contract **lesson location** the parent pins (`contracts.location_*`,
  migration `0013`), disclosed only to the matched tutor of a **confirmed, live** contract — this **reversed** the
  original "never coordinates" rule, **with approval (2026-09)**; a tutor may only *propose* a correction
  (`suggested_location_*`, `0016`). Check-in GPS is a transient signal, scrubbed after `RETENTION_SESSION_GEO_DAYS`
  (90). Encrypt Ghana Card numbers and KYC documents at the application layer.
- System-Sentinel UUID `00000000-0000-0000-0000-000000000001` owns system-originated rows.

## Monorepo layout
```
sua/
  docs/             # the canonical sources above, the runbooks, and docs/legal/ (the published policies)
  api/              # NestJS. Modules mirror SUA-ARCHITECTURE.md §8:
                    #   identity, teachers, parents, catalog, discovery, booking,
                    #   contracts, sessions, payments, wallet, trust, comms,
                    #   compliance, admin, shared. USSD + SMS live here.
  mobile/           # Expo React Native monorepo:
    packages/mobile-core/  # @sua/mobile-core — API client, auth store, query hooks, theme, UI kit, device adapters
    apps/teacher/          # @sua/teacher — "Sua Tutor" (Expo + expo-router)
    apps/parent/           # @sua/parent — "Sua Parent" (Expo + expo-router)
    plugins/               # local Expo config plugins (with-splash-branding.js: "from Nesisoft" on the native splash)
  admin/            # React web (operations), shadcn/ui
  site/             # @sua/site — the public website: plain static files, legal pages built from docs/legal
  packages/shared/  # shared TS types, money utils, currency, enums — and the rules client and server must agree on
  brand/            # source brand artwork; scripts/gen-brand-assets.mjs derives every icon and logo from it
  docker/           # local Postgres init — adds the `sua_test` e2e database beside `sua` (POSTGRES_DB)
```

## How we work — IMPORTANT
- Build **strictly phase by phase** per the development plan. Do NOT start a later phase until the current one meets its exit criteria.
- **Delivery sequencing (adopted 2026-06): API-first across all phases; client UIs last.** Build the **API for
  every phase** (phase by phase, each API-complete + tested) before implementing **any** client UI. Each
  phase's exit criteria are evaluated against the **API** (with e2e tests + the smoke script); that phase's
  mobile/admin work is **deferred and batched into a final UI phase** after the API phases are done. (Phase 1
  shipped its admin + mobile UIs before this decision — that stands; **Phase 2 onward defers all UI**.)
- For each phase: enter **plan mode**, propose a plan for THAT PHASE ONLY (**API + shared types**; UI deferred),
  wait for my approval, implement, write tests, then verify against that phase's exit criteria. Then stop.
- The SQL schema is the source of truth for data. If code needs a table/column not in it, **STOP and ask** — do not invent schema.
- Where the docs are silent or ambiguous on **money, auth, payments, disputes, or child-safety/safeguarding**, **STOP and ask**. Do not guess on these.
- **Child-safety and Ghana Data Protection Act (Act 843) rules are non-negotiable**: capture consent, encrypt sensitive fields, never store a minor's PII beyond what the schema defines.
- Tests are required for: money/ledger, escrow settlement, check-in token validation (HMAC, single-use, expiry), session state transitions, and auth. The ledger must reconcile to zero imbalance.
- Conventional Commits. Commit at each completed exit criterion. Secrets live in env, never in code.
- **Keep this file current**: when a decision is made or a command changes, record it here.

## Commands (pnpm workspaces; run from repo root unless noted)
- Install:   `pnpm install`  (Node 22, `corepack enable`)
- All:       lint `pnpm lint` · typecheck `pnpm typecheck` · unit tests `pnpm test` · build `pnpm build`
- API:       `pnpm --filter @sua/api start:dev` · integration tests `pnpm --filter @sua/api test:e2e`
             · store-review demo accounts `pnpm --filter @sua/api review:accounts --tutor <+233…> --parent <+233…>`
             (`--list`, `--remove <+233…>`), signed in with `APP_REVIEW_CODE` — see "Store reviewers can sign in".
- Admin:     `pnpm --filter @sua/admin dev`
- Site:      `pnpm --filter @sua/site preview` (build + serve `site/dist` on :4321) · `pnpm --filter @sua/site test`
             · illustrations are code in `site/illustrations.mjs`; fonts are committed in `site/assets/fonts/`.
             · link-preview card: `pnpm --filter @sua/site og-card` re-renders `site/assets/og-card.png` from
             `site/og-card.mjs` (needs Playwright — a one-off, not a repo dep). Set `SITE_URL` for absolute preview tags.
- Preview builds: `pnpm build:preview` (both apps → `mobile/dist/sua-{parent,tutor}-preview-v<ver>-<id>.apk`;
             needs `npx eas-cli login`). `--app parent|tutor` · `--profile` · `--platform` · `--skip-build`.
- Splash line: `node scripts/gen-splash-branding.mjs` redraws the "from Nesisoft" images in
             `mobile/plugins/splash-branding/` (needs Playwright, a one-off, not a repo dep). Never edit the PNGs.
- Mobile:    `pnpm --filter @sua/teacher start` (Sua Tutor, Metro :8081) · `pnpm --filter @sua/parent start`
             (Sua Parent, Metro :8082) — distinct ports so **both apps run at once on two phones** against the one
             API (:3000). `start` runs **`mobile/scripts/start-expo.mjs`**, which **auto-detects this machine's
             current LAN IPv4** (skipping WSL/Hyper-V/virtual adapters) and sets `REACT_NATIVE_PACKAGER_HOSTNAME`
             + `EXPO_PUBLIC_API_URL=http://<ip>:3000` — no hardcoded IP to edit when the network changes. Override
             per-run with `SUA_LAN_IP=<ip>`, `SUA_API_URL=<url>` (e.g. emulator `http://10.0.2.2:3000`), or
             `SUA_API_PORT`; explicit `.env` values still win. `start:tunnel` uses `--tunnel`. Shared core:
             `@sua/mobile-core` (`pnpm --filter @sua/mobile-core test`). Metro is configured for the pnpm monorepo
             (watchFolders). After any mobile dep change, restart Metro with `-c`.
- DB:        base schema `docs/sua_engine_init.sql` is applied as migration `0001` by the runner —
             `pnpm --filter @sua/api db:migrate` (or `db:reset` to drop+remigrate in dev).
             `db:migrate` **auto-creates the database** if it doesn't exist (no manual `CREATE DATABASE`).
             Additional SQL migrations go in `api/db/migrations/NNNN_*.sql` and the runner applies **every
             pending file, in order** — there is no target to choose. What each one adds is recorded in the
             changelog entry that introduced it. Applied migrations are **immutable** (checksum-guarded,
             line-ending-insensitive): a change is always a new file, never an edit.
- Local deps: `docker compose up -d` (Postgres 16, Redis 7, MinIO). Copy `.env.example` → `api/.env`.

## Phase status & Phase-0 decisions (record as we go)
- **Phase 0 (Foundations): COMPLETE.** Auth + DB engine + CI live; exit criteria met.
- Data access: **TypeORM** (`synchronize:false`); schema owned solely by the SQL file + custom runner.
- **OTP challenges and refresh-token allowlist live in Redis** — the schema intentionally has no
  OTP/refresh tables, and we do not invent any. Refresh tokens rotate with reuse detection.
- OTP delivery in Phase 0 is a **log-only dev sender** behind an `OtpSender` interface; real
  Hubtel SMS arrives in Phase 6.
- Public OTP registration mints **parent/teacher only**; admin/super_admin are provisioned out-of-band.
- KYC/Ghana Card encryption helper = **AES-256-GCM** + HMAC **blind index** (for uniqueness lookups).

- **Phase 1 (Teacher onboarding & verification): COMPLETE.** Full three-gate flow (API),
  admin verification console (web), and teacher onboarding wizard (mobile); exit criteria met.
  Phase-1 decisions:
  - **Ghana Card uniqueness:** migration `0002` adds `teacher_profiles.ghana_card_blind_index`
    (+ partial unique index). The number is stored AES-256-GCM-encrypted; the blind index enforces
    one-card-per-teacher (the random-IV ciphertext can't be). The raw number is never returned by any API.
  - **Auth refinement:** existing users (any role, incl. admins) log in via OTP **without** re-sending a
    role/consent; role + Act 843 consent are required only to *register* a new account. New
    **`pnpm --filter @sua/api admin:create`** CLI provisions admin/super_admin; **`admin:phone`**
    moves an existing staff account to a new number (see the admin-phone entry at the end).
  - **Gate-2 requirements (defaults):** required docs = ghana_card_front, ghana_card_back,
    academic_certificate; **≥2 referees**; signed Child-Safety declaration (version via
    **`POLICY_VERSION_CHILD_SAFETY`** env); `kyc_processing` consent (captured when the card is saved).
    Per-subject rates validated against the level's `pricing_bands`. *(superseded: rates are per LEVEL since migration
    `0009` — see "Per-session / per-level booking model — Slice 1")*
  - **Verification transitions** all write `verification_reviews` (teacher submit uses the System-Sentinel
    as actor). **Rejected → reapply after 30 days.**
  - **On approval:** profile enters public discovery (`GET /teachers`, `/teachers/:id` — approved + active
    only, safe fields), a **zero-balance `teacher_wallet`** ledger account is provisioned (no money moves
    until Phase 4), badges granted (`verified` always; `ges_licensed` when a GES licence is accepted;
    `school_verified`/`community_referred` are admin-granted), and an **approval-time KPI** is emitted
    (computed from `verification_reviews`; `GET /admin/verifications/kpi/approval-time`).
  - **Discovery** here is minimal (subject/capability/name); full search is Phase 2. The `subjects` catalog
    is seeded with a baseline GES set by migration **`0003`**; full catalog CRUD management is Phase 2. *(it landed
    later — see "Completeness gap-fills", Phase A)*
  - **Clients share `@sua/shared` DTO types.** Admin (React) and mobile (Expo) use a small typed fetch
    client; **no new runtime deps** (mobile imports shared types `import type`-only). Mobile KYC upload is
    behind a `DocumentUploader` interface (placeholder uploader now; expo-document-picker on device later),
    mirroring the Phase-0 `OtpSender` pattern.

- **Phase 2 (Discovery & booking): API COMPLETE** (parent mobile booking flow + admin match UI are a
  pending follow-up) *(both shipped since — "UI Phase — Part 3" and "Admin — Part 2")*. Exit criterion met end-to-end
  (search → paid booking → confirmed pending contract). Phase-2 decisions:
  - **Parents/wards:** parent profile + ward CRUD; adding a ward **requires Act 843 child-data consent**
    in the same request (recorded `on_behalf_of_ward`, version via **`POLICY_VERSION_CHILD_DATA`**); only
    schema ward fields stored. **Address-proof file upload deferred** (no parent-document table) — coarse
    `address_geohash5` only.
  - **Discovery:** subject/level/mode/rate-band/min-rating/name *(since the per-session model the subject filter is
    ignored and discovery matches on the child's LEVEL — see "Per-session / per-level booking model — Slice 1")* +
    **coarse-geohash distance** (haversine over geohash5 centroids, `api/src/common/geohash.ts` *(since merged into
    `@sua/shared` `geohash.ts`)*; no PostGIS) with sort. **Availability excluded** (no schema; Phase 3) *(it came
    later — migration `0008`, "Teacher availability + double-booking prevention")*; **reviews deferred** to Phase 5.
  - **Booking math:** `estimated_total = Σ rate×hours×sessions/wk×weeks`, `weeks = round(months×52/12)`;
    `booking_fee = clamp(applyBps(total, pct_bps), min, max)` → default `pct_bps=0` ⇒ fee = min (GHS 80).
    Teacher rate **snapshotted** per line (integer pesewas).
  - **Contract scaffolded at booking:** the schema has no booking-line store, so the parent's
    per-(ward,subject,schedule) selections are persisted as a **`pending` contract** (+ contract_wards/
    subjects/schedules) at booking time; admin match sets `commission_bps`/`confirmed_by`/dates and flips
    the booking to `contract_created` (contract stays `pending` until the trial starts in Phase 3) *(superseded:
    `confirm` now moves it straight to `trial` — see "Contract lifecycle advance")*.
  - **Multi-ward discount:** `contract_wards.discount_bps` (10%/15% by ward index) + indicative preview;
    booking fee on **gross**; money effect (absorbed by commission, arch §3) is Phase 4.
  - **Payments:** **real Paystack** (hosted checkout) behind a `PaymentProvider` interface; public webhook
    verifies `x-paystack-signature` (HMAC-SHA512 over the raw body) and settles **idempotently** on
    `provider_ref`; `rawBody:true` enabled at bootstrap. **HTTP mocked in tests**, test-mode keys via
    `PAYSTACK_SECRET_KEY`. **All double-entry ledger postings deferred to Phase 4** — Phase 2 writes
    `payments` rows only; a no-match reject is **status-only** (`refunded`/`reversed`).

- **Phase 3 (Session lifecycle): API COMPLETE.** Exit criterion met (scheduled → mutual-scan open →
  closed → logged, all edge cases + notifications). Phase-3 decisions:
  - **Scheduling engine = real BullMQ** *(superseded 2026-10 — see "BullMQ dropped for an in-process scheduler")*
    (`bullmq` + `@nestjs/bullmq` added) driving repeatable generate/reminders/timeouts jobs; **all logic lives in
    directly-tested services**, the queue just triggers them. Gated by **`SCHEDULER_ENABLED`** (off in tests). Admin
    trigger endpoints (`POST /admin/scheduler/{generate,reminders,timeouts}`) run the same logic on demand.
  - **Session generation** materialises `sessions` from `contract_schedules` for confirmed contracts over
    a rolling 28-day window, **skipping `calendar_exceptions`**, idempotent; `amount_minor` set to gross
    `rate×hours` (commission/net + settlement are Phase 4 — **no money moves here**).
  - **State machine:** a guarded `session_status` helper writes a `session_events` row on **every**
    transition (`SessionEventsService`).
  - **Mutual-scan check-in to spec (§6):** teacher arrive → single-use HMAC `checkin_tokens`
    (`token_hash = HMAC(CHECKIN_TOKEN_SECRET, nonce|session|kind)`, 5-min expiry) → parent/ward scans the
    nonce → `open` with GPS + device in the event; close reverses roles. Required tests cover HMAC,
    single-use, expiry, replay. **Virtual** = dual "join" taps within `VIRTUAL_JOIN_WINDOW_MINUTES`
    (tracked in Redis) → `open`. Edge cases: `no_access`, and a `teacher_no_show` sweep at
    `SESSION_NO_SHOW_MINUTES`.
  - **Ward-as-scanner:** parent issues a one-time pairing code → device redeems it for a standing secret
    (hashed via the blind index); **scan-only**, parent notified on every ward action. No minor account.
  - **Notifications recorded only** (`notifications` rows, status `queued`) for reminders/late/no-show/
    log-submitted; FCM/SMS delivery is Phase 6. External video links live in `session_events.payload`
    (no schema column) *(superseded: the room is `contracts.meeting_link` since migration `0015`)*;
    `progress_summaries` is Phase 6.
  - **Transformer fix:** `bigintTransformer` now passes `undefined` through so columns with a DB DEFAULT
    (e.g. `sessions.commission_minor`) aren't forced to NULL on insert (same class as the Phase-1
    `rating_avg` fix).

- **Phase 4 (Money engine): API COMPLETE.** Exit criterion met (verified session pays the teacher;
  withdraw to MoMo; ledger reconciles to zero; forced MoMo failure → fallback queue). Phase-4 decisions:
  - **Double-entry ledger (`wallet` module):** `LedgerService.post` writes **one balanced transaction**
    (entries sum to zero) and updates `ledger_accounts.balance_minor` atomically (same DB transaction).
    `ReconciliationService` verifies every `balance_minor` == Σ its entries (`GET /admin/reconciliation`).
  - **Escrow funding (monthly):** parent-initiated **Paystack** charge (`payment_type=escrow_funding`,
    `POST /contracts/:id/escrow/fund`); amount = Σ that month's sessions' gross; the signed webhook posts
    `momo_clearing −X / escrow_holding +X` + one `escrow_holds` row per contract per month (period carried
    via `payment.raw_response.escrow`).
  - **Settlement (scheduler two-window):** `logged→verified` after `fee_rules.dispute_window_hours`, then
    `verified→settled` after `escrow_autorelease_hours`, posting `escrow_holding −gross /
    teacher_wallet +net / platform_revenue +commission` (`splitCommission`, `contracts.commission_bps`).
    `no_access` releases `no_access_fee_bps` (40%) *(30% since migration `0012`, and snapshotted per contract since
    `0017`)* escrow→wallet, **no commission**. Driven by `POST /admin/scheduler/settle` + the repeatable BullMQ
    `settle` job.
  - **Payouts:** **Paystack Transfers** behind a `PayoutProvider` interface (mocked in CI). On-demand
    (`POST /wallet/me/payouts`) + auto-withdraw (`payout_preferences.threshold_minor`); success posts
    `teacher_wallet −X / momo_clearing +X`; failures retry up to **`PAYOUT_MAX_ATTEMPTS`** then
    `status=failed` → **manual fallback queue** (`GET /admin/payouts/failed`, `POST
    /admin/payouts/:id/retry`). *(revised since: a transfer already sent is verified with the gateway, never re-sent,
    and the queue also lists transfers stuck in flight — see "Pre-pilot roadmap — #3 payout idempotency")*
  - **Refunds:** the Phase-2 booking-fee **ledger posting is now done here** (`momo_clearing →
    platform_revenue` on success); a no-match reject reverses it into `refund_clearing`; escrow
    cancellation refunds (`escrow_holding → refund_clearing`) via `POST /admin/contracts/:id/escrow-refund`.
    **MoMo reversal to the parent is an explicit ops step; dispute-triggered refunds are Phase 5** (no
    parent-wallet account type exists).
  - **No new deps** (Paystack Transfers uses `fetch`; BullMQ from Phase 3). `PaymentsModule` →
    `WalletModule` (one direction, no cycle).

- **Phase 5 (Trust & operations): API COMPLETE.** Exit criteria met (parent reviews after a contract;
  dispute auto-pulls evidence and resolves with a ledger effect; 3 complaints auto-pause a teacher;
  every KPI populates). **No schema/migration** — the five tables (`reviews`, `disputes`,
  `dispute_evidence`, `conduct_complaints`, `safeguarding_cases`) already exist in `0001`; entities in
  `database/entities/trust.entities.ts`. **No session state-machine change** — the ALLOWED table already
  supports `logged/verified→disputed` and `disputed→verified/cancelled`; a `disputed` session is
  auto-skipped by the settlement sweeps (they query `logged`/`verified`). New **`trust` module**
  (reviews, disputes, complaints, safeguarding); admin KPIs live in the **`admin` module**. Phase-5 decisions:
  - **Reviews:** parent-only, `POST /contracts/:id/review`, allowed once the contract has **≥1 session
    with `verified_at` set** (excludes `no_access`); one review per contract (schema unique). Publishing a
    review recomputes the teacher's denormalised `rating_avg` (AVG of published). `completed_sessions` now
    increments on every **delivered** settlement (`settleSession` + partial/`teacher_favour` dispute settle;
    **not** `no_access` or `full_refund`). Public `GET /teachers/:id/reviews`.
  - **Disputes:** either party (`raised_role` parent/teacher) opens on a **`logged`/`verified`** session *(and on
    `no_access` since — see "A family can contest 'nobody was home'")* (`POST /sessions/:id/dispute`); this
    transitions the session to `disputed` (freezing auto-settlement) and **auto-snapshots evidence** into
    `dispute_evidence` (session_log + session_events check-ins + raiser statement; messages arrive Phase 6). Party
    statements via `POST /disputes/:id/evidence`; raiser `POST /disputes/:id/withdraw` returns the session to
    `verified`. Admin rules via `POST /admin/disputes/:id/resolve`.
  - **Dispute money (`SettlementService.settleDispute`, posts through the Phase-4 ledger):**
    `full_refund` → `escrow_holding −gross / refund_clearing +gross`, session `cancelled`;
    `partial_refund(R)` → `escrow −gross / refund_clearing +R / teacher_wallet +net(gross−R) /
    platform_revenue +commission(gross−R)` (0<R<gross), session `settled`;
    `teacher_favour|none` → normal settlement (reuses `settleSession`), session `settled`. Refunds land in
    `refund_clearing`; **MoMo reversal to the parent stays a manual ops step** (no parent-wallet account).
  - **Safeguarding auto-pause = two-tier** (`SAFEGUARDING_COMPLAINT_THRESHOLD`=3 /
    `SAFEGUARDING_COMPLAINT_WINDOW_DAYS`=30): a **welfare/safety** complaint opens a `senior_escalation`
    case + sets `users.status='suspended'` **and** freezes the teacher's `trial`/`active` contracts
    (`contract.status='suspended'`); **3 conduct complaints in 30 days** opens a `standard` case + suspends
    the user only (dropped from discovery, new bookings blocked; existing scheduled sessions run until an
    admin rules). Suspension is enforced at the **auth layer** (JWT strategy 401s any non-active user);
    the frozen-contract check-in guard (`SessionLifecycleService.assertContractNotSuspended` → 403) is
    defence-in-depth. `booking.service` also rejects a suspended teacher for new bookings. Reinstatement
    restores frozen contracts to **`trial` if still within the trial window, else `active`**; welfare
    escalation of an existing case **preserves the original trigger** and writes an audit row.
  - **Admin KPIs + live-ops** (`AdminKpiService`, mirrors the approval-time KPI: query → compute →
    `logger.log('kpi.*')` → DTO): `GET /admin/kpi/{completion-rate,dispute-resolution-time,
    payout-success-rate,teacher-retention}` + `GET /admin/dashboards/live-ops`.
  - **No new deps.** `TrustModule` imports `WalletModule` + `SessionsModule` + `CommsModule` (leaf, no cycle).
  - **Known hardening (RESOLVED in Phase 8):** the money-engine double-post risk (non-atomic
    `ledger.post` + escrow-mark + status transition, no unique `ledger_transactions.reference`) is now
    fixed — unique-reference idempotency (migration `0004`), single-transaction settlement, and a
    `FOR UPDATE` session-row lock with a status re-check. See the Phase-8 block.

- **Phase 6 (Communication & notifications): API COMPLETE.** Exit criteria met (masked parent↔teacher
  messaging with no number leak; a critical alert falls back to SMS when push is unavailable; a USSD code
  returns a session status; the monthly progress summary generates). **No schema/migration** — the four
  tables (`conversations`, `messages`, `notifications`, `progress_summaries`) already exist in `0001`;
  entities in `database/entities/comms.entities.ts` + `progress.entities.ts`. Expanded **`comms` module**.
  Phase-6 decisions:
  - **In-app messaging:** one per-contract thread (`MessagingService`), parent↔teacher only. Bodies are
    **PII-masked server-side before storage** via `maskPii` (`packages/shared/src/pii.ts` — redacts
    Ghana/E.164 phones + emails to `••••`; **redact-and-deliver**, the message still goes through). Endpoints
    `GET /me/conversations`, `GET|POST /contracts/:id/messages`, `POST /contracts/:id/messages/read`.
    **Admins get audited read-only** access (`GET /admin/conversations/:id/messages` → writes an
    `audit_log` `conversation.read`) for dispute/safeguarding review.
  - **Notification fan-out:** `NotificationsService.dispatchQueued` drains `queued` rows — **FCM push
    primary** (recipient's latest `user_devices.push_token`), **Hubtel SMS fallback for critical templates**
    (`CRITICAL_NOTIFICATION_TEMPLATES` in `@sua/shared`) when no token / push fails; non-critical rows are
    marked `delivered` (readable in-app). `record`/`recordMany` surface unchanged — Phases 3–5 callers
    untouched. Inbox: `GET /me/notifications`, `POST /me/notifications/:id/read`. Device token refresh:
    `PUT /me/devices` (`UsersService.upsertDevice`).
  - **Providers behind interfaces** (mirrors `OtpSender`/`PayoutProvider`, env-gated, **log-only default**,
    HTTP mocked in tests, **no new deps**): `SmsSender` (`SMS_SENDER=log|hubtel`, Hubtel via `fetch`) +
    `PushSender` (`PUSH_SENDER=log|fcm`, **FCM HTTP v1** with a node-`crypto`-signed service-account JWT,
    access token cached in Redis). **`OTP_SENDER=hubtel` now delivers via the shared `SmsSender`** (was a
    stub that threw); IdentityModule imports CommsModule (one-directional, no cycle).
  - **USSD (tier-3, inside the API):** public `POST /ussd` (Hubtel callback shape; optional
    `USSD_SHARED_SECRET` header), stateless with transient menu state in Redis keyed by USSD session id.
    Identifies the caller by MSISDN → next/last session status. **Attendance confirmation is an
    `audit_log` acknowledgement only — it does NOT drive the session state machine** (the mutual-scan
    check-in stays the sole co-presence mechanism); promoting USSD to a real check-in transition is
    deferred (would change the session state machine).
  - **Monthly progress summaries** (`ProgressSummaryService`): rolls each ward's **verified** sessions +
    their logs for the just-ended calendar month into a `progress_summaries` row (`sessions_completed`,
    `avg_engagement`, `summary` JSONB = `{topics, homework, narrative}`), **idempotent** on
    `(contract, ward, period_start)`, notifies the parent (`progress_summary_ready`). Reads:
    `GET /me/progress-summaries`, `GET /contracts/:id/progress-summaries`.
  - **Scheduler:** two new repeatable BullMQ jobs — `notifications` (~60s → `dispatchQueued`) and
    `progress` (~24h → `generateDue`) — plus admin triggers `POST /admin/scheduler/{dispatch-notifications,
    progress}` (same direct-service pattern as `settle`). `SchedulerModule` imports `CommsModule`.
  - **Phase-5 hook fulfilled:** dispute-open evidence now snapshots the (masked) conversation thread into
    `dispute_evidence` (`evidenceType='message'`) via `MessagingService.snapshotForContract`.
  - **Tests:** `pii.test.ts` (shared) + `notifications.dispatch.spec.ts` (fake senders: push→sent,
    no-token+critical→SMS, non-critical→delivered, no-phone→failed) + `comms.e2e-spec.ts` (masking, 403
    non-party, admin audited read, push success, SMS fallback, USSD status, progress generation +
    idempotency).

- **Phase 7 (Virtual sessions & student-device strategy): API COMPLETE.** Exit criteria met (virtual
  session opens via dual-tap; a student joins by link with no login; the attendance record is preserved;
  a proposed mode change applies only after the counter-party approves). **No schema/migration** —
  `contract_amendments` already exists in `0001` (entity in `database/entities/amendment.entities.ts`);
  student-join is Redis-backed; device strategy is derived from `wards.level_id`. New **`contracts`
  module** (§8). Phase-7 decisions:
  - **Mutual contract amendments** (`AmendmentsService`, new `contracts` module): either party proposes on
    a **`trial`/`active`** contract; the **counter-party (not the proposer)** approves → applied, else
    rejected; the proposer may withdraw a `proposed` one. `contract_amendments.status`/`amendment_type`
    match the schema comment (no enum invented). Endpoints `POST /contracts/:id/amendments`,
    `GET /contracts/:id/amendments`, `GET /amendments/:id`, `POST /amendments/:id/{respond,withdraw}`.
    **Scope (decision):** `mode_change` + `schedule_change` + `rate_change`; **`ward_add` deferred**
    (rejected at validation — multi-ward discount/escrow recomputation is money-heavy).
  - **Amendment apply:** `mode_change` → `contract_subjects.mode` + flips FUTURE `scheduled` sessions of
    that subject; `schedule_change` → replace `contract_schedules`, delete FUTURE `scheduled` sessions,
    regenerate via `SessionSchedulingService.generate`; `rate_change` → **future-only** (updates
    `contract_subjects.hourly_rate_minor`; the already-funded month's generated sessions keep their
    amount — no retroactive top-up/refund; the new rate is picked up at next-cycle generation). Rate
    validated against the active `pricing_bands` row for the subject's level (same lookup as Phase-1
    `validateRate`).
  - **Account-free student join** (Phase-3 virtual dual-tap extended): parent issues a **one-time,
    single-use, TTL'd code** (`POST /sessions/:id/student-join-code`, Redis `sjoin:<code>` →
    `{sessionId, parentId, wardId}`, `STUDENT_JOIN_CODE_TTL_SECONDS`); the student redeems it with **no
    login** (public `POST /sessions/student-join`) → performs the **parent-side** virtual join and opens
    the session if the teacher has joined. Attendance stays tied to the parent's account (event
    `session_opened`, actor = parent, payload `viaStudent:true`); parent notified (`ward_joined_session`).
    `virtualJoin` refactored to share `applyVirtualJoin` with the redeem path.
  - **Age-based device strategy** (`deviceStrategyForLevel` in `@sua/shared`, unit-tested): Primary→
    `parent_device`, JHS→`own_device_with_parent_notify`, SHS/Tertiary→`own_device`; surfaced as a
    computed `deviceStrategy` on the ward read DTO (`GET /parents/me/wards`).
  - **No new deps.** `ContractsModule` imports `SessionsModule` + `CommsModule` (no cycle). New env:
    `STUDENT_JOIN_CODE_TTL_SECONDS`, `STUDENT_JOIN_LINK_BASE`. *(`STUDENT_JOIN_LINK_BASE` now defaults to empty: the
    link is built from the request's own origin and the API serves the page at `/join/:code` — see "The child's join
    link now leads somewhere real")*
  - **Tests:** `device-strategy.test.ts` (shared) + `virtual-amendments.e2e-spec.ts` (mode change
    approve/reject/withdraw, proposer-can't-approve 403, future-only rate + band rejection, ward_add
    rejected, student-join open + single-use + invalid, device-strategy surfacing).

- **Phase 8 (Hardening, Act 843 compliance & observability): API COMPLETE.** The production-readiness
  gate before the pilot. Exit criteria met on the API side (money integrity under retry/concurrency;
  Act 843 data-subject rights + retention; security review; KPI/alerting). The **operational pilot run**
  (real users, a full billing cycle) needs the deferred UI phase + real users — out of API scope. One
  migration (`0004`); otherwise no schema change. Phase-8 decisions:
  - **Money-engine hardening (clears the tracked Phase-4/5 debt):** migration **`0004`** adds a UNIQUE
    index on `ledger_transactions.reference`; `LedgerService.post` is now **idempotent on reference**
    (returns the existing txn, never double-posts) and accepts an optional `EntityManager`. Each settle
    path (`settleSession`/`settleNoAccess`/`settleDispute` money branches) runs in **one DB transaction**
    with a **`FOR UPDATE` session-row lock + status re-check** (`lockIfStatus`) — atomic + idempotent under
    crash-retry and concurrent sweeps. `EscrowService` marks + `SessionEventsService.transition` thread the
    manager. Ledger still reconciles to zero.
  - **Act 843 data-subject rights** (`compliance` module: `DataRightsService`): **DSAR export**
    (`GET /me/data-export`, never returns Ghana Card ciphertext), **right-to-erasure = anonymize +
    preserve ledger** (`POST /admin/compliance/users/:id/erase` — scrubs PII on users/teacher & parent
    profiles/wards/referees, deletes KYC doc rows + storage objects, withdraws consents, sets
    `status='deactivated'`, keeps ledger/session/payment rows so books still reconcile), **consent coverage**
    (`GET /admin/compliance/consent-coverage`) and **withdrawal** (`POST /me/consents/:type/withdraw`).
  - **Retention** (`RetentionService`, `RETENTION_SESSION_GEO_DAYS`=90): scheduled `retention` job scrubs
    transient check-in GPS (`sessions.open_lat/lng`) from settled sessions past the window. *(widened since: every
    session, by `scheduled_start`, plus the check-in event payloads and dispute-evidence snapshots — see "Act 843:
    three published promises")*
  - **Security hardening:** per-route `@Throttle` on the public unauthenticated endpoints (`POST /ussd`
    20/min, `POST /sessions/student-join` 10/min); confirmed **KYC signed-download URLs are admin-only**
    (minted solely in `TeachersService.getVerificationDetail`; self/public views get metadata only);
    webhook replay is idempotent (provider_ref + the new ledger-reference guard).
  - **Observability & alerting** (`observability` module: `MonitoringService`): `monitor` job detects
    **stuck `open` sessions** *(since widened to `open` and `closed`, plus quarantined settlements, the refund
    backlog, overdue safeguarding work and the gateway treasury)* (`STUCK_SESSION_HOURS`=6 → admin `ops_stuck_session`
    alert, Redis-deduped) and **failed payouts**; `GET /admin/metrics` returns a single KPI + live-ops + alert-counter
    snapshot. Scheduler gains `monitor`/`retention` repeatable jobs + `POST /admin/scheduler/{monitor,retention}`.
  - **No new deps.** New modules: `observability`; `compliance` expanded. `StorageService.deleteObject`
    added. New env: `RETENTION_SESSION_GEO_DAYS`, `STUCK_SESSION_HOURS`.
  - **Tests:** `wallet.e2e` (ledger idempotency + re-settle no-op + webhook replay) + `phase8.e2e-spec.ts`
    (DSAR export, consent coverage + withdrawal, erase-preserves-ledger, stuck-session alert, `/admin/metrics`,
    KYC 403, student-join 429).

- **UI Phase — Part 1 (shared mobile-core + Sua Teacher app): DONE.** With the API complete (0–8), the
  client tier began. `mobile/` is now a **pnpm/Expo monorepo** — `packages/mobile-core` + `apps/{teacher,
  parent}` (workspace globs `mobile/apps/*`, `mobile/packages/*`). Decisions: **Teacher app first**;
  stack = **expo-router + TanStack Query**; brand aligned to `#0F6B4F`.
  - **`@sua/mobile-core`** — the expanded typed `SuaApi` client (all teacher endpoints + refresh-token
    rotation with a single 401-retry), a zustand auth store over `expo-secure-store` (with a
    `memoryTokenStorage` fallback), a `QueryClient` + read hooks, theme + UI kit, and **device adapters
    behind interfaces** (mirroring the Phase-1 `DocumentUploader`): `imagePickerUploader`,
    `QrView`/`CheckinScanner` (expo-camera + qrcode-svg), `registerForPush` (expo-notifications →
    `PUT /me/devices`). RN-free logic (client, onboarding steps, query keys, format) is **unit-tested**
    (ts-jest, node) — 11 tests.
  - **`@sua/teacher`** (expo-router) — full journey against the live API: (auth) OTP login/register,
    (onboarding) the migrated 3-gate wizard, and a tab app (Home, Sessions, Wallet, Messages, Profile)
    plus `session/[id]` (mutual-scan QR check-in + virtual dual-tap + log) and `chat/[contractId]`.
  - **`@sua/parent`** — scaffold (login + placeholder home) proving the shared core drives two apps.
  - **Verification:** `pnpm -r typecheck` + `pnpm -r lint` green across all 6 packages; `mobile-core`
    unit tests pass. Running the apps on a device/simulator against the API is a manual step
    (`EXPO_PUBLIC_API_URL`).

- **UI Phase — Part 2 (react-native-paper design system + Teacher app matched to the prototype): DONE.**
  Decision (2026-07): **mobile = react-native-paper (MD3), admin = shadcn/ui** (admin build is a later
  slice). The Teacher app was reskinned end-to-end to the `docs/Sua Prototype.html` design (warm cream /
  green / gold, Bricolage + Hanken). **No backend change** — mobile + `@sua/shared` types only.
  - **Paper foundation in `@sua/mobile-core`:** `react-native-paper@5` + `@expo/vector-icons@15`
    (+ `react-native-safe-area-context`). `theme/paper.ts` maps the prototype tokens into an MD3 theme +
    a custom **icon renderer** (`settings.icon` → `@expo/vector-icons`, so Paper needs **no native icon
    font** on device or web). New composed root **`AppRoot`** = SafeAreaProvider → PaperProvider →
    `SuaProvider` (query+auth) → **ToastProvider** (Paper `Snackbar`) → **DialogProvider** (Paper
    `Dialog`, promise-based `useConfirm`). Both apps' `_layout` now wrap in `AppRoot`.
  - **UI kit rebuilt on Paper** (`ui/index.tsx`, same exports kept so nothing broke, many added): Button
    (Paper Button tones primary/accent/white/ghost/danger), Field/PhoneField (Paper TextInput +
    HelperText), Checkbox/CheckCard/Toggle (Paper Checkbox/Switch), Tooltip (Paper), plus prototype
    building blocks — `GreenHeader`, `GreenScreen`, `ProgressSteps`, `InfoCard`, `AlertNote`, `Badge`,
    `Avatar`, `Logo`, `IconTile`, `ListRow`, `UploadRow`, `Segmented`, `Stars`, `DayTile`, `Hero`. All
    press feedback uses Paper `TouchableRipple`.
  - **Teacher screens matched to the prototype** (added features the prototype lacked): **Login** (logo +
    hero + role toggle + +233 `PhoneField` + legal), **Onboarding** (green header + `ProgressSteps` +
    `UploadRow` doc cards + `InfoCard`/`AlertNote`, plus the **Under-review timeline** and **You're-verified**
    states — all 7 gated steps/logic preserved), **Home** (green header w/ avatar + Verified/★ badges,
    wallet summary card, actionable alert, subjects & messages rows, today's sessions), **Sessions** (green
    "now" card + gold check-in CTA + upcoming/past), **Session/check-in** (immersive `GreenScreen` QR with a
    **live token countdown** + auto-poll to `open`, "Parent checked in", scanner, log form w/ engagement
    Low/Med/High), **Wallet** (green header + inset balance card + **Paper Dialog** withdraw sheet +
    auto-withdraw `Toggle` + earnings ledger), **Reviews** (NEW tab: rating summary + distribution bars +
    review cards), **Profile** (avatar + badge pills + grouped settings + Act843 export + `useConfirm` sign
    out), **Chat** (masked bubbles + pinned input), plus **Messages** + **Notifications** stack screens.
    Tab bar is now **Home · Sessions · Wallet · Reviews · Profile** (Messages/Notifications moved to stack
    routes reachable from Home). New client-only bits: `SuaApi.listTeacherReviews` + `useTeacherReviews`.
  - **Verification:** `typecheck` + `lint` green for mobile-core/teacher/parent; mobile-core 11 unit tests
    pass; Teacher web bundle rendered in-preview. (Merged in PR #9.)

- **UI Phase — Part 3 (Sua Parent app — discovery→booking funnel on Paper): DONE.** The Parent app moved
  from scaffold to a full journey against the live API, matched to the `docs/Sua Prototype.html` Parent flow
  (same Paper design system). **No backend change** — mobile + `@sua/shared` types only.
  - **mobile-core client + hooks expanded** with the parent surface: discovery (`searchTeachers` `GET
    /teachers?…`, `getTeacher`), parent profile (`getParentProfile`/`updateParentProfile`), wards
    (`listWards`/`createWard`/`updateWard`/`deleteWard`), bookings (`listBookings`/`getBooking`/
    `createBooking`/`payBooking`), `submitReview`, `fundEscrow` + hooks `useParentProfile`, `useWards`,
    `useTeacherSearch`, `useTeacher`, `useBookings`, `useBooking`.
  - **`@sua/parent`** restructured into `(auth)` + `(tabs)` groups (mirrors teacher). Screens: **Login**
    (prototype hero + +233 `PhoneField` + Act-843 consent `CheckCard`s), **Home** (green header "The … home"
    + Family/Escrow badges + upcoming session + Find/Children cards + "Why families trust Sua"), **Find**
    (subject/mode/distance filters → `results`), **Results** (tutor cards: avatar, rate, subjects,
    rating·distance, badges), **Teacher profile** (`teacher/[id]`: stat row + About + reviews + Book),
    **Booking configurator** (`booking/[teacherId]`: child/subject/mode chips + days/hours steppers +
    3/6/12-month + per-session/first-month-escrow/booking-fee summary → `createBooking`→`payBooking`→
    Paystack hosted checkout via `Linking`), **Wards** (list + add with child-data consent), **Sessions**,
    **Wallet** (escrow/bookings), **Chat** (conversations + thread). Tab bar: **Home · Find · Sessions ·
    Wallet · Chat**.
  - **Booking fee** shown as the GHS 80 standard (fee_rules default) in the preview; the exact figure is
    taken from `createBooking`'s response at checkout. Paystack is **hosted-page checkout** (opened via
    `Linking`, no new native dep) — the agreed decision; a WebView wrapper can replace it later.
  - **Verification:** `typecheck` + `lint` green (mobile-core/parent); Parent **web bundle renders** — login
    hero + the Act-843 consent step verified in-preview against the live API (Send-code round-trips).
  - **Parent-side session check-in (follow-up, DONE):** mobile-core adds `scanOpen`/`generateCloseCode`/
    `createStudentJoinCode` (routes `POST /sessions/:id/{scan-open,close-code,student-join-code}`). New
    parent **`session/[id]`** mirrors the teacher check-in with reversed roles: in-person the parent **scans
    the tutor's open QR** (immersive `GreenScreen` + `CheckinScanner` → `scanOpen`) then **shows a close code**
    for the tutor to scan (`QrView` + live countdown + auto-poll to `closed`); virtual = **Join** (`virtualJoin`)
    + a one-time **student-join link** (`createStudentJoinCode`) for the ward's own device; a **review** Paper
    `Dialog` (tap-stars + comment → `submitReview`) on verified/settled sessions. Home + Sessions rows now open
    it.
  - **Escrow top-up + amendments (follow-up, DONE):** new parent **`booking/detail/[id]`** (reached by tapping
    a Wallet booking; sits beside the `booking/[teacherId]` configurator to avoid a route clash). Shows the
    plan summary + lines, and for a **`trial`/`active`** contract: **Fund this month** (`fundEscrow` →
    Paystack hosted checkout via `Linking`) and a **Changes** section — lists `contract_amendments`, lets the
    parent **approve/reject** the tutor's `proposed` changes (`respondAmendment`) or **withdraw** their own,
    and **propose** a `mode_change` via a Paper `Dialog` (`proposeAmendment`). The amendment's
    `contractSubjectId` is resolved from the contract's generated sessions (booking lines don't carry it);
    the propose UI hides with a note until sessions exist. No mobile-core/client change — reuses
    `fundEscrow`/`useAmendments`/`proposeAmendment`/`respondAmendment`/`withdrawAmendment`.

- **Gap-fills — Part 1 (stubs finished + teacher availability toggle): DONE.** A front-to-back audit
  (every mobile client call vs. the API route map) confirmed the apps call **nothing** the backend lacks;
  this batch closes the residual stubs + the one true backend gap.
  - **Stubs finished (mobile only):** teacher onboarding now uses the real `imagePickerUploader` (was the
    dev `placeholderUploader`); the parent booking configurator computes the **exact booking fee** from
    `GET /catalog/fee-rules` (new `listFeeRules`/`useFeeRules` + `CatalogFeeRule`) via the shared
    `applyBps`/`clampMinor` (mirrors the server), falling back to GHS 80; and the parent **booking detail**
    mislabel is fixed — `estimatedTotalMinor` is the **whole-term** total (shown as "Plan total · N months"),
    with a separately-computed **per-month** escrow figure.
  - **Teacher availability toggle (backend + UI):** migration **`0005`** adds
    `teacher_profiles.accepting_bookings BOOLEAN NOT NULL DEFAULT true`. New **`PUT /teachers/me/availability`**
    (`TeachersService.setAvailability`); `TeacherProfileDto` gains `acceptingBookings`. A paused teacher is
    **filtered out of discovery** (`listPublic` + `getPublic`) and **rejected for new bookings**
    (`booking.service`), while existing contracts/sessions are untouched (distinct from
    `users.status='suspended'` safeguarding). The teacher **Profile** screen swaps the read-only badge for a
    real Paper `Toggle` (`SuaApi.setAvailability`). e2e in `booking.e2e-spec` (pause → hidden + 404 +
    booking 400 → resume → visible). Migration applied to dev.
  - **Next:** the 8 backend-ready UI/UX gaps — safeguarding/dispute reporting, progress summaries, ward-device
    pairing, teacher-side amendments, parent notifications inbox, catalog levels/pricing-bands — then the
    **shadcn/ui admin** build-out.

- **Gap-fills — Part 2 (safeguarding/dispute reporting — both apps): DONE.** Surfaces the already-built
  Phase-5 trust flows; no backend change. New reusable **`trust/`** module in `@sua/mobile-core` (imports the
  presentational `ui` kit — no cycle) with client methods `raiseDispute`/`listMyDisputes`/`getDispute`/
  `addDisputeEvidence`/`withdrawDispute`/`fileComplaint` + `useDisputes`/`useDispute`:
  - **`ReportProblemButton`** (either party) — Paper `Dialog` → `POST /sessions/:id/dispute`; shown on
    `logged`/`verified` sessions in both apps; a `disputed` session shows a "settlement paused" note + link.
  - **`ReportConcernButton`** (parent) — conduct/welfare/safety/inappropriate `Chip`s + detail →
    `POST /conduct/complaints`; welfare/safety shows a same-day-escalation note. On the parent session screen.
  - **`DisputeCard`** + **`DisputeDetailView`** (status, snapshotted evidence, add-statement, withdraw) drive
    new **`/disputes`** + **`/dispute/[id]`** screens in both apps (teacher: Profile → Disputes; parent:
    Wallet → Disputes & refunds).
  - **Verified:** `typecheck` + `lint` green (mobile-core/teacher/parent); both web bundles boot clean with
    the new routes.

- **Gap-fills — Part 3 (remaining backend-ready UI/UX gaps): DONE.** Surfaces the rest of the already-built
  backend; no backend change. All 8 audited gaps are now closed.
  - **Progress summaries (parent):** `listProgressSummaries` (`GET /me/progress-summaries`) + `useProgressSummaries`;
    new **`/progress`** screen — per-month, per-ward cards (sessions, engagement, topics, homework, narrative);
    Home gets a "Progress reports" card.
  - **Parent notifications inbox:** new **`/notifications`** (mirrors the teacher inbox, parent-oriented
    templates) + a Home card with an unread badge (`markNotificationRead` + `useNotifications`, already present).
  - **Catalog levels (ward form):** `listLevels` (`GET /catalog/levels`) + `useLevels` + `CatalogLevel`; the
    add-child form now has a **class/level chip picker** (sets `wards.level_id` → correct device strategy).
  - **Ward-device pairing (parent):** `listWardDevices`/`createWardDevice`/`revokeWardDevice`
    (`/parents/me/wards/:id/devices`); the Wards screen shows **"Pair a device"** per non-`parent_device` ward
    → a Paper `Dialog` with the one-time pairing code + scan-only explainer.
  - **Teacher-side amendments:** new reusable **`AmendmentsPanel`** in `@sua/mobile-core/contracts` (resolves
    `contractSubjectId` from the contract's sessions + subject names from the catalog, so it works for **either**
    role). New teacher **`/amendments/[contractId]`** screen (linked from the session detail); the parent
    **booking detail** was refactored to reuse the same panel (de-duped the earlier inline copy).
  - **Verified:** `typecheck` + `lint` green (mobile-core/teacher/parent); mobile-core 11 unit tests pass;
    parent web bundle boots clean with all new routes.

- **CI hygiene (DONE):** mobile-core Jest resolved `@sua/shared` from the built `dist/`, but CI runs
  `pnpm test` **before** `pnpm build`, so `format.test.ts` (the one suite importing a runtime value,
  `formatMinor`) failed with "Cannot find module '@sua/shared'" — reddening CI on `main` and every PR.
  Fixed with a Jest `moduleNameMapper` pointing `@sua/shared` at `packages/shared/src` (mirrors the tsconfig
  path alias); tests no longer depend on a prior build. CI is green (lint/typecheck/test/e2e/build).

- **Admin — Part 1 (shadcn/ui foundation + verification console): DONE.** The admin (React + Vite) moved
  from plain-CSS to the locked **shadcn/ui** design system, Sua-branded. **No backend change.**
  - **Foundation:** Tailwind v3 + `tailwindcss-animate` + CSS-variable theme (warm canvas, brand-green
    primary, gold accent, sage muted; light + dark) in `src/styles.css`; `cn()` util; hand-written
    shadcn components in `src/components/ui/` (button/card/input/label/badge/table/dialog/tabs/sonner) on
    Radix + `class-variance-authority`. `@/*` path alias (Vite + tsconfig). Bricolage + Hanken via Google
    Fonts. New deps: `@radix-ui/*`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`,
    `react-router-dom`, `sonner`, `@tanstack/react-query`.
  - **Shell:** `AppShell` sidebar nav (Verifications · Booking match · Disputes · Safeguarding · Payouts ·
    Reconciliation · Metrics) + `react-router` routes; `AuthProvider` (localStorage-persisted admin session,
    `useApi`/`useAuth`); `QueryClient`; themed `Toaster`.
  - **Verification console reskinned** end-to-end on the new system (list + KPI stat cards + filter; teacher
    detail with documents accept/reject, reference-contact logging, claim/approve/more-info/reject decisions,
    subjects, review history) — all Phase-1 actions preserved, now via TanStack Query. The other six ops
    routes are `Placeholder` stubs pending their slices.
  - **Verified:** `typecheck` + `lint` + `build` (Vite, 1663 modules) + `vitest` (7) green; login + shell +
    nav + verifications render in-preview. **Next admin slices:** booking match, disputes, safeguarding,
    payouts, reconciliation, metrics — replacing the stubs (client methods added per slice).

- **Mobile Expo Go runtime fixes (DONE):** two launch-blocking bugs in the Expo Go dev flow; **no backend
  change** (mobile deps + one `mobile-core` file).
  - **(1) Native crash** (`SIGSEGV` in `libworklets.so` on launch): root `.npmrc` `auto-install-peers=true`
    + `expo-router`'s optional `"*"` peers let pnpm pull the **latest** `react-native-gesture-handler` /
    `-reanimated` / `-worklets` instead of Expo Go SDK 57's frozen natives → JS↔native ABI mismatch. Fixed by
    pinning to `expo/bundledNativeModules.json` (**2.32.0 / 4.5.0 / 0.10.0**) via root `pnpm.overrides` +
    explicit app deps. *(SDK 58 since: **3.3.0 / 4.7.1 / 0.13.0** — see "Expo SDK 57 → 58")* **Rule:** never bump `expo` core alone — the `expo-*` family moves together
    (`expo@57.0.4` + `expo-notifications@57.0.3` breaks the `PermissionResponse` re-export → typecheck fail);
    verify mobile deps with `cd mobile/apps/teacher && npx expo install --check` (**ignore** the TypeScript-6
    flag — the monorepo is intentionally TS 5.x).
  - **(2) Push cascade** (`Cannot read property 'ErrorBoundary' of undefined`, every route): `mobile-core/src/
    devices/push.ts` **statically** imported `expo-notifications`, which **throws on load in Expo Go** (remote
    push removed in SDK 53) — and via expo-router's eager route loading that one bad import took down all
    screens. Now **lazy-imported + Expo-Go-guarded** (`Constants.executionEnvironment === StoreClient` →
    best-effort no-op; `expo-constants` declared in `mobile-core`). Real FCM push (device banner) needs a **dev
    build** + Firebase + server `PUSH_SENDER=fcm`; in Expo Go, exercise notifications via the in-app inbox
    (`GET /me/notifications`) + Hubtel SMS for critical templates. **After any mobile dep change, restart Metro
    with `-c`** (Metro caches the bundle).
  - **Verified:** `typecheck` + `lint` green (mobile-core/teacher/parent); mobile-core 11 unit tests pass; app
    boots in Expo Go on-device (native crash gone).

- **Admin — Part 2 (the six ops slices — build-out COMPLETE): DONE.** The six `Placeholder` stubs left by
  Part 1 are now live surfaces over the already-built `/admin/*` endpoints. **No backend change** — pure
  admin client (client methods on `SuaAdminApi` + screens + `api.test.ts` cases), matching the Part-1
  verification-console pattern (TanStack Query, `PageHeader`/`Stat`/`Loading`/`EmptyState`/`ErrorState`,
  status-`Badge` via `statusVariant`). **Decision (this batch):** person entities the API returns by UUID
  only are shown via a reusable **`IdTag`** (compact monospace, full value on hover) — names would need a
  backend DTO change, deferred. *(an operator no longer types an id anywhere, and the case and dispute pages name
  people — see "The console picks people and arrangements instead of asking for ids")* Delivered **one PR per slice, each test/lint/typecheck/build-green + CI-green
  before merge** (PRs #19–#24):
  - **Booking match** (#19, `/bookings` + `/bookings/:id`): queue (status filter, pipeline-value stat,
    parent/teacher names — resolved server-side in `AdminBookingQueueItemDto`) → detail (lines, multi-ward
    discounts, summary) with **Confirm match** (commission bps + start date → pending contract) and
    **Reject (refund)** dialogs. `listBookingQueue`/`getBookingDetail`/`confirmMatch`/`rejectMatch`.
  - **Disputes** (#20, `/disputes` + `/disputes/:id`): queue (status filter, awaiting-ruling stat) → detail
    with a **generic evidence viewer** (renders each `dispute_evidence` snapshot key/value + JSON fallback)
    and a **Resolve** dialog (`full_refund`/`partial_refund` GHS→pesewas/`teacher_favour`/`none` + note;
    ledger effect applied server-side by `settleDispute`). `listDisputes`/`getDispute`/`resolveDispute`.
  - **Safeguarding** (#21, `/safeguarding` + `/safeguarding/:id`): queue (severity badge; open + escalation
    stats) → detail with complaints list, **Assign** (defaults to the signed-in admin's `userId`, editable
    UUID *(now "Assign to me" or an admin found by name — see "The console picks people and arrangements")*) and **Resolve** (outcome + note; reinstate-vs-cancel semantics spelled out) dialogs.
    `listSafeguardingCases`/`getSafeguardingCase`/`assignCase`/`resolveCase`; `severityVariant` helper.
  - **Payouts** (#22, `/payouts`): the manual **failed-payout fallback queue** (single screen — the admin
    surface is only the queue + retry) with per-row **Retry** (`adminRetry` resets attempts; row leaves on
    success). `listFailedPayouts`/`retryPayout`.
  - **Reconciliation** (#23, `/reconciliation`): read-only **ledger drift report** — OK/FAIL integrity
    banner + per-account table (`balanceMinor` vs `computedMinor` vs `driftMinor`), drifting rows sorted
    first + highlighted, Re-check refetch. `getReconciliation`.
  - **Metrics** (#24, `/metrics`): KPI + live-ops dashboard over `GET /admin/metrics` (single snapshot) +
    the approval-time KPI — key-performance tiles (completion/dispute-resolution/payout-success/retention
    as %, approval time), alert tiles (failed payouts, stuck sessions), 24h live-ops grid, Refresh.
    `getMetrics`; `formatDuration` relocated to `lib/format` (+ `percent`); dead `Placeholder` removed.
  - **Verified per slice:** `pnpm --filter @sua/admin typecheck · lint · test · build` green (**17** unit
    tests total) + each route rendered in the Vite preview (header/filter/stats + graceful error state; no
    console errors — note Vite HMR shows stale `?t=` cache errors when a shared file is edited mid-session,
    cleared by a fresh load / the production build). **NOTE:** the admin dev-server preview needs
    `VITE_API_URL` pointing at a running API to show live data; screens were verified against the error
    state (no API in preview).
  - **Adversarial review (multi-agent) + hardening:** a per-slice review pass cross-checking each client
    call/UI against the actual controller/DTO/service found the console sound except **one** confirmed
    money-path defect (now fixed in `BookingDetail`): a malformed commission entry (e.g. a separator like
    `"1,500"`) became `NaN` → `JSON.stringify` `null` → the backend's `@IsOptional` **skipped** validation
    → `dto.commissionBps ?? feeRule.commissionBps` silently applied the **default 1500 bps** while showing a
    "Match confirmed" success. Fixed by validating the commission client-side (integer 0–10000, else toast +
    abort) before `confirmMatch`. **Lesson:** a client that omits a field via `NaN`→`null` bypasses
    class-validator `@IsOptional` — validate numeric optionals before sending on any money path.

- **Backend API reference (DONE):** `docs/SUA-API-REFERENCE.md` documents **all 129 REST endpoints** *(it now covers
  every route, and `api-reference.spec` keeps it that way — see "`SUA-API-REFERENCE.md` is complete")* across the 28
  controllers, grouped by audience (public · shared/authenticated · teacher · parent · ward device · admin) with
  method, path, auth/roles, JSON request + response payloads, and a description + notes each, plus a conventions
  preamble (base URL, phone-first OTP→JWT + roles, pesewa money, error envelope, rate limits + Paystack webhook).
  Extracted per-controller (one reader each) then assembled + cross-checked against a `grep` of every route decorator
  (count matches: 129). PR #26.

- **Admin — Part 3 (gap-fill screens — every admin capability now has UI): DONE.** With the six ops slices
  (Part 2) live, this closes the remaining admin `/admin/*` (and public `/catalog/*`) capabilities that had no
  console UI. **No backend change** — pure admin client (methods on `SuaAdminApi` + screens + `api.test.ts`),
  same shadcn/prototype pattern; branches now follow the repo's Conventional-Commit convention (`feat/…`,
  `docs/…`), not `claude/*`. Delivered one PR per gap area, each test/lint/typecheck/build + CI green before
  merge (PRs #27–#31):
  - **Catalog** (#27, `/catalog`, nav): **read-only** reference (the catalog has no admin mutation endpoints) —
    tabbed Subjects/Levels/Pricing bands/Fee rules/Currencies over `GET /catalog/*`, level-code joins, pesewa
    money, bps→% formatting. `listCurrencies`/`listLevels`/`listSubjects`/`listPricingBands`/`listFeeRules`
    (+ hand-defined `Catalog*` types mirroring the ORM entities).
  - **Scheduler** (#28, `/scheduler`, nav): a card grid for the **9** `POST /admin/scheduler/*` manual triggers
    (generate/reminders/timeouts/settle/auto-payouts/dispatch-notifications/progress/monitor/retention), each
    with a Run action + returned counts + last-run time; money/state jobs are badged + confirm-gated; a run
    invalidates the `['admin']` query cache. `runSchedulerJob(job)` over a typed `SchedulerJob` union.
  - **Compliance** (#29, `/compliance`, nav): Act-843 consent-coverage stats + gaps table (`GET
    /admin/compliance/consent-coverage`) and a guarded right-to-erasure card (`POST
    /admin/compliance/users/:id/erase`) behind a destructive confirm (PII scrubbed + deactivated;
    ledger/session/payment preserved). `getConsentCoverage`/`eraseUser`.
  - **Conversation audit** (#30, `/conversations`, nav): audited read of a contract's masked parent↔teacher
    thread (`GET /admin/conversations/:contractId/messages`, writes a `conversation.read` audit row); prefilled
    via `?contractId=` and linked from the dispute detail. `readConversation`.
  - **Escrow refund** (#31): folded into the Reconciliation money-ops page — contract-id → confirm → `POST
    /admin/contracts/:id/escrow-refund` (escrow holding → refund clearing), shows the refunded amount +
    refetches. `escrowRefund`.
  - **Verified per slice:** `pnpm --filter @sua/admin typecheck · lint · test · build` green (**22** unit tests
    total) + each route rendered in the Vite preview (no console errors; stale `?t=` HMR cache lines when a
    shared file is edited mid-session are cleared by a fresh load / the production build). A closing
    multi-agent adversarial review cross-checked each new screen against its controller/DTO/service and
    found them **sound — 0 defects** (the hand-defined `Catalog*` client types were confirmed to match the
    ORM entity property names exactly, incl. `bigint`-transformer money columns serialising as numbers).

- **Completeness gap-fills (missing CRUD / lifecycle actions) — planned across admin/parent/teacher.**
  A studying pass found capabilities the UI exposes as read-only that logically need write actions, plus a
  few lifecycle gaps (cancel a booking, check/reconcile a stuck payment). Tackled in phases; each is a real
  backend+frontend addition (with tests), not just UI.
  - **Phase A — Admin catalog CRUD (DONE):** the catalog admin screen was read-only. New **`admin` catalog
    controller** (`api/src/catalog/admin-catalog.controller.ts`, `@Roles('admin','super_admin')`) with
    **create/update + soft-deactivate** for **subjects, levels, pricing bands**, and **edit** for **fee rules**
    and **currencies** (fee rules/currencies aren't created/deleted from the UI — only edited, as agreed).
    **Soft-delete, never hard-delete** (preserve referential integrity for existing teacher_subjects /
    contracts): `subjects.is_active`/`pricing_bands.effective_to` already exist; migration **`0006`** adds
    `curriculum_levels.is_active` (the only table lacking a deactivation flag). Pricing-band create validates
    `min_rate ≤ max_rate` + currency exists. Shared `catalog.ts` DTOs (create/update requests) replace the
    admin's hand-defined `Catalog*` types. Admin `SuaAdminApi` gains the mutations; `Catalog.tsx` gets
    per-tab create/edit `Dialog`s + row deactivate. e2e `catalog-admin.e2e-spec` (subject/level/band CRUD +
    fee-rule/currency edit + non-admin 403 → 5/5). Verified: full `typecheck`+`lint`+`build` green, api unit
    49, shared 21.
  - **Phase B — Payment status visibility + manual reconcile (DONE):** answers "payment says pending but
    was actually paid — can I check?". `PaymentsService.reconcile` re-verifies a charge against Paystack
    (`provider.verify`) and **settles idempotently** if it succeeded — the fix for a missed/late webhook. The
    webhook's settlement was extracted into a shared `settleSucceeded` (webhook + reconcile both call it; the
    `status==='success'` guard + ledger-reference idempotency prevent double-posts). New endpoints:
    payer **`GET /me/payments`** + **`POST /me/payments/:id/reconcile`** (restricted to the payer), ops
    **`GET /admin/payments?status=`** + **`POST /admin/payments/:id/reconcile`**. Shared `PaymentDto`
    (+`updatedAt`) + `ReconcilePaymentResponse{settled}`. **Parent UI:** booking detail gains a **Payments**
    section — status per charge + an "I've paid — re-check" button (reconcile). **Admin UI:** new **Payments**
    route/nav (list, status filter default `pending`, per-row **Re-verify**). e2e `payments-reconcile.e2e-spec`
    (webhook-missed → reconcile settles once + idempotent; payer-restricted 403; admin reconcile + list) 2/2.
    Verified: full `typecheck`+`lint`+admin `build` green.
  - **Phase C — Parent cancel a booking + non-refundable fee credit (DONE):** answers "after initiating a
    booking, how does a parent cancel?". **Policy (user decision):** the booking fee is **non-refundable** —
    on cancel it is **not** reversed to cash but **kept as platform revenue and credited to the parent** for
    their **next** booking. Migration **`0007`** adds `parent_profiles.booking_fee_credit_minor BIGINT NOT
    NULL DEFAULT 0` (+ entity + `ParentProfileDto.bookingFeeCreditMinor`, surfaced by `GET /parents/me`). New
    **`POST /bookings/:id/cancel`** (`BookingService.cancel`, `@Roles('parent')`): cancellable from
    `draft|payment_pending|paid|matching` (**not** once `contract_created`); sets booking→`cancelled` +
    pending contract→`cancelled` (`cancelledBy='parent'`); any **successful** booking-fee payment accrues its
    amount to the parent's credit (fee stays `platform_revenue`, **no ledger reversal**). `CancelBookingResponse
    {booking, creditedMinor}`. **Credit application** (`PaymentsService.trySettleFromCredit`, called from
    `initializeBookingFee`): **whole-fee model** — when `credit >= fee` the fee is settled **internally**
    (payment `channel='wallet'`, `status='success'`, no Paystack, **no new ledger post** — revenue was already
    booked when the credit's source booking paid), booking→`matching`, `PayBookingResponse.settled=true`;
    otherwise the full fee is charged via Paystack (a smaller balance is kept for a booking it can fully cover).
    Atomic + double-spend-safe (`manager.transaction` + `pessimistic_write` lock on the profile row).
    **Late-success safety:** `settleSucceeded` credits the parent if a gateway charge lands **after** the
    booking was cancelled (never strands a real payment); runs at most once per payment (caller's
    `status==='success'` guard). **No cash ever leaves via credit** — cancel restores exactly what was
    consumed/paid, so credit ∈ {0, fee, …} and never exceeds real money in. **Parent UI:** booking configurator
    shows credit ("Booking credit applied − GHS 80" / "Due now") + handles `settled` (skip checkout →
    `/booking/detail`); booking detail gains a **Cancel booking** section (confirm dialog spells out the
    non-refundable→credit policy) on cancellable bookings. mobile-core `SuaApi.cancelBooking`. e2e
    `booking-cancel.e2e-spec` (paid→cancel credits + contract cancelled + fee not reversed; credit fully covers
    next fee, no gateway; credit-covered cancel restores credit; can't cancel after `contract_created`;
    cross-parent 404) 4/4. Verified: `typecheck` green across all 7 packages; api unit 49, shared 21, e2e
    booking/booking-cancel/payments-reconcile/wallet/migrations/schema-drift green; lint clean.
  - **Phase D — Contract cancellation + admin session cancel (backend DONE; client DONE in D2/D3 below):** the last
    gap-fill — once a booking becomes a contract there was no way to end it. **No schema migration** (reuses
    `contract_amendments` free-TEXT type, the already-allowed `scheduled→cancelled` transition, and the existing
    `contracts.cancelled_*` fields). **Money policy (user-confirmed):** delivered sessions stay settled;
    undelivered escrow is refunded **minus a 1-session penalty** (= Σ `rate×hours` per subject line, commission
    applies) **only when the parent cancels after `trial_ends_on`** — a **within-trial** parent cancel (free
    trial) or a **teacher**-initiated cancel carries **no penalty**.
    - **`SettlementService.settleContractCancellation`** (wallet) mirrors `settleDispute`'s partial-refund
      ledger shape in one balanced, `contract:cancel:<id>`-idempotent txn under a `FOR UPDATE` contract lock:
      cancels the contract's future `scheduled`/`reminded` sessions, computes `refundBase = min(Σ future gross,
      Σ hold remaining)`, posts `escrow_holding −refundBase / teacher_wallet +net(penalty) / platform_revenue
      +commission(penalty) / refund_clearing +rest`, allocates release/refund across holds. **Delivered-but-
      unsettled sessions keep settling via the status-based sweeps** (they query session status, not contract
      status), so cancellation deliberately does **not** touch them.
    - **Request + counter-party approval** reuses the amendments lifecycle: new `contract_cancellation`
      amendment type (added to `AMENDMENT_TYPES` + `SUPPORTED_AMENDMENT_TYPES`; `changePayload.contractSubjectId`
      made optional + `reason?`). `AmendmentsService.propose/apply` branch on it; penalty keyed off the
      **proposer's role** + the **`trial_ends_on` date** (contracts stay `pending` in the happy path — only
      safeguarding sets `trial`/`active` — so the date, not `contract.status`, decides free-trial). Cancellable
      from `pending|trial|active` **and** `confirmedBy != null` (an unconfirmed scaffold is the Phase-C
      booking-cancel's job). `ContractsModule` now imports `WalletModule` (cycle-free: Wallet→Sessions→
      Comms/Parents, no path back).
    - **Admin force:** `POST /admin/contracts/:id/cancel` (`{ initiatedBy, reason? }`, new
      `AdminContractsController`) → `AmendmentsService.adminCancel` records an `applied` amendment row + runs the
      same settlement. **Admin session cancel:** `POST /admin/sessions/:id/cancel` (new `AdminSessionsController`
      → `SessionLifecycleService.adminCancel`) transitions a `scheduled`/`reminded` session to `cancelled`
      (rejects anything delivered/in-progress/settled with 400); no escrow move. New notification templates
      `contract_cancelled`/`session_cancelled` (+ render copy).
    - **Verified:** e2e `contract-cancel.e2e-spec` (5): parent-after-trial penalty split + delivered-stay-settled
      + reconciles-to-zero; within-trial free refund; teacher-cancel free refund; non-party 403 + admin force;
      admin session cancel ok + settled-session 400. `pnpm -r typecheck` + api build green; api unit 49, shared
      21; regression e2e (virtual-amendments/sessions/wallet/trust/migrations/schema-drift) green; lint clean.
    - **D2 (client) DONE:** the shared `AmendmentsPanel` (`@sua/mobile-core/contracts`) gains a **"Request to end
      this contract"** action (Paper `Dialog` + optional reason → `proposeAmendment` with
      `contract_cancellation`) and renders cancellation amendments via the existing approve/reject/withdraw card —
      so **both** parent (booking detail) and teacher (`/amendments/[contractId]`) get it for free. **Fixed a
      related gating gap:** the parent booking detail showed escrow funding + amendments only for `trial`/`active`
      contracts, but confirmed contracts sit at `pending` — now a `contract_created` booking counts as live
      (escrow + cancellation surface correctly). **Admin:** `SuaAdminApi.cancelContract`/`cancelSession` (+
      `api.test`), and a **Cancel contract** dialog on the admin `BookingDetail` (`initiatedBy` parent/teacher +
      reason → `POST /admin/contracts/:id/cancel`). Admin **session**-cancel has a client method but no UI yet
      (the admin has no sessions-list screen — deferred until one exists). Verified: `pnpm -r typecheck` + admin
      `test`(24)/`lint`/`build` + mobile-core `test`(11)/`lint` + teacher/parent `typecheck`/`lint` all green.
    - **D3 (admin Sessions screen) DONE:** the deferred admin session-cancel now has a home. New
      **`GET /admin/sessions`** (`AdminSessionsController.list` → `SessionLifecycleService.listForAdmin`, optional
      `?status=`/`?contractId=`, newest-scheduled first, max 200) + admin **Sessions** route/nav (`Sessions.tsx`):
      status-filtered table (scheduled time, status, mode, teacher/contract `IdTag`, amount) with a per-row
      **Cancel** dialog on `scheduled`/`reminded` rows (`SuaApi.listSessions`/`cancelSession`). e2e extends
      `contract-cancel` (admin list filter + parent 403). Verified: admin `test`(25)/`typecheck`/`lint`/`build` +
      api `typecheck` + `contract-cancel` e2e green.

- **Contract lifecycle advance (pending→trial→active→completed) — DONE.** *(superseded for new contracts: confirm
  starts them `active` with no trial or end date — see "Rolling monthly arrangements")* Fixed the latent gap where a confirmed
  contract stayed `pending` forever (only safeguarding ever set `trial`/`active`), which also meant Phase-7
  subject-level amendments (gated on `trial`/`active`) never opened in the happy path. Implements architecture
  **§5.2** with **no schema migration**. Decisions:
  - **`confirm` now enters `trial`:** `BookingMatchService.confirm` sets `contract.status='trial'` (was left
    `pending`) alongside `confirmedBy`/`start_date`/`trial_ends_on`/`end_date`. So a confirmed contract is
    `trial`, not `pending` — which auto-fixes the amendments gap (`AMENDABLE_CONTRACT_STATUSES=['trial','active']`
    now matches a live contract) and the parent booking-detail escrow/amendments gating.
  - **Time-driven sweep:** new **`ContractLifecycleService.advanceDue`** (contracts module) bulk-advances
    `pending → trial` (self-heals a **confirmed** contract still stuck at `pending` — an unconfirmed scaffold,
    `confirmed_by IS NULL`, is left alone), `trial → active` once `trial_ends_on < today`, and
    `active → completed` once `end_date < today` — idempotent, returns `{ toTrial, toActive, toCompleted }`.
    Driven by a repeatable daily BullMQ `advance-contracts` job + admin trigger
    `POST /admin/scheduler/advance-contracts` (same direct-service pattern as `settle`). `SchedulerModule`
    imports `ContractsModule` (which now exports the service; cycle-free). The `pending → trial` step is the
    safety net for contracts confirmed before `confirm()` set `trial` directly.
  - **Phase-D compatibility:** the free-trial/penalty rule already keys off the `trial_ends_on` **date** (not the
    status), so it's unaffected; `assertCancellable` still accepts `pending|trial|active` (a real confirmed
    contract is now `trial`). The D2 parent booking-detail `pending && contract_created` live-clause is now
    redundant but harmless.
  - **Verified:** new e2e `contract-lifecycle.e2e-spec` (trial→active past-trial, stays-trial within-trial,
    active→completed past-term, stays-active, unconfirmed skipped, idempotent re-run); `booking.e2e` updated
    (confirm → `trial`). `pnpm -r typecheck` + api build green; api unit 49, shared 21; regression e2e
    (booking/booking-cancel/contract-cancel/virtual-amendments/wallet/sessions/trust) green; lint clean.

- **Migration checksum — line-ending-insensitive (DONE):** the migrator hashed **raw file bytes**, so git
  `core.autocrlf=true` (Windows default) rewriting `\n`↔`\r\n` in the working copy made an unchanged migration
  look modified — `db:migrate` then refused with "checksum changed on disk … applied migrations are immutable",
  blocking newer migrations from applying (symptom: dev-DB 500s like `column parent_profiles.booking_fee_credit_minor
  does not exist` / `curriculum_levels.is_active` because 0006/0007 never ran). Fix (`api/src/database/migrator.ts`):
  `checksum()` now hashes **CRLF→LF-normalised** content, and the already-applied guard **self-heals** legacy rows —
  if a stored checksum equals the *raw* hash of the current file (unchanged content, only line endings differ) it is
  **re-baselined** to the normalised value instead of throwing (a genuine content edit still fails). Idempotent;
  fresh DBs (CI/e2e) hash normalised from the start. Unit test `migrator.spec.ts` (CRLF==LF, content-change differs,
  `stripOuterTransaction`). Applied to the dev DB: re-baselined 0002–0004, 0005 matched, 0006+0007 applied.

- **Parent booking captures a weekly schedule (DONE):** the parent booking configurator collected only a
  *count* of sessions/week (`sessionsPerWeek`) and hours/session — never **which** weekdays or **what** time — so
  `createBooking` stored **zero `contract_schedules`**, the session-generator (which materialises sessions from
  those weekday+time slots) produced 0 sessions, and escrow funding failed with *"No sessions scheduled for that
  month to fund"* (symptom: a confirmed `trial` contract that could never be funded). **Decision (user, Option A):**
  capture the timetable **in the booking** (before payment), not after. The configurator now has a **weekday
  multi-select** (Sun–Sat; count = `sessionsPerWeek`) + a **start-time picker** (hourly 7am–7pm chips) and sends
  `schedule: [{ weekday, startTime, durationMinutes: hours*60 }]` per line (one slot per chosen weekday, same time);
  `canPay` requires ≥1 weekday; the summary shows "When: Mon, Wed, Fri · 4pm". No API/DTO change — `CreateBookingDto`
  already validated `schedule`. A later teacher clash is handled by the existing `schedule_change` amendment (no
  teacher-availability calendar exists yet, so times are picked blind under any option). e2e `booking.e2e` adds
  book-with-schedule → `POST /admin/scheduler/generate` → sessions>0 → `escrow/fund` amountMinor>0. Verified:
  parent `typecheck`/`lint` + booking e2e (6) green.

- **Teacher availability + double-booking prevention (backend DONE; clients DONE in Part 2 below):** parents were
  picking session times blind (no teacher availability), and nothing stopped two families booking the same teacher at
  the same time. **Decisions (user):** (1) a **teacher availability calendar** constrains the parent's picker
  (chosen over a teacher propose/approve step — keeps the schedule-at-booking flow, no teacher-acceptance);
  (2) **prevent double-booking now**; (3) an approved teacher must **set availability to become bookable** —
  with none they stay hidden from discovery (a post-approval "complete your setup" step), which avoids
  stranding existing teachers. New migration **`0008`** (`teacher_availability`: recurring weekly windows
  `teacher_id, weekday 0–6, start_time, end_time`, unique per (teacher, weekday, start), `end>start`).
  - **Shared `availability.ts`** (single source of truth for the slot math, reused by the parent picker + API):
    `TeacherAvailabilityWindow`, `slotWithinWindows`, `slotsOverlap`, `validateAvailabilityWindows`
    (line-ending-insensitive `timeToMinutes` handles both 'HH:MM' and DB 'HH:MM:SS').
  - **Backend:** `TeacherAvailability` entity; `TeachersService.getAvailabilityWindows`/`setAvailabilityWindows`
    (replace-all, validated, in a txn) via **`GET|PUT /teachers/me/availability/windows`** (distinct from the
    existing `PUT /teachers/me/availability` accepting-bookings toggle). `availabilityWindows` added to
    `TeacherProfileDto` + `PublicTeacherDto`. **Discovery gate:** `enrichPublic` skips a teacher with 0 windows
    (so `listPublic`/`getPublic` hide them → 404), on top of the approved+accepting+active checks.
    **Booking validation:** `BookingService.assertSchedulable` (called in `createBooking`) requires the teacher
    to have windows, each line's `schedule` slots (≥1) to fit a window (`slotWithinWindows`), and no overlap
    with the teacher's existing live-contract slots or another slot in the same booking (`slotsOverlap`) — 400
    otherwise. `TeacherAvailability` wired into TeachersModule + BookingModule forFeature.
  - **Verified:** shared unit `availability.test` (6) + e2e `teacher-availability.e2e-spec` (no-availability →
    hidden+404+unbookable; invalid windows 400; set→discoverable; outside-window 400; valid book then
    double-book 400). Existing e2e updated to give test teachers windows + schedule (booking/booking-cancel/
    payments-reconcile/trust/teachers). `pnpm -r typecheck` + api unit 52 + shared 27 + lint green; full
    regression e2e green; migration 0008 applied to dev.
  - **Part 2 (clients) DONE:** mobile-core `SuaApi.get/setAvailabilityWindows` + `useAvailabilityWindows`.
    **Teacher app:** new **`/availability`** editor (weekday + from/to time chips → add/remove windows,
    replace-all save; client-validates via `validateAvailabilityWindows`) linked from **Profile**, plus a
    **post-approval prompt** (gold call-out + a "Weekly availability" row) shown when approved with 0 windows.
    **Parent app:** the booking configurator's pickers are **constrained to `teacher.availabilityWindows`** —
    hours is chosen first, then only the tutor's valid **start times** (that fit the session length on some day)
    and only the **weekdays** open at the chosen time are shown; the chosen time/days auto-correct when they fall
    out of range, and a note appears if the tutor has no window fitting the length. Verified: `pnpm -r typecheck`
    + mobile-core `test`(11)/`lint` + teacher/parent `typecheck`/`lint` green.

- **Real-time data freshness — Phase 1 (client-only; DONE):** fixed the reported "check-in status takes too long to
  update" and "logged sessions stay in 'up next' until reload" bugs. **Mobile-only, no backend change**, works in Expo
  Go (decision 2026-07: a few-seconds latency is acceptable for the pilot, so Phase 2 WebSocket / Phase 3 FCM-data are
  deferred, not built). Root causes were client-side, not a missing transport:
  - **Prefix-match invalidation bug (the primary defect behind BOTH complaints):** both `session/[id].tsx` screens'
    `refresh()` invalidated `qk.session(id)` = `['sessions', id]`, which does NOT prefix-match the list key
    `qk.sessions` = `['sessions']` — so the Sessions/"up next" list was never refetched after close/log. Fixed by
    invalidating `qk.sessions` (the shorter key prefix-matches the detail too, so one call covers both).
  - **Dead auto-advance poll:** the only liveness was a screen-local `setInterval(refresh,4000)` gated on a local
    nonce; worse, the 1s countdown `setNow` re-render + `refresh` in the effect deps tore down and reset the 4s
    interval every second so it often never fired. Replaced with a **`refetchInterval` on `useSession`** that polls
    (4s) only while status ∈ `{scheduled,reminded,teacher_arrived,open,closed}` — covers every check-in state
    (incl. virtual first-joiner and "teacher arrived"), auto-stops at terminal states, and is paused in the
    background (TanStack `refetchIntervalInBackground` default false) → data/battery-frugal.
  - **RN focus/online bridges (were entirely absent):** `mobile-core/src/query/rn-bridges.ts` wires
    `focusManager`←`AppState` and `onlineManager`←NetInfo (installed once from `SuaProvider`; no-ops on web to keep
    TanStack's browser defaults), and `runtime.ts` flips `refetchOnWindowFocus`/`refetchOnReconnect` to `true`. So
    the whole app now re-syncs on app foreground and on regained connectivity (was: never). New dep
    **`@react-native-community/netinfo@12.0.1`** — Expo Go SDK 57's bundled version, pinned in root `pnpm.overrides`
    per the [native-module rule].
  - **Broadened narrow invalidations** (same class as the primary bug): review submit → `+qk.teacher`/`+qk.reviews`;
    AmendmentsPanel apply → `+qk.sessions`; dispute raise → `+qk.wallet`; chat send → `+qk.conversations`; booking
    reconcile/cancel → `+qk.sessions`; plus an 8s `refetchInterval` on `useMessages` so a chat thread shows the other
    party's replies while open.
  - **Verified:** `pnpm -r typecheck` + mobile-core `test`(11)/`lint` + teacher/parent `typecheck`/`lint` green;
    Parent web bundle boots clean (login renders, zero console errors) with the new provider/bridge wiring. Full
    two-device check-in real-time behavior needs on-device Expo Go against the live API (manual).

- **Instant settlement for testing (fee-rule windows accept 0; DONE):** relaxed `@Min(1)` → `@Min(0)` on
  `escrowAutoreleaseHours` + `disputeWindowHours` in **both** `CreateFeeRuleDto` and `UpdateFeeRuleDto`
  (`api/src/catalog/dto/catalog-admin.dto.ts`) so an admin can set either settlement window to **0**. With both at 0,
  a single `settle` sweep runs `verifyDueSessions` → `settleDueSessions` in one pass (`logged→verified→settled`
  immediately) — the fastest way to exercise the money flow without waiting the default 48h+72h. The
  `PUT /admin/catalog/fee-rules/:id` endpoint + `catalog.service.updateFeeRule` already applied both fields, and the
  admin **Catalog → Fee rules → Edit** dialog already had both inputs — this batch only removed the min-1 floor and
  added an admin-UI hint that **0 = no dispute buffer** (parent can't contest before the teacher is paid; intended for
  testing, a product decision for prod). The SQL columns are plain `INT NOT NULL` (no CHECK), so 0 is valid.
  **Reminder:** the settle sweep runs *in-process* (hourly BullMQ job / `POST /admin/scheduler/settle`), so the API
  must be running for any settlement to occur. Verified: api `typecheck`/`lint`, admin `typecheck`/`lint`, and
  `catalog-admin.e2e-spec` (extended to assert `disputeWindowHours:0`/`escrowAutoreleaseHours:0` → 200) all green.

- **Commission entered as % in the admin match dialog (bug fix; DONE):** the admin **Booking match → Confirm**
  dialog asked for commission in **basis points** (`Commission (bps)`), while every other commission field (the
  Catalog fee-rule editor) uses **percent** — so an operator who typed `15` (meaning 15%) silently created a
  contract at **15 bps = 0.15%**, under-charging platform commission 100×. Fix: the match dialog now takes
  **`Commission (%)`** and converts to bps on submit, keeping the NaN-guard that stops a malformed entry from
  becoming `null`→fee-rule-default. Shared `%`↔bps helpers **`pctToBps`/`bpsToPct`** were added to
  `admin/src/lib/format.ts` (unit-tested, `format.test.ts`), used by `BookingDetail.tsx`, and the Catalog dialog's
  local `toBps`/`toPct` now alias them (single source of truth). Verified: admin `typecheck`/`lint`/`test`(29)/`build`
  green. **Dev-data correction (one-off, not committed):** an existing `trial` contract had `commission_bps=15`; its
  8 already-settled sessions were corrected to 1500 bps via a temp Nest-context script that posted one balanced
  `teacher_wallet −Δ / platform_revenue +Δ` ledger txn per session (idempotent `commission:correct:<sessionId>`,
  through `LedgerService` so double-entry holds), fixed each session's `commission_minor`/`net_to_teacher_minor`, and
  set the contract to 1500 bps for future settlements — teacher wallet GHS 1,437.84 → 1,224.00, platform revenue
  +GHS 213.84, ledger still reconciles to zero (drift 0 on every account). Script removed after running.

- **UX pass — Quick Wins + P1 consistency (both apps; DONE, client + one additive backend field-set):** a full UX
  audit (6 dimensions) drove a prioritized roadmap; this batch shipped the Quick Wins + P1 (consistency). Decisions:
  shared 5-tab template direction (Home · Sessions · Wallet · Inbox · Profile), **Find demoted to a Home hero** (no
  longer a parent tab), and **enrich SessionDto** so cards are readable on both apps.
  - **Backend (additive, safe):** `SessionDto` gains optional `subjectName` / `wardName` (ward's FIRST name only —
    privacy-minimal for the assigned teacher) / `teacherName`. `SessionLifecycleService.enrich()` batches the lookups
    (contract_subject→subject name, ward→first name, teacher→full name — one query each, no N+1) and threads through
    `getMine`/`listForAdmin`/`getById`/`buildDto` via a new `toDto`; `toSessionDto` takes an optional names arg.
    `Subject`/`Ward`/`User` added to `SessionsModule` forFeature. e2e: `sessions.e2e` asserts `GET /sessions/me`
    returns `subjectName`/`wardName:'Ward'`/`teacherName:'Tutor'`. The admin session list gets readable rows for free.
  - **mobile-core primitives:** `Screen` is now **safe-area-aware** — with no `header` it pads the body by
    `insets.top` (fixes headerless titles colliding with the notch) and always clears `insets.bottom`; the ~10
    hardcoded `paddingTop:24/48` were removed. New **`ScreenTitle`** (H1 + optional subtitle/right) standardizes plain
    screens. New shared **`SessionCard`** (weekday/date DayTile + subject title + mode glyph + time·duration·child,
    trailing status chip or an `action` button; `showTutor` for the parent) replaces 4 copy-pasted renderings.
    **`StatusBadge`** now shows a per-status glyph; **`modeMeta`** exposes the in-person/virtual icon+label.
  - **Parent app:** tab bar 6→**5** (Find hidden via `href:null`, now a Home hero card); Home drops the "Why families
    trust Sua" marketing block (reserved for the P2 first-run carousel) and uses `SessionCard`; Find/Sessions/Profile
    moved to `ScreenTitle` + dropped `paddingTop`; **login no longer blocks returning users on the consent boxes**
    (backend enforces consent only for new accounts); Disputes de-duped (kept in Wallet, removed from Profile).
  - **Teacher app:** Home + Sessions use the shared `SessionCard` (the green "live" hero now shows subject + weekday/
    date + mode + child); Sessions/Profile on the standard frame; chat composer + message list now inset-safe on both
    apps.
  - **Deferred to the confirmed next phases (NOT in this batch):** P2 = Login/Register split + first-run carousel
    (this also fixes the teacher login still hardcoding `acceptTerms/acceptPrivacy:true` — a known Act-843 gap); P3 =
    the shared 5-tab `RoleTabs` + a unified **Inbox** (Messages+Alerts) + state-driven Home; P4 = conversation-name
    enrichment + full iconography legend + notification deep-links; plus big bets (booking wizard, teacher earnings
    pipeline).
  - **Verified:** `pnpm -r typecheck` (all 7 pkgs) + mobile `lint` (3) + mobile-core `test`(11) + api `sessions.e2e`
    (enrichment assertion) green; parent web bundle boots clean (login renders, zero console errors). Authenticated
    screens (5-tab bar, re-composed home, SessionCard, alignment) need an on-device Expo Go pass (manual).

- **UX pass — P2: auth split + first-run carousel (both apps; DONE, client-only):** replaces the single fused
  login screen with a proper first-run → login/register flow, and closes the **teacher hardcoded-consent Act-843
  gap**. No backend change (the API already distinguishes new vs returning + returns `created`). Decisions:
  - **mobile-core:** `AuthSession` gains `created` (mapped from the verify response); `AuthState.login` now returns
    `{ created }`; new `welcomeSeen` flag + `markWelcomeSeen()` in the auth store, backed by new
    `TokenStorage.getFlag/setFlag` (secure-store/localStorage on web; a Set in `memoryTokenStorage`). New shared
    **`Carousel`** primitive (paged slides + progress dots, `CarouselSlide` type).
  - **First-run gate:** `app/index.tsx` (both apps) routes an unauthenticated user to **`(auth)/welcome`** when
    `welcomeSeen` is false, else `(auth)/login`. `welcome.tsx` shows a 3-slide value carousel (the old "Why families
    trust Sua" content for parent; "Teach · Verified · Get paid" for teacher) + Create-account / Log-in CTAs, and
    marks the flag on either choice.
  - **Login simplified:** phone → code only (no name, no consent). A phone with no account 400s
    ("Registration requires a role"); the screen catches it and offers **Create an account** (routes to register
    with the phone prefilled).
  - **Register (new):** phone → code → name + **real Act-843 Terms/Privacy CheckCards** → `login(phone, code,
    {role, fullName, acceptTerms, acceptPrivacy})` with the ACTUAL box values (teacher no longer hardcodes `true`).
    Role fixed per app; a new teacher (`created`) routes to `(onboarding)`, parent to `(tabs)`. When reached from the
    login fallback it re-requests a fresh OTP (the prior code was spent verifying — the backend consumes the OTP
    before the new-user check, and it must NOT be reordered: that would enable account enumeration).
  - **Verified:** `pnpm -r typecheck` + mobile `lint` (3) + mobile-core `test`(11) green; parent web bundle:
    first-run shows the welcome carousel (3 slides + CTAs), and welcome→login→register navigate with zero console
    errors. OTP-gated steps (code/consent/create) need a live API + real SMS (manual/on-device).
  - **Still open (later phases):** P3 (shared 5-tab `RoleTabs` + unified Inbox + state-driven Home); P4
    (conversation-name enrichment, icon legend, notification deep-links); big bets (booking wizard, earnings pipeline).

- **UX pass — P3 core: 5-tab convergence + unified Inbox + Reviews demotion (both apps; DONE, client-only):**
  both apps now share the tab set **Home · Sessions · Wallet · Inbox · Profile** and route messages + alerts
  through one Inbox. Decisions:
  - **Shared `InboxView`** (`mobile-core/src/inbox/index.tsx`): a Segmented **Messages | Alerts** view over
    `useConversations` + `useNotifications`, with the notification-template→title/icon map centralised (was
    duplicated per app) and marking-read handled internally. Navigation is delegated via `onOpenConversation`/
    `onOpenNotification` callbacks so mobile-core stays router-free.
  - **Inbox tab** added to both apps (`(tabs)/inbox.tsx`). **Parent:** removed the Chat tab (deleted
    `(tabs)/chat.tsx` + the standalone `notifications.tsx`); tab bar is now 5. **Teacher:** removed the Reviews
    tab — **Reviews relocated to a stack route** (`app/reviews.tsx`, back-header) reached from a new Profile row;
    deleted `messages.tsx` + `notifications.tsx`. The `chat/[contractId]` thread route is unchanged (Inbox rows
    deep-link to it).
  - **Links repointed:** parent Home + Profile "Notifications" → **Inbox**; teacher Home messages/alert cards →
    **Inbox**; teacher Profile gains a **Reviews** row. Conversation rows still show a generic counterpart label
    ("Tutor"/"Parent") pending the P4 conversation-name enrichment.
  - **Verified:** `pnpm -r typecheck` + mobile `lint` (3) + `mobile-core` test (11) green; parent web bundle
    boots clean (1354 modules, zero console errors) after the restructure.
  - **P3 polish (DONE):** parent Home is now a **state-driven dashboard** — one primary block (no children →
    "Add your first child"; else next session → SessionCard; else → "Find a verified tutor") + a 2×2 quick-actions
    grid (Find · Children · Progress · Inbox-with-unread-badge), replacing the old stacked link list. Teacher Home
    **reordered** to put the daily job first: verification nudge → action alert (amendment/dispute) → today's
    sessions → earnings → management (subjects, inbox). Verified: `pnpm -r typecheck` + mobile `lint` (3) green;
    parent web bundle compiles clean (zero errors).
  - **Still open:** the optional shared `RoleTabs` scaffold (both `_layout`s are converged but still per-app); P4
    (conversation-name enrichment, icon legend, notification deep-links); big bets (booking wizard, earnings
    pipeline). Authenticated screens (tab bar, Inbox, Home dashboards, session cards) need an on-device Expo Go pass.

- **UX pass — P4: conversation names + icon legend + notification deep-links (DONE):** the last of the audit's
  phased items. Decisions:
  - **Conversation-name enrichment (backend, additive):** `ConversationListItem` gains optional `counterpartName`;
    `MessagingService.listConversations` batch-resolves the OTHER party's `users.full_name` (parent sees the tutor,
    tutor sees the parent) via one `In()` lookup (no N+1). `User` was already in `CommsModule` forFeature. The shared
    `InboxView` now renders `counterpartName || counterpartLabel`, so chat rows read as names instead of the generic
    "Tutor"/"Parent". e2e: `comms.e2e` asserts `GET /me/conversations` returns `counterpartName` ('Tutor' for the
    parent, 'Parent' for the tutor).
  - **Notification deep-links:** both `(tabs)/inbox.tsx` screens now route `onOpenNotification` by template using the
    notification `payload` (session templates carry `{sessionId}` → `/session/[id]`; `message_received` `{contractId}`
    → `/chat/[contractId]`; `dispute_*` → `/disputes`; parent `progress_summary_ready` → `/progress`; teacher
    `review_received` → `/reviews`, `amendment_proposed`/`contract_cancelled` `{contractId}` → `/amendments/[id]`).
    `amendment_responded` (no contractId in payload) and the parent-side amendment case stay in the inbox.
  - **Icon legend:** a documented icon vocabulary added to the `mobile-core/src/ui/index.tsx` header (verification,
    escrow/money, subject, rating, mode, sessions, inbox, dispute, amendment, progress, profile) so new UI stays
    consistent; points to `STATUS_ICON` (session status) and the `InboxView` template map.
  - **Verified:** `pnpm -r typecheck` + mobile `lint` (3) + `comms.e2e` (counterpartName, 14) + `auth.e2e` (8) green;
    parent web bundle boots clean (zero console errors). All authenticated screens still need an on-device Expo Go pass.
  - **Remaining:** big bets only (booking wizard with review-step/resilient checkout; teacher earnings pipeline) +
    the optional shared `RoleTabs` scaffold. The full UX roadmap (P1–P4) is otherwise complete.

- **UX Big Bet 1 — booking wizard (guided steps · review-before-money · resumable checkout): DONE.**
  Client-only (parent app + a light touch to two other parent screens); **no API/DTO/schema change**.
  Decisions:
  - **Single-screen step machine** (not nested routes): a `step` index on the existing
    `mobile/apps/parent/app/booking/[teacherId].tsx` with `ProgressSteps` as the indicator and per-step
    Back/Next — all wizard state (ward/subject/mode/schedule/computed fee) is shared, so nested routes
    would just thread state through params for no gain. Steps: **Child → Subject & mode → Schedule
    (reuses the existing availability-constrained start-time/weekday pickers verbatim) → Review**. The
    Review step restates everything read-only (child, subject, mode, weekly schedule, per-session rate,
    first-month escrow, booking fee, credit applied, **due now**); its **"Confirm & pay" is the first
    money action**. `Next` is disabled until the step validates (ward set / subject+rate / ≥1 weekday +
    a time that fits `availabilityWindows`). The fee/escrow/credit math is unchanged (same shared
    `applyBps`/`clampMinor`/`estimateLineMinor` + active-fee-rule selection as the backend
    `createBooking`), just moved into the Review step.
  - **No `booking.service` change to re-pay a `payment_pending` booking:** `BookingService.pay()` already
    accepts `['draft','payment_pending']` and `initializeBookingFee` mints a **fresh Paystack init** (new
    payment row + reference) each call — so `payBooking(existingId)` is the "new payment link" path for
    free. Confirmed + locked by a new e2e case (`booking.e2e-spec`: pay → re-pay returns a different
    reference/200 → settle the SECOND reference via signed webhook → booking `matching`, exactly one
    successful `booking_fee` payment; the first, abandoned, reference stays `pending`).
  - **Resumable / duplicate-safe checkout:** after opening Paystack the screen holds
    `{bookingId, paymentId, authorizationUrl}` and shows a **Finish-payment** view — **"I've paid —
    re-check"** (`reconcilePayment`, the reliable no-new-row path, preferred) + **"Re-open payment
    page"**. On wizard entry, an existing `draft`/`payment_pending` booking **for the same tutor**
    surfaces a **Resume vs Start-new** banner (prevents silently stacking duplicates). The one error the
    client can't pre-check — a double-booking clash with the tutor's OTHER contracts — is caught at
    confirm and bounces back to the Schedule step (`assertSchedulable` throws before the booking row is
    persisted, so no orphan draft). Resumable bookings are also surfaced on parent **Home** (a "Finish
    your booking setup" card) + the **Wallet** bookings list (accent row + "tap to complete payment"),
    and **booking detail** now hoists a prominent **Finish-payment** card (reconcile + a `payBooking`
    re-init "Get a new payment link") to the top when `status==='payment_pending'`.
  - **Out of scope (unchanged):** deep-link return from Paystack (reconcile is the reliable fallback);
    the benign stale-`pending`-payment-row accumulation on repeated re-init (only one reference ever
    completes; ledger post is idempotent per `booking:fee:<paymentId>`) — mitigated by preferring
    reconcile-first.
  - **Verified:** `pnpm -r typecheck` (7) + mobile `lint` (3) + `booking.e2e` (7, incl. the new re-pay
    case) green; parent web bundle boots clean (welcome renders, zero console errors). The authenticated
    wizard walkthrough (step gating on-screen, Paystack) needs a live API / on-device Expo Go.
  - **Next:** Big Bet 2 — teacher earnings pipeline (`GET /wallet/me/earnings` backend endpoint approach).

- **UX Big Bet 2 — teacher earnings pipeline (`GET /wallet/me/earnings`): DONE.** The teacher wallet showed
  only the settled/withdrawable balance; this adds the **pipeline** — what's coming in — so the core gig
  motivator (seeing what you're about to earn) is visible. **Read-only additive endpoint + new shared DTO +
  client hook + teacher UI; no migration, no ledger writes.** Decisions:
  - **Backend endpoint (not client-derived):** net earnings need each contract's `commissionBps`, which the
    client never has, so a client-only derivation would be inaccurate. New **`EarningsService`**
    (`api/src/wallet/earnings.service.ts`, added to `WalletModule` providers — the module already registers
    `Session`/`Contract`/`EscrowHold` + `LedgerService`, so no new wiring) → `GET /wallet/me/earnings` on the
    existing `@Roles('teacher')` `WalletController`. New shared **`TeacherEarningsDto`** (`packages/shared/src/wallet.ts`).
  - **Buckets (all net, integer pesewas):** `availableMinor` = `LedgerService.balanceOf('teacher_wallet', …)`
    (settled, withdrawable); `inFlightMinor` = net of delivered-but-unsettled sessions (`closed`/`logged`/
    `verified`); `upcomingMinor` = net of `scheduled`/`reminded`/`teacher_arrived`/`open`; `thisMonthProjectedMinor`
    = net of every earning session this calendar month (incl. already-settled, via their `netToTeacherMinor`);
    `escrowSecuredMinor` = net share of funded-but-unreleased `escrow_holds`, **capped at the pipeline it backs**
    (parent over-funding can't inflate it). Net of an un-settled session = `splitCommission(amountMinor,
    commissionBps).netMinor` (the same fn the settlement engine uses); a settled session carries its actual
    `netToTeacherMinor`. `no_access` + terminal non-earning statuses (`cancelled`/`expired`/`teacher_no_show`/
    `disputed`) are excluded. **Two bounded session queries + batched contract/hold lookups (no N+1).**
  - **Client + UI:** `SuaApi.getEarnings` + `useEarnings` + `qk.earnings = ['wallet','earnings']` (under the
    `['wallet']` prefix so a payout/settle `qk.wallet` invalidation refreshes it too). Teacher **Wallet** keeps
    the green "Available to withdraw" hero (unchanged, still the withdrawable ledger balance) and adds a
    **"Coming in"** card — In progress (`inFlightMinor`) · Upcoming (`upcomingMinor`) · a strong **This month**
    (`thisMonthProjectedMinor`) + an "≈ X already secured in escrow" note (empty-state when the pipeline is 0);
    teacher **Home** adds a compact "+ X coming in" teaser under the balance. Clear **"Available now" vs "Coming
    in"** labelling so settled money is never conflated with the projection (the buckets are distinct views,
    never summed in the UI).
  - **Verified:** new e2e `earnings.e2e-spec` (seed A `logged`→settled / B `scheduled` / C `closed`, fund the
    month's escrow, settle only A → asserts availableMinor 8500 · inFlight 8500 · upcoming 8500 · thisMonth
    25500 · escrowSecured 17000, + 401/403 guards) — 2/2; `wallet.e2e` regression 7/7 (ledger still reconciles
    to zero — the endpoint is read-only). `pnpm -r typecheck` (7) + mobile `lint` (3) + mobile-core unit (11)
    green; teacher web bundle compiles + boots clean (zero console errors). Authenticated Wallet/Home
    walkthrough needs a live API / on-device Expo Go.

- **Escrow funding after a match — "No sessions scheduled for that month to fund" (bug fix; DONE):** a parent
  couldn't fund escrow right after admin matched their booking — funding computed the amount from
  already-materialised `sessions`, but those are only created when the rolling `generate` scheduler sweep runs
  (hourly / `POST /admin/scheduler/generate`), which may not have fired yet after the match (or the in-process
  scheduler wasn't running). Fix: `PaymentsService.initializeEscrowFunding` now **generates the target month's
  sessions on demand** (`SessionSchedulingService.generate(contractId, bounds.start, bounds.end)` — idempotent, and
  a no-op for an unconfirmed contract) BEFORE `computeMonthAmount`, so a freshly-confirmed contract with a weekly
  schedule is immediately fundable. `PaymentsModule` now imports `SessionsModule` (which already exports
  `SessionSchedulingService`; no cycle — Sessions doesn't import Payments). Error copy clarified to point at a
  missing weekly schedule. Client unchanged (`fundEscrow` still defaults to the current month, which now has
  sessions). e2e `booking.e2e` adds "funds escrow right after a match with NO prior generate sweep" (0 sessions →
  fund → amountMinor>0 + sessions now exist). Verified: api `typecheck`/`lint`, `booking.e2e` (8) +
  `payments-reconcile.e2e` (2) green.

- **Teacher onboarding — subjects & rates fixes (DONE):** three reported bugs in the onboarding **Subjects &
  rates** step (`mobile/apps/teacher/app/(onboarding)/index.tsx`). Decisions:
  - **Rate-band error in Cedis, not pesewas jargon (the core bug):** `validateRate` reported the band in **minor
    units** ("between 4000 and 5000 GHS minor units") while the field takes **Cedis** and the client sends
    `×100` pesewas — so a teacher read "4000–5000", typed it as Cedis, the client sent 400,000–500,000, and the
    same error looped. Both `TeachersService.validateRate` (`teachers.service.ts`) and
    `AmendmentsService.validateRate` (`amendments.service.ts`) now format the range with the shared
    **`formatMinor`** → "Rate must be between GH₵70.00 and GH₵120.00 **per hour** for this level" (no "minor
    units"). Copy-only — `hourlyRateMinor` stays pesewas end-to-end.
  - **Client shows the band + pre-validates:** new **`GET /catalog/pricing-bands`** client (`SuaApi.listPricingBands`
    + `CatalogPricingBand`) + shared pure helper **`activePricingBand(bands, levelId, currency, today?)`**
    (in `@sua/shared` `catalog.ts`, unit-tested — mirrors the server filter: level+currency, not-expired, newest
    `effectiveFrom`). The subjects step fetches bands, shows the selected subject's allowed range in Cedis under
    the rate field (red when out of range), and disables **Add subject** until the typed rate is in-band. Backend
    stays the final gate.
  - **Duplicate mode removed:** the per-subject "Delivery" picker is gone — each added subject **inherits the
    profile `capability`** as its `mode` (`addSubject({ mode: capability })`), shown as "Offered as: …". Coherent
    (`teacher_subjects` is one row per subject; a `both` mode is permissive in booking). No booking/discovery
    regression.
  - **Up to 3 subjects, clearly:** add-one-at-a-time (each needs its own in-band rate) with a **cap of 3**
    (UI-enforced — DB/API unchanged): counter "N of 3", already-added subjects drop out of the chips, and the add
    form is replaced by a "maximum of 3" note at the cap. Fixed the contradictory profile-step InfoCard ("Subjects
    come after verification" → "Subjects & rates come next").
  - **Verified:** `pnpm -r typecheck` (7) + mobile `lint` (3) + shared unit (32, incl. `activePricingBand`) +
    mobile-core unit (11) + `teachers.e2e` (6, extended: Cedis message + in-band success) + `virtual-amendments.e2e`
    (10) green; teacher web bundle compiles + boots clean (zero console errors). Authenticated onboarding
    walkthrough needs a live API / on-device Expo Go.

- **Teacher onboarding — document uploads + subject removal (DONE):** on-device KYC uploads all failed with
  *"Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported."* Fixes (mobile-only + one env
  doc note; no backend change):
  - **Upload streams the file (kills the Blob error):** `mobile-core/src/devices/uploader.ts` no longer does
    `fetch(uri).blob()` + PUT (React Native can't build a `Blob` from a local file's bytes on device — it threw
    **before** any network call, which is why all four options failed; the path only worked on Expo web). Now
    **native** streams the raw bytes with **`expo-file-system/legacy` `uploadAsync(url, uri, { httpMethod:'PUT',
    uploadType: BINARY_CONTENT, headers })`**; **web** keeps the `fetch`/blob PUT. The picked file's MIME type is
    threaded to both `createUpload(contentType)` and the PUT header (S3 signs `content-type`, so they must match).
  - **PDF or image for certificate/licence:** the picker is now **docType-aware** — `ghana_card_front`/`_back` use
    `expo-image-picker` (photo); `academic_certificate`/`ges_licence` use **`expo-document-picker`**
    (`type: ['image/*','application/pdf']`). Both new libs are **lazy-`import()`ed** inside the upload fn (mirrors
    the `expo-notifications` guard) so they never load on web / in the parent bundle at startup.
  - **New native deps** `expo-file-system` + `expo-document-picker` at **`~57.0.0`** (bundled in **Expo Go SDK
    57** — no custom dev build): added to both apps' `dependencies` + mobile-core `peerDependencies("*")`/
    `devDependencies`, same as `expo-image-picker`. `expo install --check` flags neither (the pre-existing
    expo/router/camera/linking + TS-6 drift is intentional, per the native-module pinning rule).
  - **Remove / replace a subject:** new `SuaApi.removeSubject(id)` → `DELETE /teachers/me/subjects/:id` (endpoint
    already existed) + a **bin action per row** in the onboarding "Your subjects" list; removing drops below the
    cap of 3 so the add form returns (enables replace). Direct remove (pre-submission + reversible).
  - **Dev on-device gotcha (doc-only, not a code fix):** the presigned PUT URL points at `STORAGE_ENDPOINT`
    (`http://127.0.0.1:9000` MinIO in dev), which a **phone** can't reach — set it to the machine's **LAN IP** for
    on-device testing. SigV4 signs the host so it can't be rewritten post-sign. Noted in `.env.example`. Uploads
    land in the private **`sua-kyc`** bucket at `uploads/<teacherId>/<uuid>` (R2/B2/S3 in prod).
  - **Verified:** `pnpm install` + `expo install --check` (new libs OK) + `pnpm -r typecheck` (7) + mobile `lint`
    (3) + mobile-core unit (11) green; teacher web bundle compiles + boots clean. The real upload (pick → stream →
    MinIO) is native behavior → verified **on-device in Expo Go** (manual; needs `STORAGE_ENDPOINT`=LAN IP + a
    live API).
  - **Follow-up (document-picker path — DONE):** on-device, the image-picker uploads (Ghana Card front/back)
    worked, but the **document-picker** ones (certificate/licence) failed with `ExponentFileSystem.uploadAsync …
    IOException: Location 'file:///…/cache/DocumentPicker/….jpg' isn't readable`. The **legacy** `expo-file-system`
    module in **Expo Go** can't read the app-level `cache/DocumentPicker/` dir (scoped storage), whereas the
    image-picker cache is fine. Fix: `putToSignedUrl` now routes **document-picker** files through the **new
    SDK-54 `File` API** (`new File(uri).upload(url, { httpMethod:'PUT', headers })`, `expo-file-system`'s rewritten
    native module reads arbitrary picked-file URIs), and keeps the **proven `expo-file-system/legacy` `uploadAsync`
    for image-picker** files (no regression on the working path). `PickedFile` carries a `viaDocumentPicker` flag
    from `pickFile`. No new dep (both APIs are in the already-added `expo-file-system`). Verified: `pnpm -r
    typecheck` (7) + mobile `lint` (3) green; teacher web bundle compiles + boots clean; the document upload is
    native → confirm on-device in Expo Go.

- **Teacher onboarding — referee cards, GES-licence state, child-safety reading (DONE):** three onboarding
  polish items (`mobile/apps/teacher/app/(onboarding)/index.tsx`); one small additive backend endpoint, no schema.
  - **GES-licence upload state:** the optional GES row never flipped to "Uploaded" (only a toast). The onboarding
    now tracks the profile's `documents`/`references` in state (seeded on load, refreshed after every mutation via
    a `refresh()` that refetches status **+ profile** and updates the `mySubjects`/`myReferences`/`myDocuments`
    lists — form fields untouched); the GES `UploadRow` status is `uploaded` when a `ges_licence` doc exists.
  - **Referees as removable cards (like subjects):** new **`DELETE /teachers/me/references/:id`**
    (`TeachersService.removeReference`, mirrors `removeSubject`; 404 if not yours) + `SuaApi.removeReference`.
    The step shows each referee as a `ListRow` card with a danger bin action, and **hides the add form once the
    `MIN_TEACHER_REFERENCES` (2) are provided** (removing one brings it back — the DB still allows more; UI cap
    matches the request, like subjects at 3). e2e `teachers.e2e` adds add-2 → remove-1 → 404-on-refetch.
  - **Child-safety reading:** a `CHILD_SAFETY_SECTIONS` constant *(superseded: the text is now the published
    `docs/legal/child-safety-policy.md` — see "A child-safety policy bump no longer locks out every tutor")* (7 headed
    paragraphs — commitment, one-to-one contact, communication/boundaries, physical contact, recognising/reporting,
    online/data, consequences; Act-843 aligned) rendered in a **bounded `ScrollView`** (`maxHeight 300`,
    `nestedScrollEnabled`) above the `CheckCard` + "I agree & sign" button, so the tutor scrolls the text while the
    button stays visible.
  - **Spelling:** verified there is **no American "license" noun** in the code — the noun is already "licence"
    (row + toast) and the only "licensed" is the correct badge adjective; no change made.
  - **Verified:** `pnpm -r typecheck` (7) + mobile `lint` (3) + `teachers.e2e` (7, incl. remove-referee) green;
    teacher web bundle compiles + boots clean. On-device (GES checkmark, referee cards/remove/hide-at-2, safety
    scroll) needs an Expo Go pass.

- **Dependabot triage + safe transitive overrides (DONE):** 33 open alerts = **26 unique advisories** (each
  double-counted: manifest + `pnpm-lock.yaml`). Triage found **none exploitable in Sua as built** — every one is
  dev/build tooling that never ships, or a transitive we never call. Notably: the **CRITICAL `vitest`** needs the
  `--ui` server (admin devDep, we run headless); **HIGH `dicer`** ("no patch") is only reachable via
  `busboy → s3rver`, a **devDependency** S3 mock; the 5 **`multer`** advisories are all multipart-parsing DoS and
  we never parse multipart (uploads are presigned **direct-to-S3**; no `FileInterceptor` anywhere); **`@nestjs/core`**
  (CVE-2026-35515) is an **SSE injection** in `SseStream._transform()` and we expose **no `@Sse()` endpoints**.
  - **Rule applied:** only override a transitive when the bump stays **within the parent's expected major**.
    Forcing a major on a pinned parent breaks more than it fixes, and these advisories are unreachable anyway.
    Use **scoped** override keys (`pkg@major`) when several majors coexist, so untouched majors stay put.
  - **Overridden (root `pnpm.overrides`) — clears 15 advisories:** `multer` 2.0.2→**2.2.0** (4 HIGH + 1 MED),
    `tmp` 0.0.33→**0.2.6** (HIGH + LOW), `qs` 6.14.2→**6.15.2** (MED), `webpack` 5.97.1→**5.104.1** (2 LOW),
    `picomatch@4` 4.0.1→**4.0.4** (HIGH + MED; 2.3.2 left alone — outside the range), `glob@10` 10.4.5→**10.5.0**
    (HIGH; 7.x/13.x left alone), `js-yaml@3` 3.14.2→**3.15.0** (MED; 4.x untouched), `ajv@8` 8.12.0→**8.20.0**
    (MED; 6.x untouched — not in range).
  - **Deliberately NOT overridden** (major jump under a pinned parent; all unreachable): `file-type` 20→21
    (ESM-only, under `@nestjs/common`), `fast-xml-parser` 4→5 (under the AWS SDK, parsing our own S3's XML),
    `uuid` 7/9→11 (under Expo; needs v3/v5/v6 with an explicit `buf`), `@opentelemetry/core` 1→2 (under
    `@sentry/node`; needs untrusted W3C `baggage`), `esbuild` 0.21→0.25 (under Vite 5 — clears with the Vite
    major). `dicer` has **no patch** (dev-only via `s3rver`). Remaining: the **dev-tooling majors**
    (`vitest` 2→3, `vite` 5→6) and **`@nestjs/core`** (fix only in **11.1.18** — needs a NestJS 10→11 major,
    a deliberate project; every future core CVE will land the same way).
  - **Verified:** `pnpm -r typecheck` (7) + `pnpm lint` + `pnpm test` (api 53, shared 32, admin 29, mobile-core 11)
    + `pnpm build` (Nest + admin Vite, 1741 modules) green; **full e2e via CI** (`build-test`) — the local Docker
    daemon was down at the time, and CI runs the suite with its own service containers.
  - **Follow-up — admin Vite 6 / Vitest 3 majors (DONE):** bumped the admin dev-tooling majors (`vite`
    `^5.4.0→^6.0.0` = **6.4.3**, `vitest` `^2.0.5→^3.0.0` = **3.2.7**, `@vitejs/plugin-react` `^4.3.1→^4.4.0` =
    **4.7.0**). Clears the **CRITICAL `vitest`** (UI-server RCE — GHSA-5xrq-8626-4rwp), the **HIGH `vite`**
    (`server.fs.deny` bypass — GHSA-fx2h-pf6j-xcff) + 2 MED vite, and — since Vite 6 pulls **esbuild
    0.21.5→0.25.12** (admin was its only consumer) — the MED **`esbuild`** dev-server advisory. Admin-only,
    contained; no source change (the `vite.config.ts` uses no deprecated options). Verified: admin
    `typecheck`/`lint`/`test` (29, Vitest 3)/`build` (Vite 6, 1737 modules) green; Vite 6 **dev server** boots +
    login renders with zero console errors. **Remaining after this: only `@nestjs/core`** (needs the NestJS
    10→11 upgrade) + `dicer` (no patch, dev-only via `s3rver`).
  - **Follow-up — NestJS 10.4 → 11 upgrade (DONE):** the last reachable-fix Dependabot item. Bumped the whole
    `@nestjs/*` family to **11** (`common`/`core`/`platform-express` → **11.1.28**, `jwt`/`passport`/`terminus`/
    `typeorm`/`bullmq` → 11.x, `cli`/`schematics`/`testing` → 11.x, `throttler` → **6.5.0**) + `@types/express`
    → **5** (Express itself is transitive → **5.2.1**). Clears **CVE-2026-35515** (`@nestjs/core` SSE injection,
    fixed in 11.1.18; resolved **11.1.28**) — which was unreachable anyway (no `@Sse()` endpoints). **Low-risk
    here:** no wildcard routes, no raw `@Res()`, only `helmet()` middleware, throttler already on the v6 config
    shape, no `@nestjs/config`/`HttpModule`/`CacheModule` — so Express 5 barely touches us. **Two code changes
    only:** (1) migrated the 3 custom Terminus health indicators (`health/{redis,storage,migrations}.health.ts`)
    from the deprecated `HealthIndicator`/`getStatus()`/`HealthCheckError` API to **`HealthIndicatorService`**
    (`.check(key).up()/.down()`); (2) `token.service.ts` — `@nestjs/jwt@11`/`jsonwebtoken@9` types `expiresIn`
    as `number | StringValue`, so pass the resolved **seconds** (`parseDurationToSeconds`, already used) instead
    of the duration string — identical behaviour. **Verified:** `pnpm -r typecheck` (7) + api `lint` + `nest
    build` (cli 11) + api unit (53) + **full e2e (118/20 suites, NestJS 11)** green; the real bootstrap boots
    clean under Express 5 (all routes mapped, `/health` 200, `/health/ready` runs the migrated indicators with
    the identical up/down/503 shape), no terminus/throttler deprecation warnings. **Dependabot now down to only
    `dicer`** (no patch, dev-only via the `s3rver` test mock) — effectively closed.

- **Parent/Teacher UX batch — inbox badge, level-first booking funnel, amendment deep-link (DONE):** five
  reported UX items, **entirely client-side** (no backend/schema/shared-DTO change). Decisions:
  - **Inbox tab badge (both apps):** the tab `_layout` now renders an inner **`AuthedTabs`** component (mounted
    only once a session exists, so the data hooks never fire pre-auth) that computes
    `unread = Σ conversation.unreadCount + unread notifications` and sets `tabBarBadge` +
    a red `tabBarBadgeStyle` on the Inbox tab. The teacher **Home Inbox card was removed** (now redundant).
  - **Messages were never marked read (latent bug, fixed here):** the backend route
    `POST /contracts/:id/messages/read` and `SuaApi.markMessagesRead` both existed but **no screen ever called
    them**, so `unreadCount` never decreased — which would have left the new badge permanently stuck. Both
    `chat/[contractId].tsx` screens now mark the thread read on open and invalidate `qk.conversations`.
  - **Parent amendment alert is now connected:** the teacher's `amendment_proposed` notification carries
    `contractId`, so the parent gets a **`/amendments/[contractId]`** screen (a `Screen` wrapping the shared
    role-agnostic `AmendmentsPanel`, mirroring the teacher's) and the inbox deep-links `amendment_proposed` /
    `contract_cancelled` to it. `amendment_responded` carries no contractId, so it stays in the inbox.
  - **Parent Wallet bookings grouped:** split into **Active bookings** vs **Past & cancelled** via
    `isLive(b)` = booking status not in `cancelled|expired` **and** contract status not in
    `suspended|cancelled|completed`.
  - **Level-first booking funnel (the flow reorder):** discovery already supported everything needed
    (`teachers.service.ts:552` filters on `levelId`; `WardDto` carries `levelId`/`levelCode`; `CatalogSubject`
    carries `levelId`), so this is pure client wiring. **Find** now asks for the **child first**, then mode,
    then shows **only that child's level's subjects** (`s.levelId === ward.levelId`) — no more all-subjects
    list — and requires child+subject before "Show tutors". **Results** adds `levelId` to the search and
    threads `wardId`/`subjectId`/`mode` through **teacher profile** → **booking wizard**, which seeds those
    from params and starts at **Schedule** (or Subject&mode when the mode wasn't specified, so it is never
    wrongly defaulted). **Direct entry with no params still starts at step 0** — backward-compatible.
    *Behaviour change:* browsing tutors now requires picking a child (the level drives the results).
  - **Deferred:** the pre-OTP phone-existence check on login — it conflicts with the deliberate
    anti-enumeration design in `auth.service.ts` (existence is only revealed after a valid OTP, so numbers
    can't be probed). Revisit as an explicit security trade-off.
  - **Verified:** `pnpm -r typecheck` (7) + mobile `lint` (3) + mobile-core unit (11) green; **both** parent
    and teacher web bundles compile + boot clean (zero console errors). The auth-gated walkthroughs (badge
    counts, Find→Results→wizard, amendment deep-link, wallet groups) need on-device Expo Go.

- **Parent booking funnel — multi-subject Find + de-duplicated booking wizard (DONE):** fixed two reported
  flow defects, **client-only** (parent app + one shared `Chip` prop; no backend/DTO/schema change — the
  backend already supports everything). Decisions (user-confirmed): subjects on Find are a **discovery
  filter** (not a 3-subject booking), and the booking wizard must **stop re-asking child/subject/mode** the
  parent already chose on Find.
  - **Find (`(tabs)/find.tsx`) — up to 3 subjects:** `subjectId: string | null` → `subjectIds: string[]`
    with a **cap of 3** (`MAX_SUBJECTS`), a "N of 3 chosen" counter, tap-to-swap at the cap, and a shared
    `Chip` gains an optional `disabled` prop (dim + block press) to grey out non-selected chips once the cap
    is hit. "Show tutors" requires child + ≥1 subject; passes `subjectIds` (csv) + `levelId` forward.
  - **Discovery is union-by-subject, client-side (no backend change):** the search endpoint filters by a
    *single* `subjectId` (would AND to one subject), so **Results** now searches by **`levelId`** only
    (+ capability/near/sort) and filters the enriched results to tutors teaching **ANY** chosen subject; each
    card shows the **matched** subjects. `wardId` + `subjectIds` (csv) + `mode` thread Results → teacher
    profile → booking.
  - **Booking wizard (`booking/[teacherId].tsx`) — Schedule → Review (no repeat):** the **Child and Subject
    steps are gone** on the normal path. Child + mode are **carried from Find** (shown in the header, not
    re-asked); the **subject is pre-filled** from the parent's Find choices this tutor teaches (auto if one
    matches, a compact "Subject: X · Change" selector — search matches first, then the tutor's other subjects
    — if several), with a "this tutor also teaches …" hint. Mode is only surfaced (a chip toggle) when the
    tutor supports **both** and Find didn't specify one (never wrongly defaulted). Steps are now dynamic:
    **`['schedule','review']`** when a child is carried, falling back to **`['child','schedule','review']`**
    for **direct entry** (no `wardId` param) — backward-compatible. All the prior machinery is preserved
    (availability-constrained pickers, fee/credit math, resume-unfinished banner, pending/finish-payment
    view, double-booking-clash → back to Schedule).
  - **Verified:** `pnpm --filter @sua/{parent,mobile-core,teacher} typecheck` + `lint` + mobile-core unit
    (11) green; parent web bundle compiles (1060 modules) + boots clean (welcome renders, zero console
    errors). The auth-gated Find→Results→booking walkthrough needs a live API / on-device Expo Go.

- **Per-session / per-level booking model — Slice 1 (schema + API + tests): DONE.** Business pivot (user, 2026-07,
  from a small user test): parents book a **session per LEVEL**, not a tutor per subject. A session covers **up to 3
  subjects** and is billed **once per session** as the tutor's **per-level hourly rate × session-hours** (not per
  subject). **Discovery matches on the child's LEVEL only** — the tutor need not teach the chosen subjects; subjects
  are the session's *content*, and the tutor's own subjects are displayed *strengths*. Decisions (user-confirmed):
  fee **per level**; price = **rate × hours, one charge**; **per-level pricing bands** (existing hourly `pricing_bands`
  reused as-is, no re-seed). This **supersedes the earlier per-subject booking flow** (the [Parent booking funnel]
  work above). Escrow, the double-entry ledger, and settlement are **untouched** (they already key off
  `sessions.amount_minor = rate × hours` per line). This slice is API-only; **the two apps (Slice 2) + admin (Slice 3)
  still render the old per-subject pricing UI and are next.**
  - **Schema (migration `0009`):** new **`teacher_levels`** (`teacher_id, level_id, hourly_rate_minor, currency`,
    unique per teacher+level) = the tutor's per-level session rate **and** "levels I teach" (drives discovery).
    **`contract_subjects` becomes the per-ward SESSION LINE**: gains `level_id`, `subject_id` relaxed to nullable
    (legacy single-subject anchor = first covered subject), the `UNIQUE(contract,ward,subject)` dropped;
    `hourly_rate_minor` now snapshots the **level** rate. New **`contract_subject_topics`** (`contract_subject_id,
    subject_id`) holds the 1–3 subjects a session covers. **`sessions` FK unchanged** (still → `contract_subjects`),
    `amount_minor` stays `rate × hours`. Backfill: existing lines get `level_id` from their subject + one topic each.
  - **Shared types:** `TeacherLevelDto`; `levels: TeacherLevelDto[]` on `TeacherProfileDto`/`PublicTeacherDto`;
    checklist `hasLevels`; `SetTeacherLevelsRequest`; `AddTeacherSubjectRequest.hourlyRateMinor` now **optional**
    (subject = strength). `BookingLineRequest` accepts **`subjectIds[]`** (1–3, `MAX_SESSION_SUBJECTS`) **and** a
    legacy `subjectId` (back-compat = one-subject session); `BookingLineDto` gains `levelId`/`levelCode`/
    `subjectIds`/`subjectNames` (keeps `subjectId`/`subjectName` = first, for old clients); `SessionDto.subjectNames`.
  - **Teacher API:** `GET|PUT /teachers/me/levels` (`TeachersService.get/setLevels`, replace-all, each rate
    band-validated per level). `addSubject` drops the rate requirement + band check (strength only). **Gate-2
    `canSubmit` now gates on ≥1 priced level** (`hasLevels`), not subjects. **Discovery** (`listPublic`/`getPublic`)
    matches `query.levelId` against **`teacher_levels`** (subjectId ignored) and `enrichPublic` **skips a tutor with 0
    priced levels** (on top of approved+active+accepting+windows). `TeacherLevel` entity + repo wired into Teachers/
    Booking modules.
  - **Booking API:** `createBooking` resolves the **level from the ward** (`wards.level_id`; child needs a class),
    validates every chosen subject ∈ that level and **≤3**, snapshots the tutor's **`teacher_levels[level]` rate**
    (400 if the tutor doesn't price that level), and writes **one `contract_subjects` line per ward + its topics**.
    `estimated_total = Σ rate×hours×sessions/wk×weeks`. Removed the "teacher offers subject" check; **one session
    line per ward** (dup ward → 400). `buildDetail` reads topics + level codes. **Session enrichment**
    (`SessionLifecycleService.enrich`) resolves a line → its covered subjects via `contract_subject_topics`
    (falls back to the legacy `subject_id` anchor), emitting `subjectNames[]`. `rate_change` amendment now validates
    against the line's **level** band.
  - **Verified:** new e2e **`per-session-booking.e2e-spec`** (5): discovery-by-level with no subjects + level-2
    exclusion; multi-subject booking priced 9000×2h×2/wk×13wk = 468 000 with **one** line + **3** topics; a generated
    session bills **18 000 = rate×hours, not ×3 subjects**; `subjectNames` length 3; escrow fundable; subject-not-in-
    level 400; tutor-doesn't-teach-level 400; >3-subjects 400. Existing e2e updated to seed a `TeacherLevel`
    (`test/utils/seed.ts` `seedTeacherLevel`) for HTTP-booking suites (booking/booking-cancel/payments-reconcile/
    teacher-availability/trust) + `teachers.e2e` sets levels (per-subject-rate test → per-**level**-rate test).
    Direct-insert contract suites (wallet/earnings/sessions/comms/contract-cancel/phase8/virtual-amendments) pass
    unchanged (enrichment falls back to the subject anchor; money engine untouched). **Full green:** `pnpm -r
    typecheck` (7) · api `lint`+unit(53)+**e2e 21 suites/123 tests** (incl. `schema-drift`+`migrations` validating
    0009) · api `build` · shared build+test(32) · mobile-core typecheck/test(11)/lint · parent/teacher/admin
    typecheck. **Migration 0009 not yet applied to the running dev DB** (the Sua docker stack wasn't up locally) —
    it applies on the next `db:migrate` (additive + backfill, safe on existing dev data).
  - **Next — Slice 2 (apps):** teacher onboarding "Subjects & rates" → **Levels & rates** (per-level session fee)
    + separate **Strengths**; parent **Find** shows all tutors for the level (subjects become session content, not a
    filter) + booking shows "session covers X, Y · rate×hours". **Slice 3 (admin):** match/detail reflect the session
    line + subjects + level rate. Until then the apps still send a single `subjectId` (back-compat) and read
    `subjects[].hourlyRateMinor` (now 0 for new subjects) — functional but showing stale per-subject pricing.

- **Per-session / per-level booking model — Slice 2 (teacher + parent apps): DONE.** The two apps now speak the
  per-session model end-to-end. **Client-only** (mobile-core + teacher + parent; no backend change — Slice 1 shipped
  the API). Decisions carried from Slice 1: pricing is **per level** (rate × session-hours, one charge), discovery is
  **by level**, subjects are session **content** (≤3) + tutor **strengths**.
  - **mobile-core:** `SuaApi.getMyLevels`/`setMyLevels` (`GET|PUT /teachers/me/levels`); `usePricingBands` hook +
    `qk.pricingBands`. The shared **`SessionCard`** and parent **booking detail** now render **all** of a session's
    subjects (`subjectNames.join(', ')`, falling back to `subjectName`).
  - **Onboarding step renamed `subjects` → `levels`** (`ONBOARDING_STEPS`, `firstIncompleteStep` now gates on
    `hasLevels`, `stepTitle` = "Levels & rates"; `steps.test` updated). The teacher **onboarding** "Levels & rates"
    step: a **per-level rate** editor (level chip + Cedis rate, band-validated via `activePricingBand`, replace-all
    `setMyLevels`) — the submit gate — **plus** an optional **Strengths** section (subjects with **no rate**, via
    `addSubject({ mode })`). Teacher **Profile** gains a "Levels & rates" row (shows `levelCode rate/hr · …`) → new
    post-approval **`/levels`** editor (mirrors `/availability`: `useProfile`/`useLevels`/`usePricingBands`,
    add/remove per-level rate, replace-all save).
  - **Parent:** **Find** copy reframed (subjects = the session's content, ≤3, "one session, one fee"; still carries
    `subjectIds`+`levelId`). **Results** searches **by level only** (dropped the client-side subject union filter —
    all level tutors show) and prices each card from **`t.levels`** for the searched level (not `t.subjects`), showing
    the tutor's strengths; threads `wardId`+`subjectIds`+`levelId`+`mode` forward. **Teacher profile** prices from
    `t.levels`. **Booking wizard** reworked: the session's **subjects come from Find** (content, editable within the
    child's level via `useSubjects` filtered by `ward.levelId` — "This session covers X, Y · Edit", cap 3, auto-opens
    on direct entry), the **rate = the tutor's per-level rate for the child's level** (`t.levels.find(levelId)`; a
    tutor who doesn't teach the level shows a warn + is unbookable for that child), and `createBooking` sends
    **`subjectIds`**. Fee/credit/escrow/resume/finish-payment machinery unchanged.
  - **Verified:** `pnpm -r typecheck` (7) + mobile `lint` (3) + mobile-core `test` (11) green; parent web bundle
    compiles + boots clean (zero console errors). Teacher app validated by typecheck/lint (its Metro held :8082
    locally). The auth-gated walkthroughs (teacher Levels&rates onboarding + `/levels`; parent Find→Results→booking on
    the new model) need a live API / on-device Expo Go. **Next — Slice 3 (admin):** booking match/detail + sessions to
    reflect the session line + covered subjects + per-level rate (admin still reads the back-compat `subjectName`/
    `hourlyRateMinor` fields, so it's functional but shows only the first subject).

- **Per-session / per-level booking model — Slice 3 (admin): DONE.** The admin console now reflects the per-session
  model. **Admin-only, no client-method change** (the admin already consumes the shared `BookingDetailDto`/`SessionDto`,
  which Slice 1 extended) — pure screen updates:
  - **Booking match/detail** (`BookingDetail.tsx`): the lines table is now **Session covers · Level · Mode ·
    Hrs/session · Sessions/wk · Rate** — shows all covered subjects (`subjectNames.join(', ')`, fallback `subjectName`)
    + `levelCode` per session line instead of a single subject.
  - **Sessions list** (`Sessions.tsx`): a new **Session** column shows the session's covered subjects (`subjectNames`).
  - **Teacher detail** (`TeacherDetail.tsx`): the "Subjects & rates" card was split into **Levels & rates** (the
    tutor's per-level session rates from `d.levels`, the real pricing) + **Strengths** (subjects, no rate — matches the
    per-session model where a per-subject rate is 0).
  - **Verified:** `pnpm --filter @sua/admin typecheck · lint · test`(29)`· build` (Vite, 1737 modules) green; admin
    dev server boots clean (Operations shell renders, zero console errors). Data-driven rendering of the changed routes
    needs a live API (admin preview verified against the shell/error state, per convention).
  - **Model migration complete (Slices 1–3).** The per-session / per-level booking model is now live end-to-end
    across API + both apps + admin. Remaining niceties (not blockers): the legacy `contract_subjects.subject_id` anchor
    + `teacher_subjects.hourly_rate_minor` (now always 0) are kept for back-compat and could be dropped in a future
    cleanup; discovery ranking by strength-overlap is a possible enhancement.

- **Parent/Teacher UI/UX polish batch (DONE):** recognition + layout fixes across both apps. **Client-only except one
  additive backend field-set** (`BookingDto` enrichment). Verified: `pnpm -r typecheck` (7) + mobile `lint` (3) +
  mobile-core `test` (11) + api `typecheck`/`lint` + booking e2e (per-session-booking/booking/booking-cancel, 17)
  green; parent web bundle boots clean (teacher validated by typecheck/lint — its Metro held :8082).
  - **Booking recognition (parent):** `BookingDto` gains optional `teacherName`/`wardNames`/`subjectNames`
    (`BookingService.enrichBookings` batch-resolves tutor name + ward FIRST names + covered subjects for the list
    **and** detail; no N+1). Parent **Wallet** booking card reworked to a recognisable card — tutor avatar + name,
    child `ChildPill`(s), subjects, plan/fee/date, status chip — and the list split into **Active · Past · Cancelled**
    (`isLive`/`isCancelled`). e2e asserts the enriched fields on `GET /bookings` + create.
  - **Per-child sessions (parent):** new shared **`ChildPill`** (account-child glyph) + **`ChildFilter`** (All · each
    child chips; renders only when >1). Parent **Home** now shows **each child's soonest** upcoming session (one card
    per child) when there are multiple children (was a single overall next); **Sessions** gains a child filter +
    child pills (`SessionCard` new `showChild` prop). 
  - **Parent Profile:** "Your details" is **read-only by default** (DetailRow list) with an **Edit** button that
    reveals the form (Cancel/Save); the **Account** card rows now have dividers + vertical padding (were touching).
  - **Teacher Wallet:** the "Available to withdraw" balance card now **spans the full device width** (`flex:1` +
    `alignSelf:'stretch'` — it's the sole child of the green header row).
  - **Teacher Sessions:** a **student filter** (same shared `ChildFilter`, derived from the distinct `wardId`/
    `wardName` on the teacher's sessions) — symmetric with the parent's per-child filter.

- **Deployment prep (go-live; DONE):** the deploy step is now turnkey and documented. **No code change** — a
  production env template + a runbook, both grounded in the actual config contract. New
  **`.env.production.example`** (root) mirrors `api/src/config/env.schema.ts` — required-first (DB/Redis/JWT/
  encryption/storage/policy versions), the four integrations to flip on for prod (Paystack live, Hubtel SMS+OTP,
  FCM push, S3 storage), with the `SCHEDULER_ENABLED` single-replica caveat and the "back up
  `FIELD_ENCRYPTION_KEY`/`BLIND_INDEX_KEY`" warning called out. New **`docs/SUA-DEPLOYMENT.md`** — host-agnostic
  runbook: what runs, provision, env, migrations (the `0009`-latest checksum-guarded runner; run once, not per
  replica), API deploy (`api/Dockerfile`, `/health` + `/health/ready` readiness incl. redis/storage/migrations,
  the scheduler-on-exactly-one-instance rule, `rawBody` webhook note), first admin (`admin:create`), admin static
  build (`VITE_API_URL` baked at build), webhook/USSD wiring, EAS mobile builds, a go-live smoke test, ops
  (metrics/reconciliation/failed-payout queue/scheduler triggers/backups), and rollback. Verified: env template
  cross-checked against the zod schema (API reads env only via the schema — confirmed by grep; Paystack
  `callbackUrl` is a per-request param, not env). Offer standing: name the host → add a platform config
  (`render.yaml`/`fly.toml`/Railway/k8s/`docker-compose.prod.yml`).

- **Session cards lead with the LEVEL, not the subject (DONE):** under the per-session/per-level model a session is a
  **level unit** covering up to 3 subjects, so the card headline was a leftover from the per-subject era. Fixed
  (client + one additive backend field-set; user chose "level headline + subjects subline"). `SessionDto` gains
  optional **`levelCode`/`levelName`**, resolved in `SessionLifecycleService.enrich` from the contract line's
  `level_id` (fallback: the anchor subject's level for legacy lines) — `CurriculumLevel` wired into SessionsModule.
  The shared **`SessionCard`** now titles **"<levelCode> session"** with a **"Covers: <subjects>"** subline (legacy
  sessions with no level fall back to the old subject title); the teacher **Sessions** green hero got the same
  treatment. Verified: `pnpm -r typecheck` + api/mobile-core/teacher `lint` + mobile-core unit (11) + e2e
  `per-session-booking`/`sessions` (12, assert `levelCode:'SHS'` on the real flow **and** the fallback path) green;
  parent web bundle boots clean.

- **Security-review hardening (DONE):** a pre-launch security audit found a strong posture (auth re-validates user status
  every request; consistent owner-scoping/no IDOR; webhook HMAC-SHA512 timing-safe; Ghana Card AES-256-GCM + blind
  index; global ValidationPipe whitelist + helmet + throttler). Three follow-ups fixed:
  - **Payout over-withdraw race (Medium):** `PayoutService.request` checked `balanceOf` then debited on transfer
    *success* in a separate step, so two concurrent full-balance withdrawals could both pass → wallet negative. Now
    reserved under a **`FOR UPDATE` lock** on the wallet ledger row (`LedgerService.lockBalance`) inside a txn, checking
    **available = balance − in-flight payouts** (`requested`/`processing`); `autoWithdrawDue` uses the same reservation.
    e2e `wallet.e2e` (a `pending` payout reserves funds → requesting the full raw balance is 400; ledger still
    reconciles to zero).
  - **CORS lockdown (Low–Med):** `enableCors()` was wildcard; now env-driven **`CORS_ORIGINS`** (comma-separated;
    empty = permissive dev default) restricts origins in prod (Bearer-token auth, so no cookie/CSRF exposure). Added to
    `.env.production.example`.
  - **Dependabot (5 open HIGH, all DoS/parse — low reachability):** extended scoped `pnpm.overrides` —
    `brace-expansion@1→1.1.16`/`@2→2.1.2` (my earlier fix only covered `@5`; the advisory also spans 1.x/2.x),
    `js-yaml@4→4.3.0`, `fast-uri→3.1.3`, `shell-quote→1.9.0`. All in-major bumps; lockfile no longer references the
    vulnerable versions.
  Verified: api `typecheck`/`lint` + `wallet`/`earnings` e2e (10) green; `pnpm install` clean.

- **Render deploy Blueprint (DONE):** root **`render.yaml`** provisions the whole backend on Render (the recommended
  host — EU/Frankfurt is the best latency fit for West Africa given submarine-cable backhaul to Europe): **Postgres 16**
  + **Key Value (Redis, `maxmemoryPolicy: noeviction`)** + the **API** (Docker, `api/Dockerfile`) + an optional **admin**
  static Vite site. Env grounded in `env.schema.ts`: `DATABASE_URL`/`REDIS_URL` wired `fromDatabase`/`fromService`;
  JWT/check-in secrets `generateValue: true`; encryption keys + storage + policy versions + integrations `sync: false`
  (set in dashboard — the app fails-fast at boot until the required ones exist). API pinned to **one instance**
  (scheduler runs once; documented scale-up = split a `type: worker` with `SCHEDULER_ENABLED=true`), migrations as a
  **`preDeployCommand`** (once/release, not per replica), `dockerCommand` overrides the Dockerfile's migrate+start to
  just start, health-check `/health/ready`. Recommendation write-up + this Blueprint noted in `docs/SUA-DEPLOYMENT.md`.
  Verified: YAML parses (`js-yaml`). Storage recommendation stands = Cloudflare R2 (S3-compatible, no egress);
  admin can alternatively go to Cloudflare Pages.

- **App icons + build assets (DONE):** both apps had no `icon` (a build would ship the default Expo icon) — now
  fixed. Generated an on-brand asset set from the existing brand (green `#0F6B4F`, white serif "s"): a centred
  serif-"s" mark with an accent underline differentiating the apps (**gold** = Teacher, **coral** = Parent). Per app,
  in `mobile/apps/<app>/assets/`: `icon.png` (1024, full-bleed), `adaptive-icon.png` (Android foreground, white mark
  on transparent within the ~60% safe zone; `backgroundColor` #0F6B4F), `splash-icon.png`, `favicon.png` (web),
  `notification-icon.png` (Android FCM). Both `app.json`s wire `icon` + `android.adaptiveIcon` + `splash{image,
  resizeMode,backgroundColor}` + `web.favicon` + an **`expo-notifications` plugin** (`{icon,color}`). Assets are
  generated by **`scripts/gen-brand-assets.mjs`** (sharp rasterises an inline SVG — sharp is a one-off `npm i -D`, not
  a repo dep; committed PNGs are the source of truth). Verified: `app.json` parses; `npx expo config` resolves every
  asset path + the plugin with no errors. A designer can replace the PNGs later (or re-run the script).

- **Store-submission + go-live docs (DONE):** the deploy runbook explicitly deferred store submission and
  referenced a non-existent "go-live checklist"; both are now written. **No code change** — two new docs +
  two cross-links. New **`docs/SUA-STORE-SUBMISSION.md`** (mobile store runbook, grounded in the real
  `eas.json`/`app.json`): accounts (Apple org+D-U-N-S, Play org, ASC/Play submit creds), the **pre-submission
  config gaps** to fix before the first prod build (parent `eas init`; iOS `bundleIdentifier` + camera/photo
  `NS*UsageDescription`; real `version`; `EXPO_PUBLIC_API_URL`; empty `submit.production`), EAS build/submit
  commands, listing content (icon/screenshots/data-safety/privacy label/content rating), and **Sua-specific
  review risks** — real-world-service payments (Paystack, **no IAP** needed; Apple 3.1.3(e)/Play exemption),
  minors-without-accounts (not child-directed), KYC/camera disclosures, and a **reviewer demo-account + OTP
  note** for phone-OTP auth. Flags one **iOS blocker**: no self-serve account-deletion (Apple 5.1.1(v)/Play
  Data-deletion) — erasure is admin-only today; needs a self-serve endpoint or a web deletion page before iOS
  submission. New **`docs/SUA-GO-LIVE-CHECKLIST.md`** = the master ordered sequence (accounts/legal → backend
  deploy → integrations+smoke → mobile stores → pilot, with rollback/abort). `docs/SUA-DEPLOYMENT.md` §9 +
  the deferred section now link both. Verified: internal links resolve; config claims cross-checked against
  the actual `eas.json` (`appVersionSource:remote`+`autoIncrement`, empty `submit.production`) and `app.json`
  (Android packages set, iOS bundle id absent).

- **Self-serve account deletion + iOS build config (DONE):** closes the **iOS submission blocker** flagged by
  the store-submission runbook (Apple **5.1.1(v)** / Play **Data-deletion** require in-app account deletion;
  erasure was **admin-only**). **No schema/migration** — reuses the Phase-8 anonymize-and-preserve-ledger
  `DataRightsService.eraseUser`. Decisions:
  - **Guarded, not blind.** New `checkAccountDeletion(userId)` returns `{canDelete, blockers[]}` for four
    outstanding-obligation guards — **live contracts** (`pending|trial|active|suspended`), **unwithdrawn
    `teacher_wallet` balance**, **in-flight payouts** (`requested|processing`), **open disputes**
    (`open|evidence_gathering|under_review` on any of the user's contracts). Refusing is always the safe
    direction: erasure is irreversible and must never strand money. `deleteOwnAccount` 409s with the blockers,
    **403s for admin/super_admin** (provisioned out-of-band → another admin's job), else runs the same erasure
    with the user as audit actor. `status='deactivated'` means the JWT guard rejects every existing token, so
    deletion also signs the user out everywhere.
  - **No module cycle:** `LedgerAccount`/`Payout`/`Dispute` are registered read-only in `ComplianceModule`'s
    `forFeature` rather than importing `WalletModule`, which would close
    **compliance → wallet → sessions → parents → compliance**. `balance_minor` is maintained atomically by
    `LedgerService`, so reading the account row directly is accurate.
  - **Endpoints:** `GET /me/account/deletion-check` (pre-flight, so the app explains *why* before confirming) +
    `POST /me/account/delete`. Shared `AccountDeletionBlocker`/`AccountDeletionCheckDto`/
    `ACCOUNT_DELETION_BLOCKERS`.
  - **Client:** `SuaApi.checkAccountDeletion`/`deleteAccount` + a **shared `DeleteAccountRow`** in a new
    `mobile-core/src/account` module (router-free — navigation via an `onDeleted` callback), added to the
    "Privacy (Act 843)" card on **both** apps' Profile. Two-step: pre-flight lists blockers, else an explicit
    irreversible confirm; a late 409 re-runs the check so the dialog says why (`ApiError` carries only
    status/message, so blockers are re-fetched rather than parsed off the body).
  - **iOS build config (the other pre-submission gap):** both `app.json`s gain `ios.bundleIdentifier`
    (`com.nesisoftinc.sua{teacher,parent}`) *(the tutor's since renamed `com.nesisoftinc.suatutor` — see "Tutor
    identifiers renamed")*, `supportsTablet`, and the required
    `NSCameraUsageDescription`/`NSPhotoLibraryUsageDescription` (QR check-in + KYC capture), and `version`
    `0.0.0` → **`1.0.0`**. (`cd mobile/apps/parent && eas init` was run separately; the parent's
    `extra.eas.projectId` `43ae0325-0fc7-4665-a2e8-59884fd874ab` is committed.)
  - **Verified:** new e2e `account-deletion.e2e-spec` (6): wallet-balance blocks + nothing scrubbed;
    live-contract blocks; deletable once completed + the contract row survives; clean erase scrubs
    user/ward/consents + the old token 401s; admin 403; unauthenticated 401. Full sweep green — `pnpm -r
    typecheck` (7) · `pnpm lint` · unit (api 53, shared 32, admin 29, mobile-core 11) · **full e2e 22 suites /
    130 tests** · `expo config` resolves both apps (bundle id + usage strings + version).

- **FCM Android wiring (DONE):** the Firebase project `sua-gh` is set up; both apps' Android
  `google-services.json` are placed (`mobile/apps/{parent,teacher}/google-services.json`) and referenced
  via `expo.android.googleServicesFile` so EAS/prebuild bundles them for native FCM. The Android file holds
  no secrets (its API key is package+signing-cert restricted), so it is **committed** (removed from
  `.gitignore`; the real secrets — `*.p8`, `play-service-account.json` — stay ignored). **Server side still
  to set** (host secret store): `PUSH_SENDER=fcm`, `FCM_PROJECT_ID=sua-gh`, `FCM_SERVICE_ACCOUNT_JSON=<whole
  service-account key JSON>` (Project settings → Service accounts → Generate new private key). Push only
  fires in a **dev/prod EAS build**, not Expo Go. **iOS deferred:** no `GoogleService-Info.plist`/APNs yet,
  and note the app's `getDevicePushTokenAsync()` returns an APNs token on iOS while the backend's FCM v1
  `messages:send` expects an FCM registration token — iOS push needs a follow-up (register via the Firebase
  iOS SDK for an FCM token, or send iOS via APNs). Android + the in-app inbox are unaffected.

- **Dev-client builds enabled (DONE):** added **`expo-dev-client@~57.0.5`** (SDK-57 bundled; resolved 57.0.9)
  to both apps' dependencies so `eas build --profile development` produces a working dev client (it's what lets
  the built app connect to a local Metro server; without it a development build won't load JS). Production/preview
  builds don't need it. **Behavior change:** with `expo-dev-client` installed, `expo start` now defaults to
  **dev-client mode** (not Expo Go) — pass `expo start --go` to force Expo Go if ever needed. A dev build points
  at whatever `EXPO_PUBLIC_API_URL` Metro inlines at launch (the `start-expo.mjs` script; override with
  `SUA_API_URL=<url>`), **not** the `eas.json` build-profile env (that only applies to preview/production bundles
  built in the cloud). Verified: `pnpm install` + teacher/parent `typecheck` green; dep resolves from both apps.

- **Real brand logos adopted (DONE):** replaced the placeholder generated marks (green + white serif "s") with
  the designer artwork. **Source of truth = `brand/`** (`sua-parent.png` = "Sua" wordmark, `sua-teacher.png` =
  gold open-book mark, `sua-platform.png` = horizontal wordmark); all derived assets are regenerated by
  **`scripts/gen-brand-assets.mjs`** (moved from `mobile/scripts/gen-icons.mjs`, now also emits the admin
  assets; sharp is a one-off `npm i -D`, not a repo dep). **The artwork could NOT be used as-is** — three
  platform constraints are handled by the generator:
  - **iOS forbids an alpha channel** on app icons and both platforms apply their own corner mask, so
    `icon.png` is composited onto opaque green **full-bleed with square corners** (the supplied art is
    pre-rounded with transparent corners → would double-round / be rejected). Verified `channels=3,
    hasAlpha=false`.
  - **Android adaptive icons are masked and crop ~25% per side**, so `adaptive-icon.png` scales the art into
    the **~66% safe zone** (the Parent wordmark spans nearly the full plate and would otherwise lose the "S"
    and "a" under a circular mask).
  - **Android notification icons render as a white silhouette from the alpha channel only** (a colour logo
    becomes a white blob), so `notification-icon.png` keys the plate out and emits a **white-on-transparent**
    book mark (shared by both apps).
  - Two artwork quirks found and fixed in the generator: a hairline **near-black rim** outside the plate
    (removed via a 1.03 overscan + centre-crop — it otherwise showed as a dark outline on every asset), and
    semi-transparent **rounded-corner pixels** surviving the colour key as edge specks (fixed by flattening
    onto the plate before keying, plus a luminance guard — the brand palette has nothing below ~142 luma).
    Border-artifact scans now return 0.
  - **Icon backgrounds use the artwork's own green `#08654b`** (a touch deeper than the theme's `#0F6B4F`) for
    `splash.backgroundColor` + `adaptiveIcon.backgroundColor` + the notification colour, so the plate blends
    seamlessly instead of showing a seam. The app **UI theme keeps `#0F6B4F`** — this is icon-scoped only.
  - **In-app `<Logo>`** now renders the real book mark (`mobile-core/assets/logo-mark.png`, plate keyed out so
    it reads on both cream and green surfaces) instead of the drawn serif "s"; `onDark` now only re-colours the
    wordmark text. Uses `require()` with a targeted eslint-disable — Metro's asset resolution needs it, and an
    ESM import would require an ambient `*.png` declaration in **every consuming app's** tsconfig program
    (the apps compile mobile-core from source, so a package-local `.d.ts` or triple-slash reference doesn't
    reach them — both were tried and rejected by typecheck/lint respectively).
  - **Admin** gets `sua-mark.png` (sidebar + mobile top bar) and the trimmed `sua-wordmark.png` (login hero),
    plus a real `favicon.png`. The wordmark's letters are brand green, so the login **swaps to the gold mark +
    text under `dark:`** to stay legible — verified in both themes.
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` · unit (api 53, shared 32, admin 29, mobile-core 11) ·
    admin `build` (assets bundled) · `expo config` resolves every path for both apps · admin renders both logos
    with zero console errors and the light/dark swap confirmed.

- **Branded splash screen ("from Nesisoft") — DONE.** Both apps had **no splash at all**; root cause was config,
  not artwork: `app.json` used the **legacy top-level `expo.splash` key**, which SDK 57 ignores (Android 12+ uses
  the platform SplashScreen API) — the `expo-splash-screen` **config plugin** is now the only supported path. The
  code side was already correct (`preventAutoHideAsync` + `hideAsync` on fonts loaded). Modelled on the Facebook
  "from Meta" reference (user-supplied). Decisions:
  - **Two-layer splash, because a native splash can only draw a centred icon on a background colour** (neither
    Android 12+ nor iOS allows a bottom attribution) *(WRONG: Android 12+ has a branding-image slot and an iOS launch
    storyboard can hold any static layout — see "'from Nesisoft' is back, drawn natively")*: **(1)** the native layer (plugin config: `image`,
    `imageWidth: 148`, `resizeMode: contain`, `backgroundColor: #08654b`) paints instantly before JS loads;
    **(2)** the shared **`BrandedSplash`** (`mobile-core/src/splash`) then renders the *identical* mark on the
    *identical* green **plus "from" + the Nesisoft mark + "Nesisoft"**, held while auth hydrates. Matching
    background + mark width means it reads as one continuous screen.
  - **Seamlessness is load-bearing:** `SPLASH_BACKGROUND = '#08654b'` is exported from the splash module and
    **must stay identical to each app.json plugin `backgroundColor`** (a mismatch flickers at hand-off); the JS
    `markWidth` default (148) **must match the native `imageWidth`** (or the mark jumps). Note this is the
    **artwork's** green, deliberately *not* the theme's `colors.brand` (#0F6B4F).
  - **`splash-icon.png` is now the plate-keyed mark** (transparent) rather than a 0.5-scaled plate on a canvas,
    so the native `imageWidth` controls the true mark size and both layers draw the same pixels. Teacher shows
    the book mark, Parent the "Sua" wordmark — each app passes its own via `BrandedSplash mark={…}`.
  - **`useMinDuration()` (1200ms default)** holds the screen for a readable beat — without it the splash can
    flash for a few frames when hydration resolves instantly, which reads as a glitch. Wired in each app's
    existing entry gate `app/index.tsx` (replacing a bare `ActivityIndicator`), so routing logic is unchanged.
  - **Nesisoft attribution:** `brand/nesisoft.png` (already transparent, purple `#6519A8`) → generated
    `mobile-core/assets/nesisoft-mark.png`; the name is typeset in Bricolage next to the mark (chosen over a
    lockup image — no Nesisoft wordmark asset exists).
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` · mobile-core unit (11) · `expo config` resolves the
    plugin for both apps with no warnings · parent web bundle: captured the splash mid-window — renders
    "from | Nesisoft", both images load, background exactly `rgb(8,101,75)`, full-bleed, mark **148px** (native
    parity), zero console errors. **The native layer itself can only be seen in a real build** (Expo Go/web
    don't apply it) → confirm on-device after the next `eas build`.

- **Splash hand-off polish + "Nesisof" clipping fix (DONE):** on-device screenshots showed the two splash layers
  as a visible two-stage transition, and the endorsement rendered as **"Nesisof"**. Two real bugs, both in
  `mobile-core/src/splash` (so the fix covers **both** apps — the component is shared):
  - **The mark jumped between layers.** `center` was `flex:1` with `footer` as a **sibling** in the column, so the
    footer consumed vertical space and the mark centred in the *remaining* area — i.e. **above** the true screen
    centre — while the native splash centres on the **full screen**. Fixed by making `center` an absolute fill and
    the `footer` absolutely positioned (`bottom: 56`), so the mark lands at the exact native position. Verified in
    the web preview: mark centre Y **== screen centre Y (offBy 0)**, width still **148** (native `imageWidth`
    parity).
  - **Truncated name = negative letterSpacing.** `letterSpacing: -0.2` makes **Android** under-measure a Text's
    width and clip the final glyph. Removed it (+ `paddingRight: 2` and `numberOfLines={1}` as belt-and-braces).
    **Rule:** avoid negative `letterSpacing` on content-sized Text that is the last item in a row — the repo uses
    it elsewhere (h1/h2, big numerals) but those are full-width headings with room to spare, so they're
    lower-risk and were deliberately left alone.
  - **The endorsement now fades in** (`Animated`, 450ms, 120ms delay, native driver). The native layer *cannot*
    draw it (Android 12+/iOS allow only a centred icon), so it necessarily appears after hand-off — fading makes
    that read as intentional instead of a pop. With the mark no longer moving, the two layers read as one screen.
  - `StyleSheet.absoluteFillObject` is **not** in this RN version's types — the absolute fill is written out
    explicitly.
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` · mobile-core unit (11) · parent web bundle geometry
    assertions above, zero console errors. The **Android glyph-clipping fix and the native layer itself can only
    be confirmed in a real build** → re-check on-device after the next `eas build`.

- **Single native splash (drawn "from Nesisoft" layer REMOVED) — DONE.** Decision (user, after seeing it
  on-device): a two-stage launch reads worse than one clean splash, so the JS-drawn layer is gone and the
  **native splash is the only splash**. This supersedes the two previous splash entries. *("from Nesisoft" is back
  since, drawn BY the native splash, so there is still one splash — see "'from Nesisoft' is back, drawn natively")*
  - **Deleted:** `mobile-core/src/splash` (`BrandedSplash`, `useMinDuration`, `SPLASH_BACKGROUND`), its barrel
    export, and the generated `mobile-core/assets/nesisoft-mark.png` + its generator step. `brand/nesisoft.png`
    is **kept as a source asset** (company logo, no generated output today). The native splash config
    (`expo-splash-screen` plugin: mark, `imageWidth: 148`, `#08654b`) is unchanged — that's the whole splash now.
  - **The key move isn't deleting the component — it's holding the native splash longer.** Simply removing the
    drawn layer would have exposed the old `ActivityIndicator` fallback, i.e. still a second stage. So
    `hideAsync()` is now gated on **`fontsLoaded && hydrated`** (was `fontsLoaded` only) and the entry gate
    `app/index.tsx` renders **`null`** while hydrating — the native splash covers that gap and hands straight
    over to the destination screen. Exactly one splash, no interim view.
  - **Prerequisite bug fixed (would have been unrecoverable):** `authStore.hydrate()` had **no error handling**
    and the caller does `void hydrate()`, so a failed secure-store read left `hydrated: false` forever. That was
    already an infinite spinner; gating the *native splash* on `hydrated` would have made it a **permanently
    stuck splash**. `hydrate()` now try/catches and **always** ends `hydrated: true`, degrading to "logged out".
    **Rule: anything the splash gate waits on must be fail-safe.**
  - `SplashScreen.setOptions({ duration: 300, fade: true })` added so the hand-off fades rather than snaps
    (`fade` is iOS-only; `duration` is harmless on Android).
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` · mobile-core unit (11) · `expo config` still resolves the
    splash plugin for both apps · parent web bundle sampled every 80ms for 1.2s → **no attribution screen, no
    spinner**, routes straight to the destination, zero console errors. Native timing needs an on-device build.

- **Arkesel added as an SMS gateway (Hubtel alternative) — DONE.** Hubtel's onboarding is manual and was
  blocking OTP login, so **Arkesel** (self-serve signup) is now a first-class option. **Additive — Hubtel is
  untouched and still selectable**; this is purely a new implementation behind the existing `SmsSender`
  interface (the reason that abstraction exists). No schema/client change.
  - **`ArkeselSmsSender`** (`api/src/comms/sms/sms-sender.ts`): POSTs Arkesel **v2**
    (`https://sms.arkesel.com/api/v2/sms/send`) with an **`api-key` header** and
    `{ sender, message, recipients: [...] }`, via `fetch` (no new dep). Recipients are sent **without the
    E.164 `+`** (`233XXXXXXXXX`, Arkesel's documented Ghana format). **Contract verified against Arkesel's
    live docs, not memory.**
  - **Both failure conventions handled:** Arkesel uses standard non-2xx codes (400/401/403/422/429/5xx) **and**
    can return **HTTP 200 with a non-`success` body `status`** (e.g. insufficient balance) — the sender throws
    on either, so a silent non-delivery can't look like success.
  - **`SMS_SENDER` enum → `log | hubtel | arkesel`**; new `ARKESEL_SMS_URL` / `ARKESEL_API_KEY` /
    `ARKESEL_SENDER_ID`. The factory is now a `switch` (was a hubtel ternary).
  - **`OTP_SENDER` is now gateway-agnostic:** enum `log | sms | hubtel | arkesel`, and the factory treats
    **anything other than `log`** as "deliver over whichever gateway `SMS_SENDER` selects" (was
    `=== 'hubtel'`). So swapping gateway never means touching OTP wiring; the old `OTP_SENDER=hubtel` value
    still works. Prefer `OTP_SENDER=sms` going forward.
  - **USSD is unaffected and still Hubtel-shaped:** `POST /ussd` parses Hubtel's callback payload, so the
    tier-3 USSD channel still needs Hubtel (or an adapter) even when SMS runs on Arkesel — a short code
    involves telco/manual steps with any aggregator. USSD is optional for launch; this is documented in the
    runbook + checklist.
  - **Tests:** `arkesel-sms-sender.spec.ts` (5) with a stubbed `fetch` — documented v2 payload + `api-key`
    header + `+` stripping, list-shaped `data`, non-2xx throw, **200-with-error-status throw**, and
    fail-fast when the key is unset (asserts `fetch` was never called). api unit **53 → 58**.
  - **Docs/config updated:** `.env.production.example` (pick-one-gateway blocks), `render.yaml`
    (`ARKESEL_*` keys), `docs/SUA-DEPLOYMENT.md` §2/§4/§8/§10, `docs/SUA-GO-LIVE-CHECKLIST.md`.
  - **Verified:** `pnpm -r typecheck` (all 6 build-scoped pkgs) · `pnpm lint` · api unit 58. Full e2e ran in
    **CI** (`build-test`) — the local Docker daemon was down at the time.

- **[SUPERSEDED — see "Hubtel SMS-for-Business" below; the host + body casing here are WRONG] Reverted to Hubtel + fixed the SMS contract to the documented "Regular Send" (DONE).** User supplied Hubtel's
  official SMS + OTP PDFs and asked to switch back from Arkesel, using **Regular Send** for OTP codes and all
  other SMS. Reading the docs found the existing `HubtelSmsSender` had **three real deviations** that would have
  broken live sending:
  - **Wrong host:** default was `https://sms.hubtel.com/...`; the documented endpoint is
    **`https://smsc.hubtel.com/v1/messages/send`** (the local `api/.env` already had the right one, masking it).
  - **Wrong body casing:** sent PascalCase `{From,To,Content}`; Regular Send documents lowercase
    **`{from,to,content}`**.
  - **No status check:** Hubtel returns **`status: 0`** on acceptance; a non-zero status (e.g. `Invalid
    Destination Address`) came back HTTP 200 and looked like success — the same silent-non-delivery class as the
    Arkesel bug. Now throws with `statusDescription`.
  - Also removed a dead `(json.rate ? undefined : undefined)` expression.
  - **Regular Send, not Quick Send, is deliberate:** Quick Send is a GET carrying `clientsecret` in the query
    string, which leaks into proxy/access logs.
  - **The managed OTP API was deliberately NOT adopted.** Hubtel's OTP product (`api-otp.hubtel.com` —
    `/otp/send`, `/otp/verify`, `/otp/resend`) has Hubtel **generate and verify** the code, returning
    `requestId`+`prefix`. Sua already owns OTP end-to-end (own code, Redis challenge with TTL/attempt-cap/
    cooldown/daily-cap, `RecordingOtpSender` in every e2e). Adopting it would force 4-digit codes (vs
    `OTP_LENGTH=6`), a `requestId`/`prefix` round-trip through both mobile apps, and rewriting the auth tests —
    so OTP codes ride the same **Regular Send** SMS path. **Revisit only if Hubtel's managed verification is
    explicitly wanted.**
  - **Config:** `HUBTEL_SMS_URL` default → `smsc.hubtel.com`; local `.env`/`api/.env` back to
    `OTP_SENDER=sms` + `SMS_SENDER=hubtel`; `.env.production.example` + `render.yaml` now lead with Hubtel
    (Arkesel kept as the documented alternative — the `SmsSender` abstraction supports both, so nothing was
    deleted).
  - **⚠️ Flagged:** Hubtel documents **5 requests/minute** on the SMS endpoints — that ceiling covers OTP logins
    *plus* the critical-notification SMS fallback, so the production limit must be confirmed before the pilot.
  - **Tests:** new `hubtel-sms-sender.spec.ts` (4) pinning the documented contract — smsc host, POST, Basic
    `base64(clientId:clientSecret)`, lowercase body with E.164 `to`, non-2xx throw, **non-zero-status throw**,
    fail-fast on unset creds. api unit **58 → 62**.

- **SMS rate-limit budget (`SmsRateLimiter`) — DONE.** Closes a real pre-pilot production risk found while
  reviewing the Hubtel docs: the notification sweep drains up to `NOTIFICATION_DISPATCH_BATCH_SIZE` (**100**)
  rows **every 60s** and sends each critical one as SMS, against a gateway that documents ~**5 requests/minute**.
  A reminder burst would have been mass-rejected **and starved interactive OTP logins**, which share the same
  account quota — i.e. a notification spike could stop people signing in.
  - **`SmsRateLimiter`** (`comms/sms/sms-rate-limiter.ts`): fixed one-minute window in **Redis** (`sms:rate:<min>`,
    self-expiring) — not in-process, so the budget survives restarts and stays correct if the API is ever scaled
    past one instance. `tryConsume(purpose)` where **`otp` may spend the whole limit** but **`notification` may
    only spend `limit − SMS_OTP_RESERVE_PER_MINUTE`**, keeping headroom for logins. A refused attempt is
    **decremented back** so a blocked notification can't eat the OTP reserve.
  - **Notifications defer, never fail:** `dispatchOne` asks the limiter before the SMS fallback and returns a new
    **`deferred`** outcome that leaves the row **`queued`** (untouched) for the next 60s sweep. `DispatchReport`
    gains `deferred`. Marking them `failed` would have been the wrong failure mode — they're perfectly good rows.
  - **OTP fails loudly:** `SmsOtpSender` consumes the reserved budget and throws a readable
    "try again in a minute" if even that is gone — better a visible error than a code that never arrives.
  - **Env:** `SMS_RATE_LIMIT_PER_MINUTE` (default 5) + `SMS_OTP_RESERVE_PER_MINUTE` (default 2), added to all
    four env files + `render.yaml`. **Raise the limit to whatever the gateway account actually allows** — too low
    only slows notifications; too high gets rejected upstream.
  - **Wiring:** `SmsRateLimiter` provided **and exported** by `CommsModule` (IdentityModule already imports it
    for the OTP sender, so no new module edge/cycle).
  - **Tests:** `sms-rate-limiter.spec.ts` (4 — notification cap, OTP reserve survives a notification burst, no
    budget leak on refusal, reserve==limit blocks notifications entirely) + a deferral case in
    `notifications.dispatch.spec` asserting the row stays `queued` with `failed: 0`. api unit **62 → 67**.

- **Live OTP failure triage + delivery-failure hardening (DONE).** The deployed API 500'd on
  `POST /auth/otp/request` from the Android test build, so **nobody could register or log in**. Root cause was
  **configuration, not code**: Hubtel replied `HTTP 400 … {"status":100,"statusDescription":"invalid api key
  credentials"}` — the `HUBTEL_CLIENT_ID`/`HUBTEL_CLIENT_SECRET` on Render were not valid **Programmable SMS**
  API keys. The gateway-rejection guard added with the Regular-Send fix did its job (a rejection can't look like
  success); everything below is the hardening that tracing the failure exposed.
  - **A failed send no longer spends the caller's daily allowance.** `OtpService.requestOtp` increments the
    daily counter + sets the cooldown **before** delivery, and nothing rolled them back — so a bad credential
    burned all `OTP_MAX_REQUESTS_PER_DAY` (10) attempts and locked that number out for **24h even after the
    credentials were fixed**. Delivery is now wrapped: on failure the daily counter is **decremented**.
    **Deliberately NOT rolled back:** the 60s cooldown and the stored challenge — a failure can be ambiguous (a
    timeout may still have delivered), so we neither re-fire immediately nor invalidate a code that may have
    arrived. Flagged as the conservative reading of the anti-abuse policy; say so if you want it looser.
  - **502, not 500.** An upstream gateway rejection now returns `BAD_GATEWAY` with "Could not send the
    verification code right now…" instead of a generic 500 — the provider's response is logged (with a masked
    MSISDN + the sender class) and never sent to the client.
  - **Credentials are trimmed on read** (`cred()` in `sms-sender.ts`, both Hubtel + Arkesel, incl. URL + sender
    ID). A trailing newline from a dashboard paste corrupts the Basic header and surfaces as exactly this
    "invalid api key credentials" — cheap defence against a very common ops slip. Whitespace-only now counts as
    unset (fails fast, no call out).
  - **Deliberately NOT "fixed": the SMS minute-budget is not refunded on failure.** A rejected request still hit
    the gateway and counts against its requests/minute, so refunding would push us over the real limit. Repeated
    failures legitimately surface "SMS rate limit reached" as a secondary error — documented rather than papered
    over.
  - **De-dup:** the two copies of `maskPhone` (comms + identity) are now one `api/src/common/mask-phone.ts`.
  - **Docs:** `SUA-DEPLOYMENT.md` §2 names the exact Hubtel key location (Messaging → Manage → Programmable SMS
    → API Keys; account must be **funded**, Sender ID approved) and §11 gains a **"nobody can log in / no OTP
    arrives"** troubleshooting table mapping each log line → cause → fix, plus the `OTP_SENDER=log` emergency
    unblock.
  - **Verified:** api unit **67 → 73** (2 trim/whitespace cases on Hubtel, 1 on Arkesel, 3 on the OTP failure
    path: 502 without leaking the provider error, allowance intact across 5 failures then a recovered gateway,
    cooldown retained) · `pnpm -r typecheck` (all 6 build-scoped pkgs) · api `lint` green. **e2e not run locally**
    (Docker daemon down) — unaffected by design: every e2e suite injects `RecordingOtpSender`, which never
    throws; CI covers the suite.

- **Hubtel SMS-for-Business — the SMS contract corrected, live-verified (DONE). Supersedes the "Regular Send"
  entry above.** Root cause of the whole OTP outage: **Hubtel runs TWO separate SMS platforms with
  non-interchangeable accounts**, and we were pointed at the wrong one. The earlier "fix" (PR #91) switched the
  host `sms.hubtel.com → smsc.hubtel.com` and the body PascalCase → lowercase, based on Hubtel's **retail**
  developer docs. Our Programmable SMS keys are **business** keys, so every send came back
  `status 100 — "invalid api key credentials"` — which reads like a bad key but actually means *wrong platform*.
  The original pre-#91 implementation had been right.
  - **The contract (from Hubtel's "SMS for Business" doc, live-verified):** `POST
    https://sms.hubtel.com/v1/messages/send` · Basic `base64(clientId:clientSecret)` · **PascalCase**
    `{From, To, Content}` · `To` is a **bare MSISDN** (`233XXXXXXXXX`, no `+`) · success is **HTTP 201** (200 also
    accepted) with `status: 0`. Confirmed against the live gateway: `201 {"rate":0.0243,"status":0,
    "statusDescription":"request submitted successfully","networkId":"62001"}` and a real SMS delivered.
  - **Non-zero status still throws** (unchanged, and now more valuable): the business platform returns rejections
    **on a 201**, so without the guard a refusal looks like success. Added `HUBTEL_STATUS` to name the documented
    codes when the response omits a description (1 bad destination, 2 bad/unapproved Sender ID, 12 unfunded
    account, 100 malformed request, …) so an operator never has to look a bare number up.
  - **Diagnosis method worth reusing:** the retail **status-check** endpoint (`GET /v1/messages/{id}`) returns the
    same body with a deliberately wrong secret — it validates nothing, so it is **not** a credential test. What
    actually discriminated: `api-otp.hubtel.com/otp/send` echoed the clientId back
    (`Could not find account with clientId "…"`), byte-identical to a fabricated id — proving the Basic header
    parsed correctly and the *account* was unknown **on that platform**.
  - **Hubtel's managed OTP API stays NOT adopted** (`api-otp.hubtel.com` 401s for this account anyway, and Sua
    owns OTP end-to-end). Note `VerifyOtpDto.code` already accepts 4–8 digits, so their 4-digit codes would fit
    if we ever revisit.
  - **Rate limit corrected:** the ~5 req/min figure came from the **retail** doc; the business doc states **no
    explicit limit**. `SMS_RATE_LIMIT_PER_MINUTE` stays 5 as a deliberately conservative default — **raise it to
    the account's real ceiling** (too low only slows notifications). Comments in env.schema/rate-limiter/env
    templates/deployment doc now say where the number came from.
  - **Config:** `HUBTEL_SMS_URL` default → `sms.hubtel.com`; updated in `.env.example`,
    `.env.production.example`, `render.yaml`, local `api/.env`. **Render must be updated too** — an explicit
    `HUBTEL_SMS_URL` there overrides the new default.
  - **Docs:** `SUA-DEPLOYMENT.md` §2 now carries a two-platforms warning, and the §11 troubleshooting table leads
    with "check the host before you suspect the key" + a row per documented status code.
  - **Tests:** `hubtel-sms-sender.spec.ts` rewritten to pin the **business** contract (sms host, PascalCase body,
    `+` stripped, 201 **and** 200 accepted, non-zero-status-on-201 throws, bare-code hint, trim, unset creds) — 7
    cases; api unit **73 → 74**. Verified end-to-end by invoking the **compiled `HubtelSmsSender`** against the
    live gateway (not just curl): real SMS delivered, `SMS sent via Hubtel to +233****068 (ref …)`.

- **Pre-pilot roadmap — #3 payout idempotency + transfer webhooks (DONE).** The one place real cash could leave
  the bank **repeatedly for a single withdrawal**. Root cause: `process()` built its gateway reference as
  `payout:<id>:<attemptCount>` while the ledger posted under the stable `payout:<id>`, and `retryDue()` blindly
  re-issued `transfer()` for **every** `processing` row every hour. Paystack reports normal Ghana MoMo transfers
  as **`pending`** (so the row legitimately sits in `processing`), which means the dangerous path was the
  *default* one, not a rare retry — and because the ledger debited once, **reconciliation stayed green while N
  real transfers went out**. No schema change (the reference is derivable from `id` + `attemptCount`).
  - **The rule now: once a transfer has been sent for a reference, that attempt is owned by reconcile and is
    never re-sent.** `PayoutProvider` gains **`verifyTransfer(reference)`** (Paystack `GET /transfer/verify/:ref`;
    `null` = the gateway has no record, the only case where a fresh attempt cannot double-send).
    `reconcileInFlight()` replaces the blind retry loop: verify each in-flight row → `success` settles it,
    `pending` **waits** (never re-sends), `failed`/`null` frees it for a new attempt under the next reference.
    `retryDue()` is kept as a thin alias so the scheduler/BullMQ call sites are untouched.
  - **A thrown `transfer()` is AMBIGUOUS, not a failure** — the gateway may have created it before the timeout.
    It no longer calls `fail()`; the row stays in flight and verify decides. Cost: a hard-failing payout takes
    one extra sweep per attempt to reach the manual queue (the e2e was updated to two sweeps, with the reason
    in a comment). Deliberate — safety over speed.
  - **`adminRetry` no longer resets `attemptCount`.** Rewinding it pointed a "retry" at a reference the gateway
    may already hold. It now verifies first: an already-successful transfer is recorded rather than re-sent, a
    still-pending one is refused with a clear 400, and only a dead attempt advances to a fresh reference.
  - **Webhooks:** `handleWebhook` returned early on anything but `charge.success`, so `transfer.*` was ignored
    entirely. `PaymentsService` now routes `transfer.success|failed|reversed` to
    `PayoutService.applyTransferWebhook` (payout id parsed from the reference; `PaymentsModule → WalletModule`
    already existed, no cycle). **`transfer.reversed` posts the compensating ledger entry**
    (`momo_clearing −X / teacher_wallet +X`, reference `payout:reverse:<id>`) so a teacher isn't debited for
    money that came back; there is no `reversed` payout status in the SQL enum, so it lands in the ops queue as
    `failed` with `lastError`.
  - **Ops visibility:** `listFailed` (status `failed` only) hid transfers stuck `pending` — money the teacher
    hasn't received. Replaced by **`listNeedingAttention(stuckAfterHours = 6)`** = failed **+** `processing`
    older than the window; the route is unchanged and the admin **Payouts** screen was recopied ("Needs
    attention", "Still in flight") since it is no longer a failed-only queue.
  - **Test fake rewritten to model gateway memory:** `FakePayout` now records every reference it was asked to
    send and what the gateway holds for it, so a duplicate send is *observable* — `sentFor(payoutId)` is the
    assertion that fails against the old code (it would read 4 after three sweeps instead of 1). A stub that
    only returns a status could not have caught this.
  - **Verified:** wallet e2e **10 → 13** (pending never re-sent then resolved by verify; `transfer.success`
    webhook settles once and is replay-safe; `transfer.reversed` returns the money and reconciles to zero) +
    55 tests green across wallet/earnings/trust/booking/booking-cancel/per-session-booking/payments-reconcile/
    contract-cancel; `pnpm -r typecheck` + `pnpm lint` clean.

- **Pre-pilot roadmap — #5 child-safety loop, operator + family ends (DONE; tutor-reporting end BLOCKED on a
  schema decision).** Two of the three gaps are closed. **No schema change.**
  - **The family end — the worst failure the pilot could produce.** `freezeContracts` set
    `contract.status='suspended'` and nothing else: every future session stayed in place, so reminders kept
    firing and families kept expecting a tutor who would be 403'd at check-in — and **nobody ever told them**.
    Worse, `resolve()` for a non-reinstated outcome did a bare `contracts.update({status:'cancelled'})`, so the
    family's prepaid escrow **stayed stranded in `escrow_holding` forever** with no refund and no notice.
    Now: freezing also **cancels the contract's future `scheduled`/`reminded` sessions** and notifies the parent;
    removal runs **`settleContractCancellation`** per contract (refunds undelivered escrow, **`penaltyMinor: 0`**
    — the family did not cause this, mirroring the Phase-D teacher-initiated rule) and notifies the parent;
    reinstatement **regenerates** the sessions the freeze cancelled and tells the family they resume.
  - **Money is deliberately NOT moved at freeze time.** A case may be dismissed and the contract reinstated, so
    escrow stays held until the outcome is known — refund-then-reinstate would be far messier. Unit-tested
    explicitly (`settleContractCancellation` must NOT be called on freeze).
  - **Notification wording is deliberately neutral** (`sessions_paused_safeguarding`,
    `contract_ended_safeguarding`, `sessions_resumed` — all **critical**, so they fall back to SMS): an
    allegation is not a finding, and a family must not be told anything that identifies a concern or prejudges
    a review. **Flagged for legal review before the pilot.**
  - **The operator end:** filing a complaint is the *only* mechanism that suspends a tutor
    (`grep suspend api/src --include=*.controller.ts` returns nothing) and it was unreachable from the console —
    an ops person taking a child-safety phone call could do **nothing**. Added `SuaAdminApi.fileComplaint` and a
    **"Log a concern"** dialog on the admin Safeguarding queue: category picker that spells out which categories
    suspend immediately, a destructive-styled confirm for welfare/safety, and a free-text record of what was
    reported (becomes case evidence). Takes a tutor UUID for now — user lookup is the tier-2 roadmap item.
    *(superseded: a searchable picker since "Child-safety work an operator could not see or do safely")*
  - **⚠️ STILL OPEN — the tutor's reporting path needs a schema decision.** *(✅ resolved since — `welfare_reports`,
    migration `0010`; see "Pre-pilot roadmap — #5 part 3")* Every verified tutor signs a declaration promising to
    report concerns "immediately through the app", and there is no button, form, number or email anywhere in the
    teacher app. It cannot be built as-is: **`conduct_complaints.teacher_id` and `safeguarding_cases.teacher_id` are
    both `NOT NULL`**, so the entire safeguarding model is *teacher-as-subject* — a tutor reporting a concern about
    **a child or a household** has nowhere to go. Recording it against the reporting tutor's own id would wrongly make
    them the subject of a case. Needs migration `0010` (nullable subject + a subject type, or a separate
    `welfare_reports` table) — **do not invent it; ask.**
  - **Verified:** api unit safeguarding **6 → 8** (freeze cancels sessions + notifies the parent; freeze does not
    move money) · trust e2e **16 → 18** (freeze leaves zero future sessions + parent notified; removal cancels,
    notifies and still reconciles to zero) · admin unit **32 → 33** · 57 e2e green across trust/wallet/comms/
    sessions/contract-cancel · `pnpm -r typecheck` + `pnpm lint` + admin build clean.

- **Pre-pilot roadmap — #5 part 3: the tutor's welfare-reporting path (DONE).** Closes the last gap in #5 — the
  path every verified tutor's signed child-safety declaration promises ("report it to Sua immediately through
  the app"), which had no button, form, number or email anywhere. Two user decisions (2026-08) drove the design:
  - **Decision: a separate `welfare_reports` table** (migration **`0010`**), not a relaxed `conduct_complaints`.
    That pipeline is strictly teacher-as-subject (`teacher_id NOT NULL`) and drives the tutor auto-pause;
    a tutor reporting what they saw in a home is the **opposite** subject relationship, and recording it there
    would make the **reporter** the subject of a safeguarding case. Different subjects, evidence and outcomes →
    different tables. Columns: `reporter_id`, optional `contract_id`/`ward_id` (a tutor must never be blocked
    from reporting by a field they can't fill), `category`, `detail`, `status`, `assigned_to`, `outcome`,
    `resolution_note`.
  - **Decision: triage is ALERT-ONLY.** Filing pages the admins (`ops_welfare_report`, critical → SMS fallback)
    for same-day review and changes nothing else. **No auto-pause** — suspending a family's tutoring on one
    unverified report could cut a child off from the adult who noticed something. **The parent is NOT notified**
    — in a genuine child-protection case they may be the subject of the concern, and telling them first can put
    the child at greater risk (standard safeguarding practice).
  - **The narrative is encrypted at rest** (AES-256-GCM via the existing `CryptoService`, same helper as Ghana
    Card numbers): it is the most sensitive free text in the product and can contain a minor's personal data.
    **The queue listing deliberately omits it** — `GET /admin/welfare-reports` returns metadata only, and the
    per-report detail call is the only path that decrypts (need-to-know + Act 843 minimisation). The audit row
    records *that* a report was filed, never its contents. Ward names in the queue are **first name only**.
  - **Endpoints:** `POST /welfare-reports` + `GET /welfare-reports/me` (teacher/parent) and
    `GET /admin/welfare-reports[?status=]`, `GET /admin/welfare-reports/:id`,
    `POST /admin/welfare-reports/:id/resolve`. `TrustModule` now imports `ComplianceModule` for `CryptoService`
    (leaf, no cycle). `detail` is validated `MinLength(10)` — an empty "concern" burns a same-day escalation and
    tells the reviewer nothing.
  - **Clients:** shared `ReportWelfareConcernButton` in `@sua/mobile-core/trust` (mirrors `ReportConcernButton`,
    which reports about a *tutor*) — surfaced on the teacher **session** screen (contextual: this child, this
    contract) **and** on **Profile** under a "Child safety" section, so it is reachable outside a session. Copy
    tells the tutor the family isn't told and their sessions carry on, and points them to the police/DOVVSU
    first if a child is in immediate danger. Admin gains a **Welfare reports** route + nav with a queue and a
    one-report-at-a-time detail dialog that resolves with an outcome.
  - **Verified:** trust e2e **18 → 23** (tutor files → admins alerted, tutor NOT suspended and no case opened;
    queue omits the narrative; detail decrypts and the DB column does not contain the plaintext; resolve;
    too-short 400 + 403/401 guards) · api unit 76 · admin unit **33 → 35** · **full e2e 22 suites / 142 tests**
    green (incl. `migrations` + `schema-drift` validating `0010`) · `pnpm -r typecheck` (6) + `pnpm lint` + admin
    build clean. **Migration 0010 not yet applied to the running dev DB** (the Sua compose stack was down) — it
    applies on the next `db:migrate`; additive, safe.

- **Pre-pilot roadmap — #2 monthly escrow billing lifecycle (DONE).** *(the exposure-cap pause is superseded: unpaid
  lessons are called off before they start — see "Rolling monthly arrangements")* The last of the top five, and the one that
  makes the revenue model actually run. Sua's model is monthly prepay, but **nothing in the product ever ASKED a
  parent to pay** — `computeMonthAmount` had exactly one caller, the parent-initiated pull — so non-funding was
  the default failure mode, invisible until settlement died. **No schema change.** Policy decided by the user
  (2026-08): **capped exposure**, due **3 days before the month's first session**.
  - **`EscrowLifecycleService`** (wallet): `statusFor(contract)` = due / funded / held / dueOn / overdue /
    unfunded-delivered / cap / paused; `sweep()` = the daily billing loop (remind → chase → pause/resume);
    `listUnfunded()` = the ops chase list, worst-first (paused, then overdue, then size of the hole). Driven by
    a repeatable daily BullMQ **`escrow-billing`** job + `POST /admin/scheduler/escrow-billing`.
  - **The policy, precisely:** an unfunded month does **not** stop lessons — a family is not cut off over a late
    MoMo payment, and the child keeps learning. But the tutor doesn't carry open-ended credit risk: once their
    **unpaid delivered work** reaches **`ESCROW_EXPOSURE_WEEKS` × the contract's own `sessionsPerWeek`**
    (default 1 week, min 1), upcoming sessions pause until the month is funded. Scaling the cap to the
    contract's cadence means the promise reads the same for everyone — "about a week" — whether they sit once
    or five times a week.
  - **"Paused" is DERIVED, never stored.** There is no non-safeguarding suspended contract state, and inventing
    one would let a flag drift out of step with the money. Everything keys off the *same* question settlement
    asks — is there a funded hold covering this session? — via a new shared pure predicate
    **`wallet/escrow-cover.ts`** (`pickCoveringHold`), now used by `EscrowService.findHoldForSession`, the
    lifecycle service, **and** the scheduling guard. An "unfunded delivered session" is therefore *exactly* a
    session that would fail settlement, which ties this to the #1 fault-isolation work.
  - **The pause is enforced on BOTH sides.** The billing sweep is daily but `generate` runs hourly, so
    `SessionSchedulingService.generate` gained the same check (`pausedForNonPayment`) — otherwise the two would
    fight and churn sessions every day. Only the *pure predicate* crosses the module boundary (WalletModule
    already imports SessionsModule, so the service can't be injected the other way).
  - **Pausing cancels upcoming sessions and tells BOTH parties** (`sessions_paused_unpaid`, critical → SMS):
    the family so they can pay, the tutor so they don't travel to a lesson that isn't happening. Funding
    regenerates the timetable and notifies both (`sessions_resumed`). Reminders (`escrow_funding_due`,
    `escrow_overdue`) are **Redis-deduped per contract+period+kind** so a daily sweep can't nag.
  - **`WalletModule` now imports `CommsModule`** (leaf — no cycle; caught by a DI failure in e2e, not by
    typecheck, which is exactly what e2e is for).
  - **Reads:** `GET /contracts/:id/escrow` is open to **both parties** — a tutor needs to know whether the month
    behind their upcoming lessons is funded, not just the parent (admin gets 403; it's a party-scoped read).
    `GET /admin/escrow/unfunded` is the ops queue. Parent **booking detail** now shows paid/due state, the due
    date, an amber "N lessons taught unpaid — lessons continue for up to X, then pause" warning, and a red
    paused banner; the Fund button hides once the month is paid. New admin **Unfunded months** route + nav
    (owed this month, tutor work at risk, paused count).
  - **Env:** `ESCROW_DUE_LEAD_DAYS` (3) + `ESCROW_EXPOSURE_WEEKS` (1), added to both env templates + `render.yaml`.
  - **Verified:** new e2e **`escrow-billing.e2e-spec` (8)** walking the whole policy — owed/due reported; tutor
    can read it and a non-party can't; reminder fires once and only once; **lessons keep running below the cap**;
    **pause at the cap with both parties notified**; **the generate sweep does not undo the pause**; the contract
    appears on the admin queue; funding lifts the pause and clears the queue. Full sweep: `pnpm -r typecheck` (6)
    + `pnpm lint` (6) + unit (api 76, shared 32, admin 36, mobile-core 13) + admin build.

- **Legal documents published (Terms + Privacy) — DONE.** The pre-pilot gap that was a hard legal *and*
  store-submission gate: `POLICY_VERSION_TERMS`/`POLICY_VERSION_PRIVACY` were stamped onto every consent record
  while **the documents they name existed nowhere**, and both apps asked users to tick "I agree" with no way to
  read anything. Consent to an unreadable document is not informed consent under Act 843, and both stores
  reject that flow outright. **No schema change.**
  - **The text lives in `docs/legal/*.md`** — plain files a lawyer can review and diff, with `title` + `version`
    front matter. Drafted to describe what the platform *actually* does (coarse geohash only, PII-masked chat,
    encrypted Ghana Card / KYC / welfare narratives, 90-day check-in-GPS scrub, anonymise-don't-delete erasure,
    escrow + the exposure-cap pause, the booking-fee-to-credit rule, 15% commission, no-access compensation).
    **Each ends with an explicit "NOT YET LEGALLY REVIEWED" checklist** — Bank of Ghana escrow authorisation,
    DPC registration, liability cap, contractor status.
  - **New `policies` module** reads them at boot (same `resolve(__dirname, '../../../docs/legal')` pattern as
    the SQL schema, and the Dockerfile already ships `docs/`). Unauthenticated by design — controllers here have
    no `@UseGuards`, and someone deciding whether to sign up must be able to read the terms first.
    `GET /policies`, `GET /policies/:type` (JSON) and **`GET /legal/:type` (a real HTML page)** — the store
    listings need a URL, not an API response, and there is no marketing site.
  - **Version drift is caught at boot.** The version *served* (and stamped on consents) is the env var; the
    version the *text* declares is its front matter. If they disagree someone edited the wording without bumping
    the version, so existing consents point at different text — an Act 843 problem, so it logs a warning. An
    e2e also asserts the two agree.
  - **⚠️ The hand-written markdown renderer had an infinite loop** and hung `/legal/privacy` for 292s before it
    was caught. The table-separator check was `startsWith('|---')` but the docs write `| --- | --- |` with
    spaces, so the table fell through to the paragraph branch, whose `while` rejects any line starting with `|`
    — pushing an empty paragraph and **never advancing the cursor**. On a public unauthenticated endpoint that
    is a DoS, not a formatting bug. Fixed the separator regex *and* added an unconditional
    "if nothing was consumed, consume one line" guard. **Rule: every branch of a hand-rolled parser must
    advance the cursor.** `policy-page.spec.ts` (5, each with a 2s timeout so a hang fails rather than stalls CI).
  - **Clients:** `SuaApi.listPolicies`/`getPolicy` + `usePolicy` (1h staleTime) and a shared
    `@sua/mobile-core/legal` module — `PolicyDocument` (a small RN renderer for the same subset; **tables become
    stacked label/value rows**, since a two-column table is unreadable on a phone) and `LegalLinks` for Profile.
    Both apps get `app/legal/[type].tsx`, a **"Read the …" button under each consent CheckCard** on register, and
    a **Legal** card on Profile. The text is fetched, not bundled, so it can't drift from the version stamped on
    the consent.
  - **Docs:** `SUA-STORE-SUBMISSION.md` now names the two live URLs; `SUA-GO-LIVE-CHECKLIST.md` reframed from
    "publish the legal docs" to "get the drafts lawyer-reviewed".
  - **Verified:** `policies.e2e-spec` (5 — public read, 404, HTML page with no script injection, consent stamped
    with the same version the API serves, text-declares-what-it-serves) + `policy-page.spec` (5) → api unit
    **76 → 81**; `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (shared 32, admin 36, mobile-core 13) + e2e
    policies/auth/comms (27) green; the rendered page checked visually in the browser.

- **Request timeouts everywhere (DONE).** Roadmap item: *"put a timeout on every request"* — there were **zero
  occurrences of `AbortController` in the repo**. Neither React Native's fetch nor **Node's** fetch has a default
  timeout, so a half-open socket hangs forever. **No schema change.**
  - **Scope widened from the finding, deliberately.** The audit named the two clients; a grep found **7
    unprotected outbound `fetch` calls in the API** as well — Paystack (charges *and* transfers), Hubtel, Arkesel
    and FCM. The Hubtel one sits directly on the OTP login path, so a dead socket there would hold a login
    request open indefinitely. Same defect, worse blast radius, same one-line fix — so all three surfaces.
  - **`api/src/common/fetch-with-timeout.ts`** wraps every server-side outbound call (15s default, per-call
    override, `label` so the 504 names the service). Throws **`GatewayTimeoutException` (504)**, not an opaque
    500 — the failure belongs to the upstream.
  - **Both clients** (`SuaApi`, `SuaAdminApi`) take a 20s deadline — long enough for slow Ghanaian mobile data,
    short enough to be actionable. A timeout surfaces as `ApiError` with **`status: 0`** (`NO_RESPONSE_STATUS`,
    not a real HTTP code so it can't collide) plus an `isTimeoutError()` helper, so a screen can distinguish
    "the server said no" from "the server never answered".
  - **The design point worth keeping: `abort()` alone is not enough.** The first implementation just aborted the
    controller and relied on fetch rejecting — which is exactly depending on the component that is already
    misbehaving. The tests caught it (a stub that ignores the signal hung the suite). All three now **race the
    fetch against a rejecting deadline**: `abort()` frees the socket, and the race settles *our* promise
    regardless. The losing promise gets a no-op `.catch()` so it can't surface as an unhandled rejection.
  - **Mutation retry pinned explicitly** in `runtime.ts` (`mutations: { retry: 0 }`). It is already TanStack's
    default, but it is now load-bearing: a request that timed out **may still have been processed**, so
    replaying a booking, a check-in or a payment would double it. Queries keep `retry: 1` — GETs are safe.
  - **Every timer is cleared in a `finally`.** A stray timer would abort a later, unrelated request; both client
    suites assert a second call still succeeds after the deadline would have fired.
  - **Tests use tight per-test timeouts (2s)** so a regression *fails* instead of stalling CI for minutes — the
    same lesson as the markdown-renderer hang. api unit **81 → 85**, mobile-core **13 → 16**, admin **36 → 38**.
  - **Verified:** `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 85, shared 32, admin 38, mobile-core 16)
    + **full e2e 24 suites / 155 tests** green.

- **Virtual sessions get a meeting place (DONE).** Virtual was discoverable, priced, booked, billed and
  settled — and delivered **no call and no link**. `applyVirtualJoin` already accepted an `externalLink` and
  **both client call sites passed nothing**; worse, the payload is only written when the session OPENS, so a
  tutor who joined first lost their link the moment the parent's join was what opened it. **No schema change.**
  - **Why no migration:** `session_event_type` is a fixed Postgres ENUM, so there is no `meeting_link_set` event
    to add, and there is no column for a link. CLAUDE.md already records that external video links live in
    `session_events.payload`, so that decision is honoured rather than reopened.
  - **The link survives the dual tap** via a short-lived Redis key (`vjoin:<id>:link`, same TTL as the join
    window), then lands on the `session_opened` payload. Resolution order on open: this caller's link → the
    other side's link from this join window → **the contract's most recent link**.
  - **Inheritance is contract-scoped, deliberately.** Recurring lessons reuse one room, so the family sees where
    to go *before* the tutor taps join and the tutor never re-types it. **Not teacher-scoped** — one shared room
    per tutor would let two different families walk into each other's lesson.
  - **`SessionDto.externalLink`** is resolved in `enrich` via one batched query per contract set
    (`meetingLinks`), so a session list stays O(1). `VirtualOpenDto` now validates a real http(s) URL — an
    unopenable string is worse than none, because the family taps it, nothing happens, and the lesson is missed.
  - **Clients:** new `@sua/mobile-core/meeting` — `MeetingLinkField` (tutor, prefilled from the inherited room,
    "Change link" when one already exists) and `MeetingLinkCard` (tap to `Linking.openURL`). Wired into both
    session screens **before join and while the session is open**, since the live lesson is when the link
    matters most.
  - **⚠️ `maskPii` was eating Zoom links** — `https://zoom.us/j/98765432101` has an 11-digit meeting id that
    matched the phone rule, so the one contact detail the two parties are *supposed* to exchange was redacted to
    `••••`, breaking the obvious chat workaround too. URLs are now matched first and held aside behind a
    private-use-codepoint placeholder (NUL tripped eslint's `no-control-regex`), then restored verbatim; phones
    and emails outside a URL still redact. shared tests **32 → 36**.
  - **Verified:** `virtual-amendments.e2e` **10 → 13** (link carried through the dual tap and visible to both
    sides; a later session on the same contract inherits the room *before* it opens; a non-URL is rejected 400).
    Full sweep: `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 85, shared 36, admin 38, mobile-core 16) +
    **full e2e 24 suites / 158 tests**.
  - **Possible follow-up (not done):** *(✅ done since — migration `0015`; see "The virtual meeting room is a stored
    contract fact")* a `contracts.meeting_link` column would make the room explicit and editable outside a join,
    rather than inferred from the last opened session. That is a migration, so it was not taken unilaterally — the
    event-payload approach delivers the outcome today.

- **Check-in survives the real world (DONE).** Every in-person session passes through the mutual-scan screen,
  and three ordinary failures — an expired token, a hard-denied camera, a flat battery — each ended in the
  **terminal `teacher_no_show`**, escrow trapped and the tutor unpaid for a lesson they actually taught.
  **No schema change.**
  - **The nonce is now typable.** It was `randomBytes(16).toString('hex')` — 32 hex characters, hopeless to type
    under pressure on a doorstep, so a "type it instead" fallback was impossible. Now 8 **Crockford base32**
    characters (no I/L/O/U), shown as `ABCD-EFGH`. `normaliseNonce` accepts lower case, the dash, stray spaces
    and the look-alikes Crockford folds (I/L→1, O→0), so "typed O for zero" still works.
  - **Why ~40 bits is enough here:** the nonce is **not a secret from either party** — the tutor generates it and
    shows it to the family. Its job is to prove the family *saw the tutor's screen*, and it is single-use, bound
    to one session, five-minute expiry, behind the global 60/min throttle. Guessing is infeasible; the alternative
    (a code nobody can type) was costing real lessons. `checkin_tokens` stores only `token_hash`, which is why
    shortening the nonce was the no-schema route — a separate short code would have needed a column.
  - **Re-mint when the code dies:** the QR screen now detects the countdown hitting `0:00` and offers **"Get a
    new code"**. `arrive` already accepted `teacher_arrived` and re-minted — it was simply never offered, so the
    tutor sat on a dead code.
  - **Hard-denied camera is no longer a dead end:** `CheckinScanner` checks `permission.canAskAgain === false`
    and switches to **`Linking.openSettings()`**. Previously the "Allow camera" button called
    `requestPermission()`, which **silently no-ops forever** once denied twice.
  - **Typed fallback on BOTH legs.** `QrView` prints the code under the QR (`formatCheckinCode`), and a new
    `ManualCodeEntry` sits beside the scanner on the parent's open-scan *and* the tutor's close-scan. A session
    that cannot be closed is never logged, verified or paid, so the exit needed it as much as the entry.
  - **Verified:** `checkin-token.spec` **3 → 7** (alphabet, dashed/lower-case/spaced input, Crockford folding,
    wrong code still rejected) · `sessions.e2e` **7 → 8** (a hand-typed dashed lower-case code opens the
    session) · api unit **85 → 89** · full sweep: `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (shared 36,
    admin 38, mobile-core 16) + **full e2e 24 suites / 159 tests**.

- **A parent can edit and remove a child (DONE) — and `removeWard` never actually worked.** The last blocker on
  the pre-pilot roadmap. `updateWard`/`deleteWard` existed on the client with **zero callers**, and under the
  per-session/per-level model a child with no class is **unbookable** (Find filters tutors by the child's level)
  **and** undeletable. **No schema change.**
  - **The real find: `removeWard` 500'd for every ward, always.** `consents.on_behalf_of_ward` REFERENCES
    `wards(id)` with no `ON DELETE`, and adding a ward **always** records a child-data consent against it — so
    the `DELETE` hit a foreign-key violation every single time. That is *why* the endpoint had no callers:
    nobody could have used it successfully. Wiring the button without this fix would have shipped a 500 to
    every parent who pressed it.
  - **Fix:** the consent row is **kept** (proof consent was given) but its pointer to the deleted child is
    cleared and `withdrawn_at` is stamped — so the audit trail survives with no dangling FK.
  - **The guard was also incomplete.** It checked `contract_wards` + `contract_subjects` but not `sessions` or
    `progress_summaries`, so a child with lesson history would have reached the DELETE and failed as a **500 on
    the FK instead of a clean 409**. Both are now counted, with a message that says what to do
    ("cancel the arrangement first"). `ward_devices` cascades, so it is correctly ignored.
  - **Client (parent `wards.tsx`):** each child card gains **Edit** (Paper dialog — name, age, class, school →
    `updateWard`) and **Remove** (`useConfirm`, danger-styled; the 409 surfaces as a readable toast). A child
    with no class now shows an inline warning explaining they can't be booked, and the **add form is gated on
    picking a class** with a line saying why — Find already told parents to "add their class on the Children
    screen", which the screen could not do.
  - **Verified:** `escrow-billing.e2e` **8 → 9** (edit changes name + level; a history-free child deletes 204
    and disappears from the list; the contract's child is refused **409** and survives; another party gets 403).
    Full sweep: `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 89, shared 36, admin 38, mobile-core 16) +
    **full e2e 24 suites / 160 tests**.

- **Escrow funding is idempotent per period (DONE).** A parent unsure whether their MoMo prompt landed taps
  "Fund this month" again and is charged a **second full month** — roughly GHS 1,500–2,000, recoverable only by
  an admin escrow-refund plus a manual MoMo reversal. Three layers now, because the bug has three distinct
  windows. Migration **`0011`**.
  - **After settlement (a hold exists):** `initializeEscrowFunding` returns **409 "This month is already paid
    for."** rather than opening a second charge.
  - **Before settlement (no hold yet — the guard above cannot fire):** a `pending`/`initiated` escrow payment for
    the same period **hands back the SAME checkout** (payment id, reference, authorization URL) instead of
    minting a second. `authorizationUrl` is now persisted on `payments.rawResponse` so the resumed call can
    return it. If that charge in fact succeeded, the existing `POST /me/payments/:id/reconcile` settles it with
    no new money moving.
  - **The backstop:** migration `0011` adds a **partial unique index** on
    `escrow_holds(contract_id, period_start) WHERE period_start IS NOT NULL` — partial because a null period is
    an open-ended hold and several may legitimately exist. The migration comment carries the duplicate-detection
    query and an explicit **"do not delete a row to make this pass"** (that would destroy the record of money
    actually received; refund the surplus through the admin flow instead).
  - **A second charge that really settles is never dropped.** `recordFunded` now **tops up** the existing hold
    for that period instead of inserting a duplicate. The money genuinely arrived, so refusing to record it
    would lose it; the contract simply reads as over-funded, which the billing view surfaces and an admin can
    refund. This is also what keeps the new unique index from ever firing in normal operation — a constraint
    violation inside the webhook would make Paystack retry it forever.
  - **Client:** already correct from the billing work (#100) — the Fund button hides once the month is paid, and
    the 409 surfaces through the existing `onError` toast.
  - **Verified:** `wallet.e2e` **13 → 15** (a funded month is refused 409 with no second hold; two rapid taps
    before settlement return the same checkout and leave exactly one payment row) + `migrations`/`schema-drift`
    validating `0011`. Full sweep: `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 89, shared 36, admin 38,
    mobile-core 16) + **full e2e 24 suites / 162 tests**. **Migration 0011 not yet applied to the running dev
    DB** (the compose stack was down) — it applies on the next `db:migrate`.
  - **Local e2e note:** Docker held port 5434 after a container was removed; the ephemeral pg/redis moved to
    **5436 / 6383**.

- **Undelivered sessions get a money path (DONE).** A lesson the family prepaid for that never happened left its
  value **stranded**: holds are period-scoped (`findHoldForSession` matches by month), so January's surplus can
  never pay for a February session, and `settleContractCancellation` only refunds the value of *future*
  sessions so it never swept it up either. Two user decisions (2026-08) drove this. Migration **`0012`**.
  - **Decision: credit by default, refund on request.** Surplus is carried forward and reduces next month's ask;
    the family can ask for it back instead. Credit avoids a manual MoMo reversal per no-show, which on a
    3×/week contract would be several a month.
  - **Reducing the ask is only half a credit.** The new month's sessions must still be *backed* or settlement
    fails on them, so `carryForward` **re-periodises** the old holds (extends `period_end`) — that is what makes
    `findHoldForSession` reach them. No ledger movement: the money is already in `escrow_holding`.
    `creditMinor` counts only holds whose period has **ended**; the current month legitimately holds money for
    lessons still to come. When credit covers the whole month, funding returns `settled: true` with **no
    Paystack charge at all** (`FundEscrowResponse` widened — `paymentId`/`reference`/`authorizationUrl` nullable).
  - **Refund on request** — `POST /contracts/:id/escrow/refund-credit` (parent-only) posts
    `escrow_holding → refund_clearing` for the surplus and marks the holds refunded. Idempotent on the existing
    `escrow:refund:<holdId>` reference, so asking twice refunds once. The MoMo reversal stays a manual ops step:
    this creates the obligation, it does not move cash.
  - **Decision: a tutor stuck in `teacher_arrived` auto-resolves to `no_access`** (the same outcome as their own
    "Parent not home" button), so the trip is compensated and the escrow unfreezes. Nothing swept this state
    before, so those sessions never reached a terminal status at all.
    - **Anchored on the immutable `teacher_arrived` EVENT, not `sessions.updated_at`** — that is an
      `@UpdateDateColumn`, so any later touch of the row would silently restart the tutor's waiting window.
      Caught by the e2e, which could not backdate `updatedAt` at all.
  - **No-access compensation 40% → 30%** (migration `0012`, user's call). It was **already** admin-editable
    (`fee_rules.no_access_fee_bps` is in both fee-rule DTOs and the Catalog → Fee rules dialog), so only the
    default moved; rows an operator has already tuned away from 4000 are left alone. `sua_engine_init.sql` was
    **not** touched — it is migration `0001` and the runner is checksum-guarded, so editing it would break every
    existing database.
  - **Client:** the parent booking detail shows the credit, offers "Refund my credit instead", and handles the
    covered-entirely-by-credit case (no checkout to open).
  - **Verified:** `escrow-billing.e2e` **9 → 10** (credit reported; refunded on request; asking twice refunds
    once; ledger reconciles; a tutor gets 403) · `sessions.e2e` **8 → 9** (a tutor stuck at arrived resolves to
    `no_access`) · `wallet.e2e` + `migrations.e2e` balance assertions updated for 30% · `SUA-ARCHITECTURE.md`
    updated. Full sweep: typecheck (6) + lint (6) + unit (api 89, shared 36, admin 38, mobile-core 16) +
    **full e2e 24 suites / 164 tests**.

- **Money and lifecycle events now tell people (DONE).** The last pilot blocker. Sua recorded notifications for
  reminders, disputes, safeguarding and progress — but **not for money**, and not for the two decisions that
  gate whether someone can earn at all. Neither `payments/`, `teachers/` nor `booking/` imported `CommsModule`
  *at all*, so a family sent GHS 400 by mobile money and Sua said nothing back, a tutor's first signal of a new
  family was a reminder 24h before they were due at a stranger's house, and an approved tutor found out by
  opening the app on the off-chance. **No schema change.**
  - **Nine templates** added to `NOTIFICATION_TEMPLATES`: `payment_received`, `session_earned`, `payout_paid`,
    `payout_failed`, `booking_matched`, `booking_rejected`, `verification_approved`, `verification_rejected`,
    `verification_more_info`.
  - **Eight of the nine are `CRITICAL_NOTIFICATION_TEMPLATES`** (→ Hubtel SMS fallback when push is
    unavailable, which on the pilot's Android-only push and no-iOS-token position is most of the time).
    **`session_earned` is deliberately NOT critical** — it fires once per lesson and the tutor sees it in their
    wallet; SMS-ing every session would burn the same gateway minute-budget that **OTP logins** share
    (`SMS_OTP_RESERVE_PER_MINUTE` exists precisely so notifications can't starve sign-in).
  - **Firing points:** `PaymentsService.settleSucceeded` → `payment_received` (parent, both booking-fee and
    escrow); `SettlementService.settleSession` → `session_earned` (tutor) — recorded **outside** the settlement
    transaction, so a notification write can never roll back money that has already settled;
    `PayoutService.applyResult`/`fail` → `payout_paid`/`payout_failed`; `BookingMatchService.confirm` →
    `booking_matched` to **both** parties (the tutor's only other route to this news was the session list),
    `reject` → `booking_rejected`; `AdminVerificationService` → the three verification templates.
  - **`CommsModule` added to `PaymentsModule` + `AdminModule`** (leaf, no cycle — `WalletModule` already had it
    from the escrow-billing work). Missing module edges are a **DI failure caught only by e2e**, not typecheck.
  - **Verified:** `wallet.e2e` **15 → 16** (parent gets `payment_received`; tutor gets `session_earned`,
    `payout_paid` and `payout_failed` — placed after the payout tests, since Jest runs `it` blocks in
    declaration order and an earlier position asserted on notifications that had not fired yet) ·
    `booking.e2e` asserts `booking_matched` reaches **both** userIds · `teachers.e2e` asserts
    `verification_approved`. Full sweep: `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 89, shared 36,
    admin 38, mobile-core 16) + **full e2e 24 suites / 165 tests**.

- **Teacher onboarding: strengths are scoped to the levels the tutor prices (bug fix; DONE).** At *Levels &
  rates*, the "Your strengths" picker listed **every subject in the catalog** — all 47 across Primary, JHS,
  SHS and Tertiary — regardless of which levels the tutor had priced.
  - **This was worse than clutter.** `subjects` is level-scoped (migration `0003` seeds one row per level, and
    the table has `UNIQUE(name, level_id)`), so the *same name recurs as distinct rows*: "English Language"
    exists at Primary, JHS **and** SHS; "French" at three levels; "Mathematics" at two. An unscoped list
    therefore rendered **visually identical chips**, and an SHS tutor tapping the first "English Language"
    silently added the **Primary** row — a strength at a level they neither price nor appear in discovery for.
    That is why the fix **groups by level** rather than only filtering.
  - **Client** (`mobile/apps/teacher/app/(onboarding)/index.tsx`): `availableSubjects` is now built from
    `subjectsByLevel` — the tutor's priced `myLevels`, each with that level's not-yet-added subjects — and the
    group renders under a level heading **when more than one level is priced** (one level needs no heading).
    With **no** level priced the chips are replaced by an `AlertNote` pointing at the block above, since
    strengths are meaningless before a level exists. A selection is resolved through `activeSubjectId`, which
    drops a pick that is no longer offered (a tutor can remove a level after choosing) — derived rather than an
    effect, so there is no stale-state window. A strength left behind at a level the tutor later dropped is
    **flagged, never auto-deleted** (silently destroying their data is worse than showing it).
  - **Server is the real gate** (`TeachersService.addSubject`): a subject whose `level_id` the tutor does not
    price is now a 400 naming the level. Mirrors the rate-band rule — the client filter only hides the option.
  - **Also fixed here:** the Review step's checklist row read `hasSubjects` ("Subjects added") while
    `canSubmit` gates on **`hasLevels`** — a leftover from the per-subject era that showed a red ✗ for
    something optional and never showed the actual gate. Now "Class levels & rates set".
  - **`teachers.e2e` `completeGates` reordered** (levels before subjects) to match both the UI and the new
    rule; the old order only passed because nothing enforced it.
  - **Verified live**, not just by compile: seeded a tutor with JHS + SHS priced and walked the real screen —
    **27 of 47 subjects shown** (JHS 10 + SHS 17, exactly the 0003 counts) under two level headings, zero
    Primary/Tertiary; removing JHS instantly dropped its subjects and collapsed the heading; removing the last
    level swapped the chips for the note and hid *Add strength*. All API calls 200, no console errors from the
    change. Plus `teachers.e2e` **7 → 8** (no levels → 400; SHS priced but Primary row → 400 naming 'Primary';
    the SHS row → 200), `pnpm -r typecheck` (6) + `pnpm lint` (6) + unit (api 89, shared 36, admin 38,
    mobile-core 16) + **full e2e 24 suites / 166 tests**.

- **Changing a staff phone number (`admin:phone`) — DONE.** There was no way to move an admin to a new number.
  `admin:create` looks the user up **by phone**, so running it with a new number **provisions a SECOND admin** —
  splitting one operator's `verification_reviews.reviewer_id`, `contracts.confirmed_by`,
  `safeguarding_cases.assigned_to` and `audit_log` rows across two ids. New
  **`pnpm --filter @sua/api admin:phone`** CLI (`api/src/identity/admin-phone.cli.ts` +
  `UsersService.changeStaffPhone`/`listStaff`) renames **in place**, keeping the user id so history stays
  attached. **No schema/endpoint change** — deliberately a CLI, matching `admin:create`: staff identity is an
  out-of-band operation and must not be reachable from the console.
  - `--list` (staff accounts), `--from <current phone>` **or** `--id <uuid>`, `--to <new phone>`.
  - **Guards:** staff-only (a parent/teacher number is tied to their consents and to the MSISDN the USSD tier
    identifies them by — a separate decision, so it 400s); a number another user already holds is refused with
    a readable message rather than a driver-level UNIQUE violation; same-number is a reported no-op; unknown
    target 404s. `phone_verified_at` is **cleared** (the new number hasn't proved ownership) and re-stamped by
    the next OTP login.
  - **Sessions are deliberately NOT revoked.** The refresh allowlist is keyed by `jti`, not by user, so there is
    no cheap revoke-all; access tokens are short-lived and re-validate user *status* every request. Locking an
    operator out mid-task is the worse failure — if a number is being changed because it was compromised, that
    is a `status='suspended'` job, not a rename.
  - **Verified end-to-end against a scratch DB** (migrated 0001–0012): created an admin on the old number →
    `admin:phone` moved it → `--list` shows the **same uuid** on the new number → **OTP login on the new number
    returns `role=admin`, the same id, `created=false`** → the old number no longer resolves to an account
    (falls through to "Registration requires a role", and public registration cannot mint admin, so it is dead
    as a credential). All four guard paths print a readable error and exit non-zero. Unit spec
    `change-staff-phone.spec.ts` (6) → api unit **89 → 95**; `pnpm -r typecheck` (6) + `pnpm lint` (6) green.
    (Docker died locally before the e2e sweep — CI's `build-test` covers it; nothing in the request path changed.)

- **Cross-app login closed — an account can only sign in to its OWN app (DONE).** A tutor's number signed in
  to the **Sua Parent** app and a parent's to **Sua Teacher**. Root cause: the two apps ship as separate
  binaries but share ONE endpoint, and `POST /auth/otp/verify` was never told which app was asking — it found
  the phone, saw a valid account, and issued a real JWT. The user landed in the wrong UI where every
  role-guarded call then 403s. **No schema change.** Notes:
  - **The register path was already safe and hid the hole:** `register.tsx` sends `role`, and
    `UsersService.registerOrVerify` throws 409 on a role mismatch. Only **login** was unguarded, because the
    P2 auth split deliberately stopped sending `role` on login (it means "register as", not "I am").
  - **Shared `packages/shared/src/auth.ts`** is the single source of truth: `AUTH_APPS`
    (`parent|teacher|admin`), `AUTH_APP_ROLES` (the console admits **both** staff roles), `roleAllowedForApp`,
    and `wrongAppMessage` — so the server's 403 and the clients' own check read identically.
  - **Server = the boundary.** `VerifyOtpDto` gains optional **`app`**; `AuthService.verifyOtp` 403s a
    mismatch. **Ordering is load-bearing:** the check sits **after** `otp.verifyOtp({consume:false})` (a role
    cannot be probed without holding the SIM) and **before** `otp.consume()` (the same code still works in the
    correct app — consuming it would strand the user behind the resend cooldown + daily cap, for a mistake
    that costs nothing). Rejections write an `audit_log` `user.login_rejected_wrong_app` row. A registration
    whose `role` contradicts `app` → 400.
  - **`app` is OPTIONAL on the wire, deliberately** — already-installed builds keep working (no app sent = no
    app check). It is **mandatory in `createRuntime(baseUrl, storage, app)`** so a new client cannot forget it.
  - **Clients (defence in depth, for the two cases the server can't cover):** `createAuthStore` takes the app
    and (a) rejects a wrong-role verify response from an older API, clearing the token `verifyOtp` installed,
    and (b) **evicts a wrong-app session on `hydrate()`** — devices that signed in cross-app BEFORE this fix
    still hold a valid token and would otherwise 403 on every screen with no route back to login. The admin
    console does the same on `loadSession()` and now sends `app: 'admin'` (its login-time role check predates
    this and stays).
  - **The 403 message is deliberately ROLE-BLIND** (decision 2026-09): "This number can't sign in here.
    Please check that you're using the right Sua app." The refusal already implies "not a *this app* account"
    and that much is unavoidable, but naming the actual role on top would hand anyone holding the SIM a free
    account-type oracle — marking out **staff numbers** in particular. The role IS recorded server-side (warn
    log + the `user.login_rejected_wrong_app` audit row), where ops needs it. `wrongAppMessage()` therefore
    takes **no argument**, so a role cannot be leaked back by accident, and `auth.e2e`'s
    `expectGenericRejection` asserts the body matches /right Sua app/ and does **not** match
    /tutor|teacher|parent|admin|console/.
  - **UX:** both login screens show an *info*-toned note — the server's role-blind sentence plus a **static
    client-side hint** ("Sua Parent is for families; Sua Teacher is for tutors"), which names both apps
    without revealing which one this number is. That copy lives in the client on purpose: the server must
    stay role-blind, so it cannot say which app to use. **Log in** is hidden once rejected — retrying the
    same number cannot succeed — via `isWrongAppError` (a 403 from `/auth/otp/verify` is unambiguous; that
    route has no guards).
  - **Verified against a live API + the real UI**, not just tests: registered a real tutor, drove the Parent
    web app through phone → OTP → Log in → got the message and stayed on `/login`; a real parent signs
    straight through to the Parent home. Plus `auth.e2e` **8 → 14** (both directions 403; each app's own
    account 200; **the code survives a wrong-app rejection**; staff barred from the mobile apps and non-staff
    from the console; no-`app` still works; contradictory registration 400) — the three cross-app cases were
    confirmed to FAIL with the guard removed — and mobile-core `store.test.ts` (**16 → 21**). Full sweep:
    `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 95, shared 36, admin 38, mobile-core 21) ·
    **full e2e 24 suites / 172 tests** · `pnpm build`.

- **Differentiating the two apps (DONE).** Follow-up to the cross-app login fix: past the launcher icon the
  two apps were *identical* — same palette, same type, same tab labels, and login screens that diffed to a
  single comment line. Nothing in either app said which app you had opened, which is how a tutor got all the
  way to a Parent-app sign-in before anything went wrong. Four user decisions (2026-09), all client-side:
  - **Accent-only visual split.** Both apps keep the one design system (green/cream surfaces, Bricolage/
    Hanken, the whole shared `ui` kit) and differ by the accent their icons already imply: Teacher = the
    artwork's **gold**, Parent = its **coral**. `APP_ACCENTS` in `theme/app-accent.ts`; `applyAppTheme(app)`
    installs it from `createRuntime`, which runs at module load in each app's `src/runtime.ts`.
    The token set grew — `accentInk` (text on a solid accent) and `accentBorder` replace hexes that were
    **hardcoded gold** inside `Button` (`#3A2C08`), `InfoCard` (`#F1DFB0`) and the Paper theme's
    `onSecondary`; plus **`rating`**, pinned to gold in *both* apps, because a star rating is a universal
    signal and coral stars would read as an error.
  - **The coral is `#C85126`, deliberately deeper than the icon's `#FD6343`.** `accent` carries white label
    text; the bright brand coral reaches only 2.98:1 against white, `#C85126` reaches 4.51:1. The bright
    coral stays in the icon artwork, where it carries no text.
  - **⚠️ The mutation approach has one sharp edge, and it bit.** `applyAppTheme` only reaches colours read
    at **render** time. `StyleSheet.create` at module scope, and `Record<Tone,string>` lookup tables, capture
    `colors.accent` when the module is *imported* — which for `theme/paper.ts` and `ui`'s `TILE_BG`/`TILE_FG`
    is before any app code runs. The first cut therefore rendered the Parent app's accent tiles **gold**, and
    `pnpm typecheck`/`lint`/`test` were all green: it was caught only by sampling **rendered pixels** in a
    browser. Fixed by making the Paper theme lazy (`getPaperTheme()`) and the tile colours functions
    (`tileBg`/`tileFg`), and by deleting a dead `styles.btnAccent`. **`theme/app-accent.test.ts` now fails
    the build if any top-level declaration reads an accent token** — verified by reintroducing the capture and
    watching it name the file and line.
  - **Each app names itself on the auth screens.** New shared **`AuthBrand`** (mobile-core `brand/`) renders
    the logo plus "SUA TUTOR · FOR TUTORS" / "SUA PARENT · FOR FAMILIES", replacing the bare `<Logo>` on all
    six login/register/welcome screens. It reads the app from the provider (`useAppKind()`, new `app` on
    `CoreContext`).
  - **Wrong-app recovery.** New **`WrongAppHelp`** replaces the hidden *Log in* button with "Open Sua Tutor" —
    deep-links `suatutor://` if installed, else the Play listing, else toasts what to search for.
    `app-identity.ts` holds the per-app name/audience/scheme/package; **`iosAppId` is null until first
    submission** (an App Store link needs Apple's numeric id) so iOS falls back to the search hint. It offers
    **every other** mobile app rather than the right one — the server's rejection is role-blind, so the client
    genuinely does not know which app the number belongs to, and this keeps it that way.
    Deliberately no `Linking.canOpenURL`: on Android that needs the scheme in the manifest `<queries>`, and a
    false negative would skip an app the user actually has.
  - **Renamed "Sua Teacher" → "Sua Tutor"** (`app.json` `name`, and `scheme` → `suatutor`, which is safe —
    `STUDENT_JOIN_LINK_BASE` is an https URL, not a scheme). **Left alone on purpose:** the Android package
    and iOS bundle id (permanent once a store listing reserves them) *(both renamed to `com.nesisoftinc.suatutor`
    since, before any listing existed — see "Tutor identifiers renamed")*, the workspace name `@sua/teacher` and its
    directory, and `users.role = 'teacher'`. None are user-visible. (The Expo **slug** was migrated to `sua-tutor`
    later — see the slug-migration entry below; it could not simply be renamed.)
  - **Verified in the real UI, since typecheck could not see the accent bug:** parent login reads
    "SUA PARENT · FOR FAMILIES", tutor login "SUA TUTOR · FOR TUTORS"; a tutor refused by the Parent app gets
    the role-blind message + "Open Sua Tutor"; and DOM colour sampling on the authenticated home of each app
    confirms coral `#C85126` in Parent with no gold, gold `#E0A33B` in Tutor with no coral. Full sweep:
    `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 95, shared 36, admin 38, mobile-core **23**) ·
    **full e2e 24 suites / 172 tests** · `pnpm build`. On-device (launcher name, native splash, the deep-link
    hop between installed apps) still needs an Expo Go / EAS build pass.

- **Tutors are told WHY they aren't in parent search (DONE).** A verified tutor with no weekly availability is
  silently absent from `GET /teachers` — no error, nothing in the app, just no bookings ever arriving. The only
  hint lived on Profile, so a tutor had to go looking for it. **Client-only; no API/DTO/schema change.**
  - **The narrow fix would have been wrong.** Discovery requires **all five** of: `verificationStatus='approved'`
    · `acceptingBookings` · `user.status='active'` · **≥1 availability window** · **≥1 priced level**
    (`listPublic` + `enrichPublic`, `teachers.service.ts`). Nudging only about availability would let a tutor set
    their timetable, still not appear (no priced level — reachable, since the `/levels` editor is replace-all and
    can be emptied after approval), and hit the same wall one step later.
  - **One source of truth:** `mobile-core/src/discovery/visibility.ts` — `discoveryBlockers(profile)` mirrors the
    server gate and returns the reasons in fix order (`no_levels` → `no_availability` → `paused`), and
    `visibilityHint()` turns them into one card's copy. Pure TS, so it is **unit-tested** (8 cases) in the node
    env. `user.status` is deliberately absent: a suspended account 401s at the JWT layer, so a tutor can never be
    looking at their own app in that state. **Keep it in lock-step with `enrichPublic` — a gate added there and
    not here tells tutors they are live when they are not.**
  - **Teacher Home** gains the card as item 3, after the unverified nudge and the dispute/amendment alert but
    **above the day's sessions** (nothing else on that screen will ever fill up until it is fixed). It reads from
    the existing `useProfile()` — `TeacherProfileDto` already carries `levels` + `availabilityWindows`, so no
    extra request. `not_approved` is filtered out because card 1 already covers it. Copy leads with the
    **consequence** ("You're not appearing in search yet"), not the task; a self-pause gets neutral styling +
    wording, since it was deliberate.
  - **Profile now shares that logic** (its hand-rolled `needsAvailability` is gone) and drops its redundant
    `useAvailabilityWindows()` request — both editors invalidate `qk.profile`, so the DTO is already fresh.
  - **Fixed a lie the change exposed:** the "Available for new bookings" row said *"You appear in search and can
    be booked"* whenever the toggle was on — including for a tutor with no timetable, who appears nowhere. It now
    reports the real state ("Not in search yet — finish the setup above").
  - **Verified on the running app** against a live API, walking a real tutor account through all five states:
    approved + no windows → availability copy, taps through to `/availability`; approved + no levels + no windows
    → the combined message; fully set up → **no card**; self-paused → neutral "New bookings are paused";
    unverified → only "Finish your verification" (no double nudge). Sweep: `pnpm -r typecheck` (6) · `pnpm lint`
    (6) · unit (api 95, shared 36, admin 38, mobile-core **31**) · full e2e 24 suites / 172 tests.

- **Preview builds with app-named artifacts (DONE).** `pnpm build:preview` builds both apps on EAS and saves each
  artifact as `mobile/dist/sua-parent-preview-v1.0.0-<id>.apk` / `sua-tutor-preview-…apk`. Notes:
  - **EAS cannot name a cloud build's file.** `eas build --output` is documented as *"Output path for local
    build"* only, and `eas build:download` picks the name itself. So `mobile/scripts/build-preview.mjs` runs the
    build, reads the artifact URL from `eas build:list --json`, and `curl`s it to a name built from app +
    profile + version + short build id. **The file name is the whole reason the script exists.**
  - **The build step is deliberately interactive** (no `--json`): `--json` implies `--non-interactive`, and a
    first-ever build has to prompt to generate the Android keystore, so it would just fail. The JSON comes from
    the separate `build:list` call afterwards.
  - **`android.buildType: 'apk'` pinned on the `preview` profile of both `eas.json`s.** `distribution: internal`
    probably defaults to APK, but `docs.expo.dev` is egress-blocked from the dev container so it could not be
    confirmed — and an `.aab` can't be sideloaded, which is the entire point of a preview build. Explicit beats
    inherited here.
  - **The `build:list` JSON shape is not a public eas-cli contract**, so `findArtifactUrl` scans recursively for
    the first `https` URL ending `.apk/.aab/.ipa/.tar.gz` (preferring `applicationArchiveUrl`/`buildUrl`) and
    **prints the raw payload** if it finds none, rather than silently producing no file.
  - **`--app tutor` is accepted for the `teacher` workspace** (the workspace name stays `teacher`; the app and
    the file say tutor). Also `--profile`, `--platform`, `--out`, and `--skip-build` to re-download the latest
    finished build without rebuilding.
  - **Not runnable from this container** — EAS cloud builds need an Expo login and there is none here, so the
    script fails fast with the exact `eas-cli login` / `EXPO_TOKEN` commands instead of dying mid-build. A
    LOCAL build is not an option either: there is no Android SDK (`ANDROID_HOME` unset, no `sdkmanager`/`adb`)
    and no prebuilt native dirs, and `eas build --local` still resolves the project through the API.
  - **Auto-runs `eas init` for an unlinked app.** The tutor app has no `extra.eas.projectId` (removed for the
    slug migration), so `eas build` would stop halfway to prompt; the script now detects that via
    `easProjectId(appJson)` and runs `eas init` first, so one command still does the whole job.
  - **Entry-point guard fixed:** it ran `main()` whenever `process.argv[1]` was absent (`node -e`, some
    importers), i.e. a bare import could fire a real build. Now compares `import.meta.url` against
    `pathToFileURL(process.argv[1])` and treats "no argv[1]" as *not* a script invocation.
  - **⚠️ The script was broken on Windows, and misdiagnosed itself.** `spawnSync('npx', …)` cannot run
    `npx.cmd` without **`shell: true`** — since the CVE-2024-27980 fix Node refuses to spawn `.cmd`/`.bat`
    directly, so it failed before eas ran and returned `status: null`. `requireLogin` read that as
    `status !== 0` → "Not logged in", so a **logged-in user was told to log in, repeatedly, and re-logging in
    never helped**. Every eas call went through the same helper, so the whole script was dead on Windows.
    Fixes: `shell: process.platform === 'win32'` on both spawns (safe — no argument there ever contains a
    space); "logged out" is now recognised **only** by eas's own "Not logged in" text, with any other failure
    reported as *"Could not run eas-cli (exit N)"* plus what it printed; and the account name is parsed by a
    tested `whoamiName()` that skips eas-cli's node deprecation warnings. **Lesson: never infer a semantic
    failure ("logged out") from a non-zero exit code — a process that never started looks identical.**
  - **The download no longer shells out to `curl`** (`download()` uses Node's `fetch` + a streamed
    `pipeline`): curl is not guaranteed on Windows, a path like `C:\Users\Home PC\…` would need quoting
    under `shell: true`, and a non-2xx now throws so a 404 page can't land named `.apk`. A failed download
    removes the partial file rather than leaving something that looks like a build.
  - **Tests:** `mobile/scripts/build-preview.test.mjs` (7, node's built-in runner) covers the URL scan + every
    filename case. `mobile/scripts` is not a workspace package so `pnpm -r test` never reached it — root `test`
    is now `pnpm -r test && node --test mobile/scripts/build-preview.test.mjs` (an explicit path, not a glob:
    cmd.exe doesn't expand globs and this repo has Windows contributors). `mobile/dist/` is gitignored.

- **Expo slug migrated `sua-teacher` → `sua-tutor` (DONE — new project linked and built).**
  Closes the last identifier that still said "teacher" where users could see it (the expo.dev project + build
  pages). Notes:
  - **An Expo project's slug CANNOT be renamed** — verified by reading the installed eas-cli 23.2.0, since
    `docs.expo.dev` is egress-blocked from the dev container. The API's update mutation `AppDataInput` accepts
    only `id`/`privacy`/`internalDistributionBuildPrivacy` (no slug, no name); the slug is fixed at creation
    from `AppInput.projectName`. My earlier note claiming you could "rename the EAS project in the Expo
    dashboard" was **wrong** and has been corrected in the store doc.
  - **Worse, a local-only edit gets reverted.** `getProjectIdAsync` hard-errors when the linked project's slug
    differs from `app.json` ("Slug for project identified by `extra.eas.projectId` … does not match"), and
    `ensureOwnerSlugConsistencyAsync`'s only offered fix is `modifyExpoConfigAsync(… { slug: correctSlug })` —
    i.e. it overwrites the **local** value from the remote. The remote always wins.
  - **So the slug changes only by moving to a NEW EAS project.** `mobile/apps/teacher/app.json` now has
    `slug: 'sua-tutor'` and **`extra.eas.projectId` removed** — with no id present, `eas init` creates
    `@nesisoft-inc/<slug>` (`projectName = validSlugName(exp.slug)`, hence slug-first) and writes the new id
    back. **DONE (2026-09):** `eas init` created `@nesisoft-inc/sua-tutor` = **`4e780ee2-ddb3-41da-9ce3-860e88889db7`**, now committed in
    `app.json`, and a preview APK built against it.
  - **Commit the id `eas init` writes — that is the whole point.** `build-preview.mjs` auto-runs `eas init`
    whenever `extra.eas.projectId` is absent, so leaving it uncommitted means the next fresh clone silently
    links a **third** project with yet another keystore. The id lived only on the developer's machine for a
    day, which is exactly the window this failure mode needs.
  - **Costs, all documented in `SUA-STORE-SUBMISSION.md` §1a:** build history stays on the old project
    `7cf75b32-ff3d-469b-8404-8076c65eb7e6`; the first build on the new project generates a **different Android
    keystore**, so a tester holding an older preview APK must uninstall first (Android refuses an update signed
    by a different key) — `eas credentials -p android` → Download keystore, then set it up from
    `credentials.json` on the new project if that matters; and `appVersionSource: 'remote'` restarts the
    `versionCode` counter (harmless pre-launch, would be rejected by Play post-launch).
  - **Unchanged on purpose:** Android package + iOS bundle id (`com.nesisoftinc.suateacher`) *(since renamed
    `com.nesisoftinc.suatutor` — see "Tutor identifiers renamed")*, the pnpm workspace `@sua/teacher` and its
    directory, and `users.role='teacher'`.

- **Parents are told what to pay and when; check-in redesigned around an explicit choice (DONE).** Two reported
  problems, one small additive endpoint plus client work.
  - **The money one:** Sua bills monthly in advance, but nothing on any screen said so. Funding sat behind
    **Wallet → a booking → its detail**, and the only nudge was the `escrow_funding_due` notification, which is
    easy to miss. A parent could not answer "do I owe anything, and by when?" without opening each arrangement
    in turn. `ContractEscrowDto` already carried everything needed (`dueMinor`, `dueOn`, `overdue`, `paused`,
    `unfundedSessions`) — it was simply unreachable.
  - **New `GET /me/escrow`** (`MyEscrowController`, `@Roles('parent','teacher')` →
    `EscrowLifecycleService.listForParty`) returns every **live** (`trial`/`active`) contract the caller is a
    party to, worst-first (paused → overdue → due). A tutor gets it too — they have the same question about
    the month behind their lessons. `ContractEscrowDto` gains optional `teacherName`/`wardNames` (set only by
    this list endpoint): a contract UUID is not something a parent can act on.
  - **Ward names come from `contract_subjects`, NOT `contract_wards`** — under the per-session model that is
    the per-ward billing line, so it exists for anything that can be owed on, and it is the same table the
    amount is computed from. (`contract_wards` carries the multi-ward discount and is not always seeded; the
    e2e caught this.) Counterpart names + wards are batched — never per contract.
  - **Client:** shared `billing/` module in mobile-core — pure `billingPrompt()` picking the single most urgent
    thing to say (unit-tested, 9 cases) + a `PaymentDueCard` whose CTA **funds the month directly** rather than
    routing three screens deep, since being hard to find was the whole problem. Placed at the **top of parent
    Home**; renders nothing when everything is paid. `formatDueDate` parses the `YYYY-MM-DD` parts by hand —
    `new Date('2026-09-12')` is UTC midnight and renders as the 11th anywhere behind UTC, and a payment
    deadline must not drift; it also keeps the output day-first regardless of device locale.
  - **The check-in screen was genuinely broken** (user screenshot): it stacked the scanner and the code field
    as two separate cards inside `GreenScreen`, whose body was `flex:1` + `justifyContent:'center'` with **no
    scrolling** — so anything taller than the viewport was clipped at BOTH ends. The heading disappeared off
    the top and the code field ran off the bottom, and the camera-permission notice (which appears inline) made
    it worse.
  - **Two fixes, both needed.** (1) New shared **`CheckinCapture`** — a `Segmented` **"Scan QR | Enter code"**,
    one at a time, so the user actually chooses instead of being shown both; it opens on **Enter code** when the
    camera is hard-denied, so nobody lands on a dead scanner mid-lesson. (2) **`GreenScreen` now scrolls**
    (`ScrollView` + `flexGrow:1` content container) — short content still centres, tall content scrolls instead
    of vanishing. Both apps' session screens use it; `ManualCodeEntry`/`CheckinScanner` stay exported and are
    still the building blocks.
  - **Verified in the running app** against a live API with a seeded live contract: parent Home leads with
    "GH₵360.00 is overdue · This month's lessons for Ama aren't paid for yet" + a **Pay GH₵360.00 now** button;
    the check-in screen renders as one card with the Scan/Enter choice, and the heading stays on-screen and the
    submit button stays reachable at **both** a 900px and a 560px viewport (the clipping regression). Sweep:
    `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 95, shared 36, admin 38, mobile-core **40**) ·
    **full e2e 24 suites / 173 tests**.

- **The child's join link now leads somewhere real — the API serves the page (DONE).** A parent shared a
  student-join link and the child's browser got `DNS_PROBE_FINISHED_NXDOMAIN` for `sua.gh/join/<code>`.
  `STUDENT_JOIN_LINK_BASE` defaulted to a hardcoded **`https://sua.gh/join`**, a domain that does not resolve,
  and it was never set on Render — so **every link ever handed to a child was dead**. There is no web front
  end to point it at either. **No schema change.**
  - **The API serves the page**, exactly as it already serves `/legal/:type` for the store-required policy
    pages: new **`GET /join/:code`** (public, unguarded, throttled 30/min) in a `StudentJoinPageController`.
    No new service to deploy — which matters because the whole stack is one Render blueprint.
  - **The link is built from the request's own origin** (`x-forwarded-proto`/`x-forwarded-host`, read
    explicitly — behind Render's proxy the socket is plain HTTP and `req.protocol` would say `http`). So it is
    correct on localhost, on Render and anywhere else **with nothing to configure**; the existing deployment is
    fixed without touching the dashboard. `STUDENT_JOIN_LINK_BASE` now defaults to **empty** and is an
    override, not a requirement. The Host header is spoofable, but the only person who sees the link is the
    parent who asked for it, and redemption is still validated server-side against Redis.
  - **Rendering the page does NOT redeem the code.** It is single-use, and a link pasted into WhatsApp is
    fetched by a preview crawler before the child taps anything — that would spend it. Joining is an explicit
    button that posts to the public `POST /sessions/student-join`. e2e pins this (two GETs, then a redeem that
    still succeeds).
  - **⚠️ `helmet()`'s CSP (`script-src 'self'`) silently killed the first version.** The page had an inline
    `<script>`, so the Join button did nothing — and **`page.on('pageerror')` does not catch CSP violations**
    (they are console errors), so the browser check looked clean while the button was dead. Fixed by serving
    the behaviour from **`GET /join/app.js`**, declared BEFORE `:code` so the param route cannot swallow it and
    return HTML as JavaScript. The strict policy is untouched. The code is read from `location.pathname`
    rather than interpolated, so no user-controlled value is ever written into executable script.
  - **`VirtualJoinResponse` gains `externalLink`**, and `applyVirtualJoin` now resolves the room on **every**
    join rather than only the one that opens the session. Without it a child redeemed the code, was marked
    present, and was left on a dead end with no way to reach the lesson.
  - **Dead constant removed:** `mobile-core/src/config.ts` exported its own `STUDENT_JOIN_LINK_BASE` with the
    same broken default and **nothing read it** — the API returns the full link.
  - **Verified against a live API + a real browser**, not just tests: the link renders as
    `https://sua-api-poeu.onrender.com/join/<code>` under Render's proxy headers; the page loads, the button
    redeems, and "Open the lesson" carries the tutor's actual Meet URL; an expired code shows "Invalid or
    expired join code". Sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 95, shared 36, admin 38,
    mobile-core 40) · **full e2e 24 suites / 176 tests**.

- **Local setup guide (`docs/SUA-LOCAL-SETUP.md`) — DONE.** The README's quick start was stale (it named a
  `@sua/mobile` package that has not existed since the two-app split) and there was no single place describing
  how to bring the whole stack up on a fresh machine. New doc covers prerequisites (Node 22 via `.nvmrc`,
  `corepack enable` → pnpm 10.33.0, Docker), `docker compose up -d` (Postgres 5432 with `sua` **and**
  `sua_test`, Redis 6379, MinIO 9000/9001 + the auto-created `sua-kyc` bucket), migrations, and one command per
  process — API `:3000`, admin `:5173`, Sua Tutor Metro `:8081`, Sua Parent Metro `:8082` — plus tests/build, the
  physical-phone caveats, and a symptom→fix troubleshooting table. Two details worth knowing:
  - **`pnpm --filter @sua/shared build` is REQUIRED before either mobile app starts.** Metro has no alias for
    `@sua/shared` (only `watchFolders` + `nodeModulesPaths`), so it resolves the workspace symlink to
    `package.json` `main` = `dist/index.js` — and `dist/` is gitignored, so a fresh clone has nothing to load.
    Confirmed there are real *runtime* imports on every screen's path (`mobile-core/src/api/client.ts`,
    `utils/format.ts`), not just `import type`. The **API** (`tsconfig-paths` → `packages/shared/src`) and
    **admin** (Vite alias → src) do NOT need it.
  - **Documented commands drop the `--` separator.** Verified by probe: `pnpm [--filter X] <script> --flag value`
    forwards dashed flags to the script untouched (pnpm does not swallow them), whereas `pnpm <script> -- --flag`
    passes a **literal `--` through to the script's argv** — harmless for the hand-rolled `indexOf('--flag')`
    parsers (`admin:create`, `build-preview.mjs`) but junk to hand jest. `start-expo.mjs` shows this plainly:
    `start -- --go` becomes `expo start --port 8082 -- --go`.

- **Tutors are nudged to set a meeting link (DONE).** Follow-up to the join-page fix: **Sua does not create
  meeting rooms.** There is no Google Meet / Zoom integration — the tutor pastes a URL into a free-text field
  validated only as an openable http(s) URL (`VirtualOpenDto.externalLink`, `@IsUrl`). So a virtual lesson is
  only ever as reliable as the tutor remembering to set one, and until they do the family sees "Your tutor has
  not shared one yet" with nothing to open. **Client + one notification template; no schema change.**
  - **Reminder-time nudge.** `runDueReminders` now resolves each due session's contract room (one batched
    query, `contractLinks`, mirroring `SessionLifecycleService`'s "most recent `session_opened` payload"
    inheritance) and sends the tutor **`meeting_link_missing` in place of** the generic `session_reminder` when
    a virtual lesson has no room. **The family still gets the ordinary reminder** — a missing link is the
    tutor's job to fix, not an alarm for the parent. `notifyBoth` gained a `teacherTemplate` override for
    exactly this "one party has something to DO" case.
  - **`meeting_link_missing` is CRITICAL** (→ Hubtel SMS fallback): a tutor who has not opened the app is
    precisely the tutor who has not set a link, and the lesson fails without it.
  - **Teacher Home card** (item 3, above the day's sessions) when the next upcoming virtual session has no
    `externalLink`, tapping through to that session. No new API call — `SessionDto.externalLink` is already
    resolved by `enrich`, and because it is **inherited per contract** the card only fires for a room that
    genuinely does not exist yet. The teacher inbox already deep-links any notification carrying a `sessionId`,
    so `meeting_link_missing` routes to the session with no routing change.
  - **Verified in the running app + a regression check:** the tutor's Home shows "Add your meeting link — Your
    next online lesson has no link yet" and the card **disappears** once the contract has a room (checked both
    ways against a live API). The e2e was confirmed to FAIL with the nudge disabled. Sweep: `pnpm -r typecheck`
    (6) · `pnpm lint` (6) · unit (api 95, shared 36, admin 38, mobile-core 40) · **full e2e 24 suites / 177
    tests**.
  - **Deliberately NOT done:** real Meet/Zoom provisioning (Google Calendar API per session — a Workspace
    account, OAuth and a per-session call; a project of its own). Revisit only if tutors keep forgetting even
    with the nudge.

- **Home stops claiming things it doesn't know yet (DONE).** A parent with two children and a booked session
  saw **"Add your first child"** for the first ~1.8s of every cold start, then it flipped to their real
  sessions. Root cause is one line of shape, repeated: `(wards.data?.length ?? 0) === 0` conflates **"no
  children"** with **"we haven't loaded yet"**. Nothing persists the query cache (it is an in-memory
  `QueryClient`, no persister), so on every launch `data` is `undefined` for every query and the empty state —
  a *first-run* message — is what renders. **Client-only; no API/DTO/schema change.**
  - **The tutor app had the same bug and worse.** `approved = (status.data?.verificationStatus ?? …) ===
    'approved'` is `false` while loading, so an **approved** tutor was shown the badge "Verification in
    progress" **and** the card "Finish your verification" on every launch, plus the H1 "there" and
    `Sessions 0 / Levels 0 / Set your per-session rates`. Same one-line shape, alarming content.
  - **`loadState(...queries)`** (`mobile-core/src/query/load-state.ts`, pure + unit-tested) is the fix's single
    idea: a branch that reads query data gets `'loading' | 'error' | 'ready'`, never a decision made from
    absent data. `'error'` **outranks** `'loading'` — queries retry once, so an errored query is finished and a
    sibling cannot rescue the branch; a skeleton that never resolves is worse than an honest message. An error
    that still holds **cached** data is `'ready'`: stale real data beats a wrong empty state. `[]` is a decided
    answer, `undefined` is not — that distinction is the whole bug.
  - **`Skeleton` + `SkeletonCard`** added to the `ui` kit (opacity pulse; `useNativeDriver` is off on web,
    which has no native animated module). `GreenHeader.title` widened from `string` to `ReactNode` so a
    placeholder can stand in for the H1 instead of flashing "Your family" → "The Mozu home".
  - **Rule for this screen shape:** an empty state, a zero balance, a "not verified" badge and a "set this up"
    prompt are all *claims about the user's data*. Render a placeholder until the data backing the claim has
    arrived. Both homes now do; the money card (`PaymentDueCard`) already rendered nothing while loading.
  - **⚠️ Verified by sampling the rendered DOM over the load window, not by tests** — typecheck, lint and the
    unit suites were all green **with the bug present**, exactly like the per-app accent bug. A stub API with
    a 1800ms delay on `/parents/me/wards` + `/sessions/me` (and `/teachers/me` + `/status`) plus a seeded
    `sua.session` in localStorage reproduces a real cold start in the web bundle; a 60ms poll then prints the
    state timeline. **Before:** `t+489ms ❌ "Add your first child" + ❌ H1 "Your family"` → `t+2328ms` real
    content; tutor `t+518ms ❌ "Finish your verification" + ❌ "Verification in progress" + ❌ H1 "there"`.
    **After:** `t+493ms skeleton` → `t+2330ms` real content, and the empty/unverified states never render.
    Both were re-run with the fix stashed to confirm the repro. Sweep: `pnpm -r typecheck` (6) · `pnpm lint`
    (6) · unit (api 95, shared 36, admin 38, **mobile-core 47**).
  - **Optional follow-up, NOT done: persist the query cache** (`@tanstack/react-query-persist-client` + an
    AsyncStorage/localStorage persister) so a relaunch paints the *last known* content instantly instead of a
    skeleton. It needs a new dep and means a launch can briefly show stale data, so it is a product call —
    the skeleton is what makes the current behaviour correct either way. *(done since, with no new dependency and
    for low-risk screens only — see "Saved data between launches")*

- **The meeting point — where an in-person lesson happens, and the two parties' numbers (SLICE 1: schema +
  API + policy; clients DONE in Slice 2 below).** An app tester asked the question that exposed it: *"I don't know
  where they live, so where do I go?"* A verified tutor accepted an in-person contract, had a confirmed timetable, and
  the product never told them the address. Virtual lessons got a meeting link; **in-person got nothing** —
  that asymmetry was the whole bug. Migration **`0013`**.
  - **The data was already half-there and stranded.** `parent_profiles.address_line/city/region` exist and the
    parent Profile screen collects them — but tracing every reader of `ParentProfile` found only the parent's
    own `GET /parents/me`, the DSAR export and the erasure scrub. **No teacher-facing endpoint returned it.**
    It was also `@IsOptional`, so often blank. And the one workaround people would find is half-broken:
    `maskPii` passes an address through (verified: 0 redactions) but **redacts phone numbers**, so a tutor
    could not ring to ask for directions.
  - **Money consequence, not just annoyance:** a tutor who cannot find the house marks `no_access` → 30%
    compensation from escrow. A missing address bills the family for a lesson that never happened.
  - **⚠️ THIS REVERSES A LOCKED PRIVACY DECISION, with explicit approval (2026-09).** The old rule was
    "coarse geohash only, never precise coordinates". Four user decisions drove the design: coordinates
    (device GPS **and** a draggable map pin), disclosed **on confirmation**, phone numbers **both ways**, and
    a phone tap opens the dialer.
  - **The published policy said the opposite, in four places** — `privacy-policy.md` L34 + L64 ("we do not
    store your home address or precise coordinates"), L67 ("contact details cannot be exchanged"), and
    `terms-of-service.md` L82 ("keep communication inside Sua… deliberate"). Both documents were
    `version: 2026-01-01` and **every consent row is stamped with it**, so this is a MATERIAL change to
    processing, not a text edit. Both are rewritten and bumped to **`2026-09-10`**, and existing users must
    **re-consent** (below).
  - **`MeetingPointService` is the ONLY place either is disclosed**, deliberately — one readable rule instead
    of it being re-derived per screen. `GET /contracts/:id/meeting-point` (either party) +
    `PUT /contracts/:id/location` (parent only). The gate: **`confirmed_by IS NOT NULL`** *and* status ∈
    `pending|trial|active`.
    - `confirmed_by`, not "a contract row exists": an unconfirmed booking is a scaffold the parent can
      abandon — nobody has agreed to meet. `pending` is included **only** alongside a non-null `confirmed_by`,
      because the lifecycle sweep advances to `trial` asynchronously and a just-confirmed tutor must not be
      blind for that window.
    - **`suspended` is excluded** — the safeguarding freeze. A tutor under review stops seeing where the child
      lives immediately, without waiting for an outcome. This is the sharpest case and it has its own e2e.
    - A non-party gets **403** on read; a tutor writing a location gets **404** (a non-owner must not learn the
      contract exists, and a tutor must never write the place they are sent to).
  - **Per CONTRACT, not per parent:** the venue is not always the home (a grandparent's house, a library), and
    it mirrors how the virtual meeting link is already scoped.
  - **Audit + transparency:** every **tutor** read writes `contract.meeting_point_read`; the parent's own reads
    are not recorded (looking at your own home is not a disclosure). The audit row carries
    `{hasLabel}`/`{hadLocation}` and **never the coordinates** — an audit trail of who did what must not
    become a second copy of the data it protects (e2e asserts the plaintext is absent). The parent is told
    **once, at confirmation** (`contact_shared` from `BookingMatchService.confirm`) — not on their own
    pin-drop, which would double-notify them about their own action.
  - **`isPlausibleCoordinate`** (shared, unit-tested) rejects 0,0 **by name**: it is ~380km off the coast,
    close enough to look real on a map of Ghana, and it is what a device returns when it never got a fix.
    A DB CHECK (`contracts_location_complete`) also forbids a half-set pair — one axis alone would send a
    tutor to the equator.
  - **Navigation needs no API key** — `geoUri()`/`mapsUrl()` in shared. Only the in-app *map picker* needs a
    Google Maps SDK key (`expo-maps`); `expo-location` "use my current location" needs none. Both are SDK-57
    bundled (`expo-location ~57.0.2`, `expo-maps ~57.0.0`).
  - **`lesson_location_needed`** mirrors `meeting_link_missing` in the reminder sweep — but **reversed**: here
    the PARENT must act, so they get the actionable prompt and the tutor gets the ordinary reminder.
    `notifyBoth` gained a `parentTemplate` override to match the existing `teacherTemplate`. Critical
    (SMS fallback) because without it the tutor has nowhere to go; `contact_shared` is deliberately NOT
    critical — a transparency notice read in your own time must not spend the gateway minute-budget that OTP
    logins share.
  - **Re-consent (`ReconsentService`):** `GET /me/consents/status` + `POST /me/consents/reaccept`. A consent is
    stored **per (type, version), never updated in place** — the history of what someone agreed to is the
    record's whole point. **Every outstanding type must be named**: accepting revised Terms while declining the
    revised Privacy Policy is not a state the product has, so a partial accept is a 400. Withdrawn consents
    don't count. Idempotent on retry. Versions are ISO dates so the **max** is taken, not the newest row — an
    out-of-order backfill must not read as a downgrade.
  - **Trust / off-platform, per the user's third point.** Revoking access is necessary but **weak, and the doc
    says so plainly**: once a tutor has been to the house, that is knowledge no app setting takes back. So the
    policy leans on what actually works — the disclosure is *visible* (the parent is told), *logged* (who had
    it, from when), *scoped* (assigned tutor, live contract only), and the Terms gained a
    **non-circumvention clause** plus a "contact details are for arranging lessons" clause. New Privacy §3b
    spells out what each side **loses** off-platform (escrow, refunds, dispute cover, verified check-in vs.
    guaranteed payment, the 30% wasted-trip compensation, and any record the tutor was ever there).
  - **Verified against a live Postgres 16 + Redis** (Docker unavailable; ran natively from
    `/usr/lib/postgresql/16` as the `postgres` user, data dir under `/var/lib/postgresql`). New e2e
    `meeting-point.e2e-spec` (13) walks the entire gate; **the three gate tests were confirmed to FAIL with
    `isDisclosed` stubbed to `true`** — note the first attempt at that check reported "Tests: 0 total" because
    the stub broke compilation, i.e. a *filtered* signal looked like a pass (same lesson as the Windows
    `build:preview` misdiagnosis: never read a semantic result out of a non-zero/absent exit). Both legal pages
    were rendered through the real `renderPolicyPage` — **2ms, 6 tables, no stale claim** — because the new
    §3a table sits exactly where the old parser hang lived. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint`
    (6) · unit (api 95, **shared 47**, admin 38, mobile-core 47) · **full e2e 25 suites / 190 tests**.
  - **✅ Render updated (confirmed 2026-10-31).** `POLICY_VERSION_TERMS`/`POLICY_VERSION_PRIVACY` are
    `sync: false` (dashboard-set) and both now read **`2026-09-10`** in production — verified against the live
    `GET /policies`, which serves terms and privacy at 2026-09-10 and child_safety at 2026-01-01, matching the
    `docs/legal/*.md` front matter exactly. The boot-time drift check is therefore silent and re-consent is
    reachable. **Do not re-set these.**
  - **SLICE 2 (clients) DONE** — see the next entry.

- **The meeting point — Slice 2 (the clients) + a CI fix: DONE.** The parent pins it, the tutor gets
  directions and a number, both apps gate on re-consent, and an operator can answer "who had my address?".
  Two new native deps (**`expo-location ~57.0.2`**, **`expo-maps ~57.0.0`**, both SDK-57 bundled) in the
  **parent app only**; one small additive admin endpoint; no migration.
  - **CI fix first (PR #121 came back red).** The workflow pinned `POLICY_VERSION_TERMS/PRIVACY` to
    `2026-01-01`, which overrode `setup-e2e`'s default — so CI served the old version while `docs/legal/*.md`
    declared the 2026-09-10 revision, failing the drift check and all four re-consent cases. The real defect
    was the version living in **three** places, so `setup-e2e.ts` now **reads it from each document's front
    matter** and the workflow no longer pins it. The drift check keeps its teeth (front matter vs the
    `**Version X**` line in the body) — confirmed by reverting the front matter and watching that test, and
    only that test, fail.
  - **GPS behind an interface, lazily imported** (`devices/location.ts`, the `DocumentUploader`/`PushSender`
    pattern): a static import of a native module is loaded by every route expo-router eagerly resolves, and
    one throwing import takes the whole app down — exactly what `expo-notifications` did in Expo Go. A fix
    coarser than **`ACCEPTABLE_ACCURACY_METRES` (200)** is not silently accepted: a 2km cell-tower fix looks
    confident on a map and would put a tutor in the wrong neighbourhood, so the parent is asked to nudge it.
  - **Both ways in, deliberately** (`LessonLocationPicker`): "Use my current location" needs **no API key**
    and is right whenever the parent is at home; the map is the **correction**, for the parent setting this
    up on a bus. **The map is gated on a configured Maps key** *(since: a key AND `extra.androidMapsEnabled`, off in
    both apps until Maps billing is enabled — see "The teacher app has its Maps key")*
    (`Constants.expoConfig.android.config.googleMaps.apiKey`) — without one Google's SDK still mounts and paints a
    **grey rectangle**, and a blank box that looks broken is worse than an honest "use the button above". Add the key
    → the map appears, nothing else to remember. `expo-maps` has no web build, so web takes the same path.
  - **`MeetingPointCard` fetches its own data**, because every **tutor** read writes an `audit_log` row: the
    request must happen when a tutor opens a screen, never speculatively from a list. Placed **above** the
    check-in action on the tutor's session screen (directions are needed *before* arriving); `showLocation`
    is false for a virtual session, whose contract may still carry an in-person line.
  - **Routing:** the picker is its own **contract-keyed** route (`/lesson-location/[contractId]`) — the
    booking detail is keyed by **booking** id, and the session screen only has a contract id, so a
    query-param on the booking route could not be reached from both.
  - **The re-consent gate fails OPEN, and that is the design.** `ReconsentGate` wraps each app's root
    `Stack` (so stack routes are covered too, not just tabs) and closes **only on a known answer** — while
    the status is loading or the request failed, the app runs normally. Blocking a signed-in user behind a
    network call would turn a dropped connection into "the app is broken", and we would be withholding a
    service they have already paid for to ask a question we can ask again next launch. On success the
    server's own answer is **seeded into the cache** rather than invalidated, so the gate cannot flash back
    over the app the user just unlocked. Exported from the package root, not `legal/index`, to avoid an
    import cycle (`reconsent` reads `PolicyDocument` from that barrel).
  - **The admin view is metadata ONLY — no coordinates, no phone number.** Privacy §3a says the location goes
    to "the matched tutor only", so putting it on a console screen would make the published text untrue. What
    §3a *does* promise is that Sua can name who looked and when, so `GET /admin/contracts/:id/
    meeting-point-access` returns exactly that (has-a-pin, has-a-note, currently-shared, and the tutor reads
    with names + timestamps), on a **separate controller** with its own guard so it can never be reached by
    relaxing the party-scoped one. Reading it is not itself audited (nothing personal is disclosed), and the
    trail deliberately **outlives the contract** — a concern is raised after an arrangement goes wrong.
  - **Verified in real browsers, not just by tests** (typecheck and lint were green through two earlier bugs
    of exactly this class): re-consent — outstanding → gate; **500 → app runs**; **30s hang → app runs**;
    nothing ticked → no POST; read a document and back; tick both → `{"types":["terms","privacy"]}` → app.
    Picker — save disabled with no pin, "use my current location" reads the browser fix and saves
    **`{latitude:5.6037, longitude:-0.187}`** unrounded, map correctly absent on web. Tutor session — pinned
    shows the label + **Get directions** (opens `https://www.google.com/maps/search/?api=1&query=5.6037,-0.187`)
    and **Call** (`tel:+233244556677`, captured via RN-web's `new URL()`, since it routes `tel:` through
    `window.location`); unpinned shows "ring the parent for directions". Admin card renders the trail with
    **zero coordinates**. All with 0 console errors.
  - **The no-coordinates assertion was checked adversarially** — adding a `location` field to the admin DTO
    fails that one test and no other.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 95, shared 47, admin **39**, mobile-core
    **53**) · **full e2e 25 suites / 193 tests** · `pnpm build` · `expo config` resolves the new
    `expo-location` plugin (iOS usage string + both Android location permissions).
  - **Status of the two items** *(corrected — the first one was wrong)*: (1) a **Google Maps SDK for Android**
    key is committed for **both** apps (`android.config.googleMaps.apiKey`), but its Google Cloud project
    `sua-gh` has **billing disabled**, so the map is gated **off** in both (`extra.androidMapsEnabled: false`)
    and has most likely never rendered — see "The teacher app has its Maps key". iOS needs no key (Apple Maps).
    (2) `POLICY_VERSION_TERMS`/`POLICY_VERSION_PRIVACY` are set to **`2026-09-10`** on Render and served as
    such (confirmed 2026-10-31) — **do not re-set these.**

- **Every refund now has a name, a queue and a phone number (DONE).** Refunds landed in `refund_clearing` and
  the MoMo reversal was "a manual ops step" — but **nothing recorded who was owed what**. Five code paths
  credited that account (dispute full/partial refund, contract cancellation, escrow surplus, admin escrow
  refund, no-match booking reject) and the only trace was a ledger line keyed by hold id. An operator opening
  the console saw a balance and no way to discover whose money it was. **No migration** — `payments` already
  has `payment_type='refund'` in `0001`, so an obligation is a pending refund payment row.
  - **`RefundsService`** (wallet): `recordOwed` is idempotent on the credit's own **`sourceRef`** (the same
    ledger reference the credit posted under), so a replayed refund owes the family once; `markPaid` posts
    `refund_clearing −X / momo_clearing +X` under `refund:paid:<id>`; `markFailed` moves no money.
    `summary()` reports **`driftMinor` = the `refund_clearing` ledger balance − what this queue accounts
    for**, which is the check that the worklist has not silently fallen behind the ledger.
  - **The parent is resolved inside `EscrowService.owe`, not passed in** — an optional `parentId` parameter is
    exactly how an obligation goes unrecorded again, which is the bug the worklist exists to close.
  - Obligations are recorded **inside** each settle transaction and notified **after** commit, so a
    notification write can never roll back money that already settled. `refund_owed`/`refund_paid` are both
    critical (SMS fallback). Endpoints: `GET /admin/refunds{,/paid,/summary}`, `POST
    /admin/refunds/:id/{mark-paid,mark-failed}` (mark-paid requires a `providerRef` — an untraceable "paid"
    is worse than none) and parent-facing `GET /me/refunds`. New admin **Refunds** route + nav.
  - **Verified:** `refunds.e2e-spec` (7) — with `recordOwed` neutered, **6 of the 7 fail** including the drift
    check. Admin screen driven in a real browser: renders the parent's name, phone, reason and amount; the
    mark-paid dialog **blocks** an empty reference and posts `{"providerRef":"MOMO-REF-9"}`; the drift banner
    fires when the ledger and the queue disagree. Sweep: typecheck (6) · lint (6) · unit (api 97, shared 47,
    admin 41, mobile-core 53) · **full e2e 26 suites / 200 tests** · build. (PR #126.)

- **Act 843: three published promises the code was breaking (DONE).** Each of these is stated plainly in
  `docs/legal/privacy-policy.md`, and each was false. **No migration.**
  - **"Check-in location: deleted automatically after 90 days."** The scrub only touched sessions with
    `settled_at` set, so a lesson that was **cancelled, expired, no-showed or ended in `no_access`** never
    settles and kept its coordinates indefinitely. Worse, a check-in writes the same fix into **three** places
    and only one was ever cleared: `sessions.open_lat/lng`, `session_events.payload.lat/lng` (written on the
    same transition), and `dispute_evidence.snapshot` (a copy of both, taken when a dispute opens).
    `RetentionService` now clears all three and runs the clock from **`scheduled_start`** — when the lesson
    happened — rather than from an accounting state. `jsonb - key` drops the keys outright instead of nulling
    them. A dispute that is still **open** is deliberately skipped: it is arguing about exactly those
    coordinates, and an open dispute past the window is an ops failure, not a retention case. The
    dispute-evidence pass is written in **TypeScript, not a jsonb expression** — the snapshot nests
    coordinates inside an events array, and a subtly wrong SQL expression on an irreversible scrub is a far
    worse failure than a loop over what is by nature a handful of rows. `purgeDue` now returns
    `{sessions, events, disputeEvidence}` (the admin Scheduler screen renders returned counts generically).
  - **"Lesson location … deleted when you delete your account."** `eraseUser` scrubbed the address on
    `parent_profiles` but never `contracts.location_lat/lng/label` (migration `0013`), so **precise home
    coordinates survived a right-to-erasure request**. Now scrubbed (scoped by `parentId`, so erasing a tutor
    never touches a family's pin) and reported as `contract_locations`. Also added to the DSAR export —
    filtered to contracts where the requester is the **parent**, so a tutor's export never carries a family's
    coordinates.
  - **"The app can produce a full export of what we hold about you."** Both apps fetched the whole DSAR
    payload and **threw it away**, showing a toast counting consents. The bytes now leave the app: new shared
    **`DataExportRow`** + `compliance/` module writes the JSON to the **cache** directory (not documents — it
    is a copy of everything we hold) and opens the system share sheet; web downloads it. New dep
    **`expo-sharing@~57.0.2`** (SDK-57 bundled, so Expo Go works). `exportFilename` dates the file by the
    **export's** `generatedAt`, not the device clock.
  - **Consent coverage counted a superseded version as covered.** `consentCoverage()` compared only the
    consent TYPE, so after the 2026-09-10 revision the console reported full coverage at exactly the moment
    nobody was covered. It now measures against the published version per type — `kyc_processing` against
    **`POLICY_VERSION_PRIVACY`**, since capturing a Ghana Card is processing described by that document and
    `teachers.service` stamps it accordingly — and reports `missing` (never given) separately from
    `outdated` (given, against superseded text), because the remedy differs. `ConsentCoverageDto` now carries
    `currentVersions` so the console shows what "covered" is being judged by. **Keep `currentConsentVersions()`
    in lock-step with the capture sites**, or coverage is measured against text nobody was shown.
  - **⚠️ Found while verifying, fixed here: a deep link signed a signed-in user out.** Both apps'
    `(tabs)/_layout.tsx` read `session` **without waiting for `hydrated`**, so a cold start landing directly
    on a tab route redirected to the login screen — `session` is null until the stored one is read, so acting
    on it early is a claim made from absent data (the same class as the Home empty-state flash). `app/index.tsx`
    already waited correctly; the tabs layout is reachable without going through it. Confirmed in a browser
    both ways: signed-in `/profile` and `/wallet` now render (they bounced to `/login` before), signed-out
    `/profile` still redirects.
  - **Verified in a real browser, not only by tests** (typecheck/lint/unit were all green with every one of
    these bugs present): the export click produces **`sua-data-export-2026-09-11.json`, 1353 bytes,
    pretty-printed**, carrying the user, consents and the lesson location, with the toast naming the file —
    zero console errors. The admin Compliance screen renders "Never consented 2 / On superseded text 2", the
    versions line, and per-user badges carrying the accepted version.
  - **Adversarially checked:** each of the four fixes was reverted behind a probe that still compiles, and the
    expected test failed each time (session filter + event/evidence scrubs → 1 fail; erasure scope → 1 fail;
    version comparison → 1 fail; export field → 1 fail). Note the probe hit **"Tests: 0 total"** once again —
    a narrowing `if (this.config)` made TS infer `never` and the suite never compiled, i.e. a *filtered*
    signal that reads like a pass. Use `const probe = true as boolean` for these.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 97, shared 47, admin 41, mobile-core
    **58**) · **full e2e 27 suites / 208 tests** · `pnpm build`.
  - **Still open (asked, not decided):** *(the KYC half is resolved — `kyc_processing` has its own version,
    `POLICY_VERSION_KYC_PROCESSING`; see "Consent is judged and captured against the right version". `child_data` is
    resolved too — see "Children's-data consent is renewed per child")* re-accepting the Privacy Policy does **not** refresh a tutor's `kyc_processing` row,
    which is stamped with the same document's version — so it shows as permanently outdated with no flow to clear it.
    Whether accepting the new Privacy Policy also renews the purpose-specific KYC consent is a legal question, not a
    code one; the report tells the truth rather than guessing. Likewise `child_data` is required once a parent has a
    ward but has no re-consent flow (`POLICY_TYPES` covers Terms and Privacy only).

- **A way to reach a human (DONE).** Sua had **no support contact at all** — no phone, email, form,
  help screen or website — while *promising* one in four places. A five-lens map of the whole repo found
  the promises and, more usefully, the dead ends behind them. **No migration.**
  - **The promises that were false:** `privacy-policy.md` §1 "You can reach us through the Sua app or at
    the contact details published on our website" (the statutory Act 843 controller-contact disclosure, and
    **both halves untrue** — there is no in-app route and **no website**: `sua.gh` is NXDOMAIN, confirmed);
    §7 "**Complain.** To us first" (the only right in that list with no mechanism); the
    `contract_ended_safeguarding` notification's "Contact Sua support" — sent by SMS to a family whose
    child's tutoring was just ended by a safeguarding decision, the highest-distress message the platform
    sends; and the **re-consent gate's only escape hatch**, "close the app and contact Sua support", offered
    to someone locked out of an account holding their escrow.
  - **The stores also block on it:** `SUA-STORE-SUBMISSION.md` §4 requires a **support URL + support email**,
    and neither existed. Of the four externally-mandated listing items, the two that mean "how a user
    reaches us" were the missing ones.
  - **The API serves the page**, exactly as it already serves `/legal/:type` and `/join/:code` — the only
    public host Sua controls. `GET /help` (HTML, the stores' Support URL) + `GET /support` (JSON, read by
    both apps). **Unauthenticated by design, and that is the whole point:** every existing inbound route
    (dispute, conduct complaint, welfare report) sits behind the JWT guard, so the people most likely to
    need help — anyone who cannot get a one-time code — were categorically outside all of them.
  - **Four optional env vars** (`SUPPORT_{PHONE_E164,WHATSAPP_E164,EMAIL,HOURS}`), **empty by default**. A
    hardcoded default would publish a number nobody answers, which is worse than publishing none. Unset →
    the page and screen still work, route people into what they can do themselves, and **say so**. The
    service also **refuses a configured value that cannot produce a working link** (a local-format
    `0244556677` behind `wa.me/` reaches nobody) and warns at boot while nothing is published.
  - **Entry points are chosen for where people are actually stuck:** both Profiles, **both steps of both
    login screens** (the code step especially — "the code never arrived" happens there), and **inside the
    re-consent gate**, which replaces the whole app so `/help` cannot be routed to from it.
  - **`ReportConcernButton` requires a `teacherId`**, so it cannot be offered generally; the welfare-report
    button's props are all optional, so the Help screen carries **that** control inline rather than routing
    to a list that merely looks related.
  - **Closed a gap I had just introduced:** `refund_owed` (shipped with the refunds worklist) says "open the
    app to see the amount" and **no screen existed** — `GET /me/refunds` had zero clients. Added the parent
    **`/refunds`** screen, a Wallet row and an inbox deep-link. While there: **24 of 44 notification
    templates had no entry in the shared inbox map**, so every money, verification and safeguarding alert
    rendered as raw text like "contract ended safeguarding". All 24 added.
  - **⚠️ The adversarial review caught me reintroducing the exact bug class I fixed in PR #127.** `HelpView`
    decided "no contact is published" from **absent data**, so a failed `/support` fetch rendered the
    unconfigured copy — telling a user Sua publishes no way to reach it because their connection dropped.
    Three of the three surviving review dimensions found it independently. Now branched on `loadState`:
    error says *retry*, unconfigured says *stop waiting for a phone number*. Those need opposite advice.
    Also fixed from that review: opening hours no longer render without a channel (implying a line exists);
    the "Sort it out yourself" card no longer renders as an empty box when no routes are passed (visible in
    the gate); a `failed` refund no longer reads "On its way" next to "you do not need to do anything"; a
    "Pull to try again" instruction on a screen with no pull-to-refresh became a real button; a silent
    `Linking.openURL` failure now toasts.
  - **The legal text needed NO edit and was deliberately left alone.** The §1 sentence becomes true the
    moment an in-app route and a published page exist — so no version bump, no re-consent for every user
    over a contact detail. (Whether the API's own origin counts as "our website" is a wording nit for the
    lawyer review.)
  - **`setup-e2e` pins `SUPPORT_*` empty:** the "nothing is configured" assertions otherwise inherited the
    developer's shell, and a machine with `SUPPORT_EMAIL` exported would silently stop testing the safety
    property. Verified by running the suite with both vars exported — still green.
  - **Verified in real browsers, not only by tests:** `/help` renders all three channels as live
    `wa.me`/`tel:`/`mailto:` links with **zero scripts** (helmet's CSP is `script-src 'self'`); the in-app
    screen works **signed out** with the account-only rows correctly hidden; signed in it carries the real
    report control; the **re-consent gate's "Get help" reaches a real channel**; and a **forced `/support`
    failure** shows "couldn't load — try again" rather than "still setting up". Zero console errors
    throughout (bar a favicon 404 the legal pages share). The no-placeholder rule was probed adversarially:
    making the unconfigured page emit an example number fails 4 of 6 unit tests.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **110**, shared **56**, admin 41,
    mobile-core 58) · **full e2e 28 suites / 214 tests**.
  - **✅ Render env set (confirmed 2026-10-31):** all three of `SUPPORT_PHONE_E164`, `SUPPORT_WHATSAPP_E164`
    and `SUPPORT_EMAIL` are live — the deployed `GET /support` returns `available: true` with a phone, a
    WhatsApp number and an email, and `/help` renders them. **Do not re-set these.** ⚠️ **Still open, and it
    is a listing task rather than a config one:** give both store listings the support URL
    `https://<api-host>/help`. *(the website is live since: use `https://sua.nesisoft.com/help.html` instead; the
    API's `/help` still works — see `docs/SUA-STORE-SUBMISSION.md`)*
  - **Also flagged, NOT built (real dead ends the map found, each its own job):** *(✅ all resolved since — the refresh
    loop and the frozen family's exit: "A family whose tutor is suspended can get out"; a wrong-app signup:
    "Registering in the wrong app is recoverable"; the other party's dispute: "A blocked account deletion no longer
    asks the impossible"; the appeal: "A rejected tutor now has a route back"; reporting a tutor: "A parent can report
    a tutor without a session"; the emergency numbers: "'Contact the police first' now gives a number")* a
    safeguarding-suspended user is trapped in a silent refresh loop (`TokenService.rotate` never checks `user.status`,
    so the client rotates a fresh token, 401s again, and is never signed out); a family whose tutor is suspended
    **cannot end the contract or get their escrow back** (`suspended` is absent from `CANCELLABLE_CONTRACT_STATUSES`);
    registering in the wrong app is unrecoverable (no role-change path anywhere); account deletion can be
    blocked forever by a dispute only the *other* party can withdraw; a rejected tutor gets a 30-day lock,
    an optional note and no appeal; and a parent still has **no general route to report a concern about a
    tutor** (`ReportConcernButton` is session-bound), which `privacy-policy.md` §3b claims as a reason to
    stay on-platform. Ghana's emergency numbers are deliberately **not** published anywhere — I will not
    guess a number on a child-safety path; supply them and they can go on the help page.

- **A family whose tutor is suspended can get out, and get their money back (DONE).** Three faults in the
  same incident — Sua freezes a tutor over a child-safety concern — each stranding a different person.
  **No migration.**
  - **The money one was the worst, and it was already shipped and "tested".**
    `settleContractCancellation` computed `refundBase = min(futureGross, totalRemaining)`, where
    `futureGross` counts only sessions still `scheduled`/`reminded`. But `freezeContracts` **cancels those
    sessions first**, so by the time the case resolved there was nothing left to cancel, the refund computed
    to **zero**, and the family's entire prepayment stayed in `escrow_holding` with nobody's name on it.
    The safeguarding-removal path was written specifically to refund them, and it returned nothing.
  - **⚠️ The existing test passed either way.** `trust.e2e` had *"refunds the family and tells them when the
    tutor is removed"*, which asserted the contract status, the notification, and `reconciliation.ok` — and
    **never a single pesewa**. A ledger with **no entries posted** reconciles to zero trivially, and the
    fixture had no escrow hold at all, so the refund path was never exercised even in principle. A test named
    after a behaviour it does not check is worse than no test: it is a standing claim that the behaviour works.
  - **The fix reframes the cap as what it actually means.** Refundable = `totalRemaining` − escrow still owed
    for delivered work (`escrowStillOwed`: in-flight/delivered/disputed at full gross, `no_access` at only its
    `noAccessFeeBps` share). That is a fact about the MONEY, so it is order-independent — it no longer matters
    whether something else cancelled the sessions first. Identical results on the normal paths (the whole
    `contract-cancel` suite, penalty splits included, is unchanged); it additionally sweeps up over-funded
    surplus, which is correct on a contract that is ending because there is no next month to carry it into.
    **`UNSETTLED_EARNING_STATUSES` must stay in lock-step with the settle sweeps** — a status that still
    settles but is missing there gets its funding refunded out from under the tutor.
  - **The family had no way out.** `suspended` was absent from `CANCELLABLE_CONTRACT_STATUSES`, so neither
    party *nor an admin* could end a frozen contract. And simply adding it would not have been enough: a
    cancellation is a REQUEST the **counter-party** approves, and the counter-party is the tutor Sua just
    suspended — 401'd at the auth layer, able to answer never. The family was locked into an arrangement
    delivering nothing, unable to rebook, unable even to delete their account (a live contract blocks it),
    with the only exit being an admin resolving a case that has no deadline.
    - **`endFrozenContract`**: parent-only, applies immediately, **no penalty** (they did not cause it,
      mirroring `SafeguardingService.resolve()`). Parent-only because safeguarding freezes by *teacher*, so
      the suspended party is always the tutor — and a tutor under review must not be able to drop a family on
      their way out (tested: 403). A pre-freeze cancellation request is **superseded**, not treated as a
      blocking duplicate — nobody can answer it either.
    - `respondedBy` is the **System Sentinel**: nobody approved this, and naming the suspended tutor would
      claim an agreement that never happened. `cancelled_by = 'admin'` — not `'parent'` (that reads as the
      standard family cancellation, which carries a penalty this must never attract) and not `'teacher'`
      (the tutor did not choose to walk away).
  - **A suspended user was never signed out.** `TokenService.rotate` never read `users.status` while the
    access guard always did, so the client rotated a perfectly good token, 401'd on the next request, and
    rotated again — forever. The app was bricked with no error, no sign-out, and no route back to the login
    screen, which since #128 is the one place that offers a way to contact us. `rotate` now re-checks status
    (revoking the jti either way) and takes the **role from the row, not the old token**. No client change
    needed: the auth store already logs out when a refresh fails.
  - **Client:** the parent booking detail gains a *"Sua has paused this arrangement"* block with the
    end-and-refund action. Copy stays **deliberately neutral** — a review is not a finding (same rule as the
    `sessions_paused_safeguarding` notification), so it says what the family can DO, never why. Also fixed:
    the Wallet filed a paused arrangement under **"Cancelled"**, though it still exists and still holds their
    money — it now sits with the live ones, marked *"Lessons are paused — tap to see your options."*; and a
    trailing note promising things "unlock once your tutor is matched" no longer shows on a paused or ended
    arrangement, where it read as the opposite of what happened.
  - **Verified in a real browser against a live API**, with the contract frozen through the **actual**
    safeguarding path rather than a hand-made status: the paused block renders, the dialog explains the
    refund, the contract flips `suspended` → `cancelled` on one `POST /contracts/:id/amendments`, and
    **escrow_holding 72000 → 0 / refund_clearing → 72000** with a `pending` refund row carrying *Ama Mensah,
    +233550000001, GH₵720.00*. A suspended tutor's `POST /auth/refresh` now returns 401 (it returned a fresh
    token pair before). **Adversarially probed:** reverting the refund formula fails exactly the two refund
    tests; disabling the frozen branch fails exactly the two new cancel tests; disabling the status re-check
    fails exactly the rotation test. Note the probes hit **"Tests: 0 total"** twice more — a narrowed `if`
    and an unused-private-method error both stop compilation, and a *filtered* signal reads like a pass.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 110, shared 56, admin 41, mobile-core 58)
    · **full e2e 28 suites / 217 tests** · `pnpm build`.
  - **⚠️ Flagged, NOT done — a decision for the user.** `docs/legal/terms-of-service.md` says *"Either side
    can ask to end the arrangement, and the other side is asked to agree."* The frozen case is now an
    exception to that, and the published text does not mention it. Editing it means a version bump and a
    **second forced re-consent within days of the 2026-09-10 one** — and consent fatigue is itself an Act 843
    problem. The change only ever *grants* the family a right (no penalty, full refund of unused money, which
    bullets 61 and 63 already describe), so the current text does not mislead anyone into a worse position.
    It belongs on the documents' existing "NOT YET LEGALLY REVIEWED" checklist, not in a unilateral edit.

- **The escrow reserve is per HOLD, not one number (fixes two defects #129 introduced) — DONE.**
  A post-merge adversarial review of #129 found two high-severity faults in the very calculation
  that PR was written to fix. Both were real, both reproduced, both now closed. **No migration.**
  - **The reserve counted work no escrow can pay.** `escrowStillOwed` selected sessions by STATUS
    alone and summed them against the family's funded holds. But a delivered lesson in an
    **unfunded** month is a state the product deliberately permits — the escrow exposure cap allows
    up to `ESCROW_EXPOSURE_WEEKS` of them — and `pickCoveringHold` returns null for it, so
    `settleSession` can never draw escrow for it at all. Reserving against it stranded the money
    completely: the tutor cannot be paid from a hold that does not cover the day, and the family
    never gets it refunded. Reproduced: an older hold with GH₵20 surplus refunded **0**.
  - **A contract-wide scalar cannot protect a period-scoped bucket.** `refundBase` was one total,
    but holds are period-scoped and the allocation loop walked them in **arbitrary order** (the
    `find` had no `order`) taking each hold's FULL remainder — including the part the reserve was
    meant to protect. So the refund could drain exactly the hold backing a delivered-but-unsettled
    session; `findHoldForSession` then returns null, `settleSession` throws, `guardRow` quarantines
    the row after `SETTLE_MAX_ATTEMPTS`, and the tutor is never paid for work they did.
    Reproduced: the old hold's `refundedMinor` came back **1000** when it had to stay 0.
  - **The fix makes the reserve and the payout the same question.** `escrowOwedByHold` maps each
    unsettled earning session to the hold that covers it via **`pickCoveringHold`** — the same
    lookup settlement performs when it actually pays, and the same one `EscrowLifecycleService
    .unfundedDelivered` already used — and returns a per-hold map. `refundBase` and the allocation
    loop then both read one `availableOf(hold)` helper, so they are consistent by construction. A
    session no hold covers reserves nothing, because nothing can pay it from escrow.
  - **`orderHolds` (shared, in `escrow-cover.ts`)** gives a deterministic oldest-period-first order,
    used by BOTH the cancellation and `findHoldForSession`. `pickCoveringHold` returns the FIRST
    match and the queries feeding it are unordered, so without this Postgres could hand back a
    different order on two reads and the reserve would protect a different hold than the one
    settlement later draws from.
  - **⚠️ Why the tests I shipped with #129 could not catch this:** every hold fixture in
    `trust.e2e-spec.ts` is seeded `periodStart: null`, and `holdCovers` treats a null period as
    covering EVERY day — so a one-hold, no-period fixture makes the per-hold and contract-wide
    computations mathematically identical. The bug was invisible by construction. The new cases in
    `contract-cancel.e2e-spec` seed genuinely **period-scoped** holds with dated sessions, which is
    the only shape that can express "this hold pays that lesson and not this one". Confirmed by
    reverting the source and watching exactly those two fail (2000→0, 0→1000) while the other five
    cancellation tests passed either way.
  - **⚠️ The review that found this reported `confirmed: []`.** Eleven of its twelve agents died on
    a usage limit, so the two findings had **zero** verification votes and my harness filed them
    under `killed` — `survived` requires at least one live voter. An empty `confirmed` from a FAILED
    run is not a clean bill of health, and the raw findings in `journal.jsonl` were the real output.
    Same trap as "Tests: 0 total", one level up: **always read `dimensionsThatDied` and the
    per-finding vote count before believing a review is clean.**
  - **Open question for the user, deliberately NOT decided:** *(✅ decided since — surplus pays delivered work first;
    see "Escrow surplus pays delivered work before it is refunded")* when a contract ends with delivered lessons in an
    unfunded month and surplus sitting in an OLDER hold, this fix returns that surplus to the family. The alternative
    is to `carryForward` the old hold first (extending `period_end`, the mechanism that already exists) so the surplus
    pays the tutor for work they actually did. That is a money-policy call, not a code one — CLAUDE.md says stop and
    ask on money — so the conservative, non-stranding behaviour ships and the question is flagged.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 110, shared 56, admin 41,
    mobile-core 58) · **full e2e 28 suites / 219 tests** · `pnpm build`.

- **Escrow is drawn and reserved across every hold that covers a lesson (DONE).** A verification pass over
  the #130 review's eleven *unverified* findings (their adversarial verifiers all died on a usage limit, so
  nothing had voted on them) confirmed a **CRITICAL regression I had shipped two commits earlier**, and
  tracing it turned up a worse pre-existing bug underneath. **No migration.**
  - **The regression (mine, #130):** `escrowOwedByHold` charged every covered session to the **first**
    covering hold and `Math.max(0, …)` swallowed the overflow — so the holds behind it read as fully
    refundable. Reproduced end-to-end: a contract with GH₵620 funded across two overlapping holds and three
    delivered GH₵200 lessons refunded **GH₵600 to the family** on cancellation, leaving the tutor unpayable
    for all three. The #129 contract-wide scalar did not have this hole; I introduced it fixing that one.
  - **Underneath it: `escrow_holds` carries `CHECK (released_minor + refunded_minor <= amount_minor)`**, so a
    hold can never be over-drawn — which means `settleSession`'s "pick the first covering hold and release
    the whole gross against it" **throws** whenever that hold holds less than one lesson. `carryForward`
    extends a surplus hold over the new month and it sorts oldest-first, so a single `no_access` remainder
    (30% of a lesson) carried into next month made that month's first lesson **permanently unsettleable** —
    rollback, retry, quarantine after `SETTLE_MAX_ATTEMPTS`, tutor never paid. Live on `main` and reachable
    by ordinary use.
  - **One question, asked once, in one place.** `reserveByHold` (pure, in `escrow-cover.ts`) cascades demand
    oldest-first — take what each covering hold can give, carry the remainder to the next — and
    `EscrowService.allocateForSession` draws the same way, so what settlement *takes* and what a refund
    *protects* are the same calculation by construction. `holdPeriodContains` splits the period test out of
    `holdCovers` (reserving has to reason about a hold whose balance it is itself consuming).
    `UNSETTLED_EARNING_STATUSES` + `pendingDraws` moved to `EscrowService` so both refund paths read one list.
    All four single-hold draw sites (`settleSession`, both dispute branches, `settleNoAccess`) now allocate;
    `mustHold` is gone. **A draw no covering hold can fund reserves nothing** — settlement cannot pay it from
    escrow either, so holding money against it would only strand the family's surplus.
  - **Second HIGH, same family:** `surplusHolds`/`creditMinor`/`carryForward`/`refundSurplus` counted a hold's
    whole unreleased balance as spare once its period ended. A lesson delivered near month-end is still
    `logged` when the period closes (the dispute window alone is 48h), so the parent-facing **"Refund my
    credit instead"** could hand back money a lesson already taught was waiting on. All four now subtract the
    reserve.
  - **Third HIGH — the login door #129 left open:** `verifyOtp` never read `users.status`, so a
    safeguarding-suspended account still got a 200 and a fresh token pair. The access guard and the rotation
    both reject it, so this only moved the refusal one request later and looped the client back through the
    OTP daily cap and the SMS minute-budget **interactive logins share**. Now refused at login, placed like
    the wrong-app guard: **after** the OTP check (an account's state cannot be probed without holding the
    SIM) and **before** `consume()` (no code burned on a login that cannot succeed). `deactivated` reads
    "closed", everything else "not active — contact support".
  - **Clients:** `ContractEscrowDto` gains `contractStatus` (additive; that endpoint is already party-scoped,
    so it is the one place a shared screen can learn an arrangement is frozen). The shared `AmendmentsPanel`
    used it to stop describing a frozen contract's cancellation as a reversible request that "may carry a
    one-session fee" — it applies immediately and free, and **that fee warning was deterring the very action
    that returns the family's money**. Also: the auth store now signs out only on a **refusal** (401/403) —
    `rotate` reads Postgres now, so treating every failure as logout turned a transient blip into a mass
    sign-out; refund toasts no longer promise money that may be zero; `qk.refunds` is invalidated on every
    path that can create an obligation; the Wallet's `/mo est.` (it is the whole-term total) reads "Plan
    total"; and the paused/ended/unpaid notifications deep-link somewhere instead of nowhere.
  - **Verified:** every fix was probed adversarially — reverting each one fails exactly its own test and no
    other (refund formula → 1; single-hold draw → 1; surplus reserve → 1; login guard → 1; logout policy →
    2). New: `escrow-cover.spec` (6) · `contract-cancel.e2e` +1 · `escrow-billing.e2e` +2 · `auth.e2e` +1 ·
    `store.test` +4. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **116**, shared 56,
    admin 41, mobile-core **62**) · **full e2e 28 suites / 223 tests**. The frozen-contract copy was checked
    in a real browser against a live API — both branches, frozen and live — because typecheck and lint were
    green through the whole regression.
  - **⚠️ Left for the user, deliberately (money policy — CLAUDE.md says stop and ask):** *(✅ all three settled since —
    "A lesson delivered but never written up now has a way out"; "A month funded SHORT is now visible to ops", with
    the pause rule deliberately unchanged; "Escrow surplus pays delivered work before it is refunded")* a session
    stuck in `open`/`closed` when its tutor is permanently removed reserves escrow forever — nobody can log it, and
    who gets the value of a lesson that was delivered but never written up is a policy call, not a bug fix.
    Also unchanged: `unfundedDelivered`/`pausedForNonPayment` still ask "is there ANY escrow for this day"
    rather than "enough", so a partially covered session reads as funded and the family is never chased;
    making it strict would change when lessons **pause**, which is a billing-policy decision. And the #130
    question stands — surplus in an older hold against delivered work in an unfunded month is returned to the
    family rather than carried forward to pay the tutor.

- **Money that silently stops, and a withdrawal screen that lied (DONE).** Two engineering gaps from the
  open-items audit, both on the money path, both invisible to every check the project already ran.
  **No migration.**
  - **A settlement could be abandoned and nothing said so.** `guardRow` quarantines a row after
    `SETTLE_MAX_ATTEMPTS` so one poisoned session cannot abort every teacher's payout — correct, and until
    now **completely silent**. `alert.settlement_quarantined` was one `logger.error` line and that string
    appeared **nowhere else in the repo**: not in `MonitoringService` (which checked only stuck sessions and
    failed payouts), not in `OpsMetricsDto`, not in the sweep's response. The tutor is never paid, the
    family's escrow stays locked, and — because the failure is that **nothing was posted** —
    **`GET /admin/reconciliation` still reads `ok: true`**. The one check an operator trusts says the books
    are fine. The counter's 7-day TTL then re-admits the row to fail again, silently, forever.
  - **`MonitoringService.detectQuarantinedSettlements`** SCANs the failure counters (SCAN, not KEYS — this
    runs on a schedule against the same Redis that serves OTP challenges), alerts admins with a new
    **critical** `ops_settlement_stuck` template, Redis-dedupes per session per day like
    `detectStuckSessions`, and feeds `countQuarantined()` into `GET /admin/metrics` + an **Unpayable
    sessions** tile. `guardRow` now also stores the last error under `settle:why:<id>` at the same TTL —
    a count alone sends an operator to the logs, which is the failure mode the alert exists to remove.
  - **New `api/src/wallet/settle-guard.ts`** holds `SETTLE_MAX_ATTEMPTS`, the TTL and the key shapes. The
    detector and the guard must agree on both or the alert quietly stops firing, so neither owns them —
    same single-source-of-truth reasoning as `escrow-cover.ts`. Observability→wallet is a file import only
    (no DI edge, no cycle: WalletModule doesn't import Observability).
  - **The withdraw screen told tutors money had been sent that had not.** `wallet.tsx` toasted
    "GH₵X sent to MoMo" the instant the request was created, while Paystack reports a normal Ghana MoMo
    transfer as `pending` and the row sits `requested`/`processing`. The **ledger debit only posts on
    transfer success**, so the hero balance still included the in-flight money — the tutor saw an unchanged
    balance, concluded nothing happened, tried again, and got a bare **"Insufficient wallet balance"** for
    money plainly on screen. `GET /wallet/me/payouts`, `SuaApi.listPayouts` and `usePayouts` all existed
    with **zero render callers** — the only reference was an invalidate.
  - **`WalletDto` now separates the two facts:** `balanceMinor` (raw ledger) vs `pendingPayoutMinor` +
    `availableMinor`. Composed in `WalletController` from `PayoutService.inFlightMinor` rather than inside
    `getWalletView` — the ledger knows nothing about payouts and shouldn't. `inFlightMinor` is public and
    lock-free **for display only**; the authoritative check stays under the `FOR UPDATE` wallet-row lock in
    `availableBalance`, and a comment says so. The screen shows available, names what is on its way,
    prefills the withdrawable amount, blocks an over-request before it is sent, lists every withdrawal with
    an honest per-status label, and the toast says **"requested"**, not "sent".
  - **A `failed` payout is deliberately NOT reserved** — that transfer never happened, so the money is
    still the tutor's. My first test asserted otherwise and was wrong; the pre-existing comment in
    `wallet.e2e` that misled me was corrected too.
  - **Verified:** `wallet.e2e` **15 → 17** — the alert fires with its reason, dedupes, and appears on
    `/admin/metrics`, asserted **alongside `reconciliation.ok === true`** so the test states the hazard; and
    the wallet view is pinned to the server's own boundary (`availableMinor + 1` is refused — asserted by
    rejection, since a real payout there would move the balance later tests build on). Probed: disabling the
    detector fails exactly that one test. Full sweep — `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit
    (api 116, shared 56, admin **41**, mobile-core 62) · **full e2e 28 suites / 224 tests**. The teacher
    wallet was driven in a real browser against a live API (seeded processing/paid/failed payouts):
    hero reads **GH₵380 available** against a raw GH₵500 with "GH₵120.00 on its way", the dialog prefills
    380, and typing 999 disables Withdraw with "That is more than you can withdraw right now" — zero console
    errors. **typecheck and lint were green through both defects**, which is why the browser pass is not
    optional on this kind of change.

- **Child-safety work an operator could not see or do safely (DONE).** Three gaps from the open-items
  audit, all on the safeguarding path. **No migration.**
  - **Complaints below the auto-pause threshold were recorded and seen by nobody.**
    `GET /admin/complaints` returned **`[]`** unless the caller passed a `teacherId` — which an operator can
    only do for a tutor they already suspect, and the id was obtainable only from a browser URL. So one or
    two conduct complaints against a tutor working with children sat filed, audited and invisible until the
    automatic third strike opened a case. `ComplaintsService.list()` now returns every complaint (newest
    first, bounded, still filterable) with the **tutor's name batch-resolved** — a queue of raw UUIDs would
    have reproduced the same uselessness — and the admin Safeguarding screen renders them.
  - **The one action that suspends a tutor was performed by pasting a UUID.** A welfare or safety entry
    suspends immediately, cancels every upcoming session and notifies the families; a mis-paste does that to
    an innocent tutor. The dialog's own hint was wrong too (the Verifications table shows name and phone,
    not the id). Replaced with a **searchable picker** over the existing `listQueue('approved')` — no new
    endpoint — and `teacherId` is now settable **only by choosing a row**, so a typed string can never be
    submitted.
  - **A tutor told "more information needed" had no way to learn what was missing.** The decision note is
    *required* for that outcome and was written to `verification_reviews` and a notification payload —
    neither of which any screen renders. `rejectedReason` is only written on a **rejection**, so the
    onboarding screen showed nothing at all and the tutor's livelihood was blocked with no reachable reason.
    `TeacherVerificationStatusDto` gains **`reviewerNote`**, read from the latest review row **scoped to the
    current status** (so a stale note from an earlier round cannot masquerade as this one's) — no migration,
    because the data was already being recorded. The onboarding screen renders it as "What we still need",
    and the teacher inbox now deep-links `verification_*` alerts there.
  - **Another test that overclaimed:** `teachers.e2e`'s "supports the more_info_required → resubmit →
    approve loop" said *"Teacher sees the status and the reviewer's note"* while asserting only the
    per-DOCUMENT note. The decision note was never checked, and was in fact invisible. Same class as the
    `trust.e2e` refund test in #129 — **a test named after a behaviour it does not check is a standing
    claim that the behaviour works.**
  - **Verified:** `trust.e2e` **23 → 24** (unfiltered list is non-empty and carries names; still filterable;
    a parent gets 403) · `teachers.e2e` asserts `reviewerNote`. Probed: reverting both fixes fails **exactly
    two** tests. Note the first probe attempt printed **"Tests: 0 total"** — it left `lastReview` unused, so
    the suite never compiled and a *filtered* signal read like a pass; use `(true as boolean) ? … : …` so
    every binding stays referenced. Full sweep — `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (admin 41)
    · **full e2e 28 suites / 225 tests**. Driven in a real browser against a live API: the complaints table
    renders both seeded complaints **by name**, the picker filters and selects, and **Log concern stays
    disabled with a name typed but not selected, with junk typed, and with nothing typed** — armed only by
    an actual selection.

- **A rejected tutor now has a route back (DONE).** A verification rejection locked the tutor out of
  earning for `TEACHER_REAPPLY_AFTER_DAYS` (30) and there was **no way to undo it**: `claim` requires
  `documents_submitted` and `decide` requires `under_review`, so a `rejected` profile could reach neither.
  A reviewer mistake — likeliest in the pilot, when reviewers are least practised — was correctable only
  with raw SQL, and the tutor had no appeal route anywhere in the product. **No migration.**
  - **`POST /admin/verifications/:id/reopen`** (`AdminVerificationService.reopen`) moves a `rejected`
    profile back to `under_review` so the ordinary decision flow applies again, clears `rejectedReason`
    (the tutor's screen should stop showing a reason that no longer stands; the rejection itself remains in
    `verification_reviews`), writes the transition + an `admin.teacher_review_reopened` audit row, and
    notifies the tutor with a new **critical** `verification_reopened` template — they have no other way to
    find out.
  - **Scoped to `rejected` on purpose.** `more_info_required` already lets the tutor resubmit, so it is not
    a dead end; only a rejection is. **The note is mandatory** (`ReopenVerificationDto`, `@MinLength(5)`):
    an unexplained reversal is as hard to audit afterwards as the mistake it corrects.
  - Admin **TeacherDetail** gains a **Reopen for review** action, shown only on a `rejected` profile.
  - **Verified:** `teachers.e2e` **8 → 9** walking the whole dead end — claim 400, decision 400, the
    tutor's own resubmit **403** ("re-apply") — then reopen (missing note 400), status back to
    `under_review` with `rejectedReason` null and exactly one `verification_reopened` notification, then
    documents accepted and **approved**, and finally a reopen of a non-rejected profile 400. Probed:
    breaking the guard fails exactly that test. Two of my own expectations were wrong and the code was
    right: the re-apply gate throws **403**, not 400, and approval legitimately requires every required
    document `accepted` first. Full sweep — `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (admin 41) ·
    **full e2e 28 suites / 226 tests**.

- **A parent can report a tutor without a session (DONE).** `ReportConcernButton` was mounted in exactly
  **one** place — the parent's `session/[id].tsx` — and it requires a `teacherId`. So a parent with no
  session row yet (a fresh arrangement, or one whose lessons had not started), or who simply looked where
  the tutor or the arrangement lives, found nothing. Filing a conduct complaint is the **only** mechanism
  that suspends a tutor, so the one safety action a family has was reachable from a single screen.
  **Client-only; no API change.**
  - **Two new mount points, both places the tutor is unambiguously identified:** the parent **booking
    detail** ("Something wrong? — Tell us about <tutor>") and the **tutor profile** (`teacher/[id]`),
    which is reachable before any booking exists — a parent may be worried about a tutor they are only
    considering.
  - **The booking-detail control keys off the BOOKING's `teacherId`, not the `useTeacher` discovery
    query** — that endpoint 404s for a tutor already dropped from search (unpriced, paused, or **suspended**),
    which is exactly when a family most needs to report them.
  - **Help was actively misdirecting parents.** Its "Raise a concern" is `ReportWelfareConcernButton` — a
    **welfare report about a child or household**, which never names a tutor and cannot trigger the
    auto-pause. A parent arriving there with "I'm worried about our tutor" filed the wrong thing. The card
    now says *child's* safety explicitly, the button reads "Report a concern about a child", and parents get
    a new self-serve row — **"A concern about your tutor"** → the arrangements list — via a new optional
    `HelpRoutes.tutorConcern` (role-gated to `parent`; Help itself cannot name a tutor, so it routes rather
    than reimplementing the form).
  - **Verified in a real browser** against a live API (tests cannot see client-only routing): the booking
    detail renders "Something wrong? / Tell us about Kofi Tutor / Report a concern about your tutor", and
    Help shows the corrected wording plus the tutor row. The residual `GET /teachers/:id` 404 in that run is
    the discovery gate working correctly for a fixture tutor with no priced level — and is precisely why the
    control does not depend on it. Sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · mobile-core unit (62).

- **A welfare report no longer disappears into Sua (DONE).** Every verified tutor signs a declaration
  promising to report concerns about a child "immediately through the app", and #5-part-3 built that path —
  but only the inbound half. `listMyWelfareReports` had **zero callers in either app**, and
  `WelfareReportsService.resolve` notified **nobody**. So a tutor raised a child-welfare concern, got a
  toast, and then silence: no status, no acknowledgement, no word when a human closed it. That is how a
  reporter concludes nothing happened and either files it again or escalates off-platform — on the one path
  where both failures matter most. **No migration.**
  - **`welfare_report_resolved`**, sent to the reporter when an admin resolves. Deliberately **not
    critical**: it needs no action, and SMS-ing it would spend the gateway minute-budget that **OTP logins**
    share (same reasoning as `session_earned`). The copy carries **no outcome and no detail** — a push body
    is read off a lock screen, sometimes in the very household the concern is about — so it is titled "Sua
    safeguarding" and says only that the report was reviewed.
  - **The reporter is deliberately NOT told the outcome, and this is the load-bearing decision.**
    `referred_externally` would tell a tutor that Sua reported this family to an outside agency — and that
    tutor is in the family's home twice a week. `supported` discloses that the family is receiving
    intervention. So `listMine` withholds **`outcome`** and **`assignedTo`** (the reviewing admin is not the
    reporter's business), and the narrative was never in that DTO at all — it decrypts on exactly one
    admin-only endpoint, per the need-to-know rule this feature already ran on. The ward's **first name IS**
    resolved: it is a child they already teach, it discloses nothing new, and with two reports open it is the
    only way to tell them apart. **This is a safeguarding judgement applying an existing recorded principle,
    not a new one — say so if you want the outcome shared.**
  - **Client:** shared **`MyWelfareReportsView`** (`mobile-core/src/trust`) + a `/welfare-reports` route in
    **both** apps (a parent can raise one too). Status is rendered in the reporter's words — `open` →
    **"Received"**, `resolved` → **"Reviewed"** — because "open" is queue language. Reachable from the
    teacher Profile's **Child safety** card (where they filed it), from **Help** under "Raise a concern" (new
    optional `HelpRoutes.myWelfareReports`, session-gated), and by deep-link from the inbox alert. Filing now
    invalidates `qk.welfareReports`.
  - **A test I wrote was vacuous and got fixed before it shipped:** the pre-resolve case asserted
    `assignedTo === null`, which is true in the DB at that point, so it passed with the scoping removed. Moved
    to the post-resolve case, where `resolve()` has actually stamped it. Both probes then failed exactly their
    own test (disable the notify → 1 fail; unscope `outcome`/`assignedTo` → 1 fail).
  - **Verified in a real browser** against a live API with a seeded open + resolved report: the list renders
    "Safety · Esi — **Reviewed**" and "Welfare · Esi — **Received**" with no outcome and no narrative; Help's
    "Concerns you've reported" navigates there; the inbox alert **"Your report has been reviewed"** (unread
    badge 1) deep-links there; Profile carries the row. **Zero console errors.**
  - **⚠️ Noticed while verifying, NOT fixed here (pre-existing, app-wide):** *(✅ fixed since — see "Four
    loose ends from the open-items list")* a stack route opened on a cold
    load fires its query **before** `hydrate()` installs the token, so the first request goes out with no
    `Authorization` header, 401s, and is recovered by the client's refresh-and-retry. Confirmed identical on
    the untouched `/disputes` route, so it is the app's existing behaviour, not this change — the tab screens
    avoid it only because `AuthedTabs` gates on a session. It costs a wasted round-trip and a refresh rotation
    per cold visit. Fixing it properly means gating every stack-route query on `hydrated`, which is its own
    change.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 116, shared 56, admin 41, mobile-core 62)
    · **full e2e 28 suites / 228 tests**.

- **Push goes to a device the gateway can actually reach (DONE).** The dispatcher picked **one** device per
  notification — `findOne({ pushToken: Not(IsNull()) }, order: createdAt DESC)` — with **no platform filter**.
  The backend push sender is FCM HTTP v1, which needs an **FCM registration token**, while the app registers
  with `getDevicePushTokenAsync()`, which on iOS returns an **APNs** token. So a user who added an iPhone had
  every push routed to a token FCM cannot use: the Android phone they carry daily went silent, and each send
  burned a request for a guaranteed failure. Critical templates still reached them by SMS, so the damage was
  invisible; non-critical ones were marked `delivered` in-app with no banner. **No migration.**
  - **`PushSender.platforms`** declares the `user_devices.platform` values a sender can deliver to —
    `FcmPushSender` is **`['android', 'web']`**, deliberately not `ios` (add it the moment the iOS app
    registers through the Firebase SDK for a real FCM token, or a separate APNs sender exists: one line).
    `LogPushSender` claims all three, because a dev sender's job is to show what *would* be sent and it can
    never satisfy a critical notification anyway (`pushIsReal`). The dispatcher filters on it, and a user whose
    only device is unreachable now **skips push entirely** rather than spending a call on a certain failure —
    falling through to the SMS/in-app routes that already exist.
  - **Ordering moved from `createdAt` to `lastSeenAt` (nulls last, `createdAt` as tiebreak).** `upsertDevice`
    refreshes `lastSeenAt` on every launch but never `createdAt`, so creation order keeps pointing at a handset
    someone registered once and abandoned — the newest *row*, not the phone in their pocket.
  - **The unit fake now honours `where.platform` AND `opts.order`.** A repo fake that returns a fixed row
    regardless of the query cannot tell a correct device selection from a broken one — it would have passed
    with either fix reverted, which is the same vacuous-test trap as `trust.e2e`'s refund case. The e2e fake is
    now `implements PushSender`, since a `useValue` provider is the one way a sender can skip the interface.
  - **The e2e case is not redundant with the unit one:** the unit fake reads TypeORM's `In` internals
    (`where.platform._value`), so only the e2e proves the filter actually reaches SQL.
  - **Verified:** `notifications.dispatch.spec` **8 → 11**, `comms.e2e` **14 → 15** (register Android, then
    iOS, then dispatch → the Android token is used and the APNs one never is). Probed adversarially: defeating
    the platform filter fails exactly those 2 unit cases + the e2e one; reverting the ordering fails exactly 1.
    Note the first probe printed **"Tests: 0 total"** again — deleting the filter line left `In` unused
    (TS6133), so nothing compiled and a *filtered* signal read like a pass; probe with
    `(true as boolean) ? … : …` so every binding stays referenced. Sweep: `pnpm -r typecheck` (6) ·
    `pnpm lint` (6) · unit (api **119**, shared 56, admin 41, mobile-core 62) · **full e2e 28 suites /
    229 tests**.

- **A child-safety policy bump no longer locks out every tutor (DONE).** `POLICY_VERSION_CHILD_SAFETY` was a
  time bomb. `currentSafetyDeclaration` looks a signature up **by the current version**, so bumping it un-signs
  every tutor at once and reopens gate-2 — which is arguably correct for a material revision. What made it
  **un-shippable** is that the app could not then re-sign: `CHILD_SAFETY_POLICY_VERSION` was an
  `EXPO_PUBLIC_*` constant **baked into the bundle**, so every installed build kept POSTing the old version
  and got *"The current Child Safety policy version is X"* — 400, forever, for the entire tutor base until a
  store release. **No migration.**
  - **The deeper defect was the same shape:** the 7-section declaration text lived in a
    `CHILD_SAFETY_SECTIONS` constant **inside the teacher app**. So the version bumps, the bundled wording does
    not, and a tutor signs a version whose text they were never shown — the exact Act 843 informed-consent
    problem the Terms/Privacy publication fixed. Fixing only the version number would have left that in place,
    which is why this publishes the **document**, not just the string.
  - **`docs/legal/child-safety-policy.md`** carries that same text (so nothing changes about what tutors have
    agreed to — the version is deliberately **NOT** bumped) plus the reporting routes the app now actually has
    and a DOVVSU/police line, and ends with the same "NOT YET LEGALLY REVIEWED" checklist as the other two
    (mandatory-reporting duties, the correct referral bodies, the Children's Act 1998).
  - **`POLICY_TYPES` now means PUBLISHED** (`terms | privacy | child_safety`) and a new
    **`RECONSENT_POLICY_TYPES`** (`terms | privacy`) means "revising this forces every user to re-accept".
    Merging the two is the trap the audit flagged: publishing child-safety must not drag it into the re-consent
    gate in front of every parent — it is signed once per version through the tutor verification flow
    (`safety_declarations`), and is not a `consents` row at all. **The compiler proved the split was needed**:
    `OutdatedConsentDto.type` fed `consent.recordMany`, so widening `PolicyType` immediately failed to assign
    to `ConsentType`.
  - **Client:** the onboarding step renders **`PolicyDocument type="child_safety"`** and signs
    `usePolicy('child_safety').data.version`. It **refuses to guess** — with the document unloaded the sign
    button is disabled and says so, because signing the wrong version is a 400 and signing a document that
    failed to load is not consent. `CHILD_SAFETY_POLICY_VERSION`, `CHILD_SAFETY_SECTIONS` and the
    `EXPO_PUBLIC_CHILD_SAFETY_VERSION` env entry are all gone.
  - **Verified against a live API by walking the real wizard, which is the only way to see this:** the step
    renders the **published** text and signs `{"policyVersion":"2026-01-01"}` → 200 → "✓ Child-Safety
    declaration signed". Then the API was **restarted with `POLICY_VERSION_CHILD_SAFETY=2026-10-01` and no
    rebuild**: the same bundle showed "Version 2026-10-01", signed it, and `safety_declarations` now holds
    **both** rows for that tutor. The counterfactual was checked too — POSTing the old compiled-in
    `2026-01-01` against the bumped server returns **400**, which is exactly what every installed build would
    have done. The boot-time drift warning fired correctly while the text still declared the old version.
  - **Probed adversarially:** looping the re-consent gate over `POLICY_TYPES` again fails exactly the
    "keeps child_safety OUT of the re-consent gate" test; un-publishing the document fails exactly the two
    publication tests. (The first probe printed **"Tests: 0 total"** yet again — an unused import, TS6133 —
    so both probes use `(true as boolean) ? … : …` to keep every binding referenced.)
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 119, shared 56, admin 41, mobile-core 62)
    · **full e2e 28 suites / 231 tests**.
  - *(✅ decided and built since — 6B, re-sign with a 14-day grace; see "A revised Child Safety policy is re-signed")*
    **⚠️ Still deliberately unresolved:** a bump still silently reopens gate-2 for every existing tutor with
    no prompt telling them to re-sign — closing that needs a sweep over `safety_declarations` and a new
    notification, and whether a revision should *retroactively* un-verify an approved tutor is a
    child-safety policy call, not a code one.

- **An approved tutor can correct their own profile (DONE).** `api.updateProfile` had exactly **one call
  site** — inside `(onboarding)/index.tsx`, which **early-returns a static "you're verified" page** the
  moment a tutor is approved. So from approval onwards a tutor could not change their **service area**
  (discovery kept matching them to the neighbourhood they moved away from, and the fix was invisible: they
  simply stopped getting bookings) and could not switch off **`in_person`** after losing transport — they
  would keep being offered for, and then have to decline or no-show, lessons at a stranger's house.
  Meanwhile `docs/legal/privacy-policy.md` §7 promises *"**Correct it.** Edit your details in the app."*
  **No schema/API change** — `PUT /teachers/me/profile` already accepted all of it and has **no status
  guard**; nothing ever called it.
  - **New `/profile-details` screen** (teacher app) covering capability, languages, bio, years and the
    service area, reached from Profile — including from the **existing "Service area" and "Languages" rows**,
    which displayed values and were **not tappable**, i.e. they showed a tutor exactly what they could not
    change.
  - **The legal name is deliberately read-only.** It is what the Ghana Card was checked against and what
    families see in search, so letting an approved tutor rename themselves would quietly undo the identity
    check approval was based on. The row says so and points at Help — a support job, not a self-serve one.
  - **Capability changes are forward-only, and the copy says it:** `contract_subjects.mode` is snapshotted
    per line, so already-arranged lessons keep their booked mode and a change is a `mode_change` amendment.
    Without that sentence a tutor would switch to Online and expect tomorrow's in-person lesson to follow.
  - **`encodeGeohash` moved to `@sua/shared`** (`packages/shared/src/geohash.ts`) and the API's
    `common/geohash.ts` — decode + haversine + distance — was **merged into it and deleted**. The encoder
    and decoder have to agree on the bit interleaving; split across packages a sign slip is invisible until
    a tutor surfaces in the wrong region, and keeping them together is what makes a **round-trip** assertable.
    The client encodes so the device fix becomes a ~5km cell **before** it is sent — the server only ever
    decodes, and a precise coordinate never leaves the phone.
  - **The 200m accuracy floor is deliberately NOT applied here.** `ACCEPTABLE_ACCURACY_METRES` guards the
    lesson-location picker, which sends a stranger to a door. This picks a **~5km cell**, so a coarse
    cell-tower fix is still the *right* cell and refusing it would only block a tutor with nothing gained.
  - **⚠️ I fabricated a test fixture and it was wrong.** I asserted Accra encodes to `"ea2ec"` — which
    contains **`a`, not in the geohash base32 alphabet**, so it could not be any coordinate's encoding. The
    encoder was correct all along (Wikipedia's canonical `ezs42` passed). The test was rewritten around
    **external fixtures and round-trip properties** — decode(encode(Accra)) within 5km, sign of lat/lng,
    Accra↔Kumasi 180–230km — rather than a remembered string. **Rule: never assert a remembered opaque
    string; assert a property, or a fixture from a source you actually read.**
  - **Verified in a real browser** against a live API, with an approved tutor seeded to `capability: 'both'`,
    `serviceGeohash5: 'ww8p1'` (China — "moved house"): the Profile rows now navigate, the editor renders
    with the read-only name, **"Use my current location"** with the browser geolocated at Independence Square
    produced **`ebzze`**, and Save sent `PUT /teachers/me/profile {"capability":"virtual",…,
    "serviceGeohash5":"ebzze"}` → the DB read back `virtual|ebzze`. Zero console errors.
  - **Probed adversarially:** adding a post-approval status guard to `updateProfile` fails exactly the new
    e2e assertions and nothing else — which is the point of putting them in the approved-tutor path rather
    than a fresh fixture.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **115**, shared **64**, admin 41,
    mobile-core 62 — the 4 API geohash tests moved to shared, which gained 4 more) · **full e2e 28 suites /
    231 tests**. New dep `expo-location ~57.0.2` in the **teacher** app (SDK-57 bundled, so Expo Go works;
    the parent app already had it), lazily imported behind the existing `devices/location` interface.

- **The refund worklist is now watched, and a failed send no longer swallows a family's money (DONE).**
  #126 built the queue that gives every `refund_clearing` credit a name and a phone number. **Nothing
  watched it.** `grep refund api/src/observability api/src/scheduler` returned nothing: no monitor, no
  metric, no job. Sending a refund is a **manual mobile-money transfer** — there is no parent wallet to pay
  from — so the queue only ever moved when a human happened to open the page, and **reconciliation reads
  green throughout**, because the books balance whether or not a family is ever actually paid. **No
  migration.**
  - **⚠️ The sharpest fault was `markFailed`, and it was worse than "unwatched".** It moves no money by
    design (the obligation stands, the cash stays in `refund_clearing`) but sets `status='failed'` — which
    `listOwed` filters out, which nothing rendered (`listRefundsPaid` had **zero callers in any screen**),
    and which `markPaid` then **refused outright**, telling ops to "raise a new one" when nothing in the
    product can (`recordOwed` is idempotent on `sourceRef` and only settlement paths call it). **Proved
    against the live API before touching anything:** after one `mark-failed` the summary read
    `owedCount: 0, owedMinor: 0` — the obligation gone entirely — with GH₵125 still in the ledger and
    **`driftMinor` pinned at 12500 forever**. So one bad MoMo number hid a family's money AND permanently
    disabled the single number that proves the queue is complete. Both are fixed: stuck refunds are their
    own list (`GET /admin/refunds/stuck`), counted separately in the summary, **subtracted from the drift**,
    and payable again once ops has a working number.
  - **`MonitoringService.detectRefundBacklog`** (same shape as `detectStuckSessions`/
    `detectQuarantinedSettlements`) pages admins on three distinct conditions — **ageing**
    (`REFUND_ALERT_AFTER_HOURS`, default 72: an ops response target, not a system latency), **stuck**, and
    **drift** — with a new **critical** `ops_refund_backlog` template (SMS fallback). De-duped in Redis on
    the **reason string, not a flag**, so an unchanged backlog stays quiet for a day while one that grows or
    changes shape raises a fresh alert. Folded into `runAll` and into `GET /admin/metrics`
    (`refundsOwed`/`refundsOwedMinor`/`refundsStuck`/`refundsStale`/`refundDriftMinor`).
  - **`ObservabilityModule` now imports `WalletModule`** for `RefundsService` — the backlog IS its summary,
    so re-deriving it in the monitor would let the alarm and the console drift apart. Cycle-free: Wallet →
    Sessions → Comms/Parents, and only Admin and Scheduler import Observability.
  - **Two smaller lies fixed while there.** `listPaid` returned `success` **and** `failed` under the heading
    "the audit trail of what was paid" — a failed send was not paid; it is `success` only now. And
    `failReason` — what ops typed when the send failed — was written to `rawResponse` and **never returned
    by the DTO**, so the operator picking the row up again could not see the one thing they needed. It is on
    `RefundDto` and in the stuck table.
  - **Also fixed: `POST /admin/scheduler/monitor` declared `{stuckSessions, failedPayouts}`** while `runAll`
    returned more. TypeScript allows the wider object and NestJS serialises it, so every monitor added since
    was on the wire but invisible to a typed caller. It now returns `ReturnType<MonitoringService['runAll']>`
    — **that narrowing is exactly how a new counter goes unnoticed.**
  - **Verified in a real browser against a live API** (typecheck and lint were green through all of it):
    the live summary reports `stuckCount: 1, staleCount: 3, driftMinor: 0` where the old code read 12500;
    the monitor returns `refundBacklog: 1` then **0 on an unchanged re-run**, and both admins hold an alert
    reading *"3 owed over 72h; 1 could not be sent"*; the console shows a **Couldn't be sent** section
    carrying the name, number and *"Number is not registered for mobile money"*; **clicking Mark paid on it
    posted `{"providerRef":"MOMO-RETRY-77"}` and moved `refund_clearing` 215000 → 202500 with
    `momo_clearing` credited exactly 12500** (that click was a 400 before); and poisoning the ledger raised
    both the drift banner with the corrected arithmetic and a **fresh** alert naming the drift. Zero console
    errors.
  - **Probed adversarially:** reverting the drift accounting fails exactly the 2 accounting tests, restoring
    the `markPaid` refusal fails exactly the retry test, and disabling the monitor fails exactly the alert
    test — nothing else moves.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin **42**,
    mobile-core 62) · **full e2e 28 suites / 235 tests**.

- **The tutor is told when a family hasn't paid (DONE).** `GET /me/escrow` has served **both** parties since
  the billing work, and `GET /contracts/:id/escrow` explicitly admits `teacher` — but the only surface built
  on it was the parent's `PaymentDueCard` on parent Home. So the tutor, who is the one **actually carrying
  the exposure the pause cap is built around**, learned nothing until the cap tripped and their upcoming
  lessons were cancelled out from under them. By then they had already taught the unpaid ones. **No API,
  DTO-additive only, no migration.**
  - **Deliberately NOT the parent's prompt reworded.** A tutor cannot pay this, so there is no CTA to give
    them; what they need is *how much unpaid work they are carrying* and *when lessons stop*. New pure
    `tutorBillingPrompt`/`tutorBillingUrgency` sit beside the parent's in `billing/prompt.ts` (unit-tested,
    RN-free) with three states — `unpaid_work`, `at_risk` (at `exposureCapSessions - 1`, so the warning
    lands **before** the cap, which was the whole defect) and `paused`. `UnpaidWorkCard` renders it on
    teacher Home above the day's sessions, with an optional "Message the family" — the only useful action.
  - **⚠️ The privacy boundary is load-bearing and is what the first test pins.** A month that is merely due,
    or even **overdue**, with nothing delivered against it costs the tutor nothing and is the family's own
    business — telling a tutor their client is late on a bill they have no part in is friction bought for no
    benefit, and a disclosure that buys nothing. The card speaks up only once an unpaid lesson has actually
    been **taught**. (The data was always on the wire to the tutor; this decides what is *surfaced*.)
  - **`ContractEscrowDto.teacherName` → `counterpartName`.** It always held the **other** party, so on the
    tutor's own screen a field called `teacherName` silently read as the wrong person. Same term the inbox
    already uses for the same idea. Three call sites; the e2e now asserts the tutor's row carries the
    **parent's** name and that the two parties' rows differ — which is the thing that would have broken
    silently.
  - **⚠️ Found while verifying, filed NOT fixed (different area):** `TeachersService.ensureProfile` is a
    check-then-insert with no upsert, and the teacher app fires several `/teachers/*` queries in parallel on
    load — so a brand-new tutor's **first** launch races two inserts and one 500s with
    `duplicate key ... teacher_profiles_pkey`. Observed live in the API log. Self-healing on the next load,
    which is why it has gone unnoticed.
  - **Verified in a real browser against a live API across all four states** (a client-only card is invisible
    to every test): `paused` → *"These lessons are paused · Ama Mensah hasn't paid… You'll still be paid for
    everything you've already taught"*; `at_risk` → *"3 lessons taught unpaid · …pause at 4… You'll be paid
    the GH₵600.00"*; a funded month → **no card**; and **overdue with nothing delivered → no card**. Zero
    console errors.
  - **Probed adversarially:** leaking merely-overdue to the tutor fails exactly the privacy test; warning
    only after the cap trips fails exactly the at-risk test.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin 42,
    mobile-core **68**) · **full e2e 28 suites / 235 tests**.

- **A blocked account deletion no longer asks the impossible (DONE).** The pre-flight told everyone to
  "resolve the following before deleting your account" — including people with **no power to**. Withdrawing
  a dispute is **raiser-only** (`DisputesService.withdraw` 403s anyone else) and **nothing times a dispute
  out**, so a dispute the OTHER party opened blocks deletion **indefinitely**; the only exit is an admin
  ruling or the admin erase path, which **bypasses every blocker** and was never mentioned anywhere in the
  app. A right you cannot exercise, and are not told how to exercise, is not a right — and this is an Apple
  5.1.1(v) / Play data-deletion surface. **No migration.**
  - **Each blocker now says WHO can clear it** — new `resolution: 'you' | 'waiting' | 'support'` on
    `AccountDeletionBlocker`. `live_contracts`/`wallet_balance` → `you`; `pending_payouts` → `waiting` (a
    transfer settles or fails on its own); **`open_disputes` is decided per case**, since the server knows
    `raisedBy`: theirs to withdraw → `you`, the other party's → `support` with copy that says Sua will
    finish it for them. That per-case split is a better answer than any blanket label.
  - **The dialog reads differently for each**, and a `support` blocker gets a **Get help** action (new
    optional `onGetHelp`, wired to `/help` in both apps) plus a line that their deletion right still stands
    — it is the *route* that changed, not the entitlement. Without that button a support-only blocker was a
    dead end with nothing but Cancel.
  - **Verified in a real browser against a live API, both branches:** a tutor-raised dispute →
    *"We can't delete your account automatically yet — but we can finish it for you"* + the blocker + the
    reassurance + **Get help**, which navigates to `/help`; flipping the same dispute to parent-raised →
    *"Please sort these out first, then come back"* with **no** Get-help button. Zero console errors.
  - **Probed adversarially:** treating every dispute as the user's own fails exactly the new e2e case and
    nothing else. The test also proves the promise is real by running the admin erase and asserting it
    completes — otherwise "we can finish it for you" would be a polite way of saying no.
  - **Note on the test:** its fixtures are self-contained because an earlier case in the same file erases
    the shared bound-parent, and Jest runs `it` blocks in declaration order.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin 42,
    mobile-core 68) · **full e2e 28 suites / 236 tests**.

- **A brand-new account's first app launch no longer 500s (DONE).** `TeachersService.ensureProfile` and
  `ParentsService.ensureProfile` were **find-then-save**, and both apps fire several `/teachers/*` or
  `/parents/*` queries in **parallel** on load. For a user with no profile row yet — their very first
  launch, the one moment that path actually inserts — every one of those requests saw null and every one
  inserted: one won and the rest 500'd with `duplicate key value violates unique constraint
  "teacher_profiles_pkey"`. **Found live in the dev API log while verifying something else.** It
  self-heals on the next load, which is exactly why a 500 on first launch went unnoticed. **No migration.**
  - **Fix:** `INSERT … ON CONFLICT DO NOTHING` (`.orIgnore()`) then **read back**. The re-read is
    load-bearing — `DO NOTHING` returns no row when someone else won, so the insert's own result cannot be
    trusted to contain one. The explicit column defaults are unchanged.
  - **⚠️ The lesson is about the TEST, not the fix.** The first version raced four concurrent calls. With
    the fix reverted the **parent** case failed and the **tutor** case happened to serialise and pass — so
    a timing-based test would have let the regression through on the very path it was written for. Wall-clock
    concurrency is not a detector. The decisive cases now **force the interleaving**: what a race actually
    *produces* is "insert while a row already exists", so the test produces that directly by making the
    lookup miss a row that is really there (`blindOnce`). Re-probed: the two forced cases both fail, the
    timing one still passes with the bug present. **Prefer reproducing the state a race creates over
    reproducing the race.**
  - The concurrency cases are kept (they assert one row, shared identity and that the defaults land) with a
    comment saying plainly that they are not the regression detector.
  - **Also hit "Tests: 0 total" twice more** — an unused `auth`/`http`/`token` after rewriting the test, and
    a vestigial generic parameter. A suite that does not compile reads exactly like a pass.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 241 tests**.

- **The ward-device pairing promise is withdrawn until it can be kept (DONE).** The parent Wards screen
  handed every family with a JHS+ child a one-time code and told them *"Enter this one-time code on your
  child's device to pair it"* — and **nothing anywhere can redeem it**: `POST /ward-devices/pair` and
  `POST /sessions/:id/ward-scan-open` had **zero callers** in either app, because there is no device
  client. **Client-only; the backend is untouched.**
  - **⚠️ Building the surface would have been WORSE than the false promise, which is why this removes
    rather than completes it.** A paired device can only ever **open** a session: `closeCode` is
    parent-only (`assertContractParent`) and `scanClose` is teacher-only. So a child who checked their
    tutor in would leave a lesson nobody present could close — it would sit `open` until the 6h
    `ops_stuck_session` alert, which is exactly the unpayable state the monitoring work exists to catch.
    Shipping half of it would have created real stranded sessions in place of a harmless untruth.
  - **Removing the button removes no capability, because there is none** — in-person check-in already
    works through the parent's own device, on every device strategy. The `DEVICE_LABEL` badge was also
    reworded ("Has their own device", not "Own device · you're notified") because it described a Sua
    capability that does not exist; it now describes the child's device, which is true.
  - **The endpoints, service, entity and tests all stay** — the ward-as-scanner decision is recorded and
    implemented, and this is the client a device surface would need. `SuaApi.listWardDevices`/
    `createWardDevice`/`revokeWardDevice` are kept with a comment saying they are deliberately unwired,
    so nobody re-adds the button without meeting the close-side hole. (Unlike `placeholderUploader`, they
    are not dangerous if rewired — they just cannot finish a lesson yet.)
  - **⚠️ FOR THE USER — a decision, not a bug.** *(✅ decided — 5A: it stays off for the pilot, and the API refuses it
    too; see "Child-device check-in stays off, and one corrected Privacy Policy is drafted")* Completing ward-as-scanner needs (a) a device-authenticated
    "which session am I for?" endpoint (none exists — `ward-scan-open` takes a session id the device has no
    way to learn), (b) a redemption surface, most naturally an API-served page in the `GET /join/:code`
    mould since the API is the only public host Sua controls, and (c) **a ruling on who may CLOSE a session
    a child opened.** (c) is a change to the co-presence actor model and is safeguarding-adjacent — who
    attests the tutor actually left a home with a minor in it — so it is not mine to invent.
  - **Verified in a real browser:** the Wards screen renders the child card with the reworded badge, Edit
    and Remove, and **no Pair button**; the add-child form and the class picker are untouched. (The cold-load
    401 in that capture is the pre-existing fire-before-hydrate behaviour on stack routes, not this change.)
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 241 tests** (backend untouched).

- **"Leave a review" no longer dead-ends after the first one — and the endpoint it needed returned an
  unparseable 200 (DONE).** A review is **one per contract**, but the parent's session screen is **per
  session**: it offered the button on every `verified`/`settled` one with no check. On a 12-month contract
  that is well over a hundred sessions all offering it, each dead-ending in a raw **400 toast** *after* the
  parent had picked stars and typed a comment. `GET /contracts/:id/review` existed with **zero client
  methods**. This sits on the flow that feeds discovery ranking. **No migration.**
  - **⚠️ The endpoint was itself broken, and the naive fix would have been WORSE than the bug.**
    `getForContract` returned `ReviewDto | null`, and a Nest handler returning `null` sends **HTTP 200 with a
    completely empty body**. Both Sua clients run `res.json()` on any non-204, which throws
    `Unexpected end of JSON input` on that — so the lookup would have **errored for every parent who has not
    reviewed yet**, the common case, and with the button gated on a successful answer **nobody would ever
    have seen it again**. Proved on the wire first (`expect(before.text.trim()).not.toBe('')` failed), not
    reasoned about. Fixed at the source: the endpoint now returns **`{ review }`**, wrapped — a 200 nothing
    can parse is the endpoint's defect, and leaving it would trap the next client too.
  - **The screen decides only once the answer is in** (`myReview.data ? … : myReview.isSuccess ? button :
    null`) — offering it while the lookup is in flight is the same "claim from absent data" that flashed the
    wrong empty states on Home. With a review, it shows what they left: *"You rated <tutor> 5/5"* plus their
    comment, and a line saying one review covers the whole arrangement rather than each lesson. Submitting
    invalidates `qk.contractReview` so every other session on the contract stops offering it immediately.
  - **The endpoint had no e2e coverage at all** — the same zero-caller shape that hid the `removeWard` 500
    earlier. It has three cases now, including the parseability one.
  - **Verified in a real browser against a live API**, two delivered sessions on one contract: **before** —
    both offer the button; **after** a review — both show *"You rated Kofi Tutor 5/5"* and **neither** offers
    it. (The residual cold-load 401s are the pre-existing fire-before-hydrate behaviour on stack routes; the
    retry recovers, which is why the content renders.)
  - **Probed adversarially:** unwrapping the response fails exactly the two new cases and nothing else.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 115, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 243 tests**.

- **Registering in the wrong app is recoverable (DONE).** Sua ships as two apps over one account table and
  `registerOrVerify` **409s** on a role conflict, while the only write to `users.role` anywhere is
  `provisionStaff`. So someone who signed up in the Parent app meaning to tutor (or the reverse) had exactly
  one escape: **delete the account** — which for a tutor mid-verification destroys every KYC upload, referee
  and signed declaration. Ops had no tool at all, so a support call ended in hand-written SQL against
  `users`. **No schema change.**
  - **New `pnpm --filter @sua/api user:role`** (`api/src/identity/user-role.cli.ts` +
    `UsersService.changeRole`), mirroring `admin:phone`: `--find <phone fragment>`, then
    `--phone <+233…>`/`--id <uuid>` with `--to parent|teacher`. It flips the role **keeping the user id**,
    which is the whole point — a fresh signup at the same number would be a different account, and the
    phone is UNIQUE so the old row would have to be deleted first anyway.
  - **It REFUSES unless the account has no footprint under its current role**, and that restraint is the
    design, not a limitation. A role change is not a column write: a parent carries wards, consents given on
    a child's behalf and contracts; a tutor carries an encrypted Ghana Card, a verification history and a
    wallet — none of which has a counterpart under the other role. `roleChangeBlockers` counts **nine**
    tables for a tutor and five for a parent, plus a non-`registered` verification status or a saved Ghana
    Card even with no documents left attached, and names what it found (*"has already used Sua as a parent
    (1 children)"*). The tool serves the case that actually happens — someone who signed up minutes ago in
    the wrong app — and anything else is a real support decision, not a rename. **Refusing is the
    recoverable direction**, so the counting is deliberately broad.
  - **Staff are excluded in both directions** — those roles are provisioned out-of-band by `admin:create`
    and must never be reachable from a tool an operator runs casually. This turned out to be enforced by the
    **type system**, not just the guard: removing the check un-narrows `previousRole` from the full role
    union and `roleChangeBlockers(user.id, previousRole)` stops compiling. A structural guard beats a test.
  - **The old role's empty profile row is dropped** (`dropEmptyProfile`). It is that role's own scaffold, and
    leaving a `teacher_profiles` row on a parent makes them look like an unverified tutor to every checklist
    that reads it.
  - **Client signposting, and the copy had to be walked back to something true.** The wrong-app rejection
    (#cross-app-login) offered only **"Open Sua Tutor"** — the right answer for someone who opened the wrong
    app, and the *wrong* answer for someone who signed up in it: it reads as "you are the other thing, go
    away", with nothing saying a fix exists. `WrongAppHelp` gains an optional **`onGetHelp`** (a callback —
    mobile-core is router-free, same shape as `DeleteAccountRow`) wired to `/help` from both login screens.
    My first draft said *"we can move your account over — nothing is lost"*, which the tool **cannot always
    honour**: a tutor who has uploaded KYC is refused. It now states the real condition — *"if you signed up
    in the wrong app and have not used the account yet, we can move it across instead of you starting
    again"*. It stays **role-blind** (it names the app the user is standing in, never the role the server
    found).
  - **Verified end-to-end against the dev DB**, as `admin:phone` was: `--find` lists both seeded accounts;
    the move flips `parent → teacher` **keeping uuid `0ae4ad58…`** and drops the `parent_profiles` scaffold;
    a parent holding one ward is refused naming *"1 children"* with **exit 1**; an admin number is refused;
    an unknown number is refused; a no-op prints "already a teacher" with exit 0; and a bare invocation
    prints usage **without booting a Nest context**.
  - **Probed adversarially:** disabling the footprint guard fails exactly 3 of the 8
    `change-role.spec.ts` cases. The spec's repo fake **reads the SQL** it is handed (`/FROM (\w+)/`) rather
    than returning a fixed row — a fake that ignores the query cannot tell a correct blocker scan from a
    broken one (the same vacuous-test trap as `trust.e2e`'s refund case).
  - **⚠️ Watch `Test Suites:`, not just `Tests:`.** A first cut of the spec passed `{ id: 'u1' }` where
    `changeRole` takes `{ userId }`, so the suite **failed to compile** — and `grep "Tests:"` printed
    "115 passed" from the suites that did run. A filtered signal reads like a pass, one level up from the
    "Tests: 0 total" trap.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **123**, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 243 tests**.

- **A published statement can no longer drift from the system silently (DONE).** Two documentation gaps
  with the same shape as the admin-console batch — a claim written down once, true then, with nothing to
  notice when it stopped being true. No migration.
  - **The privacy policy's processor table and `SMS_SENDER` could diverge with no signal.**
    `docs/legal/privacy-policy.md` §4 names **Hubtel** as the processor that receives a user's mobile
    number and the message text. `SMS_SENDER` is `log|hubtel|arkesel`, so a deployment set to
    **`arkesel`** discloses every phone number to a processor the published document does not name — an
    Act 843 problem that **no test can catch**, because the code is entirely correct and only the CONFIG
    is out of step with the text.
    - **The document was deliberately NOT edited.** Naming Arkesel while production runs Hubtel would
      make the table *less* accurate, and it would cost a version bump plus a **second forced re-consent
      within days of the 2026-09-10 one** — and consent fatigue is itself an Act 843 problem (already
      flagged in the frozen-contract entry). The right fix is to make the divergence visible, not to
      pre-emptively disclose a processor we do not use.
    - `PoliciesService.warnOnUndisclosedProcessor()` (beside the existing version-drift check) warns at
      boot when the configured gateway's name is absent from the privacy text. **Warn, not refuse to
      boot:** taking the platform down over a wording gap would strand every user, and the remedy (amend
      the table → bump `POLICY_VERSION_PRIVACY` → re-consent) is a deliberate legal step, not something
      to force at 3am. `log` reaches no third party and is exempt.
    - `processor-disclosure.spec` (3) pins the other half — that the gateway production actually runs IS
      named, in the section that says what each processor receives — so deleting it from the table fails
      here rather than in a regulator's hands.
    - **Verified by booting the real API three ways:** `SMS_SENDER=arkesel` logs *"sends phone numbers to
      Arkesel, which the published privacy policy does not name as a processor…"*; `hubtel` and `log`
      boot silent (0 warnings each).
  - **Three docs named a migration head that had rotted** (`SUA-DEPLOYMENT` §5 and `SUA-GO-LIVE-CHECKLIST`
    said `0009`, `SUA-LOCAL-SETUP` said `0001…0012`; the real head is **`0013`**). Rather than bump the
    number — which rots again on the next migration — they now say what the runner actually does: it
    **applies every pending file in order**, and there is no target to choose. A number nobody can act on
    is pure drift surface.
  - **⚠️ Known and NOT fixed here: `docs/SUA-API-REFERENCE.md` documents 130 routes; the controllers
    declare 187.** A reference missing a third of the API is worse than none, because an integrator
    trusts it. Left as its own task — and it needs a route-set test alongside it, or it drifts straight
    back.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · api unit policies (8) · e2e policies+auth (23).

- **`SUA-API-REFERENCE.md` is complete, and can no longer quietly stop being complete (DONE).** The
  reference documented **130** routes; the controllers declared **187** — a third of the API missing. A
  reference is worse than useless when incomplete, because an integrator *trusts* it, and nothing could
  notice: **an incomplete document cannot fail.** Same shape as the scheduler-jobs list and the privacy
  processor table — a hand-maintained copy of something the source already knows. No migration, no code
  behaviour change.
  - **All 57 missing endpoints written** from the actual controllers and DTOs (not from memory), in the
    file's existing per-endpoint format (description → Auth → Request → Response → Notes): the published
    legal + support + student-join pages, re-consent and self-serve account deletion, the meeting point
    and its admin audit trail, contract/`me` escrow and the surplus refund, the refunds worklist (6) and
    `GET /me/refunds`, payment listing + reconcile on both sides, the tutor earnings pipeline, the unfunded
    chase list, the tutor's availability windows / per-level rates / referee delete, welfare reports (5),
    admin catalog CRUD (10), verification reopen, admin contract + session cancel, and the two scheduler
    jobs. **Zero ghosts** — every one of the original 130 turned out to still exist.
  - **`api/src/api-reference.spec.ts` is the actual fix.** It extracts every `@Controller` prefix and
    `@Get/@Post/@Put/@Patch/@Delete` from the source **as text** (no Nest context, and it keeps working if
    a controller cannot be constructed) and diffs it against the document's `#### \`VERB\` /path` headings
    **in both directions**. It also pins the header/footer totals and the per-audience counts in Contents —
    every one of which was wrong, and a count a reader uses to decide whether to keep scrolling is worth
    pinning.
  - **⚠️ The extractor has to split each file at every `@Controller`.** Six files declare more than one
    controller class, and a naive "first prefix in the file" regex silently attributed their methods to the
    wrong prefix — my first diff was full of impossible paths like `GET /:contractId/messages` and reported
    68 missing / 11 ghosts. **Do not trust a route inventory that reports ghosts in a codebase where
    nothing was deleted** — that is the extractor being wrong, not the doc.
  - **Probed adversarially, all four drift directions:** delete a documented entry → fails; document a
    route that does not exist → fails; stale section count → fails; **add a route in code** (the direction
    that actually happened) → fails 3 of the 5. Clean on the real file.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **128**, shared 64, admin 42,
    mobile-core 68).

- **The admin console tells the truth about what it can run and who it is showing (DONE).** A batch of
  small ops-surface gaps that share one shape: a **hand-maintained copy of something the backend already
  knows**, drifting silently because nothing can fail when a list is merely incomplete. No migration.
  - **Two live scheduler jobs had no button.** `POST /admin/scheduler/escrow-billing` and
    `/advance-contracts` shipped as routes and were never added to the console's `JOBS` array — so during
    an incident an operator could not run the billing sweep (remind/chase/pause/resume) or advance a
    contract's lifecycle, and nothing anywhere said they existed. **The fix is structural, not another
    entry in a list:** `SCHEDULER_JOBS` + `SchedulerJob` moved to **`@sua/shared`**, the console's
    catalogue became a **`Record<SchedulerJob, JobInfo>`** (a missing card now **fails to compile** —
    verified by deleting one), and the display order is `SCHEDULER_JOBS`' order, so that is single-sourced
    too. New **`admin-scheduler.routes.spec`** reads the controller's `@Post()` metadata off the class
    (not the Express router — adapter-independent) and asserts the two sets are equal **in both
    directions**; dropping a job from the list fails it.
  - **Two job descriptions had gone stale**, which on an ops screen is the same class of defect: Monitor
    still claimed only "stuck sessions and failed payouts" (it also raises quarantined settlements and the
    refund backlog), and Retention still said "from settled sessions" (it now runs off `scheduled_start`
    across every session, plus event payloads and dispute-evidence snapshots). Auto-payouts said "retry
    in-flight payouts" when #133 made it *reconcile* them — the whole point being that it never re-sends.
  - **The admin showed people as raw UUIDs where the name was already on the wire.** `SessionDto.teacherName`
    has existed since the UX enrichment pass and `Sessions.tsx` rendered `<IdTag>` anyway. `BookingDto`
    carried `teacherName` but **no `parentName`** — so the match console showed the family as
    `ae44bbcd…`, which is not something an operator can act on. `parentName` now comes out of the **same
    batched `users` lookup** `enrichBookings` already ran (add the payer's id to the existing `In()` — no
    extra query). A booking is parent-scoped (`getBookingDetail` filters by `parentId`) so only that parent
    or an admin ever sees it. The **contract column keeps its `IdTag`** — a contract has no name, and it is
    the operator's filter key.
  - **`placeholderUploader` deleted.** Zero callers, but exported from the package barrel, and unlike the
    deliberately-unwired ward-device methods it is *dangerous* if ever rewired: it PUTs a text marker, so a
    tutor's Ghana Card upload would "succeed" and verification would review a file that is not the document.
  - **⚠️ The browser pass caught the API serving stale code.** The first render still showed the parent as
    a UUID — not a bug in the change, but `ts-node` without watch on a dev API started before the edit. Worth
    remembering: when a client renders the old value after a server-side DTO change, **check the server was
    restarted before debugging the client**.
  - **Verified in a real browser against a live API:** all **11** scheduler cards render; clicking the two
    new ones POSTs `/admin/scheduler/escrow-billing` and `/advance-contracts` and shows real returned counts
    (`toActive 1`); the Sessions table reads *"Kwesi Boateng"* where it read a UUID; the booking summary
    reads *"Ama Mensah"* / *"Kofi Tutor"*. Zero console errors. e2e asserts `parentName`/`teacherName` on
    `GET /admin/bookings/:id`.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **125**, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 243 tests**.

- **The tutor can see the report the family reads (DONE).** Monthly progress summaries are rolled up from
  **the tutor's own session logs** — topics, homework, engagement — and the tutor could never see the
  result. `GET /me/progress-summaries` was `@Roles('parent')`, and `GET /contracts/:id/progress-summaries`
  (which *does* admit a teacher) had **zero clients**: `listContractProgressSummaries` existed on the API
  client and nothing called it. So a parent could quote a report back at a tutor who had nowhere to look
  it up, and thin logs produced a thin report with no feedback loop saying so. No migration.
  - **`/me/progress-summaries` is now role-aware** (`listForParty`): a parent gets their contracts, a tutor
    gets theirs. **No new disclosure either way** — a summary is about a child the tutor already teaches,
    built from words the tutor themselves wrote. That is what makes widening the role the right fix rather
    than a per-contract workaround.
  - **`ProgressSummaryDto.wardName`** (additive, batched in one lookup, never per row) — the tutor's app
    cannot call `GET /parents/me/wards`, which is parent-only and always will be. **First name only**, the
    same privacy-minimal rule `SessionDto.wardName` follows. *Behaviour change for the parent:* their
    screen used to resolve the full name via `useWards()` and now shows the first name — deliberate; it
    matches how every other surface addresses a child, and it drops a whole query.
  - **Both parties are notified.** `progress_summary_ready` went to the parent only; the tutor now gets it
    too, via `recordMany`. The template copy was already role-neutral ("This month's progress summary is
    ready"), so nothing needed rewording. **Non-critical**, so it stays in-app and never spends the SMS
    minute-budget that interactive OTP logins share.
  - **Shared `ProgressSummariesView`** (`mobile-core/src/progress`) — the same component both sides, since
    it is literally the same document; only the framing differs (the tutor gets "this is what the family
    reads" and an empty state that explains where reports come from). The parent screen was reduced to a
    wrapper. New teacher `/progress` route, a Profile row, and an inbox deep-link for the template.
  - **`monthLabel` parses the `YYYY-MM-DD` parts by hand** — `new Date('2026-08-01')` is UTC midnight and
    renders as **July** anywhere behind UTC, which would mislabel the month a report covers. Same reason
    `formatDueDate` does it in the billing module.
  - **Probed adversarially:** reverting the role widening fails exactly the tutor-read test; notifying only
    the parent fails exactly the both-parties test; dropping `wardName` fails exactly the two name
    assertions. (The first `wardName` probe hit **"Tests: 0 total"** again — it left `firstName` unused, so
    nothing compiled; re-run as `(true as boolean) ? null : …` so every binding stays referenced.)
  - **Verified in a real browser** against a live API with a seeded summary: the tutor's `/progress` shows
    *"Kojo · August 2026 · Medium · 6 sessions"* with topics and homework under a "WHAT EACH FAMILY READS"
    header, the Profile row navigates there, and the parent's screen renders the identical report without
    the tutor framing. (The single cold-load 401 is the pre-existing fire-before-hydrate behaviour on stack
    routes; the retry recovers it, which is why the content renders.)
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 131, shared 64, admin 42, mobile-core
    68) · **full e2e 29 suites / 245 tests**.

- **A trust signal an operator could award but never withdraw (DONE).** A zero-caller scan over both API clients
  found `grantBadge` and `listRefundsPaid` unused in the admin console. Tracing why turned up a matched pair of
  gaps, both on the badges a **parent picks a tutor on**. **No migration** — `teacher_badges.revoked_at` has been
  in the schema since `0001`.
  - **Two badges could never be awarded.** CLAUDE.md documents `school_verified` and `community_referred` as
    "admin-granted", and `POST /admin/verifications/:teacherId/badges` is the only thing that can grant them —
    with **no UI anywhere**. (`verified` and `ges_licensed` are granted automatically on approval, so they were
    the only badges any tutor ever carried.)
  - **And none could ever be withdrawn**, because there was no revoke endpoint at all. The striking part is that
    **every reader already honoured `revoked_at`** — public discovery (`teachers.service.ts:761`), the tutor's own
    profile (`:716`) and the admin detail all filter `revokedAt IS NULL`, and `grantBadgeInternal` un-revokes on
    re-grant. Revocation was designed end-to-end; only the write was never built. So a badge granted in error, or
    on a school's word the school later retracted, was **permanent** — and the sole remedy was hand-written SQL.
  - **`revokeBadge` sets the flag rather than deleting the row**, so the grant history survives and a re-grant
    un-revokes it. **The reason is mandatory** (`@MinLength(5)`) and lands in `admin.badge_revoked`: taking a
    trust signal back is as consequential as awarding one. Idempotent (a double-click cannot fail) but **404 for a
    badge never held** — a silent success there would tell an operator they had withdrawn something they had not.
  - **Only the two manual badges are offered for GRANT** (`MANUAL_BADGES`): putting `verified`/`ges_licensed` on
    the console would let an operator fake a check the system performs. **All four stay revocable** — an automatic
    grant can rest on a document that later turns out to be forged.
  - **`listRefundsPaid` now has a screen.** It had no render caller, so an operator could record a MoMo transfer
    and never see it again, and the one question a family asks — *"you said you sent it, when?"* — had no answer in
    the console. New **Recently sent** card on Refunds (parent, reference, amount, sent-at). `success` only; a
    failed send is not "paid" and already has its own section.
  - **⚠️ `api-reference.spec` caught the new route, and then a stale count it had been missing.** The doc-drift
    test failed on the undocumented revoke endpoint exactly as intended — but while fixing the totals I found the
    **footer said "187 endpoints across 38 controllers"** against a header of 51, and had for months. The
    assertion was `toContain`, which one correct occurrence satisfies. It now checks **every** occurrence of the
    pattern and requires at least two (header + footer). Probed: reverting the footer to 38 now fails.
  - **Copy fix found only in the browser:** `humanize` merely strips underscores, so the dialog read *"Award the
    school verified badge"*. A `BADGE_LABEL` record replaces it everywhere (chip, grant buttons, both dialog
    titles, the revoke tooltip).
  - **Verified in a real browser** against a live API, whole cycle: "No badges yet" + both grant buttons → award
    with a detail note → the chip renders with its revoke X and that grant button disappears → the revoke dialog
    stays **disabled with an empty reason and with 4 characters**, enabled at a real one → withdrawn → back to
    "No badges yet" with both buttons returned; the DB keeps the row with `revoked_at` set and the audit row
    carries the reason. The Refunds card renders *Ama Mensah · MOMO-REF-4471 · GH₵720.00*. Zero console errors.
  - **Probed adversarially:** a revoke that does not set `revokedAt` fails exactly 1 test; a silent success for a
    never-held badge fails exactly 1 test; nothing else moves.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **133**, shared 64, admin 42, mobile-core 68)
    · **full e2e 29 suites / 243 tests** · admin `build`.
- **Production shipped a different dependency tree than CI tested (DONE).** `api/Dockerfile` copied the
  workspace manifests but **not `pnpm-lock.yaml`**, then ran a bare `pnpm install` — so the image resolved
  fresh from the registry while CI ran `--frozen-lockfile`. **No migration; no runtime code change.**
  - **Measured, not argued.** Building the old install layer and diffing its generated lockfile against the
    committed one: **149 packages at different versions**, including **`@aws-sdk/client-s3` 3.1069.0 →
    3.1138.0** — the client that signs KYC document URLs — plus `typeorm`, `pg`, `@nestjs/*` and the whole
    `@babel` set. Every Dependabot pin we reason about lives in `pnpm.overrides`, so those held; everything
    *not* pinned floated.
  - **A second, independent divergence: `.npmrc` was never copied either.** It sets **`node-linker=hoisted`**
    (a recorded decision — Metro/Vite/Nest all want a flat tree), so without it pnpm fell back to its default
    **isolated** linker. Proved in the image: `node_modules/typeorm` was **absent at the root** and only
    present as a symlink into `.pnpm`. Production resolved modules by different rules than any machine the
    code had ever run on.
  - **`api/.dockerignore` was never read.** Docker reads `.dockerignore` from the **build context root** and
    `render.yaml` sets `dockerContext: .`, so the file sat in `api/` looking like the job was done while
    every rule in it was inert. Consequences: `COPY . .` copied the host's **847 MB `node_modules`** over the
    tree pnpm had just installed (with the hoisted linker these are real directories, so it silently *worked*
    — the image shipped whatever was on the builder's machine), plus `.git`; and a developer following
    `SUA-LOCAL-SETUP.md` (which says to create `api/.env`) would **bake `FIELD_ENCRYPTION_KEY`, the JWT
    secrets and the gateway keys into an image layer**.
  - **Fix:** copy `pnpm-lock.yaml` + `.npmrc` + **all six** workspace manifests, then
    `pnpm install --frozen-lockfile --filter "@sua/api..." --filter "@sua/shared..."` (`<pkg>...` = the package
    *and its dependencies*, so `@sua/shared` comes in and the clients stay out). New **root `.dockerignore`**;
    the misplaced `api/.dockerignore` deleted. **`docs/` is deliberately NOT ignored** — `sua_engine_init.sql`
    *is* migration 0001 and `docs/legal/*.md` backs the published policy pages.
  - **⚠️ `--frozen-lockfile` validates the lockfile against EVERY workspace importer**, so all six manifests
    must be copied even though only two install. A new workspace package that isn't listed fails the build
    with `ERR_PNPM_OUTDATED_LOCKFILE` — loud, which is the point.
  - **The real fix is that CI now builds the image.** `--frozen-lockfile` only has teeth if something builds
    it, and the `docker-image` job is what makes this self-enforcing: it builds, then **diffs the lockfile
    inside the image against the repo's**, and asserts the image carries `dist/`, `docs/`, a *hoisted*
    `node_modules/typeorm`, and **no `.git` or `.env`**. The image was never built by CI before — which is
    exactly how it drifted.
  - **Verified by building and running the real image** (Docker was down; started it after clearing a stale
    `/var/run/docker.pid`): lockfile inside the image **byte-identical** to the repo's, `@aws-sdk/client-s3`
    back to **3.1069.0**, `node_modules/typeorm` a real directory as on the host, no `.git`. It then
    **migrated a fresh database through all 13 migrations**, served `/health` 200, `/health/ready` with
    database+redis+migrations up (storage correctly down — no MinIO in the sandbox), and rendered
    `GET /legal/privacy` at 15,583 bytes, proving `docs/` ships. The in-image assertions were re-run against
    the OLD image and fail there.
  - **Probed adversarially:** restoring the old Dockerfile and emptying `.dockerignore` fails **4 of the 5**
    `dockerfile.spec` cases (the fifth — "does not ignore `docs/`" — correctly passes either way).
  - **⚠️ Known cost, deliberately NOT chased here** *(✅ fixed since — 1.51 GB → 592 MB; see "The API image ships
    only what the API loads")*: **the image grew 994 MB → 1.45 GB**, because it now installs
    the *correct* tree (847 MB `node_modules`) instead of a smaller isolated one. `pnpm prune --prod` as
    invoked recovered **nothing**, so trimming devDependencies is a real piece of work, not a one-liner — and
    it risks a runtime break (TypeORM and the provider senders load dynamically) in the PR whose whole job is
    to make production match CI. Separate change, separate verification.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **138**, shared 64, admin 42,
    mobile-core 68) · **full e2e 29 suites / 243 tests** · `docker build` + boot + migrate + serve.

- **The store-submission runbook told you to redo finished work (DONE).** `docs/SUA-STORE-SUBMISSION.md` is
  the checklist someone follows once, under pressure, to get the apps into two stores — and two of its
  "outstanding" items had been done for weeks. **No code change; one new config test.**
  - **What it was still asking for:** a **Google Maps SDK for Android key**, which is committed at
    `expo.android.config.googleMaps.apiKey` in `mobile/apps/parent/app.json`; and to *"replace the
    `EXPO_PUBLIC_API_URL` placeholder"* with the real host, when both `eas.json` files already carry
    **`https://sua-api-poeu.onrender.com`**. Following the doc meant issuing a second billable Maps key and
    **replacing a correct API URL with `api.yourdomain.com`** — a build that silently falls back to
    `http://localhost:3000` and reaches nothing from a phone. Only §f (the ASC API key ids, still literally
    `REPLACE_WITH_…`) was accurately outstanding.
  - **The fix pins the CONFIG, not the prose.** `mobile/scripts/store-config.test.mjs` (7 cases, run by the
    root `test` script alongside `build-preview.test.mjs`) asserts what a store build actually depends on:
    both apps' `EXPO_PUBLIC_API_URL` is https and not a placeholder, the iOS bundle id / Android package /
    EAS project id / a non-`0.0.0` `version` are present, every permission has a usage string, no app asks
    for **background** location, and the Parent app carries a Maps key. These are values that are invisible
    when wrong and only surface after an upload — so the doc becomes a description of a checked state rather
    than a second copy of it.
  - **⚠️ The test found what looked like a real bug and was itself wrong — worth remembering.** It reported
    the Teacher app using `expo-location` with **no `NSLocationWhenInUseUsageDescription`**, which on iOS
    terminates the app on first use and fails review. I nearly "fixed" the config. **An Expo config plugin
    supplies Info.plist keys at prebuild**, and the Teacher app sets it via the `expo-location` plugin's
    `locationWhenInUsePermission` rather than `ios.infoPlist` (the Parent app happens to set both).
    `npx expo config --type introspect` shows the key resolving correctly. The assertion now reads a usage
    string **the way Expo resolves it** — `ios.infoPlist` *or* the plugin option. **Rule: never assert on raw
    `app.json` for anything a config plugin can generate; read the resolved config, or accept both sources.**
  - **Probed adversarially:** a placeholder API URL, a removed Maps key, `version: 0.0.0` and a background-
    location plugin option each fail their own case — 4 of the 7 — and nothing else moves.
  - **Sweep:** `node --test` (16, both script suites) · `pnpm -r typecheck` (6) · `pnpm lint` (6).

- **`effective_from` was accepted from admins and then ignored by every reader (DONE).** `fee_rules` and
  `pricing_bands` are both effective-dated in the schema, and `CreateFeeRuleDto`/`UpdateFeeRuleDto` (and the
  pricing-band DTOs) accept **`effectiveFrom`** — so an operator can schedule next term's commission, booking
  fee or rate band. **Seven selection sites tested only `effectiveTo`.** A row dated to start in the future
  therefore passed the filter **and sorted first** (the sort is newest-`effectiveFrom`-wins), so a change
  scheduled for November applied **today**. No migration; found by tracing the Tier-1 fee-rule item.
  - **Why seven:** four hand-copied `currentFeeRule` implementations (`booking-match`, `booking`, `escrow`,
    `settlement`) plus two hand-copied pricing-band lookups (`teachers`, `amendments`) — and the shared
    `activePricingBand` the **clients** use had the identical defect, so client and server agreed, wrongly.
    The same hand-maintained-copy shape as the scheduler-jobs list and the privacy processor table.
  - **One selector now, in `@sua/shared`:** `activeOn` (the predicate — both ends of the window),
    with `activeFeeRule` and `activePricingBand` as the two typed wrappers. All seven call it. A `FeeRuleLike`
    structural type keeps shared free of the ORM entity. Dates are compared as **ISO `YYYY-MM-DD` strings**,
    which sort lexicographically — deliberately not `new Date(...)`, whose UTC midnight would start a fee
    change a day early in Accra (the same reasoning as `formatDueDate` and `monthLabel`).
  - **Blast radius of the old behaviour, had anyone used the field:** booking fees, the commission snapshotted
    onto a new contract, escrow amounts, **both settlement windows**, the amendment rate band, and the rate a
    tutor is allowed to set — all would have jumped to the scheduled terms early. Today there is exactly one
    GHS rule with a past `effective_from` and a null `effective_to`, so the live behaviour is unchanged; this
    is a latent bug with an obvious trigger, not a live incident.
  - **When nothing is in force the error now says so** ("No fee rules in force today for GHS — check
    effective_from/effective_to") rather than "not configured", which would send an operator looking for a
    missing row that is right there.
  - **Probed adversarially:** restoring the half-checked filter fails **4** shared unit cases and **exactly 1**
    e2e case, and nothing else moves. The e2e is the real-world one — insert a fee rule dated `2099-01-01` with
    a `bookingFeeMinMinor` of 99900, create a booking, assert the fee is still the **8000** in force today.
  - **⚠️ STILL OPEN, and a decision for the user, not a bug fix — the settlement windows are resolved at sweep
    time, not per contract.** *(✅ resolved by migration `0014` — see "Settlement windows are the terms agreed at
    confirmation")* `verifyDueSessions`/`settleDueSessions` read the *current* rule and apply
    `disputeWindowHours`/`escrowAutoreleaseHours` to **every** already-`logged` session. So editing the rule
    shortens, retroactively, a window families were already told they had — including to 0, which CLAUDE.md
    records as a deliberate testing affordance. `contracts.commission_bps` **is** snapshotted precisely so a
    fee change cannot rewrite live contracts; the two windows are not. Options: snapshot them on the contract
    (a migration), resolve the rule as of the session's log time (no migration, but it would blunt the
    instant-settlement testing shortcut), or accept it as ops discipline. Money + disputes → ask, don't guess.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 138, shared **69**, admin 42,
    mobile-core 68) · **full e2e 29 suites / 246 tests**.

- **Every notification the server can send now renders as words (DONE).** A scan of `NOTIFICATION_TEMPLATES`
  against the shared inbox map found **three** templates that fire but had no entry, so `templateMeta`'s
  fallback rendered them as the raw string. The one that mattered: **`verification_reopened`** — the alert
  telling a rejected tutor their application is being looked at again. It read *"verification reopened"*, on
  the message that restores their livelihood, to someone told 30 days earlier they were rejected. I added
  that template in the reopen work and never added the map entry (`ops_settlement_stuck` and
  `ops_refund_backlog` were the other two, also mine). **Client-only; no API change.**
  - **The map is a hand-maintained copy of a list the server already owns** — the same shape as the
    scheduler-jobs array, the privacy processor table and the API reference, and it had already fallen **24
    entries behind** once. So the fix is the test, not the three lines: `TEMPLATE` + `templateMeta` moved to a
    pure `inbox/templates.ts` (type-only RN imports, so it runs in the node-env jest the repo already uses for
    `billing/prompt`, `discovery/visibility` and `query/load-state`), and `templates.test.ts` asserts the two
    sets match **in both directions** — a template the server can send with no entry, and a stale entry for a
    template that no longer exists (usually a rename).
  - **Ops templates are mapped too, deliberately.** Staff cannot sign in to the mobile apps (the cross-app
    guard admits `admin` only to the console), so an `ops_*` alert never reaches this inbox — but
    `ops_stuck_session` and `ops_welfare_report` were already mapped, and one uniform rule ("every template
    has an entry") is worth more than a carve-out someone has to remember.
  - **The fallback stays, and is now tested:** an installed build must render an unknown template from a
    newer server readably rather than blank.
  - **Probed adversarially:** removing `verification_reopened` fails exactly the coverage test; adding a stale
    entry fails exactly the staleness test.
  - **Verified in a real browser** against a live API with a seeded `verification_reopened` row: the tutor's
    Inbox → Alerts renders **"Your application is being reviewed again"** with its icon, not the raw template
    name. Zero console errors. Sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · mobile-core unit **71**.
  - **⚠️ Operational note:** `pkill -f "expo start …"` in the same command as other work killed the shell's own
    process group mid-script (exit 144), so a heredoc append silently never ran. Kill a dev server in its own
    call, and re-check the file rather than assuming the rest of the command completed.

- **Settlement windows are the terms agreed at confirmation, not today's fee rule (DONE).** The last Tier-1
  engineering item, and the sharpest latent money bug left: `verifyDueSessions` and `settleDueSessions`
  resolved `fee_rules` **once per sweep** and applied that one rule to **every already-`logged` session on
  the platform**. So a single `PUT /admin/catalog/fee-rules/:id` did not merely change terms for future
  bookings — it **retroactively** shortened the window every live family had been told they had to contest a
  lesson. Setting both to 0 (which the DTOs deliberately accept, as the instant-settlement testing shortcut)
  pays every outstanding tutor immediately and strips every outstanding dispute right, platform-wide, with no
  migration and no deploy. Migration **`0014`**.
  - **`contracts.commission_bps` has been snapshotted since `0001` for exactly this reason.** These two are
    the same kind of term and were simply never treated as one. "The terms in force when you booked" is what
    both parties expect, and it is now what the code does: `BookingMatchService.confirm` writes
    `dispute_window_hours` + `escrow_autorelease_hours` beside `commission_bps`.
  - **Nullable, NOT `DEFAULT 48/72`.** A default would claim a snapshot exists for every pre-existing row,
    taken from the migration author's guess rather than the rule actually in force. NULL means "no snapshot —
    fall back to the rule in force today", which is precisely the behaviour those rows already have. An
    unconfirmed booking scaffold (`confirmed_by IS NULL`) genuinely has no snapshot: nobody has agreed terms.
    Two CHECKs: both-or-neither (a half-set snapshot would silently mix an agreed dispute window with a live,
    editable auto-release window) and non-negative (0 is valid; negative makes every session instantly overdue).
  - **The migration backfills every CONFIRMED contract from the rule in force today.** An approximation — it
    is today's rule, not necessarily the one in force on each confirmation day — but it is the value those
    contracts are being settled under *right now*, so it changes nothing today while closing the exposure
    from here on. Leaving them NULL would leave exactly the bug the migration exists to fix. The backfill
    subquery mirrors `activeOn()` in `@sua/shared` (in force today, newest `effective_from` wins) — **keep
    the two in step**.
  - **`windowsForSessions(sessions)`** replaces the per-sweep rule lookup: one batched contract read plus at
    most one fee rule per distinct currency that actually needs the fallback (no N+1). A side benefit —
    settlement of fully-snapshotted contracts no longer depends on a live fee rule existing at all.
  - **Verified:** new e2e `settlement-windows.e2e-spec` (4) — a fee-rule edit to 0/0 leaves a live contract's
    logged session `logged`; a contract confirmed **after** the edit (through the real
    `POST /admin/bookings/:id/confirm`) carries 0/0 and verifies immediately; a NULL-snapshot contract falls
    back to today's rule; and under a live 0h rule only the contract that **agreed** 0h auto-releases, with
    the ledger still reconciling to zero. **Probed adversarially:** making the sweep ignore the snapshot fails
    exactly tests 1 and 4; making `confirm()` skip the snapshot fails exactly test 2; test 3 passes either
    way by design (it pins the fallback, so nobody "fixes" this by requiring a snapshot and bricking every
    legacy contract). Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 138, shared 69,
    admin 42, mobile-core 71) · **full e2e 30 suites / 250 tests**. Migration applied to dev (5 confirmed
    contracts backfilled to 48/72).
  - **⚠️ Adjacent, deliberately NOT widened: `fee_rules.no_access_fee_bps` has the identical shape.** *(✅ resolved by
    migration `0017` — see "The three money-policy holes around a wasted trip")* `settleNoAccess` reads it at sweep
    time, so editing it changes the compensation on a `no_access` session already sitting in its auto-release window —
    a money *rate*, arguably worse than a window. It is admin-editable and the default moved once already (`0012`,
    40%→30%). Snapshotting it is a one-column follow-up; it was out of the approved scope for this change, so it is
    flagged rather than assumed.

- **Consent is judged and captured against the right version, in both directions (DONE).** Phase 2 of the
  agreed plan. It began as one fix — the Compliance screen reporting every tutor permanently non-compliant —
  and an exhaustive multi-agent map of the consent subsystem (six lenses over every write, read, version and
  client surface) established that **the obvious fix was half of one**, and turned up an app-bricking bug in
  the same line of reasoning. **No migration.**
  - **`kyc_processing` now has its OWN version** (`POLICY_VERSION_KYC_PROCESSING`, default `2026-01-01`)
    rather than borrowing `POLICY_VERSION_PRIVACY`. The 2026-09-10 revision changed the lesson-location
    disclosure and said nothing about Ghana Cards, yet it marked **every existing tutor's KYC consent
    superseded** with no flow anywhere to renew it. Act 843 consent is specific to a PURPOSE — "you may
    process my national ID to verify who I am" does not lapse because an unrelated section of the notice was
    rewritten. **Decision (user, 2026-09): re-accepting the Privacy Policy does NOT renew KYC consent; fix
    the measurement instead.**
  - **⚠️ And the lever would have been fake.** `hasKycConsent` matched on **type alone**, ignoring
    `policy_version`, while `setGhanaCard` only records consent when that returns false. So after a bump the
    stale row suppressed the write and **no code path anywhere could produce a current-version row** — the
    report would go permanently red for a reason nobody could act on, which is the exact failure the per-type
    version exists to avoid. All four surviving mapper agents found this independently. It is now
    version-scoped, mirroring `currentSafetyDeclaration` six lines above (opposite semantics in adjacent
    methods). **The renewal path then needs no new screen:** `firstIncompleteStep` already routes a tutor to
    the Ghana Card step when this is false, and re-saving their own card re-captures (the blind-index clash
    check only rejects ANOTHER teacher's card).
  - **⚠️ The second defect was the same one-line comparison, in the more dangerous of the two places.**
    `consentCoverage` used exact equality (`acceptedVersion !== current`) — so a consent given against a
    **newer** version read as outdated, which is what every tutor onboarded after 2026-09-10 would have hit
    the moment KYC got its own (older) version. I fixed that one. `ReconsentService.status` had the identical
    test and I had not: there `mine` is the lexical **max** of accepted versions while `reaccept` stamps the
    **current** one, so a rolled-back or mistyped-lower env var meant accept → write an older row → max does
    not move → still outdated → **and that gate replaces the entire app**. Unclearable, for every user at
    once, from a `z.string().min(1)` set by hand in a dashboard. Both now read `!mine || mine < current` —
    **`!mine` is load-bearing**, because `undefined < x` is `false` in JS, so swapping the operator alone
    would have marked every never-consented user compliant.
  - **Every other consent capture site records the caller IP; `reaccept` did not.** The controller called
    `reconsent.reaccept(userId, dto)` while the service declared a `sourceIp` parameter nothing supplied — so
    the acceptance of the **revised** documents, the one most likely to be contested, was the only consent in
    the product with no IP evidence. One `@Ip()`.
  - **Two smaller truths:** `SuaApi.reacceptConsents` was typed `PolicyType[]`, which includes `child_safety`
    — a value the server 400s; it is `ReconsentPolicyType[]` now, so the compiler stops the next caller. And
    both apps' `/legal/:type` used a two-branch ternary, so **the Child Safety document rendered under the
    heading "Terms of Service"** — a page lying about which document you are reading, on a consent surface.
    New shared **`POLICY_TITLES: Record<PolicyType, string>`** (exhaustive, so a new type cannot ship without
    a title) + `policy-titles.spec` pinning each against the document's own front matter.
  - **Verified:** `act843.e2e` +2 (a tutor on the KYC version in force is NOT in the gap list; a consent
    stamped NEWER than current is not outdated) · `teachers.e2e` +1 (bump the version → `kycConsentGranted`
    false → re-save the card → true, with **both** rows preserved) · `meeting-point.e2e` +3 (the acceptance
    records an IP; a consent ahead of the published version is up to date; someone who never consented is
    still reported). **Probed adversarially — each reverted fix fails exactly its own test and nothing else**
    (gate comparison → 1; KYC guard → 1; `@Ip` → 1). Browser-checked against a live API: the Compliance
    screen reads "Measured against Terms 2026-09-10 · Privacy 2026-09-10 · **Kyc Processing 2026-01-01** ·
    Child Data 2026-01-01" with the previously-permanent gap gone, and `/legal/child_safety` now renders its
    own title. Sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **143**, shared 69, admin 42,
    mobile-core 71) · **full e2e 30 suites / 256 tests**.
  - **⚠️ FLAGGED, NOT FIXED — found by the same map, each its own job or decision:**
    - *(✅ resolved since — both notices are published; see "The identity and children's-data notices are
      published")* **`kyc_processing` and `child_data` name a version with NO published document.** `POLICY_TYPES` is
      terms/privacy/child_safety, so `GET /policies/child_data` 404s. A parent ticking child-data consent and
      a tutor saving a Ghana Card are both consenting to a version string with nothing behind it — the same
      informed-consent gap the Terms/Privacy publication was written to close. Needs the documents written.
    - *(✅ fixed — renewal through the re-consent gate, judged per child; see "Children's-data consent is renewed per
      child")* **`child_data` has no renewal path at all** (captured only at `createWard`), and coverage aggregates
      per (user, type) taking the max — so a parent who added ward A before a bump and ward B after reads as
      fully covered while ward A has no current consent behind it.
    - **`updateWard` can change a child's name, age, level and school with no fresh consent** and no audit
      against the original grant. *(the audit half is fixed — see "Payout fees booked, child edits recorded";
      decided 3B: an edit needs no fresh consent, since correcting a child's details is the parent exercising their
      right to correct data for the same purpose)*
    - *(✅ fixed — withdrawing leads into closing the account; see "Children's-data consent is renewed per child")*
      **Withdrawing `terms` or `privacy` is a lockout, not a withdrawal** — `status` treats a withdrawn row
      as never accepted, so the gate closes over the whole app and the only exit is to accept again. There is
      no "I withdraw and want my account closed" path. (Related to decision §2.7, still open.)
    - **`marketing` is a fifth `CONSENT_TYPE` nothing ever writes**, yet `POST /me/consents/:type/withdraw`
      accepts it and returns `{withdrawn: 0}`. *(✅ fixed — refused with a 400 now; see "Payout fees booked, child
      edits recorded")*
    - *(✅ this and the next item fixed since — see "Four loose ends from the open-items list")*
      **No consent write shares a transaction with the action it authorises** — `createWard` saves the ward
      then the consent; `setGhanaCard` saves the encrypted card then the consent. A failure between leaves a
      minor's data or a national ID stored with no consent row, the precise state the check exists to prevent.
    - **A missing policy file silently disables the gate**: `status()` calls `policies.get(type).title` only
      inside the outdated branch, so an unreadable `privacy-policy.md` 404s for exactly the users who are
      outstanding, and `ReconsentGate` fails open — the population that must re-consent sails through and the
      failure is invisible from outside.
    - *(✅ resolved since — `?version=`; see "A consent row points at text that still exists")* **No versioned
      retrieval anywhere** — `get(type)` always serves the current file, so a row stamped
      `privacy @ 2026-01-01` cannot be read back. The re-consent screen shows an `acceptedVersion` it is
      structurally incapable of rendering.
  - **⚠️ Method note:** the mapping workflow lost 3 of its 7 agents to a usage limit, including the
    synthesis step, so it returned `null`. **The raw per-agent findings in `journal.jsonl` were the real
    output** — the same trap as "Tests: 0 total" and the #130 `confirmed: []` review: a failed run's empty
    summary is not a clean result. Every claim above was re-verified against the source before acting, and
    two of them changed what shipped.

- **The virtual meeting room is a stored contract fact, not a guess from the last lesson (DONE).** Phase 3 of
  the approved plan, and it closes the gap CLAUDE.md flagged when the room was first introduced ("a
  `contracts.meeting_link` column would make the room explicit and editable outside a join"). The room lived
  only in `session_events.payload.externalLink`, written when a lesson OPENS, and was recovered by reading
  the most recent `session_opened` on the contract. Three consequences, all real: a tutor **could not set the
  room before the first lesson ever opened**, so a brand-new virtual arrangement had nowhere for the family
  to go and the only fix was to open a lesson; `applyVirtualJoin` accepted `externalLink` from **either**
  party, so a parent could set the room the tutor would be judged on; and the `meeting_link_missing` reminder
  nudge read the same inferred value, so it was only ever as trustworthy as the inference. Migration **`0015`**.
  - **`contracts.meeting_link` + `meeting_link_set_at`**, paired by CHECK (a stamp with no link, or a link
    with no stamp, is a state nothing should be able to write). Backfilled per contract from the most recent
    `session_opened` payload, so every existing arrangement keeps the room it is already using.
  - **`meeting_link_set_by` was designed, then deliberately dropped.** The review pointed out it could only
    ever hold NULL or the contract's own `teacher_id` — the write path is tutor-only and the backfill's source
    event is a tutor's join — so the column would have been a permanently redundant copy of `teacher_id`
    dressed up as an audit trail. The audit row carries the fact instead.
  - **`PUT /contracts/:id/meeting-link`, tutor-only, and deliberately WRITE-ONLY** (no GET): the room is
    already on `SessionDto.externalLink` for both parties, and a second read path is a second thing to keep in
    step. A tutor who is not on the contract gets **404, not 403** — a non-owner must not learn the contract
    exists. `SETTABLE = pending|trial|active`, so **`suspended` is excluded**: a tutor frozen under
    safeguarding stops deciding where a child is sent, immediately and without waiting for an outcome (the
    same rule the meeting-POINT gate already applies to a home address).
  - **⚠️ `@IsDefined()` on the DTO is load-bearing, and `@IsOptional` would have been silently destructive.**
    Clearing the room has to be expressible, so the field is `string | null` — but `@IsOptional()` skips
    validation on `undefined` AND `null` alike, so an empty body `{}` would have sailed through and wiped a
    family's meeting room with no error. `@IsDefined` + `@ValidateIf(v => v !== null)` makes "clear it" an
    explicit `null` and an empty body a 400.
  - **Erasure scrubs the tutor's standing room** (scoped by `teacherId`), reported as `contract_meeting_links`
    — one column over from the lesson-location scrub added in the Act-843 batch, and it would have been left
    behind by exactly the same oversight.
  - **⚠️ A regex inside a TS template literal shipped a broken public page, and only `pnpm lint` caught it.**
    The defence-in-depth guard on the child's join page was written `/^https?:\/\//i` **inside the template
    literal that emits the page's JavaScript**, so the backslashes were eaten once before the browser saw
    them: the child's browser received `/^https?:///i`, which it reads as a regex followed by a **line
    comment**. That is syntactically valid JavaScript which silently accepts every link — including
    `javascript:`, written straight to an anchor's `href` on a public, unauthenticated page. Fixed by dropping
    the regex entirely for `indexOf` on a lowercased copy: a template literal has no escapes left to lose.
    **Rule: never write a regex inside a string that emits code — and if you must, remember the browser sees
    one fewer backslash than you typed.**
  - **The join page's script had NO test at all**, which is how it shipped. New `join-page.spec.ts` (9) does
    not read the source — it **runs** it, via `new Function('window','document','fetch', …)` against a
    minimal DOM stub, asserting an https room opens, the scheme matches case-insensitively, and
    `javascript:`/`data:`/`nothttps://`/a leading space/a non-string are all refused. Note the "is
    syntactically valid JavaScript" case **passes with the bug present** — a parse check could never have
    caught this, only executing it could.
  - **Verified in a real browser against a live API** (typecheck and lint were green through the join-page
    defect): the tutor's session screen shows the meeting-link field **before any lesson has opened**, Save
    posts `PUT /contracts/:id/meeting-link {"externalLink":"https://meet.google.com/sua-test-room"}`, the row
    flips to "Meeting link · … · Change link", the column is set, the audit row reads `{changed: true,
    cleared: false}` and **never the link**, the PARENT's `GET /sessions/:id` carries that `externalLink`
    while the lesson is still `scheduled` (the whole point — previously impossible), and the parent's own PUT
    is **403**.
  - **Probed adversarially:** the empty-body guard → fails exactly 1 test; the erasure scrub → exactly 1; the
    tutor-only join guard → exactly 1; the column-over-inference precedence → exactly 1; the join-page regex →
    exactly 4 of the 9, including the `javascript:` one.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **152**, shared 69, admin 42,
    mobile-core 71) · **full e2e 30 suites / 262 tests**. Migration 0015 applied to dev.
  - **⚠️ Operational note, third occurrence:** `pkill -f "<pattern>"` killed this shell again (exit 144) when
    the pattern matched the shell's own command string. **Kill a dev server by port/PID, in its own call** —
    and treat exit 144 as "I killed myself", not as the command failing.

- **Escrow surplus pays delivered work before it is refunded (DONE).** Phase 4 of the approved plan, and the
  money question flagged twice and deliberately left open in #130 and #131. A contract ending with surplus in
  an older hold AND a lesson delivered in a month the family never funded refunded that surplus **in full**
  while the tutor went unpaid for a lesson they had actually taught. **Decision (user, 2026-09): pay the
  tutor for delivered work first, refund the true remainder.** The family is not losing anything they are
  owed — they owe for that lesson. **No migration.**
  - **⚠️ This REVERSES a documented, tested decision, by approval rather than by accident.** `escrow-cover.ts`
    carried an explicit comment ("a draw no covering hold can fund reserves nothing… holding money against it
    would only strand the family's surplus") and **two tests encoded it** — one unit, one e2e. Both were
    rewritten with the reasoning, not quietly made to pass. The old reasoning was not wrong, it was
    incomplete: stranding was the right worry, and the answer is to move the money rather than merely hold it.
  - **The mechanism has TWO halves, and a reserve alone is the trap.** `reserveByHold` stops the surplus being
    refunded, but `allocateForSession` pays only out of a hold whose PERIOD covers the lesson's day — so
    without moving the period the money is neither refunded nor paid, and the session quarantines. New
    `EscrowService.coverDeliveredWork` does the move, under the hold lock, inside the cancellation
    transaction. The e2e's decisive assertion is therefore not the refund figure but that the session
    afterwards **settles**.
  - **All-or-nothing per lesson, and that is load-bearing.** `allocateForSession` refuses to pay a session
    that escrow is *short* of ("short of its value"), so reserving GH₵50 against a GH₵200 lesson would settle
    nobody — the tutor still could not draw it and the family would no longer get it back. The stretch
    therefore takes the surplus only when it covers the lesson in full; otherwise it stays the family's.
  - **Forward-only.** Surplus from a period that has ENDED can flow onto a later lesson; a LATER period's
    money is still backing lessons that have not happened and is never pulled backwards. Expressed against
    the lesson's DAY (`canStretchTo`), not against "today", so it is a fact about the two periods and cannot
    drift with the clock or with who is asking.
  - **One question, asked once.** `planReserve` returns both the reserve and `stretchedThrough` — the day a
    period has to reach — and `coverDeliveredWork` moves the period to exactly that. Deriving "which days need
    covering" separately is how the money held back and the period moved would come to disagree, and a
    disagreement there either strands the money or refunds work the tutor is owed for.
  - **`carryForward` now moves ANY ended hold that still holds money**, not only ones with something spare.
    Moving a period spends nothing — it only decides what settlement can reach — and the filter meant money
    held back for a lesson taught in an unfunded month stayed **protected but unpayable until the contract
    ended**. The return value still counts only the spare, or the family would be billed off money that is
    the tutor's.
  - **The sibling path was closed at the same time, deliberately.** The parent's self-serve "Refund my credit
    instead" reads the same reserve, so fixing only the cancellation would have let a family take the money
    out before the contract ever ended. Both now ask the one shared pure function — the rule this module has
    been built on since #131.
  - **Copy:** the cancellation dialog (both parties, both apps — the panel is shared) and the parent's credit
    note now say that lessons already taught are paid first, rather than implying everything left comes back.
  - **Verified:** `escrow-cover.spec` **6 → 12** · `contract-cancel.e2e` **7 → 9** (surplus carried forward and
    the tutor paid, with the ledger reconciling; and the parent-facing credit) · `escrow-billing.e2e` credit
    expectations re-derived from the suite's own state (two delivered unpaid GH₵100 lessons, so GH₵120 of
    leftover covers one and only GH₵20 is the family's — the policy, arithmetically). **Probed adversarially:**
    disabling the period move fails exactly the one e2e that proves the lesson settles; disabling the reserve
    fails exactly 3 unit + 2 e2e, and nothing else. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) ·
    unit (api **158**, shared 69, admin 42, mobile-core 71) · **full e2e 30 suites / 264 tests**.
  - **⚠️ Deliberately NOT changed, and worth knowing:** when the surplus is SMALLER than the delivered lesson
    it is still refunded to the family and the tutor is not paid for it. Holding it would strand it, since
    settlement cannot part-fund a session. Getting that lesson paid is an ops decision about an under-funded
    month — Phase 5's "settle without a log / refund the family" and Phase 6's under-funded chase list are the
    two places it belongs, not a silent rule here.
  - **Method note, third time this session:** a failing e2e printed **"Tests: 0 total"** again — the suite did
    not compile, because the seed helper's `status` union did not include `'verified'`. And three *other*
    tests in the billing suite failed purely as a **cascade** from the first one throwing before it could
    refund. **Read the first failure before believing the rest**, and never take a "received" value into an
    expectation without deriving why it is right — in that suite 12000 → 2000 was the new policy working, not
    a regression.

- **A lesson delivered but never written up now has a way out (DONE).** Phase 5 of the approved plan, and the
  money question flagged in #131 ("a session stuck in `open`/`closed` when its tutor is permanently removed
  reserves escrow forever"). **No migration.**
  - **The state machine was the trap, and it is worse than "stuck".** `closed: ['logged']` — a `closed`
    session has **exactly ONE exit and only the tutor can take it**, by submitting the log. So a tutor removed
    for safeguarding (which is when this happens) leaves the lesson frozen with **no transition available at
    all**: not settle, not cancel, nothing. Its escrow stays reserved against it, so the tutor is never paid
    AND the family never gets it back. The e2e's first assertion is that `POST /admin/sessions/:id/cancel`
    was rejected too — there was genuinely no route. New admin-override edges `closed → verified|cancelled`
    and `open → verified`, marked as such in the table and reachable only through the guarded service method.
  - **⚠️ Second finding, and the sharper one: the monitor watched only `open`.**
    `detectStuckSessions`/`countStuck` filtered `status: 'open'`, so the state that is *structurally*
    inescapable was the one **nothing ever looked at** — no alert, no metric, invisible. Both now scan
    `RESOLVABLE_STUCK_STATUSES`, kept in lock-step with what ops can actually act on: alerting on a session
    ops cannot resolve, or staying silent about one they could, are both failures.
  - **`settle` supplies the missing WRITE-UP, not the whole settlement.** The session goes to `verified` and
    the ordinary sweep pays it after the contract's own auto-release window — so the family keeps exactly the
    window to dispute it they would have had if the tutor had filed the log. Settling outright would have
    moved their money with no recourse at all. `refund` cancels the lesson, freeing the reserved escrow; **no
    ledger movement**, because the money becomes surplus and returns through the paths that already exist.
  - **An admin action, deliberately, not an automatic rule.** The mutual check-in proves co-presence, so
    delivery is evidenced and only the write-up is missing — but a removed tutor is removed for a reason, and
    auto-paying them is precisely the case a human should see. Hence the **mandatory note** (≥10 chars), which
    is the record of that judgement and lands in `audit_log` `session.resolved_stuck`.
  - **Both parties are told.** New **critical** `session_resolved_no_log` (SMS fallback) on the settle path —
    the window to contest is finite, so a family that never sees it loses it by default. The refund path
    reuses `session_cancelled`.
  - **Admin UI:** the Sessions screen gains a "Needs a decision" stat and, on `open`/`closed` rows, **"It was
    taught"** / **"It didn't happen"**, each behind a dialog that spells out the consequence and disables the
    action until the note is real.
  - **Verified:** `contract-cancel.e2e` **9 → 11** (no route out before; both outcomes; note and outcome
    required; a not-stuck lesson refused; parent 403; audit rows carry the note) · `phase8.e2e` **9 → 10**
    (asserts the `closed` session's own id appears in the alert — a count would not have caught it) · admin
    unit **42 → 43**. **Probed adversarially:** removing the state-machine exits fails exactly 1 test;
    narrowing the monitor back to `open` fails exactly 1. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint`
    (6) · unit (api 158, shared 69, admin 43, mobile-core 71) · **full e2e 30 suites / 266 tests**.
  - **Two drift tests earned their keep in this change**, both catching me: `api-reference.spec` on the
    undocumented route *and* the stale per-audience and header/footer counts, and mobile-core's inbox
    template-coverage test on a new server template with no client entry — which would otherwise have
    rendered to a family as the raw string `session_resolved_no_log`.

- **A month funded SHORT is now visible to ops (DONE).** Phase 6, and the third of the open money questions
  from #131 ("`unfundedDelivered`/`pausedForNonPayment` still ask 'is there ANY escrow for this day' rather
  than 'enough'"). **Visibility only — no migration, and the pause rule is deliberately untouched.**
  - **The gap:** `unfundedDelivered` filters on `!pickCoveringHold(...)`, i.e. *is there any hold covering
    this day with anything left*. So a hold holding GH₵50 against a GH₵200 lesson reads as **funded**: it
    never counts toward the exposure cap, the family is never chased, and nothing surfaces it until
    `allocateForSession` refuses it ("short of its value") and the row quarantines — by which point the
    lesson is long past and the family was never asked for the difference.
  - **Worse, the chase list could not have shown it anyway.** `listUnfunded` included a contract only when
    `dueMinor > 0 && !funded` — a question about the CURRENT month. A contract whose current month is fully
    paid but which carries a short hold from an earlier one was excluded outright.
  - **`EscrowService.shortfallMinor`** = demand the holds cannot meet (`Σ pendingDraws − Σ reserveByHold`),
    asked through the **same** function the refunds reserve against, so the shortfall and the money held back
    can never disagree about the same holds. Reported on `UnfundedContractDto` and used as a second reason to
    list a contract; the queue sorts paused → overdue → shortfall → this month's bill.
  - **The pause rule is unchanged, on purpose (decision 2026-09).** Tightening it would pause a family who
    has paid most of the month — worse than the tutor carrying a little extra exposure, which the cap already
    bounds. So `unfundedSessions`/`unfundedMinor`/`paused` are exactly as before and `shortfallMinor` is a
    superset that only ops sees. The admin screen gains a **"Can't be paid yet"** stat and a **Short by**
    column, with copy saying plainly that a short month does not pause anything.
  - **⚠️ My first e2e asserted the right number for the wrong reason, and the probe caught it.** The fixture's
    current month was *also* unpaid, so the row was already listed by the old condition — the probe passed
    with the widening disabled. The rewritten fixture funds this month **in full** and puts the shortfall in
    the previous one, which is the only shape that can distinguish them. **A number matching is not evidence
    the code under test produced it.** (Also removed a vacuous `expect(row.funded).not.toBe(false)` — `funded`
    is not on that DTO, so it passed on `undefined`.)
  - **Verified:** `contract-cancel.e2e` **11 → 12**; probed — excluding short months from the queue fails
    exactly that one test. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 158, shared 69,
    admin 43, mobile-core 71) · **full e2e 30 suites / 267 tests**.
  - **⚠️ Flagged, NOT fixed — it needs a money-policy call.** *(✅ decided since — 1C, an earlier month's balance is
    its own payment; see "A short month can be paid off")* The family is still never *asked* for a past
    month's shortfall: `computeMonthAmount` bills the current month's sessions only, so the gap can be seen by
    ops but not self-served by the parent. Rolling an old shortfall into the next month's bill changes what a
    family is charged and when, so it is not something to slip in under "visibility".

- **A family can book more than one child with the same tutor (DONE).** Phase 7, and the last of the smaller
  approved items. The sibling discount has been computed server-side since Phase 2 —
  `contract_wards.discount_bps` by ward index, 10% then 15% — and **no client could reach it**: the wizard
  sent exactly one line. A finished feature going to waste. **Client-only plus one client-type fix; no API,
  DTO or schema change.**
  - **⚠️ And it had never been exercised end-to-end.** `grep discount api/test/*.e2e-spec.ts` returned
    nothing — the discount was built, documented and untested. The first thing this adds is the e2e that
    books TWO children and asserts the discount lands, which is what makes the feature real rather than
    merely present.
  - **At booking time, not `ward_add` mid-contract** (decision 2026-09): booking-time is money-safe, since
    nothing has to be recomputed. Mid-contract `ward_add` stays rejected.
  - **It belongs in the wizard, not Find, and the model is why.** Discovery matches on ONE child's level, and
    `createBooking` resolves each line's level from its ward and 400s if `teacher_levels` has no rate for it.
    So whether a sibling is bookable is only knowable once a tutor is chosen — the wizard filters the offer to
    children whose level this tutor prices, rather than letting a parent build a plan the server refuses after
    they have reached the payment step.
  - **Shape:** the existing per-child fields are "the line being edited"; `siblings: DraftLine[]` holds the
    ones already settled, and their ORDER is the discount order. Adding a sibling banks the current child and
    reuses the same Subject/Schedule steps for the next, so there is one flow, not a second one. Review is the
    hub: a card per child (with a Remove on the settled ones), the per-child first-month escrow, the sibling
    badge, and a discount line on the total. The per-child timetable carries over from the previous child —
    families usually want siblings on the same days — and a **clash check** catches it if two are left on the
    same slot, because the tutor cannot teach two at once and `assertSchedulable` would reject the whole
    booking after the wizard was filled in. Identity in that check is the **ward id, not the name**: two
    children in one family can share a name, and comparing names would silently skip exactly that clash.
  - `CatalogFeeRule` gained `ward2DiscountBps`/`ward3plusDiscountBps` — the endpoint returns the fee-rule
    entity whole, so they were already on the wire and only the hand-written client type omitted them. The
    booking fee and the discount now read one `activeRule` memo, so they cannot disagree about which schedule
    applies.
  - **⚠️ The browser pass found a real pre-existing bug, and it is why the walkthrough kept failing.** The
    availability effect prunes the default Mon/Wed/Fri against the tutor's windows — but it ran before those
    windows had loaded, when `slotWithinWindows` rejects every day, and since it only ever REMOVES, the
    selection never came back. Every parent landed on Schedule with no days selected and a dead **Next**.
    Fixed by not pruning until the windows are there. **A "filter as data arrives" effect must not run on the
    empty state**, or it destroys the defaults it was meant to police.
  - **Two smaller truths fixed while there:** the Child step still said *"Each booking is for one child"*, and
    the header named one child after siblings were added (now "2 children · in person").
  - **Verified in a real browser** against a live API, since none of the wizard is testable otherwise: header
    "2 CHILDREN · IN PERSON"; Esi (Mon/Wed/Fri, GH₵2160) with a Remove and Kojo (Tue, GH₵720) badged **"10%
    sibling discount"**; the add-card then offering only Adwoa, both booked children excluded; totals *First
    month — 2 children* **GH₵2880**, *Sibling discount* **− GH₵72** (10% of 720, exact). **Zero page errors.**
  - **Verified:** `per-session-booking.e2e` **5 → 7** — two children priced with the discount by arrival
    order, both on the contract with a session line each; and two children in the SAME slot refused, with the
    same child alone on that slot accepted, which is what proves the rejection was about the two of them and
    not the day. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 158, shared 69, admin 43,
    mobile-core 71) · **full e2e 30 suites / 269 tests**.
  - **⚠️ A trap this suite taught me twice:** `assertSchedulable` counts a **`pending`** contract as a live
    commitment, so an earlier test in the same file had already booked that tutor Mon + Wed — my clash test
    initially passed for the wrong reason (it collided with THAT contract, not with itself). Both new cases
    now use days the suite has not touched.

- **A family can contest "nobody was home" (DONE).** The last of the approved 8-phase plan. `no_access` is the
  only money outcome on the platform decided **entirely by one party's word** — the tutor taps "Parent not
  home", the auto-release sweep pays them 30% of the lesson from the family's escrow, and neither the family
  nor Sua could question it: `ALLOWED.no_access` was `['settled']`, a single exit, and `DisputesService.open`
  accepted `logged`/`verified` only. **No migration.**
  - **Scoped to before settlement, deliberately.** The window is the contract's own `escrowAutoreleaseHours`,
    while the session still sits at `no_access`. After that the compensation is in the tutor's wallet and may
    already have been withdrawn, so a claw-back could drive it negative — and `settled` is a terminal
    invariant the whole money engine leans on. **Post-settlement claw-back is left as a money-policy decision
    for the user, not guessed at.**
  - **The one thing that must never happen: contesting a claim cannot pay the tutor MORE than not contesting
    it.** `settleDispute`'s `teacher_favour|none` branch calls `settleSession`, which pays the **full** lesson
    — so a tutor whose account was upheld would have taken 8500 instead of 3000, making the family's objection
    profitable for them. `settleDispute` now takes `from` (the status the session was in when the dispute was
    raised) and routes a contested no-access back through **`settleNoAccess`**: the ruling says the tutor's
    account stands, not that the lesson happened. New state-machine edges `no_access → disputed` and
    `disputed → no_access`, the second guarded to that path.
  - **Withdrawing had the same hole**, one layer down: `releaseSessionToVerified` sent every withdrawn dispute
    to `verified`, so a family that backed down would have handed the tutor the whole fee. Renamed
    `releaseSession`; a contested no-access goes back to **`no_access`**.
  - **`from` is read back off the `dispute_opened` event**, written in the same transition that changed the
    status, so the two cannot disagree — and matched on the **disputeId in the payload**, not "the most recent
    one": a session can be disputed, withdrawn and disputed again.
  - **⚠️ `statusAtDispute` had ALWAYS recorded `disputed`.** `snapshotEvidence` read `session.status` after
    `transition()` had already overwritten it in place — so the one field that exists to tell the ruling admin
    what they are looking at said nothing. Latent before; load-bearing now that the ruling turns on it.
    Captured before the transition and passed in.
  - **Two knock-ons this change would otherwise have introduced**, both because `session_event_type` is a
    fixed Postgres ENUM with no "dispute closed" value (CLAUDE.md: do not invent schema), so the restore has to
    reuse **`parent_not_available`**:
    - The settle sweep anchored the no-access window on **`sessions.updated_at`**, an `@UpdateDateColumn` — so
      a dispute/withdraw round trip restarted the tutor's wait, and a family could hold their payment off
      indefinitely by repeating it. Now anchored on the **FIRST** `parent_not_available` event, batched via
      new `SessionEventsService.firstEventAt` (same reasoning as the `teacher_arrived` sweep; identical
      behaviour for every session that was never contested).
    - `liveOps.recentNoAccess` counted **events**, so one contested wasted trip read as two on the ops
      dashboard. Now counts **DISTINCT sessions**.
  - **Client:** `ReportProblemButton` gains `variant="no_access"` — a different thing to say than "the lesson
    went badly", and it names the consequence ("…which pays them part of the lesson fee"). Surfaced on the
    parent's session screen. Fixed a contradiction the browser pass exposed: the generic *"This session is no
    access — no action needed here"* note sat directly under the new contest button; `no_access` now has its
    own note and the generic one covers the three states a family genuinely cannot act on.
  - **Verified:** `trust.e2e` **30 → 36** — contest freezes the sweep and the evidence carries
    `statusAtDispute: 'no_access'`; **`teacher_favour` pays 3000, asserted `not.toBe(8500)`**, with no
    commission; `full_refund` returns the whole lesson and reconciles to zero; a withdrawn claim returns to
    `no_access` and then settles at 30% **with only the original arrival backdated**, so it passes only if the
    window is anchored on the earliest event; a settled claim is refused 400; and live-ops counts the session
    once where events and sessions genuinely differ. **Probed adversarially — six probes, each failing exactly
    its own test:** the `from === 'no_access'` branch (2, the second being the KPI test's own premise), the
    withdraw restore (1), the sweep anchor (1), the evidence capture (1), the distinct count (1), and removing
    `no_access` from `DISPUTABLE_STATUSES` (5 — the whole feature).
  - **Browser-verified against a live API**, since none of the client half is testable otherwise: the screen
    renders the contest button and the corrected note, the dialog carries the no-access copy,
    `POST /sessions/:id/dispute` round-trips and the screen flips to **disputed**; then ruling `teacher_favour`
    over the real admin route moved the tutor's wallet **0 → 3000** (not 8500) with `platform_revenue`
    unchanged, escrow −3000, and **0 unbalanced ledger transactions**. (The dev DB's `reconciliation.ok=false`
    is pre-existing drift on `refund_clearing`, an account this path never touches.)
  - **Full sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 158, shared 69, admin 43,
    mobile-core 71) · **full e2e 30 suites / 275 tests**.
  - **⚠️ Flagged, NOT decided (money policy — CLAUDE.md says stop and ask):** *(✅ all three decided since — no
    claw-back, Sua pays a goodwill refund instead; a no-access partial refund is capped at the compensation share; the
    rate is snapshotted per contract (`0017`) — see "The three money-policy holes around a wasted trip")* (1)
    claw-back after settlement, above; (2) `partial_refund` on a contested no-access still pays the tutor
    `net(gross − R)` out of the full lesson, so an admin who types a small R hands them most of a lesson they did not
    teach — the number is explicit and operator-chosen, and the evidence now names the claim, but a no-access-aware
    cap on R is a product call; (3) `settleNoAccess` reads `fee_rules.no_access_fee_bps` **at sweep time** rather than
    from a contract snapshot, so editing the rate changes compensation on claims already made — the same defect
    migration `0014` fixed for the two settlement windows, flagged there and still open.

- **Notifications carry the facts they already had (DONE).** Phase 1 of the seven-phase batch approved
  2026-09. The user reported "the notification doesn't have details" and "for a reminder there's no time
  added to it". Root cause: `api/src/comms/notification-content.ts` was a table of **static strings** and
  `renderNotification(template, _payload)` ignored its payload — the parameter was there, underscore-prefixed
  and unread. So a reminder said *"You have a Sua session coming up soon"* to everyone, forever, while
  `scheduledStart` sat in the row unused. Every amount too: `amountMinor`, `netMinor` and `dueMinor` were all
  being queued and all thrown away. **No migration.**
  - **The table is now `Record<NotificationTemplate, Renderer>`**, so a template the server can send with no
    entry **fails to compile** rather than silently rendering "You have a new notification" — the same
    structural guard the admin scheduler catalogue uses. It immediately found **`meeting_link_missing`**,
    added with the meeting-link work and never given copy, which had been rendering as the generic fallback
    ever since.
  - **Three surfaces, three shapes.** Push keeps title+body. **SMS gets its OWN sentence** — it used to be
    `` `${title}: ${body}` ``, a push banner read aloud as a text message. And **the in-app inbox turned out
    to be the WORST of the three, not the best**: it rendered a static per-template title and a timestamp and
    *no body at all*, so "no details" was true on every surface. `NotificationDto` gains `title`/`body`,
    rendered at **read** time (not stored) so "tomorrow at 4:00pm" cannot go stale sitting in the list, with
    the client falling back to its own title against an older server.
  - **⚠️ The SMS budget was measured wrong, and the drafting agents caught it.** `SMS_SOFT_LIMIT = 160` is the
    GSM-7 septet limit — but **one character outside GSM-7 switches the whole message to UCS-2 at 70
    characters per segment**. The copy uses a curly apostrophe (U+2019) for "Kojo's lesson", so a 93-character
    reminder was billing as **two segments** while a 160-char test reported it comfortably inside. Measured:
    **20 of 49 templates were not one segment; 7 actually billed as two.** Fixed with `toGsm7()` (folds
    typographic punctuation, applied to the SMS string only — push and in-app render Unicode fine) plus
    `smsSegments()`, and the test now asserts **segments as the gateway bills them**, not characters.
    `GH₵` (U+20B5) has no GSM-7 equivalent and cannot be folded, so the money lines were shortened to fit
    UCS-2's 70. Result: **49/49 at one segment** at realistic amounts (only a six-figure fee tips two over).
  - **`notifyBoth` was an N+1 in four separate sweeps** — it loaded the contract inside each loop. Adding a
    ward name and two user names naively would have made it four. It now batches party context in three
    queries for the whole batch (same shape as `contractLinks` and `SessionLifecycleService.enrich`) and
    threads `wardName` plus a **per-recipient `counterpartName`** — the OTHER party — so ONE copy string
    reads correctly to both sides. The ward is **first name only**: this text goes out over SMS in clear.
  - **`contractId` added to the session payloads.** The two actionable nudges point at CONTRACT-keyed
    screens — the meeting room is `contracts.meeting_link`, the pin is `contracts.location_lat/lng` — so with
    only a `sessionId` they told someone to act and handed them no route. The parent inbox now deep-links
    `lesson_location_needed` to `/lesson-location/[contractId]` instead of the session screen.
  - **Push carries the payload** (`pushData`), so a tapped notification can deep-link; it previously sent only
    `{ template }`. Values are stringified (FCM rejects anything else), FCM's reserved keys (`from`,
    `google*`, `gcm*`) are dropped because they would reject the whole message, and each value is capped at
    256 chars so one free-text field cannot blow the 4KB limit.
  - **Times render in `Africa/Accra` explicitly.** Ghana is UTC+0 so today it coincides with the server clock
    by luck; naming the zone is the difference between correct and accidentally correct. "today"/"tomorrow"
    are computed against the Accra **calendar day**, because a 9pm lesson is still today for the family
    reading it. `en-GB` abbreviates September as **"Sept"** — checked against real output for all twelve
    months, then normalised to three letters, which also saves an SMS character.
  - **Safeguarding copy is deliberately unchanged in substance.** An allegation is not a finding, and a push
    body is read off a lock screen — sometimes in the very household the concern is about.
  - **⚠️ The compiler caught a bug I introduced:** adding `now` to `toNotificationDto` made
    `rows.map(toNotificationDto)` pass the **array index** as the date, so every inbox row would have been
    dated from 1970.
  - **⚠️ And a test I wrote was wrong in a way worth remembering.** A "dangling preposition" check
    (`/(with|for|of|on|at)\s*[.!?]/`, no word boundary) flagged "soon.", "verification." and "paid for." —
    every match a false positive. But probing *why* it fired surfaced a **real** defect it was not looking
    for: `lesson()` returns "Your lesson", so mid-sentence it read *"has written up **Your** lesson."* Fixed
    with a separate `lessonMid()` form, and the bogus check replaced by one that catches that class
    (`/[a-z,] Your\b/`). **The artifact the original check was meant to catch is structurally impossible** —
    `withWhom()` returns `' with X'` or `''`, so the preposition and the name are inseparable.
  - **Verified:** `notification-content.spec` (162, iterating all 49 templates × empty payload × full payload
    × large amount) + `virtual-amendments.e2e` +1 (a reminder sweep queues the time, both names and a
    contractId, and `GET /me/notifications` renders a real clock time rather than "soon"). **Probed
    adversarially — five probes, each failing exactly its own tests:** dropping the GSM-7 fold (13), push
    carrying only the template (5), the capitalised mid-sentence form (2), ignoring the payload (2), and
    removing `contractId` (1). Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **369**,
    shared 69, admin 43, mobile-core 71) · **full e2e 30 suites / 276 tests**.
  - **⚠️ Method note, third occurrence of this trap:** the drafting workflow's 24 verify agents ALL died on a
    session usage limit, so its `blockers` array computed to **0** — not because the copy was clean but
    because nothing was left alive to raise one. The 8 surviving **draft** agents carried the real findings
    (the GSM-7 encoding defect and the missing `contractId`), in `payloadGaps`, not in `problems`. **Read the
    failures list and the per-agent results before believing a review is clean.**
  - **Still open from the drafters' `payloadGaps`, NOT done:** *(✅ mode and length done since, and a tapped push
    now opens its lesson, where the room's link is one tap away — see "Reminders say how and how long")* adding
    `mode` and the lesson length to the reminder payload (both free at the call site) so a reminder can say *"be
    at home"* vs *"be at a screen"* and *"for an hour"*; and putting the meeting-room URL on a virtual reminder so
    the push taps straight through. Both are additive and worth a follow-up. Deliberately NOT added: the
    contract's `locationLat/lng/Label`, which are the privacy-gated meeting point — `MeetingPointService` is the
    only sanctioned discloser and every tutor read is audited, so a payload copy would bypass both.

- **Families can see how far a tutor is (DONE).** A parent testing the app asked how close each tutor was.
  Everything to answer that was already built and dark: `PublicTeacherDto.distanceKm` is computed from
  `?near=`, the results screen already renders it, and `find.tsx` already read
  `parentProfile.addressGeohash5` — but **`grep -rn addressGeohash5 mobile/ admin/src` returned exactly one
  hit, that read.** Nothing anywhere ever wrote it, so distance was dead for every search ever run.
  **No migration.**
  - **⚠️ The one-line fix would have silently culled tutors.** `find.tsx` defaulted `nearby = true` and sent
    `radiusKm=5` — a no-op only because no parent had a geohash. `near` MEASURES, `radiusKm` EXCLUDES, and
    a tutor with no `serviceGeohash5` gets `distanceKm: null` and is dropped by the radius. So the moment
    parents got an area, **every already-registered tutor without one would have vanished from the default
    view** — and 6 of the 7 approved tutors in dev had none. The default is now **"Any distance"**, which
    sends `near` without `radiusKm`: distance shows on every card, nearest first, unmeasurable tutors last.
    The 5km filter stays as an explicit choice, and the copy under it says plainly that it leaves some out.
  - **The tutor half is what reaches the tutors who are already registered.** New soft blocker
    `no_service_area` in the shared `discoveryBlockers`, so the Home and Profile cards that already explain
    "why parents can't find you" now cover it. Its copy must NOT claim they are absent from search, because
    they are not — new **`blocksDiscovery()`** separates "absent" (a `where` clause or `continue` in
    `enrichPublic`) from "present but unmeasurable", and is the single source both screens read.
  - **Exempt for a virtual-only tutor**, via one shared predicate **`serviceAreaSatisfied(capability,
    geohash)`** in `@sua/shared` used by BOTH the server's gate-2 `canSubmit` and the client card — distance
    is meaningless to an online tutor, and gating on it would stop them ever submitting. `canSubmit` now
    requires it for everyone else, so no NEW tutor is approved into the same hole; `firstIncompleteStep`
    resumes them at the profile step.
  - **Typing a geohash is not something a person can do, which is most of why so few tutors had one.** The
    onboarding step offered a bare `Field` labelled "Service area (geohash, ~5 km)" with placeholder
    `w3gv6`. Both it and the parent's new "Your area" card use the existing lazy `devices/location`
    interface + `encodeGeohash` — one tap. The 200m accuracy floor the lesson-location picker enforces is
    deliberately **not** applied: that one sends a stranger to a door, this picks a ~5km cell, so a coarse
    fix is still the right cell.
  - **A junk area is silent, not loud.** Neither DTO validated the alphabet (`@IsString() @MaxLength(12)`
    only), and `geohashDistanceKm` returns null for a cell it cannot decode — so one bad stored value makes
    a "tutors near me" search return an **empty list with no error anywhere**. New `@IsGeohashCell()` (the
    alphabet lives in `@sua/shared` beside the encoder) on both DTOs, and both services normalise on write
    (trim + lowercase, `''` → null) so two spellings of one cell can't look different.
  - **The parent's area is saved on its own**, not with the Save-changes form: it is set by one tap, and
    making it wait is how a parent taps the button, sees the area appear, leaves the screen and loses it.
  - **Fixed a false privacy line** on the parent Profile — *"Only a coarse (~5 km) area is stored for
    matching — never your exact home location"* sat under the Address/City/Region fields, which **are**
    stored in full. It now says the address is only ever used by Sua to reach them (true: `addressLine` is
    returned by `GET /parents/me` alone and no tutor-facing DTO carries it).
  - **The published policy needed NO version bump.** §2 already discloses the parent's "Approximate area (a
    coarse geographic code, about 5km) — to match you with tutors nearby", so this brings the code up to
    what users already consented to, not the reverse. The §3 summary bullet *"the only location we hold is
    the lesson spot you pin yourself"* omitted it (already untrue for tutors, who have had
    `serviceGeohash5` since Phase 1) and now names it. Correcting a summary to match its own table adds no
    processing, so it costs no forced re-consent.
  - **⚠️ The browser pass found two copy lies typecheck could not.** Widening the blocker union made the
    teacher Profile's bookings row read **"Not in search yet"** to a tutor who IS in search — the exact
    class of lie that row was written to stop telling — and `profile-details.tsx` still claimed "you will
    not show up in a distance search". Both now match the soft-blocker reality.
  - **Verified in real browsers against a live API**, both apps: the parent's "Your area" card flips from
    the warning to "Area set" on one tap and persists `ebzzg` (a real Accra fix); Find then sends
    `GET /teachers?levelId=3&near=ebzzg&sort=distance` and renders **"Akua Nearby · New · 4.9 km"** above
    **"Yaw NoArea · New"** with no distance — *both listed*; choosing "Within 5 km" sends `radiusKm=5` and
    returns 1; a parent with no area sees no distance control and a **"Set my area"** button; the tutor's
    Home shows "Families nearby can't find you" and taps through to `/profile-details`; and the **same
    tutor flipped to `virtual` shows no card at all**. Zero console errors throughout.
  - **Probed adversarially:** disabling the `canSubmit` gate fails exactly 1 test; making a no-area tutor
    hard-excluded from `near` fails exactly 1; disabling the alphabet validator fails exactly 2.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 369, shared 69, admin 43, mobile-core
    **75**, scripts 16) · **full e2e 30 suites / 280 tests**.
  - **Follow-up, deliberately NOT done here:** a parent whose GPS fails has no fallback — they cannot type
    a geohash any more than a tutor can. That is what the Phase-3 map picker is for.

- **The tutor can correct the lesson pin, and the picker is a centre pin (DONE).** A tutor followed the pin,
  reached the right building and was led to the **opposite side of the house**. He was standing on the correct
  spot and the product had no way for him to say so: `PUT /contracts/:id/location` is the only writer of
  `location_*` and it is parent-only (a tutor gets **404**, so a non-party cannot learn the contract exists).
  His outs were ringing the parent or a chat message, where `maskPii` passes an address through but **redacts
  a phone number**. It carries money — an unfindable house becomes `no_access`, which releases
  `no_access_fee_bps` of the lesson from the family's escrow for a lesson nobody taught. Migration **`0016`**.
  - **The tutor NEVER writes `location_*`.** They write `suggested_location_*` and the parent approving is what
    copies it across. That split is load-bearing, not a nicety: `docs/legal/privacy-policy.md` says in three
    places that the parent chooses the spot, so keeping the tutor's hand off the real columns is what lets the
    published text stay true **without a version bump** — and so without a second forced re-consent days after
    the 2026-09-10 one. One outstanding suggestion per contract (a newer one overwrites); approve or reject
    clears it. `POST /contracts/:id/location/suggestion{,/approve,/reject}`.
  - **Stored on `contracts`, NOT in `contract_amendments`** (which has a free-TEXT `amendment_type` and would
    have needed no migration) — **user decision, on evidence**: `contract_amendments` is touched by **neither
    the DSAR export nor `eraseUser`**, so coordinates in its `change_payload` would outlive a right-to-erasure
    request from *either* party. `data-rights.service` has already had to close exactly that gap twice
    (`location_*` scoped by `parentId`, `meetingLink` by `teacherId`). Amendments also add an
    "approved but not applied" state that has no meaning here: approving IS setting the pin.
  - **Erasure scrubs a pending suggestion from BOTH sides** — the family's because it is a coordinate for their
    home, the tutor's because it records something they did and must not stay actionable after they leave. The
    new `contracts_suggested_location_attributed` CHECK makes a half-scrub impossible anyway: coordinates with
    no author violate it, so nulling only `suggested_location_by` fails the update outright. The DSAR export
    carries an outstanding suggestion in the **parent's** `lessonLocations` (it is their home).
  - **Gated on `isDisclosed`, not merely `isLive`** — so a safeguarding-suspended tutor cannot propose any more
    than they can read. Audit rows (`contract.location_suggested` / `_approved` / `_rejected`) carry
    `{hasLabel, hadLocation}` and **never the coordinates**, the same rule the read audit follows.
  - **The picker is now Uber/Bolt centre-pin** (`mobile-core/src/meeting/location-picker.tsx`), parameterised
    by copy so **both** roles use one component and cannot drift on the thing that matters — the coordinate.
    Built on `expo-maps`' **`onCameraMove`**, verified in the Kotlin/Swift sources to emit the camera CENTRE
    (`position.target` / `context.region.center`), so no new dependency. **Three traps, all real:**
    (1) `cameraPosition` is **initial-only** — Android does `remember(cameraPosition) { CameraPositionState(…) }`,
    so feeding the live centre back recreates the camera every frame and the map fights the finger;
    programmatic moves go through the **`setCameraPosition` ref**. (2) The callback **fires once on mount**;
    treating that as a choice would let someone save the Accra fallback without touching the map, so the mount
    echo is consumed. (3) iOS hardcodes `.onMapCameraChange(frequency: .onEnd)` so it only fires at settle —
    the picker must read correctly at settle, and a live-updating readout is Android-only.
    **Zoom is the accuracy story:** 16 is ~2.4m/px at Accra (a 240dp map ≈ 570m of ground, a house a few pixels
    wide — the mechanical cause of the report), so it opens at **18 when refining an existing pin**, 17 from the
    fallback. The pin is an overlay with `pointerEvents: none` and **no marker is passed**, so what the user
    aims with and what we read are the same point by construction.
  - **⚠️ Fixed a LIVE bug this exposed, which also broke Phase 2:** `mobile/apps/teacher/app.json` set
    `blockedPermissions` for **both** Android location permissions — correct when commit `e890474` added it and
    the tutor app had no location feature, and never removed when the service-area picker gave it one.
    `blockedPermissions` emits `tools:node="remove"` into the merged manifest, so **"Use my current location"
    was dead on Android** for the tutor in `(onboarding)` and `profile-details`. It survived typecheck, lint
    **and a browser pass**, because manifest rules do not apply to a web bundle. Removed, the now-false
    permission string ("Your exact position is never stored or shown") rewritten, and **`store-config.test.mjs`
    gained a guard** that fails when an app using `expo-location` also blocks it.
  - **Also removed `MeetingPointService.contractsMissingLocation`** — zero callers, and a near-duplicate of the
    reminder sweep's `contractsMissingPin` asking a **different** question (`contract_subjects.mode` vs
    `session.mode`). The survivor is documented with why the two are not interchangeable.
  - **Policy text corrected editorially, version deliberately NOT bumped** (§2 and §3 now say a tutor may
    propose a correction the parent holds the decision on). The reasoning and the contrary view are recorded in
    the document's own **NOT YET LEGALLY REVIEWED** checklist — it adds no new recipient and no new purpose, and
    a second re-consent within weeks is itself an Act 843 problem, but that is a lawyer's call, not mine.
  - **Verified:** `meeting-point.e2e` **17 → 29** (tutor-only 404 both ways, implausible 400, suggestion does
    NOT touch `location_*`, distance to the parent, DSAR carries it, suspended tutor 400, parent-approve applies
    + clears + second approve 400, an empty suggestion note does not wipe the parent's own, reject clears and
    still notifies, erasure from both sides). **Probed adversarially — each reverted guard fails exactly its own
    tests:** tutor writing `location_*` → 2, tutor-only guard → 2, tutor-side erasure → 1, `blockedPermissions`
    guard → 1. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api 381, shared 69, mobile-core 75,
    scripts 16) · **full e2e 30 suites / 290 tests**. Driven live in a real browser against a running API: the
    parent's card reads "Yaw NoArea suggests a better spot · About 26m from your pin" and **Use their spot**
    POSTs `201` and moves the pin; the tutor's session screen shows **This spot is wrong**; the picker shows the
    tutor copy and the already-sent state.
  - **⚠️ The map itself could NOT be verified here — `expo-maps` has no web build** (only `apple/` and
    `google/`), so the centre-pin gesture needs an on-device pass. It also has **no Expo Go support**, so that
    means a dev build.
  - **⚠️ Needed from the user:** a **Google Maps SDK for Android key for the teacher app** *(✅ added since — but the
    map stays gated until billing is enabled on `sua-gh`; see "The teacher app has its Maps key")*
    (`android.config.googleMaps.apiKey`, as the parent app has). Without it the tutor's picker is **GPS-only on
    Android** — which works, and is arguably the better path for a correction since they are standing at the
    door, but there is no map to nudge. **iOS needs no key** (Apple Maps), and the key gate is correctly
    Android-only.
- **Safeguarding work now has a clock, and missing it wakes somebody (DONE).** Filing a child-safety concern
  opened a case and then **nothing measured how long it sat**. A welfare report nobody had opened was
  indistinguishable from one nobody received: no target, no ageing, no alert, and the only way to notice was
  an operator happening to scroll the queue. Every other ops failure in the product can be reconstructed from
  the ledger afterwards; this one cannot. **No migration** — both tables already carry the lifecycle.
  - **The targets (user-approved 2026-09), all env-configurable:** welfare/safety — acknowledge **4h**, chase
    at **24h**, decide within **3 working days**; conduct — acknowledge **24h**, decide within **5 working
    days**; a tutor's welfare report — reviewed within **24h**. Defaults in `env.schema.ts` match exactly, and
    **0 is permitted** so a target can be silenced without a redeploy: a monitor nobody can quieten is one
    operators learn to ignore.
  - **⚠️ These are INTERNAL and must stay that way.** Nothing is written into `docs/legal/*` and neither app
    shows a response time — a published SLA is a contractual commitment, and that is for the lawyer review
    (the user's own instruction). A breach raises an ops alert and does **nothing else**: it never suspends a
    tutor, never messages a family, never touches a case's state.
  - **No new columns, and that was the finding.** `safeguarding_cases` already moves `open → investigating`
    (on assign) `→ resolved`, so **acknowledge** = still unassigned and **decide** = no `resolved_at`, both
    fully derivable. The middle "reviewed at 24h" clock reads the *same* state as the decision clock and
    simply gets loud sooner — a severity ladder, not a separate state. That is deliberate: a real third state
    would need a column **and** a "mark reviewed" button an operator has to remember to press, which is
    exactly the process step that gets skipped and then fires false alerts forever.
  - **`welfare_reports` gets ONE clock**, not two. Its DDL documents a `reviewing` status but **nothing sets
    it**, and the admin surface resolves a report in a single step — so an acknowledge clock would be one
    nothing could ever satisfy, alerting forever. Modelling a stage the product cannot reach is worse than
    leaving it unmeasured.
  - **One breach per item, latest stage wins** (`decide` > `review` > `acknowledge`). A case that is both
    unacknowledged and undecided is one failure, not two — counting it twice would make the queue look worse
    than it is and bury the items with a single real problem.
  - **Working days skip weekends only.** Ghana's public holidays move year to year and a stale hardcoded
    table would silently under- or over-report; being slightly strict over a holiday is the safe direction
    for a child-safety queue. `addWorkingDays` walks whole days rather than multiplying — "3 working days
    from Thursday" is Tuesday, and the arithmetic shortcut gets that wrong for anything starting late in the
    week, which is precisely when a queue stalls.
  - **The alert names the queue, the stage and the age — and nothing else.** No category, no tutor, no child,
    no case id. `ops_safeguarding_overdue` is **critical** (so it falls back to SMS, which is the whole point
    of a child-safety backstop) and an admin SMS is read off a lock screen; the narrative is encrypted at rest
    precisely so it never reaches a place like this. **De-duped on `id:stage`, not `id`** — a case slipping
    from `acknowledge` to `decide` is new information and should alert again, while one sitting at the same
    stage stays quiet for the day.
  - **The rules are pure and live in `@sua/shared`** (`safeguarding-sla.ts`), so they are unit-tested without
    a database and the monitor only supplies rows. `MonitoringService` registers the two entities **read-only**
    — it observes; anything that changes a case belongs in `TrustModule`, which owns the transitions and the
    audit rows. `countSafeguardingOverdue` feeds `GET /admin/metrics`, and the console's **Safeguarding
    overdue** tile deliberately leads the alert row.
  - **Verified:** `safeguarding-sla.test.ts` (15 — the weekend walk, each clock, the conduct/safety split, one
    breach per item, every clock stopping at `resolvedAt`) · `trust.e2e` **36 → 39** (an unclaimed case alerts
    and the payload carries the stage but neither the tutor id nor the case id; a second sweep at the same
    stage is silent; a conduct case at 6h stays quiet where a safety case would fire; an overdue welfare
    report reaches `/admin/metrics`). **Probed adversarially — each fails its own test:** giving conduct the
    tight ack clock → the silence test; removing the de-dupe → the alert test; leaking the case id into the
    payload → the privacy assertion.
  - **Verified again after merging the pin-correction work above** (both branches touched the notification
    registries and `CLAUDE.md`; only the changelog conflicted, the three registries auto-merged): `pnpm -r
    typecheck` (6) · `pnpm lint` (6) · unit (api **385**, shared **84**, admin **43**, mobile-core 75,
    scripts 16) · **full e2e 30 suites / 293 tests**.

- **"Contact the police first" now gives a number (DONE).** Six surfaces told someone to call the police or
  DOVVSU when a child is at risk — the public help page, the in-app Help screen, the welfare-report dialog,
  and both legal documents — and **not one of them carried a phone number anywhere**. CLAUDE.md recorded why:
  *"Ghana's emergency numbers are deliberately not published anywhere — I will not guess a number on a
  child-safety path; supply them and they can go on the help page."* The user supplied them (2026-09), and
  picked the first DOVVSU line. **No migration.**
  - **They ship with DEFAULTS, which is the opposite rule to `SUPPORT_*`** and the whole design decision.
    A Sua number depends on Sua hiring someone to answer it, so publishing one nobody answers is worse than
    none; a national emergency number answers whether or not we exist. An empty-by-default emergency list
    would have left the gap open on any deployment where nobody remembered to set it — which is exactly the
    gap being closed.
  - **⚠️ EVERY DEFAULT IS UNVERIFIED** — supplied for the pilot, not confirmed against the police, DOVVSU or
    the helplines. That is flagged in `env.schema.ts`, both env templates, `render.yaml`,
    `SUA-DEPLOYMENT.md` §7, the go-live checklist and the Child Safety policy's own review checklist. The
    numbers therefore live in **configuration, not code and not the signed policy**: a correction is an env
    change, and **setting a var empty removes that contact on the next request** — the valve that matters
    when a wrong number is discovered mid-pilot.
  - **They are deliberately NOT in `render.yaml`.** A `sync: false` key the blueprint creates **blank** would
    read as "suppress", silently stripping every emergency number from the product — so `render.yaml` carries
    a comment naming the four vars and saying to add one by hand only to correct or suppress.
  - **Not printed in the Child Safety policy either.** Tutors sign that document per version and there is no
    renewal flow, so a number inside it could only be corrected by a bump that **un-signs every tutor**. It
    now points at the live help page and says why.
  - **`isDialable`, not `isE164`:** `112` is a short code, `0800 800 800` is domestic toll-free and
    `055 100 0900` is how a Ghanaian keys a local mobile — E.164 rejects all three, and someone in an
    emergency dials locally. It rejects only what cannot be dialled at all (letters, a bare label), so a
    typo'd-but-dialable number still publishes: that is an ops correction, not something to swallow silently.
  - **Structure:** `EMERGENCY_CONTACT_COPY` is a `Record` over the id union, so a new contact **fails to
    compile** until it has a name and a "when to call this one" line — the guard the scheduler catalogue and
    the notification renderers use. Only the NUMBER is env-driven, because the number is the part that rots.
  - **⚠️ The browser pass caught a real bug typecheck and lint could not: anything rendered inside a Paper
    `<Portal>` is OUTSIDE `SuaProvider` and `ToastProvider`.** `AppRoot` is SafeAreaProvider → PaperProvider →
    SuaProvider → Toast → Dialog, and Portal mounts its children at the *PaperProvider*. So the first cut,
    which called `useSupport()` from inside the welfare-report Dialog, threw `useCore must be used within a
    SuaProvider` and **took the whole screen down**. Split into `useEmergencyContacts` (hook, body only) +
    `EmergencyContactsList` (props only, portal-safe) + `EmergencyContacts` (connected, for an ordinary
    screen). **Rule: call the hooks in the dialog's own component body and pass the result into the Portal.**
  - Lives in `support/emergency.tsx` rather than `support/index.tsx` because that barrel imports
    `ReportWelfareConcernButton` from `../trust`, and trust needs the numbers — importing the barrel back
    would close a support → trust → support cycle. Trust deep-imports the file.
  - **⚠️ I clobbered an existing spec with `cat >` and only the TEST COUNT caught it.** `support.service.spec.ts`
    already existed with 7 cases; the file showed as `M`, not `??`, and api unit came back +4 where +11 was
    expected. Restored and merged. **Check `git status` for `M` vs `??` before `cat >` on a spec path, and
    reconcile the expected test delta every time.**
  - **Verified in real browsers** against a live API: `/help` renders all five numbers as `tel:` links with
    the emergency block **above** "Contact Sua" (367px vs 777px); the in-app Help screen renders them signed
    OUT; the welfare dialog shows police + DOVVSU with **zero page errors** (it threw before the fix); and
    tapping DOVVSU dials **`tel:0551000900`** (captured by patching the `URL` constructor — RN-web's Linking
    does `new URL(url, location)` then `window.location = it` for `tel:`, so that is the only observable
    point).
  - **Probed adversarially:** removing the help-page block fails exactly 5 tests, ignoring an emptied var
    fails exactly 3, and validating as E.164 fails exactly 2 — nothing else moves.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **396**, shared **89**, admin 43,
    mobile-core 75, scripts 16) · **full e2e 30 suites / 295 tests** · `pnpm build`.
  - **⚠️ NEEDED FROM THE USER BEFORE THE PILOT:** confirm all four contacts against their publishing bodies,
    and correct or suppress any that are wrong with `EMERGENCY_*` on Render.

- **The three money-policy holes around a wasted trip (DONE).** Phase 6 of the seven-phase batch, and the
  three items the user ruled on directly (2026-09, all option A). `no_access` — "nobody was home" — is the
  only money outcome on the platform decided entirely by one party's word, and each of these was a different
  way that decision could go wrong. Migration **`0017`**.
  - **(7c) The compensation RATE was read at sweep time, so an edit re-priced claims already made.**
    `settleNoAccess` (the payout) and `EscrowService.pendingDraws` (the reserve) both resolved
    `fee_rules.no_access_fee_bps` live. Migration `0014` fixed exactly this for the two settlement windows
    and left this one behind — and it is the sharper case, because it is a money **rate** rather than a
    deadline, and its default has already moved once in this repo's history (`0012`, 40% → 30%). `0017`
    mirrors `0014` precisely: nullable `contracts.no_access_fee_bps`, a 0–10000 CHECK, a `DISTINCT ON
    (currency)` backfill of every CONFIRMED contract from the rule in force today (the subquery mirrors
    `activeOn()` in `@sua/shared` — **keep the two in step**), and NULL meaning "fall back to the live rule",
    which is what those rows do now.
  - **One resolver, because the two readers are asking the same question.** `EscrowService.noAccessRate` is
    the single source; settlement asks it through `this.escrow` rather than reading `fee_rules` itself. If
    the reserve and the payout ever disagree the money either strands (reserve high, pay low) or
    `allocateForSession` refuses the draw and the session quarantines (reserve low, pay high) — the same
    failure mode `escrow-cover.ts` and `reserveByHold` exist to prevent.
  - **(7b) A contested claim could pay the tutor MORE than an uncontested one — through `partial_refund`.**
    The `teacher_favour` hole was closed in the contestable-no-access work; **`partial_refund` still divided
    the WHOLE LESSON.** An admin typing an ordinary GH₵60 refund on a GH₵100 wasted trip handed the tutor
    `net(10000 − 6000) = 3400` out of a pot of **3000** — more than the uncontested claim pays, out of money
    that was not there. It also took **commission** (`settleNoAccess` takes none) and incremented
    **`completedSessions`** (a wasted trip is not a delivered lesson). Now: the pot is the compensation
    share, `0 < R <= share`, no commission, no count, and the session returns through **`no_access`** rather
    than being marked `verified` — `verifiedAt` is what the settle sweep reads, and recording a lesson that
    never happened is how the next bug starts.
  - **The admin could not have known any of that from the screen**, so `DisputeDetailDto` gains a server-computed
    **`settlement`** preview (pool, inclusive max refund, commission bps, what `teacher_favour` pays, and the
    status the session was in when it was raised). The console renders it and computes the live split with the
    **shared `splitCommission`**, so client and server cannot drift; an out-of-range amount is refused before
    it is sent (the `NaN`→`null`-past-`@IsOptional` lesson from the commission-bps match dialog).
    `maxRefundMinor` is deliberately **`gross − 1` for a delivered lesson** (refunding all of it IS
    `full_refund`) and **the full share for a wasted trip** (refunding the share is a *distinct* ruling —
    it returns the tutor's part as cash and leaves the rest as escrow credit, where `full_refund` cancels the
    lesson and refunds everything).
  - **(7a) After settlement there was no route at all — now there is, and it does NOT claw back.** A dispute
    can only be raised before a session settles, so a family who rang a day late got nothing and the operator
    taking the call could do nothing. Debiting a tutor's wallet for money already paid can drive it negative
    and `settled` is a terminal invariant the money engine leans on, so **Sua absorbs it**: new
    `POST /admin/refunds/goodwill` posts `platform_revenue −X / refund_clearing +X` (the same shape as a
    no-match booking-fee refund) and the obligation joins the ordinary refunds worklist.
    - **The cap is `netToTeacherMinor + commissionMinor`** — what the lesson actually took from the family and
      did not return. For a delivered lesson that is the whole thing; for a wasted trip only the compensation
      share, because the rest never left escrow and comes back as credit. Refunding the lesson there would pay
      them twice. `settleNoAccess` now sets `commissionMinor = 0` **explicitly** rather than leaning on the
      column default, since the cap reads it.
    - A second attempt is **409, not a silent no-op**: `LedgerService.post` is idempotent on the reference, so
      without an explicit check an operator correcting a typo'd amount is told it worked while nothing changes.
      The reason is mandatory (≥10 chars) and lands in `audit_log` `session.goodwill_refund` with the cap.
    - **Scope note:** the approved item was framed around a settled `no_access`; it is implemented for **any**
      settled session, because the dead end and the money shape are identical for a delivered lesson disputed
      too late, and restricting it would leave an operator facing the same call with no tool.
  - **⚠️ A test assertion had to be changed for a reason worth remembering:** `refunds.e2e` seeds a stuck
    refund by bumping `refund_clearing.balance_minor` **directly**, with no entries — so
    `GET /admin/reconciliation` is permanently non-`ok` for the rest of that run. The new case asserts on the
    **entries** (every transaction sums to zero), which is the invariant that actually matters and is
    untouched by the seeding.
  - **Verified:** `settlement-windows.e2e` **4 → 7**, `trust.e2e` **42 → 45**, `refunds.e2e` **11 → 17**.
    **Probed adversarially — four probes, each failing exactly its own tests:** un-capping the no-access
    partial refund → 2; ignoring the rate snapshot → 1; removing the goodwill cap → 1; making the preview
    report the whole lesson → 1. Driven in a real browser against a live API: the contested dialog reads
    *"Only the compensation share (GH₵30.00 of GH₵100.00) is in play"* and splits **Family GH₵10 / Tutor
    GH₵20 / Sua GH₵0**, an over-cap amount is refused before it is sent, the **delivered** dialog still
    divides the whole lesson (GH₵40 / GH₵51 / GH₵9 — nobody "fixed" this by capping everything), and a
    goodwill refund posts `platform_revenue −10000 / refund_clearing +10000` and appears in the queue as
    *Ama Mensah · Goodwill refund from Sua · GH₵100.00*. Full sweep: `pnpm -r typecheck` (6) · `pnpm lint`
    (6) · unit (api **396**, shared 89, admin **43**, mobile-core 75, scripts 16) · **full e2e 30 suites /
    307 tests** · `pnpm build`. Migration 0017 applied to dev (confirmed contracts backfilled to 3000, the
    unconfirmed scaffold left NULL).
  - **⚠️ Left open, deliberately:** *(✅ decided since — 7B, a full refund returns what escrow holds for the lesson;
    see "A short month can be paid off")* `full_refund` on a contested no-access still draws the **whole lesson**
    from escrow, so in an under-funded month — where only the compensation share is reserved — the draw can
    be refused. Pre-existing for `full_refund` on any session, not a regression, and changing it is a money
    decision about what "full refund" means when the family's own credit already covers part of it.

- **Payouts draw from a gateway balance nothing could see (DONE).** Phase 7, the last of the batch. Teacher
  payouts are Paystack Transfers issued with **`source: 'balance'`** — so the Paystack balance is the hard
  ceiling on every withdrawal — and a grep for it returned **one hit in the whole repo**: the transfer body
  itself. `momo_clearing` had **five writers and zero readers**, and `ReconciliationService` only ever
  compared the books to themselves, so it reported `ok: true` whether or not the money existed. **No
  migration.**
  - **⚠️ MEASURED, NOT REASONED: an empty balance was an unbounded storm, not a one-off.** A scratch probe
    against the real service proved it: `process()` treats the refusal as ambiguous, so all **four**
    attempts burn across four sweeps; `fail()` then **overwrites Paystack's own message** with "Transfer
    never reached the gateway" — destroying the diagnosis at the moment it lands in the ops queue a human
    finally reads; the tutor is sent `payout_failed`, whose copy tells them to check their MoMo number; and
    because `availableBalance` reserves only `requested`/`processing`, a **`failed` payout frees the
    balance again** and `autoWithdrawDue` mints a fresh one on the next hourly tick. One critical SMS per
    cycle, forever, against the same gateway minute-budget **interactive OTP logins share**.
  - **The fix is to HOLD, not to fail.** `process()` asks the treasury *before* touching the row, so a
    platform-funding problem spends nothing: the payout stays `processing` with **`attemptCount: 0`**,
    which reserves the tutor's balance (no duplicate can be minted), keeps it in the existing reconcile
    sweep (it resumes by itself on top-up), and sends the tutor **nothing** — they did nothing wrong and
    there is nothing they can do. `fail()` now *preserves* the gateway's message instead of clobbering it,
    and `reconcileInFlight` skips the verify call for a payout that was never sent.
  - **FAILS OPEN, and that is the design.** Only a *confident* figure below the amount holds a withdrawal.
    Unconfigured, an unknown currency, or a failed call all return `null` → send anyway. Probing the
    opposite is the argument: making an unreadable balance fail **closed** breaks **9** tests, because
    every payout on the platform stops on one bad HTTP call. (Same reasoning as the re-consent gate.)
  - **`TreasuryService` is the ONE reader.** The payout pre-check, the ops monitor and the admin card all
    come through it, so the number that holds a withdrawal is the number that raises the alarm is the
    number an operator sees. Its expectation is free: `LedgerService.post` refuses an unbalanced
    transaction, so the five account types sum to zero and therefore **`−momo_clearing` = escrow + Σtutor
    wallets + platform revenue + refunds owed** — verified on the dev ledger (entries summed to exactly 0).
    New `LedgerService.totalByType`, because `balanceOf` answers for ONE account and nothing could total a
    type.
  - **Gateway fees are now a real expense** (decision 2026-09): `platform_revenue −fee / momo_clearing +fee`
    under `gateway:fee:<paymentId>`. Without it the books overstate the cash by every fee ever charged, and
    a permanently non-zero drift destroys the signal — the exact trap the refunds queue hit and documented.
  - **⚠️ I COULD NOT VERIFY PAYSTACK'S CONTRACT: api.paystack.co and paystack.com/docs are both refused by
    the egress proxy** (`connect_rejected`). So both parsers **refuse rather than guess** — `readBalance`
    takes only an integer, non-negative, currency-matched figure, and `gatewayFeeMinor` additionally
    requires the fee to be strictly below the charge (a fee at or above it is a different field or a
    unit mix-up, and posting it would move real money on every charge). Anything else returns `null`,
    posts nothing and logs. **A wrong number on a treasury screen is worse than no number**, because a
    wrong one gets acted on. The first live charge is the real verification, and the docs say where to look.
  - **⚠️ THE TRAP THAT WOULD HAVE SHIPPED A RUNTIME CRASH:** `ProviderOverride.useValue` is typed `unknown`
    and neither payout fake declared `implements PayoutProvider` — so adding a method to that interface
    **compiles clean and blows up at runtime**. Both fakes now implement it.
  - **Also fixed: `detectFailedPayouts` was the only monitor in the file that paged nobody** — one
    `logger.warn` where every sibling records an admin notification. The one queue that means a person is
    waiting for their own money was the one nothing told an operator about. New `ops_payouts_failed` +
    `ops_treasury_short` (both critical → SMS), deduped on the REASON like the refund backlog.
  - **Ops surface:** `GET /admin/treasury` + `GET /admin/payouts/held`, a **Money at the gateway** card on
    the Reconciliation page, and `treasuryBalanceMinor`/`treasuryWithdrawableMinor`/`payoutsHeldForFunding`
    on `GET /admin/metrics`.
  - **Verified:** unit `treasury.spec` (9) + `gateway-fee.spec` (5); `wallet.e2e` **17 → 23** (holds without
    burning, no duplicates over 6 cycles, ops paged + deduped, the ledger identity asserted on the wire,
    resumes on top-up, and **fails open**). **Probed adversarially:** removing the hold fails exactly 4;
    failing closed fails 9. Driven over real HTTP against a local gateway stub through all four states —
    healthy, short, rejected (`readError` verbatim), and a **junk shape refused rather than coerced** — then
    in a real browser, which caught a copy bug typecheck could not: the unreadable card still claimed
    tutors' withdrawals were **"Covered"**, a claim about money made from absent data. Full sweep:
    `pnpm -r typecheck` (6) · `pnpm lint` (6) · unit (api **418**, shared 89, admin **44**, mobile-core 75,
    scripts 16) · **full e2e 30 suites / 313 tests** · admin `build`.
  - **⚠️ NEEDED FROM THE USER:** set Paystack settlement to **MANUAL** (auto-settlement sweeps the balance
    to the bank and every payout then fails), keep the balance above what tutors could withdraw, and check
    the treasury card against the Paystack dashboard on day one — that is what confirms the two parsers.
  - **⚠️ Flagged, NOT built (each its own job):** *(✅ pausing payouts and booking transfer fees are both done
    since — see "Automatic payouts can be switched off" and "Payout fees booked, child edits recorded")* there is
    **no way to pause payouts** platform-wide, one of
    the three levers an alarm would want; `platform_revenue` is not withdrawable through any code path;
    Paystack **transfer** fees are not booked (only charge fees); a balance swept to a bank has no ledger
    representation, so it surfaces only as unexplained drift; and `handleWebhook` still drops a genuine
    `charge.success` on an unknown reference or an amount mismatch with nothing but a log line — real money
    in the balance with no ledger row. *(✅ that last one now pages ops — see "Four loose ends from the
    open-items list")*
  - **Operational note, 4th occurrence:** `pkill -f "<pattern>"` killed this shell again (exit 144) when the
    pattern matched its own command string. **Kill a dev server by port (`fuser -k -n tcp 3000`), in its own
    call.**

- **A parent who pays comes straight back, and Sua finally has a website (DONE).** Two of the three things
  the user asked for after Phase 7. **No migration.**
  - **⚠️ The gateway was never told where to send anyone back to.** `InitializeParams.callbackUrl` has
    existed since Phase 2 and `paystack.client.ts` has always forwarded it as `callback_url` — with **zero
    callers**. So a parent finished paying, the browser stopped on Paystack's own completion page, and the
    only route back was to find the Sua app themselves and tap **"I've paid — re-check"**. That button was
    designed as the recovery for a failed return; with no return it *was* the flow.
  - **Three constraints shaped the fix, and they rule out the obvious version.** (1) A callback is a
    ROUTING HINT, never proof of payment — anyone can point a browser at it, and the gateway redirects on
    abandon too; the signed webhook and the payer-restricted reconcile stay the only authorities. (2) It
    cannot be a raw `suaparent://` callback: browsers refuse an unknown scheme from a server redirect and
    it dead-ends without the app installed — so the gateway returns to https and **that page** hands off.
    (3) It has to survive moving to a real domain, so everything on the page is client-side.
  - **New `GET /pay/:paymentId` + `GET /pay/app.js`** (payments module), in the proven `/join/:code` mould:
    public, throttled, script served as a file because helmet's CSP is `script-src 'self'`, and app.js
    declared **before** the param route or Nest serves HTML as JavaScript. The page **reveals nothing** —
    no amount, no status, not even whether the id exists — and interpolates nothing into the markup (the
    id travels in the URL the script reads), so there is no injection surface at all. The script validates
    the id against the characters a UUID is made of before building the deep link, **with no regex**: a
    regex inside a template literal that emits code loses a level of escaping before the browser sees it,
    which shipped a broken guard on the join page once already.
  - **The id goes in the PATH, not a query parameter** — the gateway appends its own
    `?reference=…&trxref=…` on redirect, and a path segment survives however it chooses to join them
    (verified in a browser with both params appended).
  - **`PAYMENT_RETURN_BASE`** mirrors `STUDENT_JOIN_LINK_BASE` exactly: empty by default, so the URL is
    built from the origin the request arrived on (`requestOrigin`, reused from the sessions controller) and
    is right on localhost, on Render and on any future host with nothing configured. `paymentReturnUrl` is
    a **pure exported function** so every branch is unit-tested. **`SITE_BASE_URL` was added and then
    deleted** — nothing read it, and unused config is the dead-constant shape this repo keeps removing.
  - **Client:** new parent route **`app/pay/[id].tsx`** reached by `suaparent://pay/<id>`. It gates on
    `hydrated` before reading `session` (a deep link opens the app cold — acting on a null session would
    bounce a signed-in parent to login and lose the return), runs `reconcilePayment` **once** behind a ref,
    and routes to `/booking/detail/<bookingId>` or, for escrow funding which has no booking, the Wallet.
    "Not confirmed" is an ordinary outcome here, not an error. Both finish-payment surfaces now lead with
    **"Open the payment page"** and demote re-check to **"Already paid? Check again"**.
  - **⚠️ Paystack's dashboard callback URL must stay BLANK** — a dashboard-wide callback overrides the
    per-transaction one and loses the payment id. Recorded in the deployment runbook and the go-live list.
  - **The website (`site/`)** — a new workspace, plain static files, no framework or bundler. It exists
    because the API was Sua's only public face: both stores require a Privacy URL and a Support URL, and
    both pointed at `sua-api.onrender.com`, an API host doing a website's job — while the privacy policy
    itself says users can reach Sua "at the contact details published on our website", and there wasn't one.
    Landing page, the three legal documents, a help page, a 404.
  - **The legal pages are built from `docs/legal/*.md` — the same files the API serves.** To make that
    literal rather than aspirational, `renderMarkdown`/`escapeHtml` **moved to `@sua/shared`**
    (`markdown.ts`, with the 292-second parser-hang history and its regression tests), and the filename map
    + front-matter parser moved with them (`policy-source.ts`); the API now imports all of it. A second
    renderer over one source is exactly the hand-maintained-copy shape this codebase keeps fixing, and a
    site publishing a different version of the privacy policy than the one consent records are stamped with
    is an Act 843 problem, not a formatting one. `site/build.test.mjs` fails the build if a policy-shaped
    markdown file appears under `site/` (anything but a `README.md`, or any `.md` carrying policy front
    matter — narrowed in the redesign, see below), if the build hardcodes a filename instead of reading
    `POLICY_FILES`, or if a page publishes a version its source does not declare.
  - **The help page fetches `GET /support` at VIEW time, deliberately not at build time.** Emptying a
    `SUPPORT_*` var on the API removes that contact on the next request — the valve that matters when a
    wrong number is found mid-pilot — and a static bake would take it away. It must therefore distinguish
    "nothing is published" from "we could not ask", which is the `HelpView` bug class from #128; a test
    pins the failure copy and the `<noscript>` fallback. **`GET /support` now sends
    `access-control-allow-origin: *`** (public, unguarded, no credentials, same content already served as
    HTML at `/help`) so a restrictive `CORS_ORIGINS` cannot silently break the store-listed Support URL.
  - **Store links live in `@sua/shared` (`app-store.ts`)**, because the site's download buttons, the apps'
    wrong-app recovery and the submission runbook must never disagree about a package name. New
    **`playListed: boolean`** gates the Play URL: it is derivable from the package from day one, so
    returning it before launch hands out a **404** — which is what the app's wrong-app recovery was already
    doing. Both apps fall back to "what to search for" while it is false. `mobile-core/app-identity.ts`
    keeps only the React Native half (opening a scheme, picking the store for the platform).
  - **⚠️ Two workspace-wide traps this tripped, both already documented and both caught:** the new package
    had to be added to `api/Dockerfile`'s manifest list or `--frozen-lockfile` fails the image build — so
    `dockerfile.spec` now **derives that list from `pnpm-workspace.yaml`** instead of repeating it (probed:
    dropping the line fails it). And CI runs `pnpm test` **before** `pnpm build` while `@sua/shared` is
    consumed from its gitignored `dist/`, so `site` gained `prebuild`/`pretest` hooks — reproduced by
    deleting `dist/` and watching the suite fail, then pass.
  - **Verified in real browsers, not only by tests** (typecheck and lint were green throughout): the return
    page renders with Paystack's query string appended and its button href is exactly
    `suaparent://pay/<id>`; the parent route shows the sign-in branch with **no API call** when signed out,
    fires `POST /me/payments/:id/reconcile` **exactly once** when signed in, renders an honest "we could not
    check this payment" on a 503, and on success routes onward with zero console errors; the site's landing,
    help (live emergency numbers + contacts from the API), legal index and privacy pages all render, the
    privacy page has **one** H1 and 6 tables at version 2026-09-10, and a **forced `/support` failure** shows
    "we could not load our contact details" with a working link rather than claiming none are published.
  - **Probed adversarially:** removing the id charset guard fails exactly 6; dropping `callbackUrl` from
    both init paths fails exactly 2 (one per path); reversing the route declaration order fails exactly 1;
    removing `site/package.json` from the Dockerfile fails exactly 1.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api **432**, shared **97**, admin 44,
    mobile-core 75, site 8, scripts 16) · **full e2e 30 suites / 316 tests** · `pnpm build`.
  - **⚠️ Operational note, 5th occurrence:** `pkill -f "<pattern>"` killed this shell again (exit 144).
    **Kill a dev server by port (`fuser -k -n tcp <port>`), in its own call.** Never with `-f`.

- **Tutor identifiers renamed `suateacher` → `suatutor` (DONE).**
  Done before the first submission because that is the only time it is possible: a package name and a
  bundle id are permanent once a store listing reserves them, and the Android package is visible forever
  in the app's own Play URL. Covers `mobile/apps/teacher/app.json` (`android.package` **and**
  `ios.bundleIdentifier` — the same permanence argument applies to both) and the shared store identity.
  **Unchanged on purpose:** `users.role = 'teacher'`, the pnpm workspace `@sua/teacher` and its directory —
  none are user-visible, and every filter and CI path depends on them.
  - **⚠️ IT IS NOT JUST AN APP.JSON EDIT, which is what the approval assumed.** `google-services.json`
    registers Android apps **by package name**, and the Google Services Gradle plugin hard-fails with
    *"No matching client found for package name"* when they disagree — so renaming invalidates FCM and
    every EAS Android build for that app dies. Hand-editing the file would be worse than not renaming:
    the `mobilesdk_app_id` is assigned by Firebase, so a doctored file **builds** and then fails at
    runtime when the device tries to register for push. So the rename waited on a console step this
    repository cannot do: the user registered `com.nesisoftinc.suatutor` in the `sua-gh` Firebase project
    and committed the regenerated file (`9c26485`) — a fresh Android app id
    (`…72475888e439576c33a3bd`, not the old one), and one file covers both apps since it lists every
    Android app in the project.
  - **⚠️ That commit landed on `main` BEFORE the rename, which left `main` itself unbuildable** —
    `app.json` still said `suateacher` while the only clients were `suaparent` and `suatutor`, so an EAS
    Android build of the tutor app would have died with exactly the error above. The two halves have to
    move together; merging the rename is what made `main` consistent again.
  - **`store-config.test.mjs` asserts app.json's package has a matching Firebase client.** It was
    deliberately RED while the console step was outstanding (the guard working, not a defect — a red test
    there means an EAS build would die), the PR was held as a **draft** for that reason, and it went green
    the moment the regenerated file landed. It is the thing that would have caught the half-landed state.
  - **Costs, all documented in `SUA-STORE-SUBMISSION.md` §1b:** a new EAS Android keystore (a tester
    holding an older preview APK must uninstall first — Android refuses an update signed by a different
    key) and a new iOS App ID. Nothing else: no listing exists yet, which is the whole point of doing it
    now.

- **A tutor has a face: profile photos, reviewed before any family sees one (DONE).** Migration **`0018`**.
  - **⚠️ The backend was already built and had never been wired up — and wiring it up as-is would have
    shipped a live hole.** `teacher_profiles.photo_url` has been in the schema since `0001` with the
    entity, `UpdateTeacherProfileDto.photoUrl`, both `TeacherProfileDto` and `PublicTeacherDto`, the write
    path and the erasure scrub all present; `grep photoUrl mobile/ admin/src` returned **nothing**. The
    field was `@IsString() @MaxLength(1024)` — any string — written straight through and emitted **raw**
    by `buildPublicTeacherDto` on the **unauthenticated** `GET /teachers`. So the moment a client rendered
    it, a tutor could point it at `https://evil.example/t.gif` and every parent browsing search would
    silently fetch it: their IP handed to a third party (an undisclosed processor under Act 843, the exact
    class the boot-time check guards) with arbitrary imagery rendering in front of families. The column now
    stores an **object KEY** — a key cannot name a host — and the URL families receive is minted by us.
  - **The pending/live pair is the shape of the whole change (user decision, 2026-10):** every photo is
    checked by a person before any family sees it, **and the already-approved photo stays live the entire
    time a replacement is being reviewed**. So changing a photo never blanks a tutor's card, and a
    rejection leaves them exactly as they were. Same shape as `contracts.suggested_location_*` in `0016`:
    a proposal column beside a live column, where approving is what copies it across. `photo_key` is
    approved and public; `pending_photo_key` is reachable only by the tutor who sent it and a reviewing
    admin. One pending photo per tutor, not a history — a re-send overwrites and deletes the superseded
    object.
  - **Why a redirect and not a URL in the DTO:** the bucket is private and `getSignedDownloadUrl` expires
    in **300s**, so a presigned URL embedded in a search result would 403 on every card minutes after the
    parent searched — and search results are client-cached, which is the point of caching them.
    `GET /teachers/:id/photo` is a stable path that signs a fresh target per request, keeps the image bytes
    off the API (it redirects rather than streams), and serves `photo_key` **only**.
  - **The content type is stored and pinned**, not trusted: `getSignedDownloadUrl` now sets
    `ResponseContentType` to the type validated against `PROFILE_PHOTO_CONTENT_TYPES` on the way in, so a
    file uploaded as `image/svg+xml` can never come back as a script-bearing document. The allowlist is
    raster-only and the omission of SVG is deliberate — a pending photo is opened in an **admin's** browser
    during review.
  - **⚠️ The global throttle would have 429'd avatars.** It is 60/min and a search page fetches one photo
    **per card**. Confirmed by reading the installed guard that the key is
    `${ClassName}-${HandlerName}-${name}-${tracker}` — **per handler**, so photo loads never consume a
    parent's budget for other routes — but 60 would still start refusing avatars after three screens of
    ordinary browsing, so the handler carries its own `@Throttle` of 300/min.
  - **Capture:** `profilePhotoUploader` (mobile-core `devices/uploader`) offers **Take a photo**
    (`launchCameraAsync`, **front camera** — a profile photo is a selfie and opening on the back camera
    makes every tutor's first action a flip) or **Choose a photo**, square-cropped because every surface
    draws it in a circle. New dep **`expo-image-manipulator ~57.0.2`** (SDK-57 bundled, no config plugin,
    works in Expo Go), lazily imported like `expo-notifications`: it downscales to **512px** and re-encodes
    to **JPEG**. Both matter — straight off a phone camera the file is 2–4MB, which is a slow upload on
    Ghanaian mobile data and then a repeated cost for every family scrolling past; and an iPhone returns
    **HEIC**, which many browsers will not render, so an admin could otherwise approve a photo that shows
    as nothing on a parent's device. Re-encoding also makes the stored type knowable rather than
    handset-dependent.
  - **Surfaces:** shared `ProfilePhotoCard` (onboarding **and** the tutor profile — the same interaction,
    kept as one component so the two cannot drift), `Avatar` gains a `uri` prop with the initials rendered
    **underneath** rather than swapped in (a remote photo arrives after the card, and an empty circle reads
    as broken) plus an `onError` fallback, parent **search results**, the **tutor profile** screen, the
    parent **Wallet** booking card (`BookingDto.teacherPhotoUrl`, from the batched lookup
    `enrichBookings` already ran), the tutor's own home header, the admin **verification detail**, and a
    new admin **Tutor photos** queue that shows the pending and live photos **side by side** — declining a
    replacement leaves a working photo up, declining a first photo does not, and a reviewer must be able to
    tell those apart without clicking into anything.
  - **Erasure reaches the objects, not just the columns** — a profile photo is a picture of this person's
    face, so it is deleted from storage alongside the KYC documents, the same gap closed before for
    `contracts.location_*` and `meeting_link`.
  - **Privacy policy: a row added to §2 Tutors, version deliberately NOT bumped** (user decision). The
    tutor supplies it themselves, optionally, for a purpose §2 already states, disclosed to no new
    recipient — it appears exactly where their name and rates already do. The contrary reading (a
    photograph as special-category data needing its own lawful basis) is recorded on the document's
    **NOT YET LEGALLY REVIEWED** checklist, together with the note that a bump would be the **third**
    forced re-consent in weeks and consent fatigue is itself an Act 843 problem.
  - **Verified:** new e2e `teacher-photo.e2e-spec` (12) — several assertions compare the actual **image
    bytes** fetched through the public redirect, because a URL cannot tell you WHICH photo is being served
    and that is the entire question. **Probed adversarially, five probes, each failing exactly its own
    tests:** serving the pending photo publicly → 1; accepting any upload key → 1; accepting any content
    type → 1; **publishing on submit with no review → 6** (the whole feature); skipping the erasure scrub →
    1. Note "Tests: 0 total" struck again on the first run (a shorthand property that did not exist stopped
    the suite compiling), and the first real failure was a 404 from `ensureProfile` never having run — the
    photo routes now call it, as every other teacher self-service route already did.
  - **Follow-up (DONE, see the next entry):** the two surfaces deferred here — session cards and inbox
    rows — now carry the photo too.

- **The tutor's face on session cards and inbox rows (DONE).** The follow-up to the photo feature above,
  which had deliberately left these two out. Re-reading that deferral found it overstated: the enriched
  session DTO has **3 external call sites** (all controllers) and `listConversations` has **1**, so
  threading the request origin is mechanical and is the pattern the codebase already uses for the payment
  return, the student-join link and the photo endpoint itself. **No migration; two additive DTO fields.**
  - **`SessionDto.teacherPhotoUrl` + `ConversationListItem.counterpartPhotoUrl`**, both resolved through
    one shared pure builder **`api/src/teachers/teacher-photo-url.ts`** — the same `GET /teachers/:id/photo`
    path the discovery card already uses, so a family never meets two different URLs for one face. A
    **pending** photo is unreachable from either (both read `photoKey`, never `pendingPhotoKey`): the
    pending/live pair exists precisely so no family sees an unreviewed face, and that has to hold on every
    surface, not just the one it was built for.
  - **An absolute URL, not a key or a boolean.** The bucket is private and a signed URL expires in 300s, so
    a presigned URL embedded in a **client-cached** session list would 403 minutes after the parent fetched
    it. `PublicTeacherDto.photoUrl` is already absolute, so returning a key here would mean two conventions
    for the same thing. `requestOrigin(req)` (exported from `sessions.controller.ts`) builds it, so it is
    right on localhost, on Render and anywhere else with nothing configured.
  - **`origin` is threaded, never defaulted.** `teacherPhotoUrl()` returns `undefined` with no origin
    rather than inventing a host — a relative path would break the moment a client on another origin
    rendered it. `toSessionDto` stays origin-free and takes the finished URL, so the mapper has no
    knowledge of transport.
  - **Both lookups are batched** beside the name lookups already there (`In(teacherIds)` — one query per
    list, no N+1) and **select only `userId` + `photoKey`**: the same row carries the AES-GCM Ghana Card
    ciphertext and its blind index, and there is no reason to pull the most sensitive field in the product
    into memory to draw an avatar. `TeacherProfile` is registered read-only in `SessionsModule`/
    `CommsModule` `forFeature`.
  - **`counterpartPhotoUrl` is null whenever the counterpart is a PARENT** — only tutors have photos — so a
    tutor's own inbox keeps the generic glyph, and with it the unread tone the `IconTile` carries. Design,
    not a gap, and the e2e asserts it from the tutor's side.
  - **Client:** the shared `SessionCard` renders the tutor's face inline **beside the name** (the `DayTile`
    owns the left slot — the date is the card's scanning key) and the shared `InboxView` renders it **in**
    the left slot, replacing the glyph. Both only when a photo exists: initials at 18px are an illegible
    smudge, so a photo-less tutor's row is byte-for-byte what it was.
  - **Verified in a real browser** against a live API, since that is what caught the CORP defect in the
    photo work and no test could: with a deliberately unmistakable test image, the session card shows it at
    18px beside "Ama Mensah" and the inbox row at 44px, both decoding at their true 256×256 (not a broken
    image) through the 302 → S3 redirect, with **zero console errors**; with the live photo nulled, the card
    reads `07:05 PM · 2 hr · Ama Mensah` with no avatar and no stray separator, and the inbox falls back to
    the tie glyph — i.e. both fallbacks are exactly the pre-change rendering.
  - **Probed adversarially:** publishing `pendingPhotoKey` instead of `photoKey` fails exactly 2 (one per
    suite); never threading the origin fails exactly 2. The second probe hit **"Tests: 0 total"** on the
    first attempt — dropping `origin` left the parameter unused (TS6133), so nothing compiled and a
    *filtered* signal read like a pass; re-run as `(true as boolean) ? undefined : origin` so every binding
    stays referenced.
  - **`requestOrigin` moved to `api/src/common/request-origin.ts`** (re-pointed, not duplicated). It was
    exported from `sessions.controller.ts` and already imported by admin, booking, payments and teachers —
    adding the inbox made **six** modules importing a generic HTTP helper out of another module's
    controller. It now sits where the seventh caller will look, and gained its own spec: every one of those
    six builds a link someone opens in a browser, and a wrong scheme fails **silently** (`http://` behind
    Render's proxy is a link a browser refuses to treat as secure, and nothing in the app would report it).
    The spec pins the proxy-header precedence, the first hop of a chained `x-forwarded-proto`, the
    unconfigured-localhost fallback, the https-when-unsure default, and `undefined` with no host.
  - **Sweep:** `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **452**, shared 97, admin 46,
    mobile-core 75, site 8, scripts 16) · **full e2e 31 suites / 331 tests** · `pnpm build`.

- **[SUPERSEDED — see "BullMQ dropped for an in-process scheduler" below: BullMQ and this parser are gone, and the one
  remaining Redis connection is built by ioredis from the URL] The scheduler could not reach a managed Redis (DONE).**
  Found while scoping a move off Render. `SchedulerModule.redisConnection()` hand-parsed `REDIS_URL` with `new URL()`
  and handed BullMQ `{ host, port, db, password }`, dropping three things — none of which show up against Render's
  plain `redis://` Key Value, all of which break on a managed provider. **No migration; no behaviour change on
  Render.**
  - **`rediss://` lost its TLS** (the scheme was read and never used), so a TLS-only endpoint — Upstash,
    Redis Cloud, Aiven, essentially every managed Redis — got a plaintext socket. **The password stayed
    percent-ENCODED**: `URL.password` does not decode, so a generated password containing `@`, `/` or `%`
    failed AUTH. **`username` was dropped**, so any Redis 6 ACL user other than `default` could not
    authenticate.
  - **The failure mode is why this was worth finding before the move, not after.** `RedisService` passes
    the URL *string* to ioredis, which parses it correctly — so the API boots, `/health/ready` reports
    redis **up**, OTP login and rate limiting work. Only the scheduler never connects, and it does so by
    **timing out silently** rather than throwing: settlement, payouts, escrow billing and notification
    dispatch simply stop, with nothing anywhere reporting it.
  - **The fix deletes the parser rather than patching it.** BullMQ's `RedisOptions` has a first-class
    `url` field and does `new Redis(url, rest)` (`classes/redis-connection.js` → `init`) — the identical
    call `RedisService` already makes. So `schedulerRedisConnection` returns `{ url, maxRetriesPerRequest:
    null }` and ioredis owns the format: TLS, credential decoding, `db` from the path, IPv6 bracket
    stripping and query params such as `?family=6` (needed where the private network is IPv6-only) all
    come for free, and the two connections cannot drift. Same hand-maintained-copy shape as the scheduler
    catalogue and the privacy processor table.
  - **⚠️ bullmq pins ioredis EXACTLY (`"5.10.1"`) and loads its own nested copy**, not the app's root
    5.11.1 — so the behaviour was verified against *that* copy, and the spec resolves ioredis **through
    bullmq** rather than importing the root one. That also sidesteps a type clash: the two copies'
    `RedisOptions` are nominally incompatible (`Connector` has protected members), which is what made the
    first version of the spec fail to compile — **"Tests: 0 total" again**.
  - **The spec mirrors bullmq's own `const { url, ...rest } = opts; url ? new Redis(url, rest) : new
    Redis(rest)`**, keeping BOTH branches: the bug lived in the `else` one, so a test that only took the
    `url` branch would pass against the broken code. `lazyConnect` resolves every option without opening a
    socket, and the helper asserts `status === 'wait'` so the harness itself can't start depending on a
    reachable Redis.
  - **Verified against a real TLS Redis, not just unit tests** (redis-server 7.0.15 with `--tls-port`, a
    self-signed cert, and the password `p@ss/word` — both characters that break percent-encoding): the
    real `bullmq` `Queue` **connected and registered a repeatable job over `rediss://`**, while the old
    hand-parsed options **never connected** (12s timeout, no error). Then the real API booted against it
    with `SCHEDULER_ENABLED=true` → `repeatable money + session + comms + ops jobs registered` and
    `ZCARD bull:sessions:repeat` = **12**.
  - **Probed adversarially:** restoring the old parser fails exactly 4 of the 7 cases — TLS, password
    decoding, username and `family=6` — while the three the old code did get right (plain `redis://`,
    host/port/db, `maxRetriesPerRequest`) still pass.
  - **Sweep:** `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **459**, shared 97, admin 46,
    mobile-core 75, site 8, scripts 16) · **full e2e 31 suites / 331 tests** (run against a
    password-bearing `redis://:p%40ss%2Fword@…` URL, which exercises `RedisService` too) · `pnpm build`.

- **Two findings from the hosting review, fixed (DONE).** Both surfaced while researching hosts rather than
  while writing features, which is why neither had a test: one was a stored-XSS path against the admins who
  review KYC, the other a limiter that silently weakens the moment you scale. **No schema change** — and
  `teacher_documents` has no content-type column, so the fix deliberately lands at the entrance rather than
  inventing one.
  - **`POST /storage/uploads` accepted ANY content type.** `CreateUploadDto.contentType` was
    `@IsOptional() @IsString() @MaxLength(127)` with no allowlist, so a registered teacher could declare
    `text/html` and have a reviewing admin's browser execute it from the storage origin. KYC downloads
    (`teachers.service.ts:751`) pass no type, so no `ResponseContentType` pin either. (`rel="noreferrer"` on
    the console's View link implies `noopener`, so it was credible phishing rather than session theft — but
    the photo path already did this correctly and KYC had neither half.)
  - **⚠️ MY FIRST FIX WAS BUILT ON A FALSE PREMISE, AND THE ALLOWLIST ALONE DOES NOTHING.** I shipped the
    allowlist asserting — in the commit message, in four code comments and in this file — that "SigV4 signs
    `content-type` onto the PUT, so it is the type object storage stores". **It does not.** Measured by
    generating the real URL through this repo's own `StorageService` and reading the query string:
    `X-Amz-SignedHeaders=host` alone, and the signature is **byte-identical with and without `ContentType`** —
    the presigner *drops* it. So `ContentType` on a `PutObjectCommand` was doing literally nothing, and a
    client could ask for an `image/jpeg` URL and then PUT `text/html` to it. The allowlist bounded only what
    a client **declared to our API**; the stored-XSS path stayed wide open. **Rule: never assert a security
    property of a signing library without reading what it actually emitted.**
  - **The real fix is `signableHeaders: new Set(['content-type'])`**, which puts the type in the canonical
    request so the signature varies with it. Proven with a verifier that recomputes the signature the way a
    real S3 server does — and which **first reproduces the SDK's own signature**, so the assertions aren't
    just testing my own arithmetic. Before: `text/html`, `image/svg+xml` and *no type at all* were all
    accepted. After: only the signed type is.
  - **This needs no cooperation from the provider**, which is why it beats the download-side pin: signed-header
    verification is mandatory to SigV4 correctness (a store that skipped it would accept forged signatures
    generally), whereas `response-content-type` is an optional *feature* R2 reportedly ignores.
  - **The cost is byte-for-byte agreement, handled structurally.** A signed type pins the exact string, so
    `IMAGE/JPEG` would 403 against a URL signed for `image/jpeg`. `getSignedUploadUrl` therefore normalises
    (trim + lower-case) and **returns the type it signed** (`SignedUpload.contentType`), and the client sends
    *that* back rather than its own — so the two cannot drift. Verified the native paths forward the header
    verbatim before shipping: `expo-file-system` builds the BINARY_CONTENT body with `asRequestBody(null)` on
    Android (so OkHttp's `BridgeInterceptor`, which overwrites `Content-Type` from a body that declares one,
    leaves ours alone) and only overrides it for **multipart** on iOS.
  - **⚠️ The e2e could not have caught any of this and still can't** *(it can since — the e2e fake S3 verifies
    signatures; see "Dependabot triage — 12 advisories down to 9")*: `s3rver` verifies no signature at all, so
    a PUT with the wrong type succeeds there either way. The regression detector is
    `src/storage/storage.service.spec.ts` (7 cases), the only place in the suite that does signature math.
    Probed: removing `signableHeaders` fails 5 of its 7.
  - **Claim-time `HeadObject` deliberately NOT added.** It looked like the provider-independent backstop, but
    the e2e fabricates keys that were never uploaded (`uploads/x/ghana_card_front`), so it would either mean
    rewriting fixtures across suites or allowing a 404 — and allowing 404 hands an attacker the ordering
    "claim the key, then upload markup to it", defeating its own purpose. Signing closes that ordering too.
  - **The allowlist is still necessary, just not sufficient.** It is what decides *which* type may be signed.
    New shared
    `UPLOAD_CONTENT_TYPES` + `isUploadContentType` (`packages/shared/src/storage.ts`), enforced by a custom
    `@IsUploadContentType()` (mirrors `@IsGeohashCell`) so matching is **case-insensitive** — MIME types are
    case-insensitive per RFC 2045 §5.1 and a device reporting `IMAGE/JPEG` is an upload, not an attack.
    `contentType` is now **required**: omitting it would store an object of unknown type, the same hazard one
    step removed. `StorageService.getSignedUploadUrl(key, contentType)` took the parameter from optional to
    required as the structural half.
  - **The list is a SUPERSET of both flows, deliberately.** Profile photos share this endpoint, so the photo
    types are spread in rather than retyped (adding a photo format cannot silently fail to upload; photos are
    narrowed again to `PROFILE_PHOTO_CONTENT_TYPES` when the key is claimed). The KYC document picker offers
    `image/*`, so `image/gif|bmp|tiff` are allowed too — none render as markup, and refusing them would block
    a tutor's verification over a file format. `application/octet-stream` is allowed because the picker falls
    back to it when a device reports no MIME type, and browsers download rather than render it.
    `text/html`, `image/svg+xml`, `application/xhtml+xml` and `text/xml` are the ones that matter, and
    deny-by-default keeps the next one out without anyone having to think of it first.
  - **The download-side comment was overstating the protection** and is corrected: `ResponseContentType` is an
    *advisory* override that some S3-compatible stores reportedly ignore on presigned GETs (Cloudflare R2
    among them), and a URL carrying `response-*` params still validates either way because they are part of
    the canonical query string both signer and verifier compute — so a store that ignores them fails
    **silently**. The signed upload type is the load-bearing control; the pin is the belt to its braces.
  - **⚠️ Known limit, stated plainly:** this protects everything uploaded from now on. Any document stored
    *before* this change keeps whatever type was declared at the time. Closing that needs either a
    content-type column on `teacher_documents` (a migration — ask first, per the schema rule) or a HeadObject
    probe at download-minting time; neither was taken unilaterally.
  - **HTTP rate limits were per-process.** `ThrottlerModule` was configured with `throttlers:` and no
    `storage:`, so it used the default in-memory `Map`: the global 60/min, `POST /ussd` 20/min and
    student-join 10/min were **per instance**, and a restart forgot every counter. Invisible only because the
    in-process scheduler pins `numInstances: 1`. New **`RedisThrottlerStorage`** (`api/src/common/`) puts them
    in Redis, where the SMS budget and OTP daily cap already were. **No new dep** —
    `nestjs-throttler-storage-redis` exists but the house pattern is a small service over the shared ioredis
    client (`SmsRateLimiter`), and this is ~40 lines of Lua and glue.
  - **Lua for atomicity**, because INCR → read PTTL → maybe SET block is three round trips two concurrent
    requests interleave, which is the one race a rate limiter must not have. **Units are the trap**: `ttl` and
    `blockDuration` arrive in **milliseconds** but `timeToExpire`/`timeToBlockExpire` must be returned in
    **seconds** — the guard puts the latter straight into `Retry-After`. Verified against the built-in
    `ThrottlerStorageService` (`Math.ceil((expiresAt - now) / 1000)`), and `blockDuration` confirmed to default
    to `ttl` in the guard. A blocked key does **not** count further hits, mirroring the in-memory storage —
    otherwise a client hammering during a block re-arms it forever.
  - **It FAILS OPEN**, deliberately: the guard throws on `isBlocked`, so a throwing storage would turn a Redis
    blip into a 500 on **every route**. The limiter is protective, not correctness-critical, and the abuse it
    guards is mostly dead during such an outage anyway (OTP challenges live in the same Redis). Same reasoning
    as the re-consent gate and the treasury pre-check.
  - **⚠️ The existing 429 test could not have caught this**, and that is the lesson: `phase8.e2e`'s
    student-join 429 passes with EITHER storage. Nothing failed if someone dropped `storage:` from
    `app.module` — the same hand-maintained-copy drift this codebase keeps fixing — so a **wiring assertion**
    now pins `app.get(ThrottlerStorage)` to `RedisThrottlerStorage`. Probed: removing the wiring fails exactly
    that one test while the 429 test still passes.
  - **Client:** `putToSignedUrl` pre-checks with the shared `isUploadContentType` so an unsupported file says
    so in words instead of surfacing as a bare 400 after the picker has closed (the server stays the gate,
    same pattern as the onboarding rate-band pre-validation), and PUTs with the **server-returned**
    `contentType`, never its own.
  - **⚠️ How the false premise was caught, because the mechanism matters more than the bug:** an adversarial
    review raised it as CRITICAL and the harness filed it under `refuted` — but **6 of its 7 agents had died
    on a weekly usage limit** and both refutations read `"why_not": "verifier did not return"`. A verifier
    that died has not refuted anything. This is the third time in this file a failed run's empty/negative
    summary has looked like a clean result ("Tests: 0 total", the #130 `confirmed: []`). **Always read the
    per-finding vote count and the failure list before believing a review.**
  - **Proved on TWO REAL API PROCESSES**, not just in tests, and the first run was an accidental control:
    `api/dist` was stale, so it ran the OLD code and allowed **40 requests against a 30/min route limit**
    (20 on each instance) with **zero throttle keys in Redis** — the bug, live. Rebuilt and re-run against
    the same Redis: instance A allowed 20, instance B allowed 10 and **refused 10**, for **exactly 30**
    across both. Instance B was refused on a budget instance A had spent, which is what "shared" means.
    (`GET /support` carries `@Throttle({ limit: 30 })` and is public and side-effect free.)
    **Lesson: `pnpm typecheck` does not emit — a dist-based check after a source edit is testing the old
    build.** Confirmed by `grep -c RedisThrottlerStorage api/dist/app.module.js` returning 0.
  - **Verified:** new `storage.service.spec` (**7** — the signature math: reproduces the SDK's own signature
    first, `content-type` present in `X-Amz-SignedHeaders`, `text/html`/`image/svg+xml`/omitted all refused,
    two types give two signatures, normalisation round-trips, allowlist enforced at the service) ·
    `redis-throttler.storage.spec` (5 — ms→s conversion, key namespacing, fail-open, no negative
    `Retry-After`) · new `throttler-storage.e2e-spec` (5, **against a real Redis** because a fake cannot
    execute Lua and a canned tuple would pass against a broken script — shared counting across two
    connections, no re-arming while blocked, release after the block, self-expiry, per-throttler isolation) ·
    `storage.e2e` **2 → 13** (each markup type refused, missing type refused, the five real-world types still
    accepted, odd-cased MIME accepted + the normalised type echoed) · `phase8.e2e` +1 wiring assertion.
    **Probed adversarially:** removing `signableHeaders` fails exactly 5 of the 7 signing cases; defeating
    the allowlist fails exactly the 4 markup tests; dropping the throttler wiring fails exactly 1. Full sweep
    — `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **471**, shared 97, admin 46,
    mobile-core 75, site 8) · **full e2e 32 suites / 348 tests**.

- **The Redis throttler put Redis on every request, including the health check (regression fixed; DONE).**
  Asked "can I still run it on Render?", the deploy answer is yes — the throttler commit touches no
  migration, no env var, no dependency, no Dockerfile and no `render.yaml`. But checking it properly turned
  up a **regression I had introduced two commits earlier**, and it is the kind that only shows up in an
  incident. **No migration.**
  - **The throttler guard is a global `APP_GUARD`, so since it moved to Redis EVERY route asks Redis a
    question first — `/health` included.** ioredis has **no default `commandTimeout`**, and
    `maxRetriesPerRequest` does not cover this: that governs a connection ioredis KNOWS is down. A failover,
    a partition or an overloaded instance all present as a socket that is open and simply silent, and a
    command issued to one of those **never settles**. Measured on the real compiled API behind a TCP
    blackhole: `/health` and `/support` returned **nothing at all for 20s**, where the parent commit served
    both in ~10ms. `render.yaml` sets `healthCheckPath: /health/ready`, so that turns a merely *degraded*
    Redis into a service the host takes out of rotation entirely.
  - **The counterfactual is what made it mine:** identical blackhole, parent commit → `/health` 200 in 12ms,
    `/support` 200 in 5ms. Mine → no response.
  - **A `commandTimeout` alone is only half a fix, and the half that is easy to ship.** It converts "hangs
    forever" into "**degraded forever**": ioredis rejects the command client-side but keeps the socket, with
    the un-answered command still at the head of its queue, so every later reply is matched to the wrong
    request. Measured: every request still took exactly 2.0s **36 seconds after the fault was lifted**. The
    client never notices — it stays `'ready'` throughout.
  - **So `healOnCommandTimeout` wraps `sendCommand`** (Redis.ts funnels every command through it, confirmed
    in the installed source) and calls **`disconnect(true)`** — the no-arg form sets `manuallyClosing` and
    would stop reconnection, the boolean form leaves ioredis's own retry strategy to build a fresh, in-sync
    connection. A timeout **cannot** reach `reconnectOnError`: that only sees error *replies* from the
    server, and `Command.setTimeout` rejects locally with a plain `new Error('Command timed out')`.
    Observing must not consume — the caller keeps the original rejection and the derived promise is caught —
    and the reconnect is guarded on `status === 'ready'` so an outage that times out every in-flight command
    does not tear down the replacement as fast as it is built.
  - **Verified on the real compiled API**, not only in tests: `/support` 11ms healthy → **2.0s** with Redis
    silent (failing open, not hanging) → **4.7ms** once the fault lifted, with rate limiting counting in
    Redis again and `Redis command timed out; reconnecting to resynchronise` in the log.
  - **⚠️ My first version of the heal test was VACUOUS, and the probe is the only reason I know.** It
    asserted the client returns to `'ready'` — which is trivially true when nothing ever disconnects, so it
    **passed with the reconnect removed**. The property that actually separates the two is whether the
    socket was *rebuilt*, so it now awaits a **`'reconnecting'` event**. Re-probed: removing the reconnect
    fails exactly that test; removing the `commandTimeout` fails both.
  - **Also rejected a test that looked stronger and was really testing my own fault injector:** asserting
    the connection is *usable* again failed through a hand-rolled TCP proxy while the real API healed fine.
    Where a harness and the real thing disagree, say which one you trust and why, in the test.
  - **⚠️ `DEBUG SLEEP` is disabled by default** (`enable-debug-command`), so the obvious way to simulate a
    stalled Redis silently does nothing — my first attempt "passed" because the server was never blocked.
    A TCP proxy that accepts and stops relaying is the honest injector.
  - **Verified:** new `redis-resilience.e2e-spec` (2, against real Redis behind a fault injector) · full
    sweep `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api 471, shared 97, admin 46, mobile-core 75,
    site 8, scripts 17) · **full e2e 33 suites / 350 tests**.
  - **⚠️ FLAGGED, NOT FIXED — two pre-existing issues found by the same pass, both needing a decision:**
    - **Every user shares ONE rate-limit budget.** *(✅ resolved since — `TRUST_PROXY_HOPS`; see "`trust proxy` set".
      The checksum item below is still open.)* `@nestjs/throttler`'s tracker is `req.ip`, and there is **no
      `trust proxy`** anywhere in the API — so behind Render's edge every request carries the proxy's address. Proved
      against the running API: four requests with four different `X-Forwarded-For` values produced **one key with four
      hits**. The global 60/min is therefore a platform-wide cap, not a per-user one, and one busy client 429s
      everyone. Pre-existing and unchanged in severity at one instance (it was equally collapsed in memory before), so
      it is not a regression — but the limiter is close to useless until `app.set('trust proxy', 1)` is added, and the
      right hop count depends on whether anything else (Cloudflare, say) ever sits in front.
    - *(✅ fixed since — `WHEN_REQUIRED` applied; see "Four loose ends from the open-items list")*
      **Every presigned PUT carries `x-amz-checksum-crc32=AAAAAA==`** — the CRC32 of a zero-byte body,
      because the pinned SDK defaults `requestChecksumCalculation` to `WHEN_SUPPORTED` and a presigned PUT
      has no body at signing time. R2 is reported to reject exactly this. Present on the parent commit too,
      and latent only because object storage has never been exercised against R2 (still unchecked on the
      go-live list). Verified locally that `requestChecksumCalculation: 'WHEN_REQUIRED'` drops both checksum
      params while leaving `content-type;host` signed. Not applied unilaterally: it changes signing on the
      KYC path and cannot be tested here against real R2. **If the first live upload fails, check this
      before suspecting the content-type change** — a 501/400 naming the checksum is this; a 403
      `SignatureDoesNotMatch` would be the content type.
  - **⚠️ Method note, fourth occurrence:** the verification workflow lost **7 of 14 agents** to a session
    limit — and they were **all the verifiers**, so `confirmedBlockers: []` meant nothing. The real output
    was the four investigators' raw findings, two of which were serious and both of which I re-proved from
    scratch before acting. **Read the failures list before believing an empty result.**

- **Dependabot triage — 102 advisories down to 25 (DONE).** GitHub reported 94 open alerts (4 critical, 56
  high) on `main`, far above the "effectively closed" state the last triage left. The Dependabot REST API is
  403 for this session's credential, so the triage ran off `pnpm audit` locally instead — which is better
  anyway, because it gives the **dependency path** for each advisory, and the path is what decides
  reachability. 101 advisories across 39 modules. **No code change** — overrides plus two in-range direct bumps.
  - **The one genuinely reachable finding was `qs`.** Its audit path reads `api>supertest>superagent>qs`,
    which looks like test-only — but `express@5.2.1` declares `qs: ^6.14.0` and `body-parser@2.2.1` declares
    `qs: ^6.15.2`, so it parses **every query string and urlencoded body on the public API**. The two
    advisories (array-limit bypass via bracket-key comma parsing; DoS via attacker-controlled `isBuffer`)
    were live. 6.15.2 → **6.16.0**, in-major. **Lesson: one audit path is not the whole story — check the
    runtime parent's own `dependencies` before calling a module test-only.**
  - **`proxy-addr` is CRITICAL by label and NOT reachable here**, established from the advisory text plus the
    installed source rather than assumed. It bites only when an app configures a `trust proxy` **subnet** in
    IPv4-mapped IPv6 form with a short prefix; we set no `trust proxy` at all, so Express compiles the trust
    fn from `false` and `alladdrs` truncates to the socket address without ever running the subnet matcher.
    Bumped 2.0.7 → **2.0.8** anyway: it is free, and it de-risks the still-open `trust proxy` item (adding
    `app.set('trust proxy', 1)` uses a hop count, not a subnet, so that remedy is unaffected either way).
  - **`react-router-dom` 6.30.4 → 6.30.6** clears an open-redirect→XSS that genuinely **ships to the admin
    browser**. The other two `react-router` advisories need **v7** — a framework major under a pinned parent,
    so left. **`typeorm` 0.3.30 → 0.3.31**: the advisory is `migration:generate` template-literal injection
    and we never run it (custom checksum-guarded SQL runner), but it is an in-range patch on a direct dep.
  - **The rule from the last triage still holds and decided every call:** only override a transitive when the
    bump stays **within the parent's expected major**, and use **scoped keys** (`pkg@major`) where several
    majors coexist. 21 overrides added or raised; `multer` 2.2.0→2.4.0 (still unreachable — presigned
    direct-to-S3, no `FileInterceptor` anywhere) and `fast-copy` 3.0.2→3.1.0 (`api>pino-pretty`, a **prod**
    dependency, not dev as its name suggests).
  - **⚠️ Two traps hit while doing it.** (1) Computing "highest patched version per module" with an `awk`
    string max put `brace-expansion@5` at **5.0.9** when the real target is **5.0.12** — lexicographic
    comparison breaks on multi-digit patch numbers. **Never sort versions as strings.** (2) Round-tripping
    `package.json` through `JSON.parse`/`stringify` silently rewrote `"Sua — …"` to a literal em-dash,
    and the obvious fix double-escaped it; the output now re-escapes non-ASCII so the file is byte-identical
    outside the overrides block. **Check `git diff` for collateral damage after any JSON round-trip.**
  - *(the second triage cleared `tinypool`, `vitest`, `@opentelemetry/*`, `react-router`,
    `postcss-selector-parser` and `node-forge` from this list — see "Dependabot triage — 62 advisories down to 13")*
  - **The 25 survivors are all deliberate**, and none is user-facing: **4 have no patch at all** (`braces`,
    `dicer`, `node-forge`, `sprintf-js`), and every other needs a **cross-major jump under a pinned parent**
    — `tinypool` 1→2 and `vitest`/`@vitest/mocker` 3→4 (admin dev), `image-size` 1→2 and `uuid` 7→11 (Expo
    build tooling, not in the app bundle), `@opentelemetry/*` (under `@sentry/node`; needs untrusted W3C
    `baggage`), `fast-xml-parser` 3/4→5 (`s3rver`, a devDependency test mock), `postcss-selector-parser` 6→7
    (tailwind), `react-router` 6→7, and `decode-uri-component` 0.2→0.5 (outside `query-string`'s `^0.2.2`).
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api 471, shared 97, admin 46,
    mobile-core 75, site 8, scripts 17) · `pnpm build` · **full e2e 33 suites / 350 tests**. The e2e matters
    more than usual here: `qs` parses every query string and `proxy-addr` runs on every `req.ip`.

- **Redis commands: the health check and the script body (DONE) — and the real cost measured.** The Upstash
  free tier (500k commands/month) was ~498k gone in ~14 days on a platform with **no users**. Two fixes, both
  approved; **no migration, no behaviour change**.
  - **`@SkipThrottle()` on the health controller.** The throttler is a global `APP_GUARD` backed by Redis, so
    since it moved off the in-memory Map **every** request costs a Redis round trip — `/health` included.
    Render polls `healthCheckPath` about every 5s and **the interval is not configurable**: ~17,280/day,
    ~518k/month, on its own more than the whole free tier.
  - **The correctness half matters more than the cost.** `trust proxy` is unset, so the throttler's tracker
    (`req.ip`) is the edge proxy's address for EVERY caller — one shared bucket. Render's own prober therefore
    spends ~12 of the global 60/min before a single user arrives, and if real traffic pushed that bucket over,
    **the health check itself would 429** — Render drops an instance from rotation after 15s of failures and
    restarts the service after 60s. A rate limiter that can restart the service it protects is worse than none,
    and there is nothing to protect: it is the host's own prober and liveness does no work.
  - **`defineCommand` instead of `eval`.** `client.eval(INCREMENT, …)` re-sent the whole **1,173-byte** script
    on every rate-limit check. ioredis sends the full EVAL **once per socket** to prime the server's script
    cache (tracked in a `WeakSet` keyed on the socket) and the 40-char sha thereafter, re-priming on `NOSCRIPT`
    — so it composes with the `healOnCommandTimeout` reconnect: a fresh socket simply primes once more. The
    command is read off the client **at call time**, not cached as a bound reference.
  - **The unit fake now models `defineCommand` and deliberately exposes NO `eval`**, so a regression back to
    `client.eval` fails loudly instead of passing quietly. The e2e asserts the wire itself via
    `INFO commandstats` (`cmdstat_eval` ≤ 1, `cmdstat_evalsha` ≥ 4) — Redis counts the OUTER call, so
    Lua-internal commands do not muddy it. Probed: reverting to `.eval()` fails exactly 4 of the 7 unit cases
    and the e2e one.
  - **⚠️ MEASURED, AND THE TWO FIXES ARE NOT ENOUGH.** With the scheduler on, zero users and **zero HTTP
    traffic**, `MONITOR` (splitting real client commands from `[0 lua]` internals) records **49 commands per
    120s = ~35,280/day ≈ 1.06M/month** — one `sessions` queue, one worker: ~26 `evalsha`, ~19 `bzpopmin`, 2
    `eval`. That matches the observed 498k/14 days (35,571/day) almost exactly, so **BullMQ's idle polling is
    essentially the entire bill** and the health check had barely begun to contribute (the throttler only moved
    to Redis recently; before that health checks cost nothing).
  - **`drainDelay` is NOT the knob.** Raising it 5s → 60s cut idle traffic only 49 → 40 per 120s (bzpopmin
    19 → 17): BullMQ wakes on the delayed-set marker, not merely the drain timeout, so the floor is structural.
    **Do not "fix" this by tuning it.** The options are: move the queue's Redis to a non-metered instance
    (Render Key Value), replace BullMQ with in-process scheduling (every job already lives in a
    directly-tested service — the queue is only a trigger, and `render.yaml` pins `numInstances: 1`, so the
    distributed queue is currently buying nothing), or pay Upstash (~$2/month at this rate). **Not decided.**
    *(✅ decided — see "BullMQ dropped for an in-process scheduler")*
  - **⚠️ Also still open (pre-existing, flagged before):** *(✅ resolved since — see "`trust proxy` set")*
    `app.set('trust proxy', 1)` is still unset, so every caller shares one rate-limit bucket. Until it is set the
    limiter is close to useless — one busy client 429s everyone. The right hop count depends on whether anything else
    (Cloudflare) ever sits in front.
  - **Verified:** `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **473**, shared 97, admin 46,
    mobile-core 75, site 8, scripts 17) · **full e2e 33 suites / 352 tests** · `pnpm build`.

- **Three unrelated red tests on `main`, fixed in the same pass (DONE).** The sweep above could not be trusted
  until these were cleared; none is from the throttler work.
  - **A find-replace in `044b602` rewrote expectations but not inputs.** `request-origin.spec.ts` and
    `virtual-amendments.e2e-spec.ts` both assert "the join link points at whatever host the request arrived
    on", and the host was changed only on the `expect` side — so each test asserted the helper would **ignore**
    the `x-forwarded-host` it was given. Inputs now match.
  - **`escrow-billing.e2e-spec.ts` is month-boundary dependent.** `statusFor` bills the calendar month
    containing `now`, and the suite seeded its only upcoming session at `dayFromNow(2)` — which on the
    30th/31st lands in NEXT month, so the month under test has nothing due and three tests fail for a reason
    unrelated to billing. Forward offsets are now clamped to the month end; backward ones need no clamp, since
    `unfundedDelivered` is contract-wide, not month-scoped. **It would have failed in CI on the last two days
    of every month.**
  - **⚠️ Not a code bug at all — the 20+ money-engine e2e failures were THIS CONTAINER.** `/root/.bashrc`
    exports a real 48-character `PAYSTACK_SECRET_KEY`, and `setup-e2e`'s `setDefault` deliberately skips any
    var that is already set — so the suite signed webhooks with `sk_test_dummy` while the app verified against
    the real key, 401, and every money test cascaded from there. Run the e2e with those cleared
    (`env -u PAYSTACK_SECRET_KEY -u PAYSTACK_PUBLIC_KEY -u PAYSTACK_WEBHOOK_SECRET -u PAYSTACK_BASE_URL
    -u HUBTEL_BASE_URL -u HUBTEL_SMS_URL`). **A green local e2e depends on the shell not carrying production
    credentials.**
  - **Method note, Nth occurrence:** the first adversarial probe printed **"Tests: 0 total"** — reverting to
    `.eval()` orphaned the `ThrottleScript` type (TS6133), the suite never compiled, and a *filtered* signal
    read like a pass. Probe with `(true as boolean) ? … : …` so every binding stays referenced.

- **BullMQ dropped for an in-process scheduler (DONE).** Approved by the user after the measurement in the
  previous entry: with the scheduler on, no users and **zero HTTP traffic**, BullMQ was spending 49 Redis
  commands every 120s (~1.06M/month) blocking on `BZPOPMIN` and re-running its scheduling scripts — which was
  essentially the entire Upstash bill. **This reverses a locked decision**, so the stack line, the
  architecture doc and the deployment runbook were updated with it. **No migration. Redis is still required**
  for OTP, the refresh allowlist, the HTTP rate limiter, the SMS budget and the alert-dedupe keys.
  - **Measured on the real compiled API, not argued:** booted with `SCHEDULER_ENABLED=true` against real
    Postgres and Redis, `MONITOR` for 130s with no HTTP traffic recorded **one** line — MONITOR's own `OK`
    reply. Sua's idle Redis traffic is now **zero**, against 35,280/day before. Three
    `dispatch-notifications`, one `reminders` and one `timeouts` ran on their slots inside that window, so
    the schedule is live, not merely quiet.
  - **⚠️ `setInterval(fn, every)` would have been a real bug, which is why `nextSlot` exists.** BullMQ anchors
    repeatable jobs to **epoch slots** — confirmed by reading `getNextMillis` out of the installed package and
    then *executing* it: `Math.floor(now/every)*every + every`, so hourly jobs fire on the hour and daily jobs
    at 00:00 UTC. Interval-from-boot would instead mean a service that restarts more often than 24h — a
    deploy, a crash, a host move — runs the four DAILY sweeps (`progress`, `retention`, `advance-contracts`,
    `escrow-billing`) **never**, because the clock restarts before it ever reaches the first fire. The runner
    spec's `fires the daily jobs at the next 00:00 UTC, not 24h after boot` is the regression test for exactly
    that.
  - **A missed slot is deliberately not backfilled**, which is also what BullMQ did. Every job is an
    idempotent catch-up sweep that asks the database what is due, so a slot missed while the process was down
    costs latency and nothing else.
  - **⚠️ The queue was doing more than timing, and one job depended on it.**
    `NotificationsService.dispatchQueued` selects `{ status: 'queued' }` and dispatches with **no atomic
    claim** — so two overlapping sweeps read the same rows and send the same SMS twice. BullMQ's single
    concurrency-1 worker was the only thing preventing that. Dropping the queue without replacing it would
    have been a regression, not a saving. So the port is explicit about each guarantee: timing → `nextSlot`;
    one-job-at-a-time → a promise chain (the four daily jobs share the 00:00 slot, so concurrency would be a
    change, not a port); not stacking a slow job behind itself → a `pending` set standing in for the fixed
    `jobId`; **cross-instance single-flight → a Postgres advisory lock**.
  - **The lock is session-level, not `pg_try_advisory_xact_lock`, on purpose.** A transaction-level lock
    auto-releases, but it needs a transaction open around the whole job — and the jobs run their own
    transactions on their own pooled connections, so the wrapper would not nest with them. It would merely
    hold a connection `idle in transaction` for minutes, pinning a snapshot and blocking vacuum. It is also
    **cheaper than what it replaces**: no table, no migration, no polling, nothing at idle, and it is released
    when the holder's connection closes, so a crashed instance frees it with no lease or heartbeat to tune.
    Everything unexpected skips the tick rather than doubling it.
  - **⚠️ The first lock key was silently broken.** `0x53554153434845` ("SUASCHE") is **2.3e16 — above 2^53**,
    so JavaScript could not carry it precisely and the lock would have been taken on a *different* key than
    intended. Caught by printing `Number.isSafeInteger`. Replaced with Postgres's two-`int4` form
    (`0x53554153` = "SUAS", object 1), which has no precision question at all. **Never put a key larger than
    2^53 in a JS number.**
  - **Three hand-maintained job lists became one.** The queue bootstrap and its processor switch were a
    *separate* table from the admin routes, with a different spelling — `autopayouts` and `notifications`
    against `auto-payouts` and `dispatch-notifications`. Both are gone: `SchedulerJobsService` has one method
    per job, the controller is a thin shell over it, and `JOBS: Record<ScheduledJob, {everyMs, run}>` is the
    single schedule. So an operator triggering a job by hand runs byte-for-byte the code the timer runs, and
    a `Record` over the shared union means a new job cannot ship without both an interval and a runner.
  - **`reconcile` is the one scheduled job with no route**, because `GET /admin/reconciliation` already runs
    the identical check on demand — the scheduled run exists for the periodic alarm. Asserted in both
    directions so nobody "fixes" the asymmetry by deleting the alarm.
  - **`redis-connection.ts` and its 7-case spec were deleted with the queue**, and the bug class they guarded
    is now structurally impossible: there is exactly one Redis connection, built by ioredis from the URL, so
    a second parser cannot disagree with it about TLS, percent-encoded passwords or ACL usernames.
  - **`MAX_TIMER_MS`:** `setTimeout` stores its delay in a signed 32-bit int and anything larger fires
    **immediately**. Nothing here is close (24h max), but a clamp plus a "this wake is not the slot, wait
    again" check is what stops the first weekly job from becoming a hot loop.
  - **Verified:** `job-schedule.spec` (5, fixtures taken from BullMQ's own output before the dep was removed)
    · `scheduler.runner.spec` (9, fake timers; the fake job service is built from the REAL class prototype so
    a renamed method cannot leave a job calling nothing) · `admin-scheduler.routes.spec` 2 → 5 ·
    **`scheduler-lock.e2e-spec` (4, against real Postgres** — a fake cannot prove a lock excludes anything;
    it asserts peak concurrency 1, hand-off, release-on-throw, and that the lock is visible in `pg_locks`).
    **Probed adversarially — five probes, each failing exactly its own test:** defeating the lock → the
    concurrency e2e; interval-from-boot → the daily-jobs test; running without the chain → the
    one-at-a-time test; dropping the `pending` guard → the stacking test; letting a job's error escape →
    the keeps-running test.
  - **Full sweep:** `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **483**, shared 97, admin 46,
    mobile-core 75, site 8, scripts 17) · **full e2e 34 suites / 356 tests** · `pnpm build` ·
    `pnpm install --frozen-lockfile` clean (the Docker image builds with it).
  - **Method note, Nth occurrence:** the runner spec first printed **"Tests: 0 total"** — an unused `JOBS`
    import (TS6133) stopped it compiling, and a *filtered* signal reads like a pass. It became the
    `wires every job to its own distinct service method` test, which catches a copy-paste in the job table.

- **`trust proxy` set, so a rate limit identifies the CALLER — and every consent record stops storing the
  proxy's address (DONE).** The defect was flagged twice in this file and never fixed: `app.set('trust
  proxy', …)` was never called anywhere, and `@nestjs/throttler`'s tracker is literally `return req.ip`
  (`throttler.guard.js:141`) — so behind Render's edge **every caller resolved to the proxy's address**.
  Measured on the running API before the change: four requests with four different `X-Forwarded-For` values
  produced **one key with four hits**. The global 60/min was a platform-wide cap, not a per-user one, and one
  busy client 429s everyone. **No migration.**
  - **⚠️ The limiter was the SMALLER half.** Tracing `req.ip` found **five `@Ip()` consumers and every one of
    them is consent evidence**: registration consent (`POST /auth/otp/verify`), re-consent, child-data consent
    (`POST /parents/me/wards`), `kyc_processing` (`PUT /teachers/me/ghana-card`) and the child-safety
    signature (`POST /teachers/me/safety-declaration`) — landing in `consents.source_ip` and
    `safety_declarations.signature_ip`. So every consent row on the platform recorded the **edge proxy**,
    identical for every user: a column kept as Act 843 evidence that proved nothing about who consented.
  - **⚠️ Getting the hop count wrong in the OTHER direction turns the fix into a vulnerability, so the
    semantics were measured against a real Express app before any code was written.** A numeric `trust proxy`
    trusts exactly N hops **closest to the server**. Too LOW → the collapse above. Too HIGH → a client
    prepends its own `X-Forwarded-For` and is believed, so it both evades its own limit **and can pin the
    bucket of any address it names**, 429-ing someone else. With the count correct a forged prefix is simply
    ignored. Hence **`TRUST_PROXY_HOPS` defaults to 0** — "I do not know my topology" can only safely mean
    "trust nothing" — and `render.yaml` sets **1** explicitly, with a comment that a CDN in front makes it 2.
    `trust-proxy.spec.ts` carries the overcount case as an **executable warning**, labelled a HAZARD rather
    than an endorsement.
  - **The helper is shared because `createTestApp` is a hand-maintained partial copy of `bootstrap()`.**
    `applyProxyTrust`/`logProxyTrust` live in `api/src/common/trust-proxy.ts` and are called by **both**, so
    the e2e exercises the real resolution of `req.ip` instead of a test-only default — a security control
    applied only inside `bootstrap()` is structurally untestable by the e2e, which is the same
    hand-maintained-copy shape this codebase keeps fixing. `setup-e2e` pins `TRUST_PROXY_HOPS=1`.
  - **It is applied before `helmet()`**, i.e. before anything reads `req.ip`. At 0 the startup log says so,
    and **warns** in production rather than passing silently — the failure is invisible from the outside.
  - **Corrected a comment this made false:** the `@SkipThrottle()` note on the health controller asserted
    "`trust proxy` is not set". The cost and liveness arguments for skipping stand (a 429 on `/health/ready`
    would take the instance out of rotation after 15s and restart the service after 60s — a limiter that can
    restart the service it protects), so only the stale premise changed.
  - **Verified on TWO REAL API PROCESSES**, not only in tests, with the same three requests each time —
    `203.0.113.9`, then a forged `66.66.66.66, 203.0.113.9`, then `198.51.100.7`: at **hops=1** Redis held
    **2 buckets with hits 1 and 2** (the forged prefix landed in the honest caller's bucket — non-spoofability
    end to end); at **hops=0**, **1 bucket with 3 hits** — the old behaviour, reproduced.
  - **Probed adversarially:** making `applyProxyTrust` a no-op fails **exactly 4 unit + 1 e2e** tests and
    nothing else moves.
  - **Verified:** `trust-proxy.spec` (8 — real Express through the real helper via supertest: XFF ignored at
    0, caller resolved at 1, **not spoofable when the count is right**, socket fallback with no header, one
    entry walked back per hop, the overcount HAZARD, plus 2 log cases) · `phase8.e2e` 12 → **13** (three
    requests across two caller addresses leave hit counts `[1, 2]` — the repeat caller shares its own
    bucket). Full sweep: `pnpm -r typecheck` (7) · `pnpm lint` (7) · unit (api **491**, shared 97, admin 46,
    mobile-core 75, site 8, scripts 17) · **full e2e 34 suites / 357 tests** · `pnpm build`.
  - **⚠️ The count must track the topology.** It is one number in `render.yaml`; put Cloudflare or any other
    proxy in front of Render and it becomes 2, or the forgery window reopens.

- **The month-end test fix was itself time-of-day dependent (DONE), and the live deployment state recorded.**
  `escrow-billing.e2e-spec` went red on `main` within minutes of the scheduler merge — and the clue was the
  timestamp, not the diff. The two PR runs passed at **01:04 and 01:29 UTC on 31 Oct**; the push run failed at
  **13:19 UTC the same day, same commit**. **No code change outside the spec.**
  - **⚠️ I had "fixed" this flake one commit earlier and only moved the window.** The clamp pinned a forward
    offset to `Date.UTC(y, m+1, 0, 12, 0, 0)` — **midday** on the last day — so from 12:00 UTC on the 31st the
    month's only session was seeded **in the past**. That is not a rounding error: `statusFor` marks a month
    whose first session has passed as **`overdue`** (`escrow-lifecycle.service.ts:145`), so the sweep chases
    instead of reminding and `reminded` comes back **0** where the test wants 1. The suite tested a different
    billing state than it claims to.
  - **Reproduced before touching anything**, on the real clock: 1 failed / 12 passed, identical to CI, with
    `dayFromNow(2)` evaluating to `2026-10-31T12:00:00Z` against a `now` of `13:33`.
  - **The load-bearing fix is the clock, not the clamp.** `sweep(now: Date = new Date())` and
    `statusFor(contractId, now)` already accept an injectable clock — that is how the scheduler drives them —
    but the test went through `POST /admin/scheduler/escrow-billing`, which can only ever sweep from the wall
    clock. The case now resolves the month's own session and sweeps from **two days before it**, clamped to
    that session's month start so a sweep can never bill a month the session is not in. "Due" is then pinned
    by construction on any date. The route keeps its coverage from the pause/resume cases in the same file.
  - **The clamp was fixed too, to `23:59` of the last day**, so the fixture still *means* what it says (an
    upcoming session is upcoming) rather than merely passing. On its own that would still leave a ~60-second
    hole at the very end of a month; the clock injection is what closes it.
  - **Probed adversarially, and the probe is the interesting part:** forcing `monthEnd()` to return an hour in
    the PAST — exactly the final-minute-of-month state no real clock here could produce — the suite is
    **13/13**. So the dependence on the session being future in real time is genuinely gone, not narrowed.
    A pure-arithmetic sweep over nine boundary instants (1st 00:00, 30th 23:00, 31st 00:30 / 13:33 / 23:58 /
    23:59:30, 28 Feb, 31 Dec) confirms the seeded session is **in-month on every one** and the derived sweep
    clock is valid on every one.
  - **⚠️ "Tests: 0 total" struck again, and read as a FAILURE this time.** The first probe deleted the only
    use of `MONTH_END_MARGIN_MS`, so TS6133 stopped the suite compiling and Jest printed *"1 failed, 0 total"* —
    which looks like a result and is not one. Re-run as `(true as boolean) ? probe : real` so every binding
    stays referenced. **Read `Tests:` and `Test Suites:` together; 0 total is never evidence either way.**
  - **Deployment state, verified against the live API on 2026-10-31** (so nobody re-does settings that are
    already in place): `TRUST_PROXY_HOPS=1` is set on Render and the service boots clean on it;
    `POLICY_VERSION_TERMS`/`PRIVACY` serve **2026-09-10**, matching the `docs/legal` front matter; all three
    `SUPPORT_*` vars are live (`GET /support` → `available: true`). The new code is confirmed deployed by a
    behavioural probe rather than assumption — `/health` returns **no** `x-ratelimit-*` headers (the
    `@SkipThrottle()` from this batch) while `/support` returns `x-ratelimit-limit: 30`, so the throttler is
    bypassed exactly where intended and still counting everywhere else.
  - *(superseded: the database is on **Supabase's session pooler** now — port 5432, where the session-level lock is
    safe; the transaction pooler on 6543 is the one to avoid, and the API warns at boot if it is used — see "Render's
    Blueprint kept overwriting the database URL")* **`DATABASE_URL` is Render's own Postgres** (`dpg-…-a`, no port,
    no pooler parameter), i.e. a direct
    internal connection in session mode — **not** a transaction-mode pooler. That settles the one real risk the
    in-process scheduler carried: `pg_try_advisory_lock` is session-scoped, so behind a transaction pooler the
    unlock could land on a different backend, leak the lock and leave every later job **silently skipped**.
    On this connection it is safe. **If the database ever moves to a pooled endpoint (Supabase's transaction
    pooler among them), the scheduler lock must be revisited before the move.**
  - **Still genuinely open, unchanged:** the **teacher** app has no Android Maps key (the parent app does) *(it has
    one since, but billing on `sua-gh` is disabled, so both apps' maps stay gated — see the next entry)*; Paystack
    settlement must be set to **MANUAL** with its dashboard callback URL left **blank**; and the four emergency
    contact numbers still need confirming against their publishing bodies.

- **The teacher app has its Maps key — and the map is gated off in BOTH apps, because the project has no
  billing (DONE).** Asked to "add the maps key for the teacher app", which is one line. Probing the key
  first turned up something larger. **Client + config only; no API change.**
  - **⚠️ The key's Google Cloud project has BILLING DISABLED.** A read-only probe of the committed key
    (`maps.googleapis.com/maps/api/geocode/json`) answers *"You must enable Billing on the Google Cloud
    Project"* — a **project-level** refusal, not an API-level one. Google's own Android setup page lists
    enabling billing beside obtaining the key as required before a map can be added to an app. So the Maps
    SDK cannot render for **either** app today, and the **parent app has been shipping a key with the gate
    flipped on since the meeting-point work** — its map has most likely never worked. CLAUDE.md already
    recorded that it was never verified on-device (`expo-maps` has no web build and no Expo Go support), so
    nothing would have caught it. *The exact on-device symptom (grey tiles) is from the SDK's documented
    behaviour and the repo's own prior note, not from a source I could confirm in this session.*
  - **This is why pasting the key in would have made the tutor app WORSE**, and the gate's own comment says
    so: `mapsKeyConfigured()` was `!!apiKey`, so any non-empty string flipped the map on, and the code
    directly above it explains that "a silent dead box is exactly what the gate exists to prevent". A key
    proves a string was pasted; it proves nothing about billing or about restrictions.
  - **Decision (user, 2026-10): add the key but keep the map gated.** New
    **`expo.extra.androidMapsEnabled`**, `false` in both apps, and the gate is now **key AND flag**. The
    flag is a human-set assertion that billing and the key's package/SHA restrictions were actually checked
    for *that* app — neither being observable at runtime. Turning the map on is one line per app once the
    console work is done.
  - **Both apps are gated off, including the parent**, on the existing recorded principle that *"a blank box
    that looks broken is worse than an honest 'use the button above'"*. If the parent map was in fact
    working, re-enabling is that same one line — but the evidence says it was not.
  - **`=== true`, not truthiness.** `app.json` is hand-edited and `"false"` is a truthy string; coercing it
    would turn the typo into a map. A blank-or-whitespace key is likewise treated as no key.
  - **The gate moved to its own module so it could be tested at all.** `meeting/android-maps.ts` is pure and
    RN-free (the house pattern — `billing/prompt.ts`, `discovery/visibility.ts`, `query/load-state.ts`),
    taking the config as an argument; `location-picker.tsx` passes `Constants.expoConfig`. Inside the picker
    it was unreachable from the node test env and so had **no test**, which is how a load-bearing safety
    control had none.
  - **iOS is untouched and must stay that way:** expo-maps renders **Apple** Maps there, which needs no
    Google key, no billing and no Google Cloud API. The gate is Android-scoped (`Platform.OS === 'android'`).
  - **The store runbook was stale and is corrected:** it claimed *"The Teacher app needs no key… renders no
    map"*, which stopped being true when the pin-correction work gave the tutor a picker. It now carries the
    billing blocker and the two console steps (enable billing; restrict the key to **both** packages, each
    with its own release certificate — they are separate EAS projects, so the SHA-1s differ).
  - **Verified:** `android-maps.test.ts` (6 — key-only off, flag-only off, both on, truthy non-boolean off,
    blank/absent key off, null config off) · `store-config.test.mjs` **8 → 9** (both apps carry a
    non-placeholder key; the map is never enabled without one — the value of the flag is deliberately NOT
    asserted, so enabling stays a one-line change). **Probed adversarially:** reverting to the key-only gate
    fails exactly 3 unit cases; enabling the map with the key removed fails exactly 2 config cases with the
    message naming the app. `npx expo config` resolves `extra.androidMapsEnabled: false` plus the key and
    the distinct package for **both** apps, so the flag genuinely reaches `Constants.expoConfig`.
  - **⚠️ NEEDED FROM THE USER:** enable **billing** on `sua-gh`, then restrict the key to
    `com.nesisoftinc.suaparent` **and** `com.nesisoftinc.suatutor` with each app's release SHA-1
    (`eas credentials -p android`), then flip `androidMapsEnabled` to `true` per app. An **unrestricted**
    key is billable by anyone who extracts it from the APK, so restriction is not optional.

- **Website redesign — modelled on Uber's ride page (DONE).** The site read as a *document*, not a landing
  page: no imagery at all, system fonts (not the brand's), one narrow 60rem column, and the most prominent
  elements were greyed-out "coming soon" buttons. Rebuilt on the reference's structure: a dark sticky nav with
  pill links + a CTA, a sticky section-anchor bar, a hero (headline + a **Families / Tutors role switch** +
  illustration), a four-card grid with spot art and pill "Details" buttons, the big coloured explanatory panel
  beside a benefits card (here: escrow), a three-column illustrated feature row, a full-bleed dark section, a
  FAQ accordion, a two-app download section, a sticky mobile CTA, and a four-column footer. **Site-only — no
  API, app or schema change.**
  - **Two deliberate departures from the reference.** Its business-solutions band became the **child-safety**
    section — Sua has no B2B offering, and that is the thing it actually leads on. And the page prints **no
    prices**: tutors set rates per level within published bands and the booking fee comes from `fee_rules`, so
    a number on a static page is a money claim that drifts the first time an operator edits a fee rule. The
    FAQ describes the *shape* of the cost and says the app shows the figure before anything is paid.
  - **Still no JavaScript in the shell.** The role switch is a radio group driven by `:checked ~ .hero`, the FAQ
    is `<details>`, the bars are `position: sticky`. The landing page carries **zero** scripts (tested); the
    help page keeps its one, which fetches the live contacts. **`display:revert` was a trap here:** it reverts
    to the *user-agent* value, not the author rule, so the switched-in hero image came back `inline`.
  - **Illustrations are hand-drawn SVG, as code** (`site/illustrations.mjs`, 12 pieces, ~40 KB): no stock
    licence to track, Ghanaian figures (which a stock library would not get right by accident), diffable, and
    one palette with the apps by construction. Faces carry **one eye and no mouth** on purpose — a hand-drawn
    mouth is where this style turns to clip art. **Every illustration draws its own background plate**: they are
    `<img>`-loaded, so they cannot see the page's CSS variables or `prefers-color-scheme`, and a picture that
    assumed a cream page would sit as a bright rectangle in dark mode. **No `<text>`** — a font named inside an
    `<img>` SVG is not the page's font. Visual iteration found real drawing bugs: a heavily-rounded window
    closed into a **porthole** (now an arch over straight sides), and a figure cropped by the frame read as a
    **cone** until its sides went vertical below the shoulder.
  - **Fonts are self-hosted** (`site/assets/fonts/`, Bricolage + Hanken, **variable** Latin WOFF2, 112 KB, with
    their OFL texts — the licence must travel with the font). **Not the Google Fonts CDN, even though the admin
    uses it:** the admin is behind a login; this is public, and a CDN font sends every visitor's IP to Google —
    on the very page that *is* the privacy policy, whose processor table does not name Google. Same origin also
    saves a DNS lookup, a TLS handshake and a render-blocking stylesheet on the connection this is for. Variable
    fonts need a **weight range** on the `@font-face` or the browser synthesises bold. **The Latin subset has no
    `₵` (U+20B5) — no Google subset of either family does**; the README says so before anyone prints a price.
  - **Link bugs the new tests found** (two inherited from the old shell): the nav's `#how`/`#money`/`#safety`
    were bare anchors on *every* page, so "How it works" on the help page did nothing; the logo and "Home"
    emitted **`href=""`** on root-level pages, so the logo on the help page reloaded the help page; and the
    404 used relative links, so served at a nested URL (`/a/b/c`, which a host does for any unknown path) it
    lost its fonts, logo and nav. `page()` now takes one `root` (`./`, `../`, or `/` for the 404 via
    `absolute: true`), bare anchors only on the page flagged `home`. **Rule: never emit an empty href.**
  - **Bugs only the browser pass found** (typecheck, lint and tests were all green through every one):
    `.band-deep a` (0,1,1) out-specified `.btn-white` (0,1,0), so the white button on the dark band was
    mint-on-white and **unreadable**; anchored sections scrolled **under the two sticky bars** (fixed with
    `scroll-margin-top`, and the anchor bar stands down on phones — two sticky bars is 120px of chrome);
    spot art stretched to 340px tall on a phone; the benefit ticks' hard-coded green sank into the card in
    dark mode (inline SVG *can* follow the theme, so it now does).
  - **Tests 8 → 16.** Links and assets are checked with the **WHATWG URL resolver** — the algorithm a browser
    uses — including anchors that cross pages, plus the 404 **served at nested URLs**; no empty hrefs; no
    third-party origins (only Sua's API and `wa.me`); fonts are WOFF2, variable-ranged and licensed; the
    landing page has no script and a working radio switch; every illustration referenced is drawn and every
    one drawn is shown; every illustration opens with a plate and has no `<text>`. The old "no markdown under
    `site/`" rule was **narrowed rather than deleted** — the font README is documentation — to "only
    `README.md`, and nothing with policy front matter", so a policy copy cannot slip through by being renamed.
    **Each new test was probed by reintroducing its bug** and fails exactly its own case (the first no-script
    probe "passed" only because the test rebuilds `dist/` and wiped the injection — re-probed via source).
  - **Verified:** every page in a real browser at 1440px and 390px, light and dark; the role switch toggles
    exactly one headline, image and button row; a click on "How it works" from the help page lands on `/#how`
    clear of the sticky bars; the 404 at `/a/b/c` loads fonts and logo with zero failed requests; no page-level
    horizontal overflow at 390px. Sweep: `pnpm -r typecheck` (6) · `pnpm lint` (7, with a probe confirming
    ESLint reaches the new module) · unit (api 491, shared 97, admin 46, mobile-core 81, site **16**, scripts 18).
  - **Deferred at the time, done since:** an `og:image` for link previews. WhatsApp and most social
    platforms do not render SVG previews, so it needed a raster, and crawlers require an **absolute** URL,
    which a site with no configured base does not know. Both are solved in the "Link previews" entry below.


- **Link previews — a real `og:image`, and absolute tags on every page (DONE).** A shared Sua link arrived
  as bare text. The site had `og:title`/`og:description` but no image (no platform renders an SVG preview)
  and no absolute URL (a static build does not know its own host). **Site-only — no API, app or schema
  change.**
  - **The card is code, rendered once.** `site/og-card.mjs` composes a 1200×630 card as self-contained
    HTML: the brand faces, the gold mark and the family hero art are all inlined as `data:` URLs. The
    headline is the hero's family line, with *checked* in gold. `render-og-card.mjs`
    (`pnpm --filter @sua/site og-card`) renders it with Playwright into `site/assets/og-card.png` (57 KB).
    It follows the `gen-brand-assets.mjs` arrangement: Playwright is **not** a repo dependency, and neither
    the build nor a deploy needs a browser. It refuses to render with a fallback face. `document.fonts.check()`
    is useless for that, because it answers true for a family that does not exist, so it forces `load()`
    on every face and checks each one's status.
  - **The PNG cannot go stale silently.** The renderer writes the SHA-256 of the exact HTML it rendered into
    a PNG `tEXt` chunk (`Sua-Card-Source`). A test recomputes it, and fails with the re-render command when
    the headline, a colour, a font or the hero drawing changed without re-rendering. Re-rendering on one
    machine is byte-deterministic.
  - **The numbers come from the platforms' own docs, read during this change, not from memory:**
    - **Meta's WhatsApp link-preview spec.** `og:image` must be an **absolute** URL, under 600 KB, at least
      300px wide and no wider than 4:1. The `<head>` must fall within the first 300 KB, `og:url` is
      required, and `og:title` should carry the content's title "without any branding".
    - **Facebook's image doc.** At least 1200×630, at 1.91:1. Declare `og:image:width`/`height` so the
      image renders on first share. Images are cached **by URL**, so a replaced image needs a new URL, and
      the old URL should keep resolving.
    - **The budget is 300 KB**, because WhatsApp is widely reported to drop previews above it. That figure
      is reported, not in Meta's spec.
    - **X's card docs are gone from docs.x.com**, so the `twitter:*` tags are written out rather than left
      to the long-standing Open Graph fallback, which nothing current promises.
  - **The address.** `resolveSiteUrl()` takes `SITE_URL`, then Render's `RENDER_EXTERNAL_URL`, then nothing.
    - Render's docs say `RENDER_EXTERNAL_URL` is set for static sites and available at build time, so a
      Render deploy gets previews with **nothing configured**.
    - With nothing, the build warns, and pages keep their title and description but claim **no picture**.
      A relative `og:image` is not a smaller preview, it is a broken one.
    - A malformed value (not https, or carrying a query, fragment or credentials) **fails the build**. On
      Render that leaves the last good deploy serving.
    - `render.yaml` gains `SITE_URL` (`sync: false`). Left blank, it falls back to the Render address.
  - **The tags:**
    - Open Graph: `og:site_name`/`type`/`title`/`description`/`url`/`image`, plus the image's
      `type`/`width`/`height`/`alt`.
    - `<link rel="canonical">`.
    - `twitter:card=summary_large_image`, plus `title`/`description`/`image`/`image:alt`.
    - `og:title` drops the brand (`unbrandedTitle()`); the `<title>` keeps it, for tabs and search.
    - The image URL carries `?v=<first 12 hex of sha256(png)>`, so a new card is a new URL and an old
      post's URL still resolves.
    - The **404 gets the image but no `og:url`/`canonical`**, because a host serves it at every unknown URL.
    - The alt text includes the headline. Words inside a picture are otherwise text a screen reader never
      reaches.
  - **`zlib.crc32` trap.** It only exists from Node 20.15 / 22.2, and a named import of a missing built-in
    export fails when the module loads. So the PNG **writer** lives in the renderer, not in `og-card.mjs`,
    which the site build imports.
  - **Verified:**
    - **Tests:** site tests 16 → **21**. The test build pins `SITE_URL=https://site.test`, the same origin
      the link checker resolves against, so every absolute preview URL is checked against `dist/` like a
      relative link. It also drops `RENDER_EXTERNAL_URL`, so a CI or deploy shell cannot change what is
      tested.
    - **Probes:** nine, each failing exactly its own test(s). They were: stale card; relative image;
      branded title; unversioned image; 404 claiming an address; build not shipping the PNG; http
      accepted; Render beating a configured domain; and a relative image emitted with no address.
    - **Independent parse:** a check with Python's `html.parser` over every built page agrees with the tests.
    - **Browser:** every page loads in Chromium with zero failed requests and zero console errors.
    - **Image:** fetched by its versioned URL with a WhatsApp user agent, it returns `200 image/png`,
      byte-identical to the committed file.
    - **Visual:** the card checked at full size and at the ~360px a phone draws.
    - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7, with probes confirming ESLint reaches both new
      modules) · unit (api 491, shared 97, admin 46, mobile-core 81, site **21**, scripts 18).
  - **Needed from the user:**
    - **Nothing on Render to start** — the build falls back to the onrender.com address.
    - **Set `SITE_URL` once a domain exists.** *(✅ done: `https://sua.nesisoft.com` — see "The public website is
      live at `sua.nesisoft.com`")*
    - **Test it** by pasting the link into a WhatsApp chat without sending.

- **Reminders say how and how long, and a tapped push opens its lesson (DONE).** Three asks, all approved
  (2026-11): name the mode on every surface **including SMS**; give the length in push and in-app text **but
  not SMS**; and make a tapped push open the right screen. **No migration.**
  - **The payload carries facts, the renderer decides how to say them.** `notifyBoth` adds `mode` and
    `scheduledEnd`. The END is the **scheduled** one: `sessions.duration_minutes` is the actual length,
    written only at close, so it is always null at reminder time.
  - **Why the mode goes in the SMS too.** It can change after booking (a `mode_change` amendment flips every
    future session) and siblings on one contract can differ, and it decides whether a family must be at home
    or at a screen. SMS is what many families actually read: push reaches Android only. "in-person" and
    "online" are GSM-7, so a typical reminder stays one segment (measured: 65 characters). A ward name with a
    non-GSM letter (Akan ɛ, ɔ) already made the message UCS-2 before this, and with the mode it can reach two
    segments. Accepted: a family at the wrong place costs a lesson.
  - **The length stays out of the SMS**: it is the one fact a family can do without on a text, and it is what
    would push a typical reminder over one segment. `lengthPhrase` refuses a gap of zero, a negative one, over
    a day, or an unparseable time, rather than printing a wrong length.
  - **An unknown mode is never guessed at.** Looked up through `SESSION_MODES.includes`, not `mode in
    MODE_WORD` — `'constructor' in {}` is true. A row queued without the new fields renders as before.
  - **Neither app handled a push tap at all.** The server has sent `sessionId`/`contractId` with every push
    since the notification-content work, and nothing on the device read them: a tap opened the app where it
    was.
  - **One route table** (`mobile-core/src/inbox/routes.ts`, `notificationHref(app, template, payload)`) now
    drives both apps' inbox AND push taps, so a reminder tapped in the tray opens the same screen as the same
    reminder in the inbox. Each app keeps its own ORDER, because the order is the decision (a parent's
    `lesson_location_needed` goes to the picker before the session rule; a tutor's `session_earned` with a
    sessionId goes to the lesson before the wallet rule).
    - **Proved behaviour-preserving** with a one-off check against the old inline code for every template ×
      5 payload shapes (315 cases per app), probed by reordering one rule (it failed), then **deleted**: a test
      that embeds the old code would freeze routing.
    - **Ids go into a path only when UUID-shaped.** On the push path the value comes off an Android intent,
      which is not proof it came from Sua's server, so `../wallet` or `id?tab=x` reads as absent.
  - **`tapFromResponse`** (`devices/push-tap.ts`, pure) reads the shape expo-notifications 57 builds for an
    Android tray tap, read from the installed source (`NotificationSerializer.toResponseBundleFromExtras`):
    the intent extras become `content.data`, FCM's message id becomes `request.identifier`, and the action is
    the default one. Only the default action counts (not an action button), a response with no `template` is
    not Sua's, and it never throws on junk.
  - **`usePushTaps`** covers both ways a tap arrives: the one that LAUNCHED the app
    (`getLastNotificationResponse` on mount) and later ones (the listener). The same tap can arrive both ways,
    so a module-level Set acts once per notification, and `clearLastNotificationResponse` stops a remount
    re-routing it. It marks the notification read, as the inbox does. Lazy import plus the Expo Go and web
    guards, same as `registerForPush`.
  - **Mounted in each app's signed-in tab layout (`AuthedTabs`), deliberately not the root layout.** The root
    layout also renders the sign-in screens, and the re-consent gate replaces its navigator outright, so a
    navigation from there can find no navigator. `AuthedTabs` is the first place that is both signed in and
    inside a navigator, and it mounts only after the entry route's redirect, so the two cannot race. A tap
    that launched the app waits on the native side until the user gets that far. With no better screen, a tap
    opens the Alerts tab (`ALERTS_HREF`).
  - **⚠️ A phone stays registered for an account's pushes after that account signs out.** *(✅ fixed since — see
    "Signing out stops a phone receiving the account's notifications")* Sign-out revokes the refresh token only,
    `user_devices` is keyed by (user, token) and nothing deletes the row, and a second account signing in on the
    same phone adds its own row with the same token. So a tap can belong to someone else. `pushData` now carries
    **`recipientId`** and `tapIsFor` ignores a tap for another user; `pushData` also writes its routing keys LAST,
    so no payload key can overwrite them. **The underlying issue is NOT fixed:** the banners themselves (a child's
    first name, the tutor's name, the time) still arrive on that phone. Unregistering a device on sign-out is an
    auth change, so it is flagged for a decision rather than made.
  - **⚠️ A container restart wiped the uncommitted work mid-way** — the working tree, the scratchpad,
    `node_modules` and the local Postgres cluster, all of it (the repo is re-cloned shallow). It was rebuilt
    from the conversation. **Push a WIP commit as soon as a change exists**: a local commit does not survive a
    re-clone either.
  - **Verified:** api unit 491 → **511** (renderer + `pushData`); mobile-core 81 → **110** (routes 14,
    push-tap 15); the reminder e2e asserts `mode` and `scheduledEnd` in both parties' payloads and "in-person
    lesson" / "for 1 hour" in the tutor's rendered inbox text. **Probes, each failing exactly its own tests:**
    id guard off (3); any action counted as a tap (1); recipient guard off (1); routing keys left in the
    payload (1); `pushData` keys written first (1); no recipient (2); length in the SMS (1); mode via `in` (1);
    mode not named (2); and mode dropped from the reminder payload (the e2e, 1). **Real browser** (parent web
    bundle against a stub API): the reminder opens `/session/<id>`, the pin alert opens
    `/lesson-location/<contractId>`, `amendment_responded` stays in the inbox, each marked read, zero errors.
    **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api 511, shared 97, admin 46, mobile-core
    110, site 21, scripts 18) · **full e2e 34 suites / 357 tests**.
  - **⚠️ The tap itself can only be verified on a device.** `usePushTaps` does nothing on web or in Expo Go
    (remote push is gone there), so it needs a dev or preview build with FCM. Test: background the app, send a
    reminder, tap it, and the lesson opens; then kill the app and repeat.

- **Signing out stops a phone receiving the account's notifications (DONE).** Approved by the user (2026-11)
  after the push-tap work flagged it. Nothing ever removed a `user_devices` row, so a phone kept receiving an
  account's notifications after it signed out, and a second account signing in on the same phone added its own
  row with the same token: both accounts' banners (a child's first name, a tutor's name, a lesson time) then
  reached one lock screen. **No migration.**
  - **Sign-out forgets the phone.** `POST /auth/logout` takes an optional `pushToken` and deletes it for the
    **authenticated caller**, never for whoever the body's refresh token belongs to: this route does not tie
    that token to the caller, so trusting it would let anyone unregister another account's phone by naming its
    token. The revoke runs first and a failed cleanup is logged, not surfaced, because ending the session
    matters more and the next half heals what this one misses.
  - **Registering a phone takes it over.** `PUT /me/devices` deletes any OTHER account's row with the same
    token. A push token identifies one install of one app, and an install is signed in to one account at a
    time, so a token held elsewhere is stale by definition. This is the half that covers what sign-out cannot:
    a sign-out that never reached the server (offline), and every build already installed, none of which sends
    the token yet. It is enforced in code rather than by a unique index on purpose: the data may already hold
    cross-account duplicates (that is the bug), and a migration that fails on production data is worse than a
    delete before the upsert.
  - **OTP verify now registers through the same upsert** rather than a bare `addDevice` insert, so a device
    sent at sign-in gets the takeover too and a second sign-in adds no second row. Dormant today (neither app
    sends `device` on verify), but the rule should not depend on which route wrote the row.
  - **Account erasure deletes the account's device rows.** The `users` row is anonymised rather than deleted,
    so `ON DELETE CASCADE` never fired and an erased account's push token stayed forever: an identifier for a
    person's phone, kept after a right-to-erasure request. Reported as `user_devices` in `anonymized`.
  - **Client:** the auth store's `logout()` sends the token from an injected lookup
    (`createAuthStore(…, { pushToken })`, wired in `createRuntime` to `currentPushToken`). `registerForPush`
    remembers the token it registered; the fallback asks the OS only where registration could have happened
    (not web, not Expo Go, not without permission) and never prompts. **The lookup is raced against
    `PUSH_TOKEN_DEADLINE_MS` (2s) and any failure reads as "no token"**: it touches a native module, so it is
    the one part of sign-out that can stall, and sign-out must never hang on it. With no token the field is
    left out, so the request is byte-identical to before on web.
  - **Deploy order matters once:** `forbidNonWhitelisted` would make an API older than this 400 a `pushToken`,
    leaving that sign-out's refresh token unrevoked. Render deploys the API on merge, before any app build
    carrying this ships, so the normal order already holds; just don't point a new build at an old API.
  - **Deliberately unchanged:** when the server REFUSES a refresh (a suspended or deactivated account), the
    client clears the session locally without calling logout, because there is no valid session to
    authenticate with. The phone stays registered until the next account takes it over, and a suspended user
    should still receive the `account_*` notifications that explain it.
  - **Verified:** `comms.e2e` **18 → 23** — sign-out unregisters the phone (pushed before, SMS fallback
    after); it can only unregister the caller's own phone; a build that sends no token still signs out and its
    refresh token is dead; the next account takes the phone over and only that phone, with the old owner's alert
    reaching their tablet instead; erasure removes the devices. `store.test` **9 → 15** — token sent; none; no
    lookup wired; lookup rejects; lookup throws; lookup never answers. **Probes, each failing exactly its own
    tests:** delete scoped to the token only (1); no takeover (1); erasure keeps devices (1); logout ignores the
    token (1); no deadline (1); token not sent (1); lookup failure escapes (2). **Real browser** (parent web
    build against a stub API): Profile → Sign out → confirm lands on `/login` with the session cleared and zero
    errors, and the API received `{"refreshToken":"r"}`, with no `pushToken` on web, which never registers one.
    **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api 511, shared 97, admin 46, mobile-core
    **116**, site 21, scripts 18) · **full e2e 34 suites / 362 tests**.
  - **Still needs a device:** the native token lookup and the end-to-end effect (sign out, then no banner for
    that account on that phone) can only be seen in a development or preview build with FCM.

- **The public website is live at `sua.nesisoft.com` (DONE).** The `sua-site` Render service now answers at
  `https://sua.nesisoft.com`. **No application code changed**: DNS, Render and one env var, plus `render.yaml` and
  the runbooks (`SUA-DEPLOYMENT.md` §7a, the store-submission doc, the go-live checklist).
  - **DNS lives in Vercel, not Hostinger.** `nesisoft.com` is registered at Hostinger, but its nameservers are
    `ns1/ns2.vercel-dns.com`, so a record added in Hostinger's DNS editor is ignored. The record is a `CNAME`
    `sua` → `sua-site-kxym.onrender.com` in Vercel (Domains → `nesisoft.com`); `sua.nesisoft.com` is deliberately
    NOT added to a Vercel project. A default wildcard sends every name with no record of its own to Vercel
    (`404 DEPLOYMENT_NOT_FOUND`); the specific record overrides it for `sua` alone.
  - **Render** attaches the domain to `sua-site` and issued its certificate (Google Trust Services). The zone's CAA
    records (Vercel's defaults: `letsencrypt.org`, `pki.goog`, `sectigo.com`) already allow both of Render's
    authorities, and there are no AAAA records. `SITE_URL=https://sua.nesisoft.com` is set, so canonical and
    link-preview tags name the domain rather than `onrender.com`. The `onrender.com` address stays enabled so
    links already shared keep working; `www.sua.nesisoft.com` is not set up.
  - **`render.yaml` now declares `domains: [sua.nesisoft.com]`.** The Blueprint reference documents what a sync
    does to many omitted fields (`renderSubdomainPolicy` keeps its value; `buildFilter` is emptied) but is silent
    on `domains`, so the domain is declared rather than left to a dashboard-only setting a sync might drop.
  - **"It's not working" right after the change was a cached DNS answer on the user's device**, not the setup.
    From outside, both public resolvers returned the CNAME, the certificate chain was the genuine Google Trust
    Services one (checked with `openssl s_client`, because this container's proxy can re-sign TLS), every page
    and asset returned 200, and a real browser loaded the help page with its contacts. **After a DNS change,
    check from outside before debugging the setup**, and ask what error the person actually sees.
  - **Store listings:** Support URL `https://sua.nesisoft.com/help.html`, Privacy URL
    `https://sua.nesisoft.com/legal/privacy.html` (the API's `/help` and `/legal/privacy` remain the fallback).

- **Four loose ends from the open-items list (DONE).** The engineering items that needed no decision from the
  user, fixed together. **No migration.**
  - **Upload links no longer sign a checksum of an empty file.** The AWS SDK's default
    (`requestChecksumCalculation: WHEN_SUPPORTED`) computes a CRC32 of the request body when it signs, and a
    presigned PUT has no body then, so every upload URL carried `x-amz-checksum-crc32=AAAAAA==`. A store that
    checks it rejects every real upload, and R2 is reported to refuse the parameter. `StorageService` now sets
    both checksum modes to `WHEN_REQUIRED` (PutObject does not require one), and `content-type;host` is still
    the signed set. `storage.service.spec` asserts no checksum parameter remains and the binding survives.
    **Still needs one real upload against R2** on a preview build to confirm.
  - **A charge Sua cannot apply now pages ops.** `handleWebhook` used to log and drop a `charge.success` it
    could not match, so real money sat in the Paystack balance with no ledger row and nobody told.
    - **Covered:** an unknown reference, an amount that disagrees with the payment row (on the webhook path and
      on reconcile), all through `flagUnmatchedCharge`. New critical template `ops_payment_unmatched` (SMS
      fallback), an `audit_log` row `payment.unmatched` as the durable record, and a Redis `SET NX` dedupe for
      30 days on reason + reference, so a webhook replay does not page twice.
    - **Only Sua's own references count as unknown.** Payment references now carry the exported prefix
      `SUA_REFERENCE_PREFIX` (`sua_`). A Paystack account can serve more than one integration, and alerting on
      another one's charges would train ops to ignore the alert. An amount mismatch is always Sua's (the row
      exists).
    - **Nothing is settled on a mismatch.** The alert does not decide whose money it is; ops does, from the
      Paystack dashboard.
    - `payments-reconcile.e2e` **4 → 8**; each of the three alert paths fails its own test when disabled.
  - **A consent commits with the record it covers.** `createWard` saved the child and then the child-data
    consent, and `setGhanaCard` saved the encrypted card and then the KYC consent. A failure between the two
    left a minor's details or a national ID stored with no consent behind it. Both now run in one transaction;
    `ConsentService.record`/`recordMany` and `AuditService.record` take an optional `EntityManager` to join it.
    The KYC "already consented?" check runs before the transaction, as before.
  - **The re-consent status no longer depends on a policy file loading.** It read each outstanding document's
    title from the loaded file, so a file that failed to load made `GET /me/consents/status` 404 for exactly
    the users with something to re-accept, and the app's gate fails open on an error. It now uses the static
    `POLICY_TITLES`, and `ReconsentService` no longer needs `PoliciesService` at all.
  - New `consent-atomicity.e2e-spec` (3) forces each failure: the consent write throws, and no ward / no Ghana
    Card is left behind; the policy lookup throws, and the status still names both documents. **All three fail
    with the source fixes reverted.**
  - **Mobile requests wait for the saved session on a cold start.** A screen opened directly (a deep link, a
    push tap) fetched before the auth store had read the saved session: React runs a child's effects before
    the root layout's, which is where `hydrate()` starts. The request went out with no token, 401'd, and the
    401 rotated a refresh token that was valid all along.
    - **Fixed in the API client, not per screen:** `createAuthStore` arms `SuaApi.holdRequestsUntil(...)` when it
      is created (not inside `hydrate()`, which can be too late) and releases it in `hydrate()`'s `finally`,
      after the token is applied. Every query, mutation and screen-level `useQuery` is covered with no per-hook
      `enabled` flags to keep in step.
    - **Bounded at `REQUEST_HOLD_MAX_MS` (5s)**, after which the request goes out as before: a read that never
      finishes can delay a request but never strand it. A failed read also releases it.
    - **Verified on the Parent web bundle against a logging stub**, before and after. Cold-starting `/disputes`
      on the old bundle sent `GET /disputes/mine` with **no token**, then `POST /auth/refresh`, then the retry.
      The fixed bundle sends **one request carrying the token and no refresh**, and a normal launch to `/`
      still sends every request with the token.
    - `store.test` **15 → 18**, driving the real `SuaApi` with the store. Each guard was probed: no hold in
      `request()` → 1 fail; `hydrate()` never releasing → 2; an unbounded wait → 1. The first probe crashed the
      worker on an unhandled rejection instead of failing an assertion, so the test now catches the request
      at once.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api **516**, shared 97, admin 46, mobile-core
    **119**, site 21, scripts 18) · **full e2e 35 suites / 369 tests**.

- **The console picks people and arrangements instead of asking for ids (DONE).** The user's report: several admin
  screens made an operator type a UUID, which nobody can remember and the console shows nowhere to copy from.
  Five did: **Conversations** (contract id), **Reconciliation** escrow refund (contract id), **Compliance** erasure
  (user id), **safeguarding case assign** (admin user id) and the **goodwill refund** (session id). Two of those
  are irreversible, so a mistyped or mis-pasted id was also the most dangerous way to get them wrong. **No
  migration.**
  - **Nothing could have done better before, because the API had no lookup.** New read-only
    `GET /admin/directory/users?q=&role=` and `GET /admin/directory/contracts?q=` (`AdminDirectoryService`, admin
    module). The query is read by content, not a mode the operator picks: a pasted UUID is an exact id; anything
    with a letter is a name, matched word by word in any order and case-insensitively; otherwise it is a phone
    number, matched on its digits with a leading `0` dropped, so `024 455 6677` finds `+233244556677`. Fewer than
    2 characters, or fewer than 3 digits, returns nothing. Max 20 results.
  - **Contracts are found by the people on them** — the parent, the tutor, or a child's name, because a family
    describes an arrangement by its child. Names are resolved in batched lookups, never per row; `wardNames` are
    first names only, the rule every other surface follows.
  - **Typed `%` and `_` are escaped.** Unescaped, `A_a` would have matched "Ama Mensah" and `%ma` half the
    directory. **⚠️ My first test for this was vacuous:** it used `%%` and `__`, which contain no letter, so they
    take the phone path, lose every non-digit and never reach the name match. The probe (escaping removed) passed
    it. Rewritten with the wildcards inside a name; the same probe now fails it. **A wildcard test has to reach the
    LIKE it claims to test.**
  - **Not audited, deliberately:** it returns what the console already shows in the verification queue and the
    refunds worklist (full names and phone numbers), so it discloses nothing new to its audience.
  - **One reusable `SearchPicker`** (`admin/src/components/pickers.tsx`) with `UserPicker` and `ContractPicker` on
    top. **The value is settable only by choosing a result:** typing changes the search, never the selection, so a
    half-typed name can never be submitted as a choice. The chosen row stays on screen, with a **Change** button.
  - **Each screen:**
    - **Conversations:** pick the arrangement, then **Open thread** as a separate step, because opening writes the
      `conversation.read` audit row and that record should mean someone chose THIS family. Messages now say
      "Ama Mensah (parent)" / "Kofi Boateng (tutor)" instead of a sender id. A `?contractId=` link (from a
      dispute) resolves to the names (`useContractById`).
    - **Escrow refund:** the confirm dialog names who the refund is for and which child.
    - **Erasure offers parents and tutors only.** The API accepts any role, but staff are created out of band
      (`admin:create`), and listing colleagues in an irreversible picker only invites erasing the wrong one. The
      confirm dialog shows the person's name, role and number.
    - **Assigning a case:** "Assign to me", or a picker limited to `admin`/`super_admin`. A case must never be
      handed to a parent or tutor, and a pasted id could have been anyone's.
    - **Goodwill refund:** pick the arrangement, then the **settled lesson** from a list (date, child, level,
      amount) via the existing `GET /admin/sessions?contractId=&status=settled`. "Copy it from the Sessions list"
      is gone.
  - **Names where ids were shown, on the two pages next to these:** `UserName`/`ContractName` resolve an id through
    the directory, falling back to the short `IdTag` when it cannot be named (the System Sentinel, an erased
    account). The safeguarding case shows its teacher and assignee by name; the dispute page names who raised it,
    the arrangement and who resolved it. Without this, assigning Kwame by name would have shown "Assigned to
    aaaaaaaa…" on the same screen.
  - **⚠️ `nest build` resolves `@sua/shared` from its compiled `dist/`**, so a new shared export fails the API
    build until shared is rebuilt (`pnpm --filter @sua/shared build`). Typecheck reads the source and passes, which
    hides it. CI's recursive `pnpm build` builds shared first, so this is a local trap only.
  - **Verified in a real browser against a running API** with seeded people. Conversations by a child's name, with
    senders named. A `?contractId=` link resolves to the names. Escrow refund found by a local-format phone number.
    Erasure never offers an admin and its dialog names the parent. Assigning to "Kwame Second", with a parent
    never offered; the database then holds `assigned_to` = Kwame and status `investigating`. A goodwill refund
    raised through arrangement → lesson; the database holds a `pending` refund of 6000. Zero console errors.
  - **Tests:** `admin-directory.query.spec` (7, the query parsing), new `admin-directory.e2e-spec` (8, against real
    Postgres: name in either order, local phone, role narrowing, literal wildcards, a contract by parent, tutor,
    child and phone, a pasted id, staff-only) and admin `api.test` +2 (the query is URL-encoded, so a `+` or a
    space in a phone number arrives intact). **Probed:** dropping the leading-zero rule fails exactly 2 e2e
    cases; dropping the LIKE escaping fails exactly 1.
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api **523**, shared 97, admin **48**, mobile-core
    119, site 21, scripts 18) · **full e2e 36 suites / 377 tests**.


- **Dependabot triage — 62 advisories down to 13, zero critical (DONE).** GitHub reported 50 open alerts on
  `main` (2 critical, 15 high). The Dependabot API is 403 for this session's credential, so the triage ran off
  `pnpm audit` (62 advisories), which gives the dependency PATH, and the path is what decides reachability. Same
  rule as the first triage: a transitive is overridden only within its parent's expected major, with scoped keys
  where majors coexist. **No migration, no runtime code change outside Sentry's setup.**
  - **Reachable and fixed: `body-parser` 2.3.0 → 2.4.0 (HIGH).** Express 5 parses every JSON and urlencoded
    body on the API with it, raw webhook bodies included (`express ^2.2.1`, so in range). New override
    `body-parser@2`; it brings `content-type` 2.1.0 as a new dependency.
  - **In-major patches:** `qs` 6.16.1, `multer` 2.5.0 (still unreachable, no multipart), `fast-uri` 3.1.9,
    `joi` 17.13.9 (the RN CLI), and new scoped `node-forge@1` 1.4.3 (Expo CLI) and `postcss-selector-parser@6`
    6.1.6 (tailwind, which needed a major last time; 6.1.5+ now carries the fix). The admin's `vite` floor rose to
    `^6.4.4` (resolves 6.4.6).
  - **Three direct-dependency majors, each small in surface and each checked against the real thing:**
    - **`vitest` 3 → 4** (admin dev) clears **both CRITICAL `tinypool` advisories**: vitest 4 no longer uses
      tinypool at all. All 48 admin tests pass, and a planted failing test still fails the run (exit 1). Checked
      because a runner that silently runs nothing reads like a pass.
    - **`react-router-dom` 6 → 7** (the admin ships to browsers). The v7 behaviour changes are relative-splat
      resolution and `startTransition` wrapping. The admin uses only absolute paths, so none applied. Checked in
      a real browser on the PRODUCTION build (`vite preview`) against a running API: index and catch-all
      redirects, the active NavLink, a deep link to a case (`useParams`), back navigation, `?contractId=`
      (`useSearchParams`) and a row click (`useNavigate`). Zero console errors.
    - **`@sentry/node` 8 → 10** moves OpenTelemetry to 2.x and clears its 7 advisories. One of them was reachable
      whenever Sentry is on: an incoming `baggage` header is parsed by the HTTP instrumentation.
  - **⚠️ The Sentry upgrade would have shipped a credential leak, and only a real-process check found it.** The
    API was pointed at a local fake ingest endpoint (`SENTRY_DSN=http://k@127.0.0.1:9411/1`) and sent requests
    carrying a planted bearer token, cookie, `X-Forwarded-For`, phone number and `near=` geohash.
    - **On Sentry 8** an error event carried no request data at all.
    - **On Sentry 10** every error event carried the caller's `Authorization` header, cookies and full query
      string. Every trace also carried the client IP, the query and the request headers.
    - typecheck, lint, the unit tests and the full e2e were all green, because e2e never sets a DSN.
  - **The fix lives in `api/src/observability/sentry.ts`, in two layers.**
    - **Not collected:** `requestDataIntegration({include:{cookies,data,headers,ip,query_string: false}})`, plus
      `sendDefaultPii: false` stated explicitly.
    - **Scrubbed before sending:** `scrubEvent` runs on `beforeSend` AND `beforeSendTransaction`, and
      `scrubBreadcrumb` on `beforeBreadcrumb`. It is the guarantee if a future SDK collects something new. It
      keeps the method and the route; it drops headers, cookies, IPs, user agents and every query string,
      including inside URLs and outgoing-span descriptions.
    - **Re-run end to end on the real API: 0 of the 5 planted values reached the fake endpoint**, and errors and
      traces are still delivered. A trace rate of 0 (the default) sends errors only.
  - **The privacy policy does not name Sentry**, so once `SENTRY_DSN` is set an exception message and stack
    trace go to an undisclosed processor. Pre-existing, and production has no DSN in `render.yaml`.
    - `PoliciesService.warnOnUndisclosedProcessor` now warns at boot when a DSN is set (the same shape as the SMS
      gateway check). The runbook's "set `SENTRY_DSN`" line now says to amend the policy and bump its version first.
    - **Not edited unilaterally:** adding a processor to the policy is a version bump and a forced re-consent.
  - **Tests:** `sentry.spec` (6). Its fixture is the event Sentry 10 actually sent, with every secret planted,
    and the wiring is asserted through a `jest.mock` that spies on `requestDataIntegration`.
    `processor-disclosure.spec` +3 covers the boot warning. **Probed:** a no-op scrubber fails 3; collecting
    headers fails 1; dropping the warning fails 1.
  - **The 13 left, all deliberate:** *(`dicer`, `fast-xml-parser` 3.x/5.x and the API's `zod` are gone since —
    see "Dependabot triage — 12 advisories down to 9")*
    - **No patch:** `dicer` (via `s3rver`, a dev test mock) and `deepmerge` (`@nestjs/cli`).
    - **Cross-major under a pinned parent, build or dev tooling:** `image-size` 1→2 (metro), `uuid` 7→11
      (Expo config plugins), `glob` 13/10→14 and `minimatch` 10/9→11 (`@nestjs/cli`, typeorm,
      typescript-eslint; they need attacker-controlled patterns).
    - **`zod` 3→4:** used only for the env schema, which is trusted input. A boot-critical rewrite for an
      unreachable memory-exhaustion advisory is not worth it.
    - **`fast-xml-parser`:** 3.x (`s3rver`) and 4.x (the RN CLI doctor) are dev-only. 5.7.3 is
      `@aws-sdk/xml-builder`'s **exact** pin, parsing our own object storage's responses. The latest AWS SDK
      drops it entirely, but bumping the SDK that signs KYC upload URLs is its own change, and it can't be
      tested against real R2 here.
    - **`decode-uri-component` 0.2→0.5:** under `expo-router`'s `query-string`. It does ship in the app bundle,
      but the worst case is a self-inflicted hang from tapping a crafted link, and the fix needs an Expo SDK move
      (the `expo-*` family moves together).
  - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api **532**, shared 97, admin 48, mobile-core
    119, site 21, scripts 18) · `pnpm build` · `pnpm install --frozen-lockfile` · **full e2e 36 suites / 377
    tests**.

- **The identity and children's-data notices are published (DONE).** `kyc_processing` (a tutor saving a Ghana
  Card) and `child_data` (a parent adding a child) were consents stamped with a version that had **no document
  behind it** — the informed-consent gap the Terms/Privacy publication closed for those two. **No migration.**
  - **`docs/legal/identity-verification-notice.md`** and **`docs/legal/childrens-data-notice.md`**, written from
    what the code does (verified against it, not assumed): the card number is encrypted and **never decrypted
    anywhere**, uniqueness is an HMAC blind index, documents sit in private storage behind minutes-long signed
    links, erasure deletes the documents and nulls the card + index; a tutor sees a child's **first name and class
    level only**; a child can be removed only before they are booked; erasure clears the child's name, age and
    school but leaves lesson notes (which can mention the first name). Two drafted claims were wrong ("erased from
    every record", "remove before any lessons") and were rewritten before they shipped. Each ends with the
    **NOT YET LEGALLY REVIEWED** checklist.
  - **Published under `2026-01-01`, the version existing consents already carry** — so no consent is invalidated
    and nobody is asked again. Each notice's checklist says so in terms, quotes the one-line statement those
    consents were actually given against, and names the remedy (a new version plus a renewal flow, which
    `child_data` does not have) if a reviewer holds that a consent given before the full notice existed is not
    informed. **This is a legal call recorded for the reviewer, not one made silently.**
  - `POLICY_TYPES` now has five members; `RECONSENT_POLICY_TYPES` is still `terms | privacy`, so neither notice
    joins the re-consent gate. `POLICY_TITLES`, `POLICY_FILES`, `POLICY_SLUGS` (`identity-verification`,
    `childrens-data`) and `POLICY_VERSION_ENV` are the single source the API, the site and both apps read.
  - **Clients:** the tutor's Ghana Card step links the notice, and its line no longer claims the card is "never
    shared" (it is held by a storage provider and a court can compel it — the notice cannot promise that). The
    parent's add-a-child consent names and links the Children's Data Notice. `LegalLinks` is now per app: the
    tutor gets the identity notice and the child-safety declaration, the parent the children's-data notice.
  - **Fixed while there:** the parent sign-up screen said *"We store only a coarse area — never your home
    address"* directly above the consent boxes, untrue since lesson locations and the profile address; it now
    says search sees a coarse area and the pinned spot goes only to the matched tutor. (It also talked about Ghana
    Cards to parents.)
  - **⚠️ Flagged, NOT edited — the Privacy Policy understates two things the Children's Data Notice states:** its
    §2 lists a child's name and class but not the optional **age** and **school**, and its §2 "Children" paragraph
    still describes device pairing, which was withdrawn from the Parent app. Either fix is a Privacy Policy
    wording change (a version bump and a forced re-consent), so it is on the notice's checklist instead. *(✅ both
    corrected in the Privacy Policy draft — see "Child-device check-in stays off, and one corrected Privacy Policy is
    drafted")*

- **A consent row points at text that still exists (DONE).** Revising a document overwrote the only copy of the
  text people had agreed to: every consent stamped `privacy @ 2026-01-01` pointed at wording that survived only
  in git history. **No migration.**
  - **`docs/legal/archive/<slug>/<version>.md`** holds each replaced version (terms and privacy `2026-01-01`, taken
    from git and verified identical to the text in force before the 2026-09-10 revision).
    **`POLICY_VERSION_HISTORY`** in `@sua/shared` lists every version ever published, last = current;
    **`policy-archive.spec`** fails the build if a document is bumped without the history entry, if a replaced
    version is not archived, if an archived file is the *new* text saved under the old name (the likeliest
    mistake), if a stray archive file exists, or if either env template names a stale version.
  - **API:** `GET /policies/:type?version=` and `GET /legal/:type?version=` serve a replaced version
    (`current: false`, `currentVersion`, `previousVersions` on the DTO; the HTML page opens with a "replaced by
    version X" notice and links the current one). **`isPolicyVersion` admits only `YYYY-MM-DD`, because the
    version becomes part of a file path** — traversal strings are refused before any disk access, and an unknown
    version is a 404. An archive file that declares a different version than its name is logged and **not
    served**: the wrong text labelled "the version you agreed to" is worse than "not available".
  - **Site:** a page per replaced version (`legal/privacy-2026-01-01.html`), linked from the current page and the
    legal index. The site's local three-entry slug map was deleted for the shared one — with five documents it
    would have written **`legal/undefined.html`** and silently not published two of them; a new test pins the
    exact set of files under `legal/`. The footer's legal links are derived from the shared list too (they were
    a third hand-copied list).
  - **Apps:** `getPolicy`/`usePolicy` take an optional version; `PolicyDocument` marks a replaced version and
    offers the current one; the re-consent gate gains **"Read the version you agreed to (X)"**, which is the only
    way to answer "what changed?"; an unavailable version says so instead of "check your connection"; the
    `/legal/[type]` route ignores a `version` param that is not a date rather than sending it.
  - **Verified in a real browser against a running API** (parent web bundle): the gate shows both versions side by
    side, the junk param is never sent, an unknown version reads "isn't available", the children's consent link
    opens the notice, Profile shows the parent rows and not the tutor ones. The tutor Ghana Card link was verified
    by typecheck/lint only. Probes: the site's old slug map fails 9 tests, dropping archive pages fails 8.

- **The API image ships only what the API loads (DONE): 1.51 GB → 592 MB.** Our own layer went **957 MB →
  237 MB**; the remaining 327 MB is the `node:22-slim` base. **No runtime code change.**
  - **The cause was not devDependencies.** With `node-linker=hoisted`, pnpm's `--filter` does not narrow an
    install, so the image's `node_modules` held every workspace's dependencies — `@expo`, `react-native`,
    `hermes-compiler`, `lucide-react`, `expo-camera`. That is also why `pnpm prune --prod` recovered nothing: Expo
    is a *production* dependency of the apps.
  - **Both obvious fixes reintroduce drift, measured:** `pnpm deploy --legacy` re-resolves rather than following
    the lockfile — **71 of 316 packages** came out at different versions, including `@aws-sdk/client-s3` 3.1069 →
    3.1168 (the client that signs KYC upload URLs). A frozen install of a workspace listing only api + shared still
    installs every importer the lockfile names, Expo included. (Non-legacy `pnpm deploy` needs
    `inject-workspace-packages=true`, which would change how every workspace links in development.)
  - **`api/scripts/prod-closure.cjs`** keeps the full, lockfile-exact, hoisted install CI tests and copies out
    only the **production dependency closure** of `@sua/api` + `@sua/shared` — `dependencies`,
    `optionalDependencies` and installed peers, resolved the way Node resolves (from the requiring package's real
    path, up through parent `node_modules`). Same files, same versions, same paths, fewer of them: 350 packages,
    220 MB. A required dependency that is not installed **fails the build** rather than shipping. The workspace
    symlink `api/node_modules/@sua/shared` is kept even though its target is already in the closure — without it
    nothing could resolve `@sua/shared`. The runtime stage is plain `node:22-slim` + `COPY --from=build /prod`: no
    pnpm, no source, no client workspaces.
  - **`typescript` stays in the image (~25 MB)**, via TypeORM's optional `ts-node` peer. Kept on purpose: the rule
    is "everything CI's tree lets the API resolve stays resolvable", and a special case to save 25 MB would break it.
  - **Verified empirically, not argued.** Both images were booted against fresh databases and driven through the
    same script (migrations, OTP sign-up for both roles, authenticated reads, a presigned upload, the policy pages,
    `admin.cli`), with a `--require` hook recording every module each process loaded. **The old image loaded 3,019
    modules (2,734 from `node_modules`); the new one loaded the identical set, and none is absent.** All 18
    migrations applied on a fresh database. CI's `docker-image` job now also asserts no client stack ships and
    imports `AppModule` (2,816 modules) with the committed `.env.example`, which fails on any missing package.
    `prod-closure.spec` (4) pins the rules; probes fail 3, 2 and 1 of them.
  - **⚠️ The first push broke CI's `docker-image` job, and the cause is worth keeping.** Comments with an
    apostrophe ("API's") inside the single-quoted `sh -c '…'` assertion block ended the string early, so bash
    failed with a syntax error. I had run those assertions locally — but as a hand-rewritten copy, not the step
    itself. New **`ci-workflow.spec.ts`** runs `bash -n` over every multi-line `run:` block in
    `.github/workflows/`, and reproduces CI's exact error against the broken version. **Test a CI step by
    extracting the real block, never a paraphrase of it.** Doing exactly that from the repo root wrote
    `image-lock.yaml` (the step's `docker cp` target) into the working tree, and `git add -A` committed it —
    16,472 lines, caught only because the PR's line count was 10× the change. It is now in `.gitignore`.
    **Read the PR's line count before merging; a number that does not match the work is a stray file.**
  - **⚠️ Sandbox note for the next person building the image here:** the build container can't verify this
    environment's TLS-intercepting proxy, so corepack fails before pnpm starts. Build a local `node:22-slim` with the
    proxy CA (`COPY /root/.ccr/ca-bundle.crt` + `ENV NODE_EXTRA_CA_CERTS=…`) and re-`docker pull node:22-slim`
    afterwards. Never put that in the repo's Dockerfile.

- **Sweep for the three above:** `pnpm -r typecheck` (6) · `pnpm lint` (7) · unit (api **565**, shared 97, admin 48,
  mobile-core **120**, site **23**, scripts 18) · `pnpm build` · `pnpm install --frozen-lockfile` · **full e2e 36
  suites / 385 tests** · image built, migrated and driven as above.

- **Automatic payouts can be switched off, and any withdrawal paid by hand (DONE).** Ops could watch the Paystack
  balance but had no lever: nothing could stop money leaving while something was investigated, and nothing could pay
  a tutor any other way. User decisions (2026-11): a hand payment is **booked exactly like a Paystack payout** (no
  schema change) *(superseded 2026-11-14 for new hand payments: booked as Sua's own money — see "Money Sua moves in
  and out of Paystack is recorded")*, and while automatic payouts are off tutor requests are **accepted and queued for review**. **No
  migration.**
  - **The switch lives in `audit_log`, not a column.** `PayoutControlService` reads the newest `payouts.paused` /
    `payouts.resumed` row (`entity_type='payout_control'`, `entity_id=<System Sentinel>`, found through the existing
    `idx_audit_entity`). The schema has no settings table, but the better reason is that every switch must be audited
    anyway, so the setting and its history can never disagree, and it survives a restart or a Redis loss. Repeating the
    current state adds no row.
  - **Off stops SENDING, never recording.** `process()` is the only caller of `provider.transfer()`, so the gate is
    there. Requests and auto-withdrawals are accepted and stay **`requested`** (already reserved by
    `availableBalance`); the hourly sweep still verifies transfers already sent and webhooks still apply. `failed` /
    not-found results are left untouched while off — acting on them means re-sending, and re-running `fail()` every
    hour would also nest `lastError` deeper each time.
  - **Back on: the sweep sends queued `requested` rows older than `QUEUE_PICKUP_AFTER_MS` (5 min)**, so it cannot race
    a request still inside `request()`. Bonus: a `requested` row stranded by a crash between insert and send used to be
    picked up by nothing; now it is.
  - **Paying by hand is claim → send → record**, because the danger is paying twice. `claim-manual` sets
    `provider='manual'` (the existing free-text column), after asking Paystack about the current attempt: `success` is
    recorded and refused ("do not send money"), `pending` and "unreachable" are refused, and not-found is refused if
    the row was touched in the last `CLAIM_QUIET_MS` (10 min — a timed-out transfer can still land). A claimed payout is
    invisible to the sweep, retries, `process()` and the funding list. `mark-paid` posts the same `payout:<id>` ledger
    leg as a gateway payout, so it can never post twice. `release-manual` undoes a claim; `cancel` releases the
    reservation and tells the tutor without the reason (it may be about fraud — the reason is audit-only).
  - **Race safety: `whileUnchanged`.** Every write that follows a gateway answer (the attempt in `process()`, the
    sweep's fail/record, claim, record, release, cancel) re-reads the row `FOR UPDATE` and does nothing if its status,
    attempt number or provider moved since the caller read it. The attempt is committed before the transfer is sent.
    This also closes a pre-existing gap: the manual scheduler trigger can overlap the timed sweep.
  - **Two pre-existing holes closed on the way.** (1) `adminRetry` revived a `failed` payout without checking the
    tutor's balance — a failed payout stops reserving the money, so the tutor may have withdrawn it again and the retry
    paid it twice. Retry and claim now require the balance to still cover it. (2) A replayed `transfer.success` webhook
    re-sent `payout_paid` every time; it now notifies only on the first success.
  - **Tutors' `lastError` is visible to them**, so its wording never names an admin ("Being paid by hand by Sua").
  - **Who is told:** admins on switch-off (`ops_payouts_paused`, critical) and once a day after 24h by the monitor
    (dedupe key carries the day count); `ops_payouts_resumed` in-app only; tutors get `payout_paid` worded for a hand
    payment and `payout_cancelled`. The SMS-segment test caught the first cancellation SMS at two UCS-2 segments.
  - **Treasury:** `paidByHandMinor` totals hand payments, because each leaves Paystack holding that much more than the
    books expect until money is moved across. Shown beside the drift, deliberately not subtracted from it. *(renamed
    `legacyHandPaidMinor` and narrowed to hand payouts booked this old way — see the entry below)*
  - **Admin `Payouts` page:** status card with the switch (reason ≥10 chars), a "Waiting to be paid" queue and the
    "Needs attention" list, both naming the tutor (new `AdminPayoutDto`), and a pay-by-hand dialog that names the
    network properly ("MTN MoMo", not "mtn momo"). Metrics gains an "Automatic payouts" tile, Reconciliation the
    hand-paid line. Tutor wallet: "Being checked by Sua" and a neutral note while off.
  - **Verified:** `wallet.e2e` **23 → 34**. Probes, each failing its own test: no gate in `process()`; automatic paths
    allowed to touch a claimed payout (the sweep filter and `process()`'s check are layered, so both were removed
    together); no re-check under the lock; no gateway check before a claim. Driven in real browsers against a local API:
    switch off (blocked on a short reason), two tutor requests queued, one taken over and recorded with a transaction ID
    (blocked until entered), one cancelled (blocked until a reason), the treasury line and metrics tile, switch back on;
    the tutor web app shows the note and "Being checked by Sua". Zero console errors.
  - **Go-live checklist** now ticks what a read-only check of the live API proved on 2026-11-14 (database, Redis,
    storage, migrations 1–18, `/health/ready`, HTTPS, support contacts) and gains a "rehearse the payout fallback" step.
  - **Local e2e needs a password now:** the restarted container's Postgres uses SCRAM, so the runner passes
    `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/sua_test` (a local-only password set with `ALTER USER`).

- **Payout fees booked, child edits recorded, marketing consent refused (DONE).** Three small items from the
  open-items list. **No migration.**
  - **Paystack's fee on each payout is now booked.** Paystack takes it from the balance on top of the amount (it
    checks for "amount plus transfer fee" before sending), and the ledger only recorded the amount. So every payout
    left the treasury drift one fee further from zero, until it could no longer show a real shortfall. Charge fees
    already had this treatment; transfer fees did not.
    - **The field is `fee_charged`** on the transfer object, which is what Paystack's Single Transfers docs show in
      their verify sample. The page itself is refused by the egress proxy here, so `transferFeeMinor` (beside
      `readBalance` in `paystack-transfer.client.ts`) **refuses rather than guesses**, exactly like
      `gatewayFeeMinor`: only a safe non-negative integer strictly below the amount sent counts. Anything else
      books nothing and logs.
    - **Booked in `PayoutService.applyResult` on success**, in the same transaction as the payout leg, as
      `platform_revenue −fee / momo_clearing +fee` under **`gateway:transfer-fee:<payoutId>`**. Keyed by payout,
      not attempt (only one attempt can succeed), so a replayed webhook, a second verify or a late webhook all land
      on one row. It runs **even when the payout is already paid**: a success can be recorded from a response that
      carried no fee, and a later webhook that does carry one must still be booked.
    - **All four success sources now pass the transfer object:** the send itself, the verify sweep, retry/claim
      checks, and the webhook (`handleWebhook` passes the signature-checked `event.data`). `applyResult` takes an
      `outcome` object rather than a bare status.
    - **Not booked, deliberately:** a hand payment (it left the company MoMo number, not Paystack), and a reversal
      does not unbook the fee (whether Paystack refunds it could not be checked; the drift will show it).
    - **The treasury card now names the fees booked.** The charge-fee comment claimed it did, and nothing did.
      `TreasuryPositionDto` gains `chargeFeesBookedMinor`/`payoutFeesBookedMinor`, from a new
      `LedgerService.totalPostedUnder(prefix, type)`; the prefixes live in `wallet/gateway-fees.ts` so booking and
      totalling cannot disagree. Reconciliation shows "Gateway fees booked to date: payments … · payouts …" —
      **compare it with the Paystack dashboard after the first live charge and the first live payout**; that is
      what confirms both parsers.
  - **Editing a child is recorded.** `updateWard` writes `parent.ward_updated` (matching `parent.ward_added`) in
    the same transaction as the save, naming **which fields changed, never their values**: a child's name or
    school in `audit_log` would be a second copy of a minor's data that erasing the child does not reach. A level
    change also records `levelFrom`/`levelTo` (catalogue ids; it re-prices bookings). Re-sending unchanged values
    writes nothing.
  - **Withdrawing marketing consent is refused.** New shared `COLLECTED_CONSENT_TYPES` (terms, privacy,
    kyc_processing, child_data); `marketing` stays in `CONSENT_TYPES` because the schema comment permits it, but
    the withdraw route answers it with a 400 saying Sua never asks for it. `withdrawConsent` writes its audit row
    **only when something was withdrawn** — a second tap, or a type never held, no longer records a withdrawal
    that never happened. The mobile client's `withdrawConsent` is typed to the collected types.
  - **Verified:** `transfer-fee.spec` (6) · `wallet.e2e` **34 → 39** (booked once across verify + two webhook
    replays; a late webhook books a fee the verify lacked; an inline success books it and five junk values book
    nothing; a hand payment books none; the treasury total) · the ward-edit test asserts the audit row and its
    absence on a no-op · `act843.e2e` +2. **Probes, each failing its own test:** no fee post (4 — three plus the
    total that sums them); fee only on first success (the late-fee test + the total); a child's name in the audit
    row (1); auditing a zero withdrawal (1). Browser: the Reconciliation card shows the line against a local API
    with two seeded fees (GH₵1.95 · GH₵1.00) and the ledger still at zero drift. Sweep: `pnpm -r typecheck` (6) ·
    `pnpm lint` · unit (api **586**, shared 97, admin 50, mobile-core 120, site 23, scripts 18) · **full e2e 36
    suites / 403 tests** · `pnpm build`.
  - **⚠️ My first fee test had the ledger sign backwards** (expected `momo_clearing` to FALL by the payout). It
    rises: expected cash is `−momo_clearing`. The code was right; the test now says why.

- **Money Sua moves in and out of Paystack is recorded (DONE).** The Reconciliation treasury card compares what
  Paystack holds with what the books expect (`−momo_clearing`) and shows the difference as **Unexplained**. Three
  ordinary post-launch events had nowhere to be recorded, so each would have landed there until the figure meant
  nothing and a real shortfall could not be seen: Sua's earnings taken out to the bank (settlement is MANUAL, so this
  happens by hand), top-ups put in, and hand payments from the company MoMo number (booked as if they left Paystack).
  User decisions (2026-11-14): **hand-sent money is Sua's own money**, **no taking out more than Sua's share**, and
  **refunds ask where they were sent from, every time**. **No migration** — the five ledger account types suffice.
  - **The bookings.** In every row the expectation moves exactly as much as the real balance, so Unexplained stays put:
    | Event | Legs | Reference |
    |---|---|---|
    | Hand payout (company MoMo) — *changed* | `teacher_wallet −X / platform_revenue +X` | `payout:<id>` (unchanged) |
    | Refund from company MoMo — *new* | `refund_clearing −X / platform_revenue +X` | `refund:paid:<id>` |
    | Refund through Paystack — as before | `refund_clearing −X / momo_clearing +X` | `refund:paid:<id>` |
    | Took money out — *new* | `platform_revenue −X / momo_clearing +X` | `treasury:move:<requestId>` |
    | Put money in — *new* | `momo_clearing −X / platform_revenue +X` | `treasury:move:<requestId>` |
  - **Hand payouts keep the `payout:<id>` reference**, so a payout can still post only once whichever way it is paid;
    only the credit account changed (`recordPaid(…, paidFrom)`). They get no source choice: a hand payout is from the
    company number by definition. Refunds do, because they have no automatic path and genuinely go either way.
  - **`POST`/`GET /admin/treasury/movements`** (`TreasuryMovementsService`). `requestId` (UUID, minted when the
    console's dialog opens) is the idempotency key: the same id again returns the original movement and records
    nothing. `externalRef` and a ≥10-char `note` are required — a move nobody can trace or explain is exactly what
    this removes. The ledger post and an `audit_log` row (`treasury.money_moved`, entity `treasury_movement`, amounts +
    reference + note, nothing personal) share one transaction. The list reads the money from the ledger (direction =
    the sign of the `momo_clearing` leg) and who/why from the audit row.
  - **"Out" is capped at Sua's share** (409 above it) — everything else is families' and tutors' money that withdrawals
    draw on. Read with **`totalByType`**, the platform-wide figure. *(Corrected: this entry first said the dev database's
    two extra `escrow_holding`/`momo_clearing` rows came from the `ensureAccount` race. They came from a raw seed script I
    wrote for a browser check. Migration `0019` merges them and makes a second platform account impossible — see the
    next entry.)* The check runs under **`pg_advisory_xact_lock(0x53554153, 2)`** —
    object 2 in the scheduler's "SUAS" namespace, now listed in `scheduler-lock.ts` — so concurrent requests serialise;
    transaction-scoped, so nothing can be left locked.
  - **`legacyHandPaidMinor`** (renamed from `paidByHandMinor`) is read from the LEDGER: the `momo_clearing` leg of
    `payout:<id>` for paid `provider='manual'` payouts. Hand payouts booked the new way have no such leg, so they drop
    out by construction — no date cutoff to keep in step. The card shows it only when non-zero, telling ops to move
    that much across **without** recording it (the books already think it left). Production almost certainly has none.
  - **Admin:** Reconciliation gains a **Money moved in and out** card (record dialog + table: when, what, amount,
    reference, why, who). The dialog shows Sua's share and blocks an over-share or malformed amount before sending, via
    a new strict **`ghsToMinor`** (`parseFloat` reads "12abc" as 12; a money field must refuse instead). Refunds' mark-paid
    gains a **Sent from** choice with **no default** — `ChoiceButtons` (`components/choice-buttons.tsx`) starts empty on
    purpose, since a pre-selected answer on a money question is one the operator never gave. `newRequestId()` falls back
    to `getRandomValues` where `crypto.randomUUID` is missing (a console opened over plain http on a LAN address).
  - **Verified:** `wallet.e2e` **39 → 46** (out and in each leave the drift unchanged as the fake balance moves; over
    the share → 409 with nothing posted; same `requestId` twice → one transaction, one audit row; **five parallel
    half-share withdrawals → exactly two succeed**; validation/403; the legacy figure), the hand-pay test now asserts
    `platform_revenue +X` with `momo_clearing` untouched, and `refunds.e2e` covers a missing/invalid `sentFrom` (400)
    and both sources. **Five probes, each failing its own tests:** hand payout to `momo_clearing` (2 — the hand-pay test
    and the legacy figure, which counts it); no share guard (2); no advisory lock (1, the parallel test); a fresh
    reference per call (1); ignoring `sentFrom` (1). **Browser**, against a local API with seeded revenue and a refund:
    the legacy line renders; Record stays disabled with nothing chosen, over the GH₵797.05 share, and on "12abc"; an
    out of GH₵500 and an in of GH₵1,000 post and list with the operator's name; the refund's Record is disabled until a
    source is picked and the row then reads "Company MoMo". Zero console errors.
  - **Deliberately not done:** Paystack's fee on a refund sent from its dashboard is not booked (Sua never sees it — it
    shows as a small drift), and an automatic sweep to the bank stays unrecorded until someone records it (unrecorded it
    reads as a shortfall, which is the right alarm). *(The duplicate-system-account item first flagged here is fixed —
    see the next entry.)*

- **One platform ledger account per type, enforced (DONE).** 0001's `UNIQUE (account_type, owner_id, currency)` treats
  NULL owners as distinct, so nothing stopped a second `momo_clearing`/`escrow_holding`. Once one exists, `findOne`
  (`ensureAccount`, `balanceOf`) returns either row, postings can split, and a single-account read understates the
  balance — while reconciliation, which compares each account with its own entries, reports nothing. **The app never
  made one** (0001 seeds the four GHS rows, so the lookup always finds them); the two in the dev database came from **a
  raw seed script I wrote**, which I had first blamed on the app. Migration **`0019`**.
  - **`0019` merges, then indexes.** For each `(account_type, currency)` with more than one NULL-owner row it keeps the
    oldest (`created_at`, then `id`), re-points every `ledger_entries.account_id` to it, adds the others' balances,
    deletes them, then creates `idx_ledger_accounts_system` (`UNIQUE (account_type, currency) WHERE owner_id IS NULL`,
    partial like 0011's). Merging rather than refusing: the rows are indistinguishable, so which one an entry pointed at
    meant nothing, and a refusal would block the deploy over a fact whose only remedy is this same merge by hand.
    `ledger_entries` is the only table referencing `ledger_accounts`. On a database with none it only adds the index.
  - **`ensureAccount` is insert-or-ignore, then read** (`.orIgnore()` + `findOneOrFail`, the `ensureProfile`
    pattern), keeping the `findOne` fast path. Two transactions opening a brand-new tutor wallet at once used to make the
    second fail on the unique constraint and roll its whole posting back (a settlement, say); now it waits on the index
    and reads the winner's row. `AdminVerificationService.provisionWallet` calls it instead of its own find-then-save.
  - **⚠️ The first race test was vacuous, twice.** Eight parallel postings passed against the broken code: first because
    the escrow leg came first and its row lock serialised every posting before the wallet lookup, then — legs swapped —
    because opening each new SCRAM-authenticated connection took long enough that the postings never overlapped. The
    test now **builds the state a race creates**: a second connection inserts the wallet and holds the transaction open,
    the test waits until `pg_stat_activity` shows the posting blocked on the unique index (proof it already missed the
    lookup), then commits. That fails against find-then-save and passes against the fix. Same lesson as `ensureProfile`:
    reproduce the state, not the timing.
  - **Verified:** new `ledger-accounts.e2e-spec` (4 — a second platform account is refused; the 0019 body, run on a
    database with seeded duplicates and money on them, keeps the oldest row, every entry, the per-type totals, zero
    drift and balanced transactions; the blocked-wallet race; `ensureAccount` returns the seeded row). Probes, each
    failing its own test: find-then-save (1); no merge step (the merge test, plus the race test as a cascade of the
    index the failed migration left dropped); no index (2). **Dev database migrated for real:** 6 platform rows → 4,
    `escrow_holding` −90000 and `momo_clearing` −114705 unchanged, all 18 entries kept, zero drift, zero unbalanced
    transactions.
  - **Production:** merging the PR runs `0019` there through Render's `preDeployCommand`. Expected to be index-only; if it
    failed for any reason the deploy would stop and the running version keep serving. `SUA-DEPLOYMENT.md` §5 carries the
    query to look first.

- **Render's Blueprint kept overwriting the database URL, and recreating the database it pointed at (DONE).**
  Production went down (502) and the PR #194 deploy failed with `getaddrinfo ENOTFOUND dpg-…-a`. The user had moved
  Postgres to **Supabase** and Redis to **Upstash**, and `DATABASE_URL`/`REDIS_URL` kept reverting to a Render Postgres
  and Key Value they had deleted. **No migration; no runtime behaviour change beyond two boot warnings.**
  - **The cause was `render.yaml`.** It declared `sua-postgres` + `sua-redis` and wired the two URLs with
    `fromDatabase`/`fromService`. Render's docs (read this session): a sync **overwrites** dashboard values that
    conflict with the file, and **recreates** any declared resource that was deleted. So every push put the Render
    connection strings back, and the deleted database most likely came back empty and billed. The deploy then pointed
    at a database still being provisioned. Its public DNS name resolved again, the internal one did not yet.
  - **The fix is `sync: false`.** Render ignores such a variable on every sync after the first, so the dashboard value
    stays. Both resources are gone from the file. **Removing a definition does not delete the resource**: Render's rule
    is "remove it from the file, sync, then delete it". `api/src/render-blueprint.spec.ts` fails the build if a
    database, a Key Value, `fromDatabase` or `fromService` is declared again. Probed: re-adding the `fromDatabase`
    wiring fails exactly 2 of its 4 tests.
  - **Found on the way: the database connection was unencrypted.** The API sets no TLS options and the Supabase URL had
    no `sslmode`; node-postgres encrypts only when the URL asks. On Render's private network that was harmless; over
    the internet to Supabase it is the password and every row in clear text. **pg 8.21 (pg-connection-string 2.13)
    treats `sslmode=require` as `verify-full`** (read in the installed source), which needs Supabase's CA, so
    `require` alone fails to connect. `.env.production.example` recommended exactly that, and is corrected.
    `sslmode=no-verify` encrypts today; `verify-full` with the CA is the follow-up (it needs the certificate from
    Supabase → Database Settings → SSL Configuration). *(✅ done since — the CA ships in the image; see "The database
    connection verifies it is talking to Supabase")*
  - **`databaseUrlWarnings`** (`api/src/database/database-url-warnings.ts`) warns, at API boot **and** in the
    pre-deploy migrate log (the log an operator actually reads after a failed deploy), when:
    - a non-private host is reached with no TLS. Private means loopback, RFC 1918 or a dotless name such as Render's
      `dpg-…-a`;
    - the host is `*.pooler.supabase.com` on port **6543** while the scheduler runs. The transaction pooler leaks the
      scheduler's session-level advisory lock, and every scheduled job would then be silently skipped.
    Warnings, not refusals, like the proxy-trust and processor-disclosure checks. The URL is **never** put in a message
    (it carries the password), and a test pins that. Probed: disabling the 6543 check fails 3 tests; treating
    `sslmode=disable` as TLS fails 1.
  - **Docs:** `SUA-DEPLOYMENT.md` §1/§3/§6 now describe Supabase + Upstash, plus a new §11 troubleshooting entry. The go-live
    checklist gains the by-hand setup step.
  - **⚠️ The user pasted both production credentials into chat**; they are written nowhere in the repo. Rotate both,
    and give Supabase a long random password: the pooler is reachable from the internet.
  - **User steps:**
    - **Before merge:** Blueprint → Settings → **Auto Sync: No**; set both URLs on `sua-api` (Supabase on port 5432 with
      `?sslmode=no-verify`, Upstash `rediss://`); deploy.
    - **After merge:** **Manual Sync**, then delete the recreated `sua-postgres`/`sua-redis` if present.

- **The database connection verifies it is talking to Supabase (DONE).** The follow-up to the Blueprint fix: the user
  supplied Supabase's root CA (`prod-ca-2021.crt`, Supabase Root 2021 CA, valid to **2031-04-26**). **No migration, no
  change to how the API connects** — node-postgres already does the verification when the URL asks for it, so the work
  is shipping the certificate and saying how to name it.
  - **`api/certs/supabase-root-2021.crt`**, committed (a root CA is a public certificate, no private key) and copied
    into the image by the Dockerfile (`cp -r api/dist api/db api/certs …`), so it is at
    **`/repo/api/certs/supabase-root-2021.crt`** at runtime. The URL is
    `…:5432/postgres?sslmode=verify-full&sslrootcert=/repo/api/certs/supabase-root-2021.crt`.
  - **What the installed pg does with it, read in the source:** `sslrootcert` loads the file as `ssl.ca`;
    `verify-full` leaves Node's defaults (chain AND hostname checked); `uselibpqcompat=true&sslmode=verify-ca` checks
    the chain and skips only the hostname (the fallback if the pooler's certificate does not name its host);
    `no-verify` checks nothing; and a bare `require` is verify-full against the PUBLIC CAs, which fails against
    Supabase. The runbook §3 has a log-line → cause → fix table for the first deploy.
  - **✅ Verified live on 2026-11-15.** This sandbox cannot reach port 5432 (the egress proxy hangs on it), so the proof
    came from production: after `DATABASE_URL` was changed on Render, the redeploy's pre-deploy migration connected
    to Supabase's pooler with **no `WARNING:` line** — that line prints whenever the URL has no `sslmode` or uses
    `no-verify` — and `/health/ready` then reported the database up. So Supabase's pooler presents a certificate
    that chains to this CA. **Do not switch back to `no-verify`.**
  - **The boot warning now names the fix** when the connection is encrypted but unverified (`sslmode=no-verify` on a
    non-private host), pointing at the shipped CA for a Supabase host and at "the provider's CA" otherwise.
  - **`supabase-ca.spec`** (6) pins the certificate's subject, CA flag and **SHA-256 fingerprint** (so a swapped or
    corrupted file cannot pass), fails CI **90 days before expiry**, pins the in-image path, and parses the documented
    URLs through the exact `pg-connection-string` copy pg loads. `dockerfile.spec` asserts the file is shipped.
    **Probed:** dropping it from the image fails exactly 1; removing the nudge fails exactly 2; a swapped certificate
    fails exactly 1.


- **Pre-pilot batch: upload limits, browser security headers, holidays, paused lessons come back (DONE).** Four items
  from the security and UX review, the last found while planning. **No migration, no new dependency.**
  - **Uploads are tutor-only, size-capped and counted.** `POST /storage/uploads` took any signed-in account (a parent
    who registered a minute ago could mint links nothing would ever use) with no size limit and no count.
    - `@Roles('teacher')` — every file Sua takes is a tutor's.
    - **`sizeBytes` is required and signed into the link** as `content-length`; over `UPLOAD_MAX_BYTES` (10 MiB, in
      `@sua/shared`) is a 400 in words. **The control is `ContentLength` on the `PutObjectCommand`**, not the
      `signableHeaders` entry: unlike `content-type`, the presigner signs `content-length` by default whenever the
      command carries one. Probed both ways — removing `ContentLength` fails 4 signing tests, removing it from
      `signableHeaders` fails none (kept there as a guard against a future SDK default). My first comment had this
      wrong; the probe is what caught it.
    - **30 links per tutor per UTC day** (`UploadQuotaService`, Redis), 429 after. Counted only after a link is
      signed, so a refused request costs nothing. **Fails open** on a Redis error — the signed size still holds.
    - The app measures the file it is about to send (`blob.size` on web, `new File(uri).size` natively — expo-file-system
      reads any picked URI) and refuses an oversized one before asking for a link. **Preview builds from before this
      change can no longer upload** (they send no size) — optional would have let anyone skip the limit.
  - **Browser security headers on both static sites** (`render.yaml` `headers:`): a CSP (`script-src 'self'` only,
    styles inline allowed for Radix/sonner, Google Fonts for the console, `connect-src` = the API), `X-Frame-Options:
    DENY`, `nosniff`, a referrer policy, HSTS, a permissions policy. `render-blueprint.spec` fails if `script-src`
    grows beyond `'self'`, framing is allowed, or `connect-src` drifts from the apps' production `EXPO_PUBLIC_API_URL`.
    **Render applies them only on a Blueprint sync — Auto Sync is off, so Manual Sync after merging.** Verified in
    Chromium against the built console and site served with the exact headers from `render.yaml`: sign-in, nine
    console routes, the Holidays flow, the website and its help page's API call — **zero CSP violations**, and the
    console refuses to render in a frame.
  - **Holidays** (`admin/holidays`, `HolidaysService` in the sessions module, a **Holidays** tab on the admin
    Catalog). `calendar_exceptions` was always honoured by `generate` but nothing could add a row.
    - Adding one **deletes** that day's upcoming `scheduled`/`reminded` lessons in the same transaction as the row
      and an `audit_log` `calendar.holiday_added`, then tells each family and tutor once per arrangement
      (`holiday_no_lessons`, non-critical — one holiday touches every arrangement, and SMS-ing them all would spend
      the budget OTP logins share). Deleted, not cancelled: `computeMonthAmount` bills every session row in a month,
      and a cancelled row would block the slot from returning.
    - Removing it regenerates that day (inside the 28-day window) for arrangements meeting on that weekday and sends
      `holiday_lessons_restored`. A past day, a day that doesn't exist (2026-02-30) or a duplicate is refused.
    - `GET /admin/holidays/impact?date=` drives the confirm dialog: "This takes 1 lesson across 1 arrangement off the
      timetable". No dates are pre-loaded — **enter the pilot's holidays** (go-live checklist).
  - **Paused lessons come back.** `generate` skips any slot that already has a session row in ANY status, and the
    non-payment pause and the safeguarding freeze both marked upcoming lessons `cancelled` — so paying, or being
    reinstated, brought back only the lessons past the ~4 weeks already generated. The test of it asserted
    `upcoming >= 0`.
    - New `SessionSchedulingService.removeUpcoming`: both now **delete** future untouched lessons (a lesson whose start
      has passed is history and is still cancelled). An admin's single cancel and a contract cancellation still
      cancel — those are decisions about specific lessons that must not come back.
    - **The billing sweep had to change too**: it skipped every contract with nothing owed this month, and once the
      paused lessons are gone a family that has paid for what was taught lands exactly there. It now resumes any
      contract that is no longer paused, and only ones it paused itself (a Redis marker, `escrow:paused:<id>`), so a
      newly confirmed contract is never told its lessons "resumed". Losing the marker costs only the message: the
      hourly `generate` restores the lessons on its own.
  - **Verified:** new `paused-lessons.e2e` (3 — the same slots return after paying and after reinstatement;
    no false "resumed"), `holidays.e2e` (8), `storage.e2e` +5, `upload-quota.spec` (4), signing spec +8, renderer +3,
    admin client +1. **Probes:** cancel-instead-of-delete fails exactly the 2 restore tests; skipping regeneration on
    holiday removal fails exactly 1; letting parents upload fails exactly 1; a weakened `script-src` or a drifted
    `connect-src` fails the blueprint spec. Sweep: `pnpm -r typecheck` · `pnpm lint` · unit (api **649**, shared 97,
    admin **56**, mobile-core 120, site 23, scripts 18) · **full e2e 39 suites / 430 tests**.
  - **Still to do on a device:** one real upload from a rebuilt preview build against R2 — the first time a signed
    `content-length` meets the real store.

- **Dependabot triage — 12 advisories down to 9; the API's production tree is clean (DONE).** GitHub reported 10
  open alerts on `main` (5 high). Triaged from `pnpm audit` (the Dependabot API is 403 for this session's
  credential), where the dependency PATH decides reachability. Three changes; no migration, no runtime behaviour
  change.
  - **`zod` 3.25.76 → 4.6.7 in the API** (the env schema is its only user). Upgraded rather than left as last time,
    because the schema uses only simple features and its behaviour could be pinned exactly: a probe parsed 13
    inputs (`.env.example`, `.env.production.example`, coercion, empty strings, bad enums, short secrets, missing
    keys) on both versions, and **the parsed values and the failing keys were byte-identical**. Only zod 4's
    wording of an error changes ("Invalid input: expected string, received undefined"). **The GitHub alert does
    NOT close:** `@expo/cli` 57 still depends on zod 3, nested under it, so the advisory now lives only on a
    developer-machine CLI. What did change is that the zod in the API image is patched.
  - **`@aws-sdk/client-s3` + `s3-request-presigner` 3.1069 → 3.1161 (in-major).** `@aws-sdk/xml-builder` dropped
    `fast-xml-parser` from 3.972.31, so the copy that parsed our object storage's responses is gone. Pinned to a
    release ~3 weeks old, and installed with `--config.minimum-release-age=20160` (14 days) so every transitive
    `@smithy/*` package it pulled in is at least that old too — the newest is 2026-11-05. The signing spec (type
    and length signed, no checksum params, SDK signature reproduced) is unchanged and green.
  - **`s3rver` replaced by an in-process fake S3 that VERIFIES signatures** (`api/test/utils/fake-s3.ts`, on a
    shared verifier `api/test/utils/sigv4.ts`). s3rver was unmaintained, and it carried `dicer` (HIGH, no patched
    release) and `fast-xml-parser` 3.x (two moderates) for features Sua never calls. More importantly it checked no
    signature, so the e2e could never prove an upload link binds its type and size — CLAUDE.md said so in two
    places.
    - The fake handles exactly what Sua uses: path-style `GET /` (the readiness probe), presigned `PUT`/`GET`
      (honouring `response-content-type`), `HEAD`, and the SDK's header-signed `DELETE`. Anything else is a 501,
      so a new use is loud rather than half-working.
    - The verifier checks both presigned-query and `Authorization`-header SigV4, the credential scope, expiry, a
      15-minute clock skew, and the body hash a header-signed request declares. It parses the query by hand
      (`URLSearchParams` reads `+` as a space; SigV4 never does) and compares with `timingSafeEqual`.
    - **One verifier, two users:** the signing unit spec now calls it instead of its own copy, so its first test
      ("reproduces the SDK signature") is also what proves the fake agrees with the SDK.
    - `storage.e2e` +4, end to end for the first time: a PUT with `text/html` is 403 `SignatureDoesNotMatch` and
      nothing is stored; a different size is 403; a tampered `X-Amz-Expires` is 403; the SDK's delete still works.
      The e2e credentials are now distinct (`fake-s3-access-key`/`fake-s3-secret-key`) so a verifier that mixed
      them up would fail.
  - **Probed:** unsigning the content type fails exactly the e2e type test (and 6 unit cases); dropping
    `ContentLength` fails exactly the e2e size test; a verifier that accepts any signature fails 4 unit cases.
    **⚠️ A probe left the untracked `sigv4.ts` modified**: `git checkout` silently does nothing on an untracked
    file. Restore a probe of a new file by hand, and grep for the probe marker before committing.
  - **The 9 left, all dev tooling or the app's own dependencies on Expo:** `image-size` ×2 (metro, build time,
    needs 2.x), `decode-uri-component` ×2 (expo-router's `query-string`; needs an ESM-only 0.5 that its CJS
    `require` cannot load), `zod` (`@expo/cli`), `uuid` 7 (Expo config plugins' `xcode`, v4 only), `fast-xml-parser`
    4.5.7 (the RN CLI's Android doctor), and `glob`/`minimatch` (`@nestjs/cli`, typescript-eslint, typeorm — need
    attacker-controlled patterns). Each needs a cross-major jump under a pinned parent, and the Expo ones move only
    with an Expo SDK upgrade.
  - **Sweep:** `pnpm install --frozen-lockfile` · `pnpm -r typecheck` · `pnpm lint` · unit (api 649, shared 97, admin 56,
    mobile-core 120, site 23, scripts 18) · `pnpm build` · **full e2e 39 suites / 434 tests**.

- **Expo SDK 57 → 58 (DONE).** SDK 58 has been out since 2026-09-29, and store Expo Go only runs the newest SDK,
  so the SDK 57 project no longer opened in it. Mobile-only plus one admin version bump; no API change.
  - **The pins are exactly what `expo@58.0.23` ships** in `bundledNativeModules.json`: React Native 0.86 → **0.88.1**,
    React 19.2.3 → **19.3.0**, expo-router 57 → **58.0.30**, and the root overrides for gesture-handler / reanimated /
    worklets → **3.3.0 / 4.7.1 / 0.13.0** (the native-module rule above still applies: the `expo-*` family moves
    together and is pinned exactly). `@expo/dom-webview` is pinned to **58.0.2** in the overrides as well: the old
    lockfile kept 57.0.0 as the resolution of expo's optional `"*"` peer, which `pnpm install` will not re-resolve on
    its own.
  - **Installed with `--config.minimum-release-age=20160`** (14 days). That is why `npx expo install --check` and
    `expo-doctor` report "15 packages out of date": they compare with the newest SDK 58 patches (58.0.26, out
    2026-11-17), all younger than 14 days. Take them in a later bump once they are old enough. *(taken since — expo
    58.1.1; see "Expo 58.1.1, the tutor app's map module, Dependabot 20 → 14, and a phone test script")*
  - **⚠️ Expo Router 58 broke the parent's Find screen**, and only a browser could show it. A tab with
    `href: null` is now turned into `hidden: true` (`expo-router/build/layouts/TabsClient.js` carries a TODO about
    "the new redirect behavior"), and navigating to a hidden tab redirects to the first one. So "Find a tutor" on
    Home, the entry to the whole booking funnel, silently went nowhere. Typecheck, lint and unit tests were all
    green. **Find is now its own screen** (`app/find.tsx`, a `GreenHeader` with a back button) instead of a hidden
    tab. **Rule: never hide a tab with `href: null` again; give the screen its own route.**
  - **The admin console moved to React 19.3.0 as well.** The hoisted linker shares packages such as
    `@tanstack/react-query` between the admin and the apps, so two Reacts in the workspace left nested
    `react@19.2.3` copies under those shared packages (expo-doctor's duplicate-module check). Metro never loaded them
    (`disableHierarchicalLookup`), but one React in the workspace is the robust state. Admin typecheck, lint, 56
    tests and the Vite build pass on it.
  - **Advisories: 9 → 3, none high.** SDK 58 drops `image-size` (metro 0.87), `query-string` and
    `decode-uri-component` (expo-router 58), and its tooling moved to zod 4 and `xcode` 4 (patched `uuid`). Left:
    `glob` and `minimatch` (moderate; `@nestjs/cli`, typescript-eslint, typeorm; need attacker-controlled patterns)
    and `fast-xml-parser` 4.5.7 (low) under `@react-native-community/cli` 13.6.9. **That CLI was kept on purpose:**
    React Native 0.88 makes it an optional peer, but removing it could break a native Android build, which cannot be
    tested here, to clear one low advisory.
  - **Still flagged by expo-doctor, all pre-existing:** the monorepo's `disableHierarchicalLookup` Metro setting
    (deliberate), and `expo-image-manipulator` declared by mobile-core but installed only in the tutor app (the parent
    never calls the photo uploader).
  - **Verified here:** `expo config` resolves SDK 58.0.0 for both apps; both web bundles exported and driven in
    Chromium against a local API. Sign-in with a real OTP, the re-consent gate, then:
    - Tutor app: home, sessions, wallet, profile and inbox.
    - Parent app: home (with the payment-due card), sessions, wallet, inbox, profile, children, a lesson's check-in
      screen, booking and help. Find is reached from Home, Back returns, and a direct `/find` link opens.

    Zero page errors. The only console errors were two expected 404s for a tutor who is not in search. Sweep:
    `pnpm install --frozen-lockfile` · `pnpm -r typecheck` · `pnpm lint` · unit (api 649, shared 97, admin 56,
    mobile-core 120, site 23, scripts 18) · `pnpm build`.
  - **⚠️ Native behaviour still needs a phone**, because nothing here can build an Android or iOS app. Run
    `pnpm build:preview` for both apps (preview builds were already due for a rebuild after the upload-size change),
    then sign in, scan a check-in QR, upload a document, take a profile photo, open the lesson-location picker and
    receive a push.

- **iOS push sent to Apple directly (DONE — keys deliberately NOT set in production).** The iPhone app has always
  registered an **APNs** token (`getDevicePushTokenAsync()`), while the server only spoke FCM v1, which cannot use
  one, so iPhones never got a push. **Decision (2026-11): send to Apple directly** rather than add the Firebase iOS
  SDK to both apps. This amends the locked "push = FCM" line for iOS only. **No migration, no new dependency, no
  app change.**
  - **`ApnsPushSender`** (`api/src/comms/push/apns-push-sender.ts`) uses `node:http2` and `node:crypto` only:
    - **Provider token:** an ES256 JWT signed from the `.p8` (`dsaEncoding: 'ieee-p1363'`, because JOSE wants raw
      r‖s, not DER). Reused for **50 minutes**, held in memory so it costs no Redis commands. Apple rejects a token
      over an hour old and throttles refreshes faster than every 20 minutes, so after a rejection it re-mints only
      once the token is 20 minutes old.
    - **Topic:** the app's **bundle id**, from the shared `APP_STORE_IDENTITY[app].iosBundleId` (new field). A spec
      reads both `app.json` files and fails if either drifts from the topic.
    - **⚠️ The data goes under a top-level `body` key**, `{ aps: { alert, sound }, body: <pushData> }`, because
      expo-notifications reads a remote push's data on iOS from `userInfo["body"]`
      (`NotificationRecords.swift` → `serializedNotificationData`). Put anywhere else, a tapped iPhone notification
      opens nothing. Found by reading the installed native source, not assumed.
    - **Development builds:** a `BadDeviceToken` from production is retried once against the sandbox host
      (development-client builds hold sandbox tokens), and the token is then remembered as sandbox (bounded at 1,000).
  - **`PushSender.send(target, message)`**, where `target = { token, platform, app }`, replaces the bare token. The
    dispatcher derives `app` from the recipient's role (`pushAppFor`); staff have no mobile app and are never
    pushed to. **`PushRouter`** sends `ios` to APNs and `android`/`web` to FCM, and its `platforms` is the union of
    what is configured, so the existing device filter still only picks a reachable phone.
    `PUSH_SENDER=fcm` turns real push on; iPhones join only when **`APNS_KEY_P8` + `APNS_KEY_ID` + `APNS_TEAM_ID`**
    are all set. The contract moved to `push/push-types.ts`, so the senders don't import each other.
  - **Dead tokens are forgotten.** A new **`PushTokenRevoked`** error makes the dispatcher delete that `user_devices`
    row and try the user's next phone (at most 3, so a run of dead tokens can't hold up the sweep). Thrown **only**
    for reasons specific to the token:
    - **APNs:** `410`, `Unregistered`/`ExpiredToken`, or `BadDeviceToken` from both hosts.
    - **FCM:** a 404 carrying `errorCode: UNREGISTERED`.

    A wrong topic (`DeviceTokenNotForTopic`), a bad key, a plain 404 (a wrong project id) or an outage is an
    ordinary failure: reporting those as dead would let **one misconfiguration delete every user's registration**.
  - **⚠️ NOT live yet, on purpose: the privacy policy names only Google (Firebase)**, and Apple would receive iPhone
    push tokens and notification text. `PoliciesService` now warns at boot when APNs is configured with real push on
    and the policy doesn't say "Apple". The fix is a policy version bump, which is part of decision 2 in the
    open-decisions write-up (one corrected version, lawyer-reviewed, before launch). **Leave the three `APNS_*` keys
    unset on Render until then.** *(Apple is named in the draft since — `docs/legal/drafts/privacy-policy.DRAFT.md`;
    set the keys only after that version is published.)*
  - **Verified:**
    - `apns-push-sender.spec` (14), against a local cleartext HTTP/2 server standing in for Apple:
      - the JWT verifies with the key's public half and is reused, and re-minted after 50 minutes;
      - topic per app, `body` nesting, the sandbox retry and then sandbox-first;
      - dead vs not-dead reasons, the request deadline, and the 4KB payload limit.
    - `push-sender.spec` (9): routing, the gateway choice per env, FCM `UNREGISTERED` vs a plain 404, and the
      bundle-id topics against both `app.json` files.
    - Dispatcher spec +6: iPhone reached with the right app, staff skipped, dead token deleted and the next phone
      used, a failed send keeps the device, three dead tokens then SMS.
    - `comms.e2e` +1: the delete runs against the real repository.
    - `processor-disclosure.spec` +2.
    - **Probes, each failing exactly its own tests:** data moved to top level (1); a wrong topic treated as dead (1);
      dead token not deleted (2); no sandbox retry (1).
    - Sweep: typecheck · lint · api unit **680** · shared 97 · scripts 18 · **full e2e 39 suites / 435 tests**.
  - **Still needs an iPhone:** a development or preview iOS build, the three keys on a non-production API, and one
    push to see it arrive and open the right screen when tapped.

- **Saved data between launches — low-risk screens only (DONE).** Approved (2026-11): Home paints from the last
  copy instead of a skeleton, but **only names and the timetable** are kept on the phone. Client-only, **no new
  dependency** (the plan named three; none were needed), no API change.
  - **What is saved** (`SAVED_QUERY_KEYS` in `mobile-core/src/query/persist.ts`, matched on the WHOLE key): the
    tutor's profile and verification status, the parent's profile and children, the lesson LIST (`['sessions']`,
    not a lesson's detail), and the subject and level lists.
  - **What is never saved, each because of what a stale copy could make someone do:**
    - **money** — wallet, earnings, payouts, escrow, payments, refunds, bookings (a stale `payment_pending` could
      prompt a second payment), fee rules and price bands;
    - **messages, alerts and other people's details**, including the meeting point;
    - **policy text**, so nobody accepts a revised document while reading an older saved copy;
    - **support and emergency numbers**, because emptying a `SUPPORT_*`/`EMERGENCY_*` var must still withdraw a
      wrong number at once;
    - **consent status**, so a stale "up to date" can never close the re-consent gate.

    `persist.test.ts` **classifies every key in `qk`**, so a new query key fails the build until someone decides.
  - **The tutor's saved profile has its referees removed** (other people's phone numbers). Nothing reads
    referees from that query — onboarding loads them fresh from the API — so the blank list can never show.
  - **Restore is part of the auth store's `hydrate()`**, before `hydrated: true`. So the first screen renders
    with the copy, and every saved query is refetched on mount because it is past `staleTime`. The usual
    `PersistQueryClientProvider` could not do this: it restores at mount, before anyone knows whose session it
    is. The read is bounded at `RESTORE_DEADLINE_MS` (1.5s) because the native splash waits on it. Every cache
    step goes through `quietly()`, so a full disk can cost a slower launch but never a sign-out.
  - **One account, one build, one day.** A copy is used only if its `app`, `userId` and `build` all match.
    - `build` is the format number plus version plus `Constants.nativeBuildVersion`, which EAS increments on
      every build.
    - Nothing over `SAVED_CACHE_MAX_AGE_MS` (24h) is used, judged per query by `dataUpdatedAt`.
    - The allowlist is applied again on the way IN.
    - A copy that fails any check is deleted.
  - **⚠️ Found and fixed on the way: sign-out never emptied the in-memory cache.** A second person signing in on
    the same phone in the same app session briefly saw the first person's children, lessons and wallet.
    - The cache is now wiped when the session ends: sign-out, a refused refresh, and a launch with no session.
    - It is also wiped before every sign-in.
    - On sign-out, saving stops first and the wipe runs only after the session has gone, so the signed-in
      screens have unmounted and nothing re-requests what is being emptied.
  - **Where it lives:** a file in the app's CACHE directory (`expo-file-system` `Paths.cache`, lazily imported;
    `localStorage` on web).
    - Neither Android Auto Backup nor iCloud copies that directory, which is why the plan's
      `android.allowBackup: false` was dropped.
    - The sign-in itself is already kept out of backups by the `expo-secure-store` plugin both apps list.
  - **Verified in a real browser** (the parent web build against a local API, with API calls held for 3s):
    - the copy holds exactly `parent/profile`, `parent/wards` and `sessions` (1.9KB);
    - Home shows the family at ~0.7s with the copy and is still a skeleton at 3.5s without it;
    - the empty "Add your first child" state never appears in either run;
    - sign-out leaves no session and no copy;
    - parent B signing in on a phone that still holds A's copy never sees A's data, and the copy then belongs
      to B.
  - **Probes, each failing its own test:**
    - no wipe at sign-out (1), at sign-in (1) or behind a write in progress (1);
    - `wallet` allowed (4);
    - no re-filter on the way in (1);
    - referees kept (2);
    - any account's copy accepted (2);
    - pending save not cancelled (1);
    - listener not removed (1).

    Two "generation" guards no test could reach were deleted rather than kept untested. Two probes first read
    green because the edit stopped the suite compiling (25 tests, not 45). **Read the test count, not just
    "passed".**
  - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · mobile-core **148** (was 120).
  - **Needs a phone:** the native file read/write and the launch timing behind the real splash, on a preview
    build.

- **A short month can be paid off, a full refund never fails, and paying with credit no longer charges twice
  (DONE).** Decisions 1C and 7B from the open-decisions write-up (approved 2026-11), plus a live double-charge bug
  found doing them. **No migration.**
  - **⚠️ The bug: a month paid partly with credit read as unpaid, and Pay charged the WHOLE month again.**
    `statusFor` compared the month's lessons with the hold for that exact month, and the funding endpoint charged
    `month amount − credit`. But credit carried forward EXTENDS the previous month's hold rather than adding to this
    one, so once applied it vanished from both sides. Proved before fixing it: GH₵100 credit + GH₵100 paid on a
    GH₵200 month read `funded: false`, and a second tap charged **GH₵200**. Reachable by any family with a cancelled
    or no-show lesson behind them.
  - **One calculation now answers "what does this family still owe?"**, both for what the app shows and what Pay
    charges: `EscrowService.monthsOwed`. It runs the reserve plan (`planReserve`) over work already delivered plus,
    for a month that is not over, the lessons still on its timetable, then `owedByMonth` groups what no hold can
    cover by month and applies loose credit **oldest month first**. `planReserve` now also reports `unmet` per
    lesson.
    - A month that is over owes only for work actually delivered: a `scheduled` lesson left in it never happened.
    - A cancelled, expired or settled lesson costs nothing.
    - A "nobody was home" lesson costs its 30% share, and so does one the family is **contesting**: the most a
      contested wasted trip can ever pay the tutor is that share. `pendingDraws` reads where a dispute came from
      off the latest `dispute_opened` event (one batched query). It held back the whole lesson, which asked the
      family to pay for a lesson nobody says happened.
  - **`ContractEscrowDto` gains `outstandingMinor`** (still to pay this month) **and `earlierBalances`**
    (`{period, amountMinor}[]`). `funded` is now `outstandingMinor === 0`, and `overdue` keys off it too.
    `UnfundedContractDto` gains both, summed. All optional on the wire, so a client against an older API falls
    back to `dueMinor`.
  - **1C — an earlier month's balance is its own payment.** `POST /contracts/:id/escrow/fund {period}` charges
    exactly what that month's delivered lessons still need. `recordFunded` already tops up a month's existing hold,
    so the money lands in that month. A month with nothing owed is **409** "Nothing is owed for that month."
    - **⚠️ Paying a past month must not generate lessons in it.** The endpoint called `generate` from the month's
      start, which would have created `scheduled` lessons on past days. The timeout sweep would then have marked
      them as tutor no-shows that never happened, and they would have been billed too. It now generates only from
      now, and only for a month that is not over.
    - The billing sweep sends **`escrow_balance_due`** (critical, SMS fallback, routed to Home) **at most weekly**
      per month, not daily. The month is not getting more urgent, and the Home card carries it in between.
    - **The pause rule is unchanged:** a short month still does not pause lessons.
  - **7B — a full refund returns whatever escrow holds for the lesson.**
    - **How:** `EscrowService.allocateHeldFor` reserves every OTHER unsettled lesson's claim first (`planReserve`
      again), then takes what is left in the holds covering that day: the whole lesson, part of it, or nothing.
    - **Why it changed:** it used `allocateForSession`, which demanded the whole lesson and **refused** in a month
      paid short, so the dispute could not be settled at all. Where it did succeed, it could take money a lesson
      already taught was waiting on.
    - **Covers delivered lessons too, not only contested "nobody was home" claims** — same rule, strictly safer.
      In a month paid in full nothing changes.
    - `settleDispute` now returns what it refunded, and the dispute record and the family's `dispute_resolved`
      message carry that, not the lesson's value.
    - The admin dialog shows the new `DisputeSettlementPreviewDto.fullRefundMinor`, with a note when it is less
      than the lesson.
  - **Clients:**
    - **Pay card:** the parent's card (`billingPrompt`) asks for what is still owed rather than the month's bill,
      and offers each earlier balance as its own payment (`earlier_balance`, ranked after a pause or an overdue
      month). It sends the `period`. "N other payments due" now counts payments, not arrangements.
    - **Booking detail:** shows "GH₵X still to pay of GH₵Y" plus a "Pay October's balance" card.
    - **Admin:** "Unfunded months" shows **Still owed**, and labels a row "Earlier month owing".
  - **⚠️ Known and NOT changed: a month fully covered by credit is not applied until the family taps Pay.** *(✅ fixed
    since — option C; see "Settlement follows the plan, and credit is applied every night")* The
    card correctly says nothing is owed, but the previous month's hold only moves (`carryForward`) on that tap. Until
    then those lessons cannot settle, and after the exposure cap they pause; the paused card then offers "Apply my
    credit". This is unchanged from before. Moving holds automatically in the daily sweep was considered and
    **rejected**: `carryForward` extends every finished hold, settlement draws oldest-first, and a new month's
    lesson can then spend money an earlier month's lesson is still waiting on (realistic at month-end, when the last
    lessons are still in their dispute window). The real fix is settlement drawing from a lesson's own month first.
    That changes the core allocation order, so it is flagged for a decision rather than done here.
  - **Verified:**
    - **Tests:** new e2e `month-balance.e2e-spec` (11), `escrow-cover.spec` +5, and billing prompt +7. In
      `wallet.e2e`, the fixture's "nobody was home" lesson is now seeded as scheduled and flipped after funding (the
      real order), because a month is billed for what its lessons will draw.
    - **Probes — seven, each failing its own tests:** old charge formula (5); whole-lesson refund (2); generate from
      the month's start (1, once the test's arrangement was kept under the pause cap, since a paused arrangement
      generates nothing and hid it); billing a finished month's timetable (1); no reminder dedupe (1); recording
      the lesson's value as the refund (2); contested claim held at the whole lesson (1).
    - **Browser, against a local API:** Home shows "GH₵50.00 still owed for October" and Pay sends
      `{"period":"2026-10"}`. Booking detail reads "GH₵100.00 still to pay of GH₵200.00". The admin full-refund
      preview reads "Family gets back GH₵30.00" with the short-month note. The unfunded page totals GH₵150 still
      owed. Zero console errors.
    - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · unit (api **689**, shared 97, admin 56, mobile-core **155**,
      site 23, scripts 18) · **full e2e 40 suites / 446 tests**.

- **Children's-data consent is renewed per child, and withdrawing consent leads into closing the account (DONE).**
  Decisions 3B and 4B from the open-decisions write-up (approved 2026-11). **No migration** — `consents` already
  carries `on_behalf_of_ward`.
  - **3B — `child_data` joins the re-consent gate, for parents with children only.** `RECONSENT_POLICY_TYPES` is
    now `terms | privacy | child_data`. `ReconsentService.status` lists `child_data` only while at least one of the
    parent's children has no live consent at `POLICY_VERSION_CHILD_DATA` (judged on that child's own rows), and
    `OutdatedConsentDto.wards` names those children, first names only. Accepting writes **one consent row per child
    listed**, each naming the child; the rows and the `user.consents_reaccepted` audit row (which records the number
    of children) now commit in one transaction. A tutor is never asked: only parents have children.
  - **The admin coverage report is judged per child too.** It took the parent's newest `child_data` consent across
    ALL their children, so a parent who added one child before a revision and one after read as fully covered. The
    parent's standing is now their weakest child's: missing if any child has no consent, otherwise the oldest version.
  - **Editing a child's details still needs no new consent** (recorded with 3B): correcting a name or school is the
    parent exercising their right to correct data, for the same purpose. Edits are already audited.
  - **4B — withdrawing the Terms or Privacy Policy is closing the account.** Neither app offered withdrawal at all,
    and the API's bare withdrawal only locked the app behind the gate, whose one exit was to accept again.
    - **Profile** (both apps) gains **Withdraw my consent**: a dialog says Sua can't run an account without these,
      what is removed and what is kept, then leads into the same pre-flight and blockers as Delete. Parents are also
      told that one child's details can be withdrawn by removing that child instead.
    - **`POST /me/consents/terms|privacy/withdraw` now 409s** with `route: 'close_account'`, and `child_data` with
      `route: 'remove_child'` (a child's details can't be kept without it). New shared `ACCOUNT_CONSENT_TYPES` and
      `WITHDRAWABLE_CONSENT_TYPES` (`kyc_processing` only); the client's `withdrawConsent` is typed to the latter.
      This goes slightly past the letter of 4B: refusing the bare call makes the lock-yourself-out state
      unreachable rather than merely unoffered. Closing the account still records the withdrawal (erasure marks every
      consent withdrawn).
  - **The gate can be declined honestly.** "I don't agree" opens a screen that says what not agreeing means: for the
    Terms/Privacy, closing the account; for a child, removing them (a child with no bookings can be removed right
    there, and the gate re-checks and opens) or closing the account. **Close my account** runs the same deletion flow
    inside the gate, with its blockers and **Get help**. `DeleteAccountRow` became a `useAccountClosure` hook so the
    Delete row, the withdraw row and the gate share one flow. The gate's old fallback note ("your existing
    arrangements and money are unaffected — get in touch") is gone: it promised nothing it could deliver.
  - **The gate's "What changed" card is keyed by `type@version`** (`CHANGE_SUMMARIES`). It was one hardcoded paragraph
    about the 2026-09-10 revision, and would have described the wrong change the first time any other document was
    revised. A revision with no entry gets a generic line plus the side-by-side "read the version you agreed to".
  - **Verified:**
    - New `consent-renewal.e2e-spec` (8): nothing asked while covered; only the child behind is listed; the admin
      report flags the parent; a partial accept is refused naming the notice; one row per child, naming the child;
      two children in one acceptance; declining by removing the child; a tutor is never asked.
    - `act843.e2e` +1 (409 with the route, nothing withdrawn) and two existing withdrawal tests rewritten to the new
      rule. `policies.e2e`'s "keeps the two consent notices out of the re-consent gate" pinned the old rule and failed
      the full run; it now pins the new one (the identity notice stays out; a parent with no children has nothing
      outstanding, and accepting `child_data` records nothing).
    - **Four probes, each failing its own tests:** the old per-parent coverage (1); rows that don't name the child
      (3); status ignoring which child (4); withdraw refusal off (2).
    - **Browser** (parent web build against a local API with one child's consent aged): the gate reads "We've updated
      how we look after your children's details … for Ama" and accepting posts `{"types":["child_data"]}` and opens
      the app; "I don't agree" shows the honest screen and **Remove Ama** opens the app; Profile → Withdraw shows the
      explanation and leads into "Delete your account?". Zero console errors.
    - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · unit (api 689, shared 97, admin 56, mobile-core 155, site 23,
      scripts 18) · **full e2e 41 suites / 455 tests**.

- **A revised Child Safety policy is re-signed, with 14 days' grace (DONE).** Decision 6B from the open-decisions
  write-up (approved 2026-11). Tutors sign the policy once per version, and when a new version was published,
  approved tutors carried on as if nothing had changed: no prompt, and their record still showing the old version.
  **No migration.**
  - **`ChildSafetyRenewalService`** (teachers module) is the one place this lives.
    - **When a version was published** is the first time the server saw it as the version in force, recorded in
      `audit_log` (`entity_type='policy_publication'`, action `policy.child_safety_published`, `changes.version`), the
      payout switch's pattern. It is recorded at boot and on any read, so the grace starts with the deploy that
      changes `POLICY_VERSION_CHILD_SAFETY`. Concurrent first reads can each write a row; the earliest wins.
    - **The grace** is `CHILD_SAFETY_RESIGN_GRACE_DAYS` (new env, default 14, 0 allowed) from that date.
    - **After it**, an approved tutor without a declaration at the current version is dropped from `GET /teachers`
      (one batched query in `enrichPublic`), `GET /teachers/:id` 404s, and `POST /bookings` refuses them with the
      same "not available" message. **Lessons already booked carry on**: cancelling a family's lessons over a wording
      update would punish the family, not the tutor.
  - **Reminders:** a daily `child-safety-renewal` job (new in `SCHEDULER_JOBS`, the admin Scheduler page and the API
    reference) tells each unsigned approved tutor once per stage per version, deduped in Redis: a first notice, a
    week before the deadline, two days before, and when they drop out of search. `child_safety_resign_needed` and
    `child_safety_resign_overdue` are both **critical** (SMS fallback), because the tutors who most need this are the
    ones who rarely open the app. Both SMS bodies fit one segment.
  - **Ops list:** `GET /admin/compliance/child-safety` and a **Child Safety policy** card on the admin Compliance
    page: the version, when it was published, the deadline, and each unsigned tutor with phone, last version signed
    and whether they are already hidden. The route sits on a controller in the teachers module, because compliance
    cannot import teachers.
  - **Tutor app:**
    - `TeacherProfileDto.childSafetyRenewal` (null when signed or before approval).
    - A Home card during the grace ("Please re-sign … by Fri 4 Dec").
    - A new `child_safety` discovery blocker once hidden. It comes first, is mirrored in `discoveryBlockers` and
      routed in `FIX_ROUTE`; keep it in lock-step with `enrichPublic`.
    - A new **`/child-safety`** screen: the published policy, a checkbox, and Sign with the version the document
      declares, never a guessed one.
    - Inbox entries for both templates, routed to that screen.
  - **Not changed, deliberately:** signing goes through the existing `POST /teachers/me/safety-declaration`, which
    already accepted any tutor status. And a revision still does not un-verify anyone: hiding them from new families
    after the grace is the whole consequence.
  - **Verified:**
    - New `child-safety-renewal.e2e-spec` (9). The publication is recorded once. During the grace the tutor stays in
      search and sees the deadline (14 days). A tutor who signed is asked nothing. The sweep tells once however often
      it runs. The ops list is staff-only. After the grace (the publication row moved back 15 days), the tutor is out
      of search, their profile 404s and booking them is refused, while the signed tutor is still bookable. The overdue
      notice goes once. Signing brings them straight back.
    - **Four probes, each failing its own tests:** search not filtered (1), booking not checked (1), no dedupe (2), no
      grace (1).
    - `visibility.test` +1 and admin `api.test` +1.
    - **Browser** (tutor web build and admin build against a local API):
      - the Home card reads "Sign by Fri, Dec 4";
      - the screen shows the policy and Sign posts `{"policyVersion":"2026-01-01"}`, and the card is gone afterwards;
      - with the grace run out, Home reads "New families can't find you yet" and taps through to the screen;
      - the admin card lists the tutor as "Hidden — not signed", and the Scheduler card runs and reports
        `unsigned 1 · notified 1 · hidden 1`.

      Zero console errors.
    - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · unit (api 697, shared 97, admin 57, mobile-core 156, site 23,
      scripts 18) · **full e2e 42 suites / 464 tests**.

- **Child-device check-in stays off, and one corrected Privacy Policy is drafted (DONE).** Decisions 5A and 2B from the
  open-decisions write-up (approved 2026-11). **No migration.**
  - **5A: a child's own device cannot check a lesson in, and now the API says so too.** The Parent app stopped offering
    pairing when it was found that a paired device can only OPEN a lesson (closing is the parent's code and the tutor's
    scan), leaving it `open` with nobody present able to end it. But the server routes still worked for anyone calling
    them directly.
    - New `WARD_DEVICE_CHECKIN_ENABLED` (default **false**, in both env templates). `assertWardDeviceCheckin`
      (`parents/ward-device-switch.ts`) answers **403** first thing in `POST /parents/me/wards/:wardId/devices`,
      `POST /ward-devices/pair` and `POST /sessions/:id/ward-scan-open`.
    - Listing and revoking devices keep working, so a parent can still see and remove anything paired before.
    - **Turning it on needs a ruling on who may close a lesson a child opened** (the decisions write-up's option C: the
      parent ends it remotely), not just the flag. The switch's comment says so.
    - `sessions.e2e` +1 (all three routes 403, the device list still 200). The existing paired-device test turns the
      switch on in a `try/finally`. Probe: removing the switch fails exactly the refusal test.
  - **2B: `docs/legal/drafts/privacy-policy.DRAFT.md`, one corrected Privacy Policy for the lawyer.** Not published and
    not served: nothing lists `docs/legal/drafts/` (the archive spec reads `archive/` only, and the site and the API read
    named files).
    - **The header** gives the six steps to publish it (archive the old text, `POLICY_VERSION_HISTORY`, the env var,
      a `CHANGE_SUMMARIES` entry, and only then the `APNS_*` keys).
    - **A change table** says why each change was made, in terms of what the code does. It covers IP addresses kept as
      consent evidence, the copy kept on the phone, a child's age and school, device pairing removed, the notification
      text that reaches Google and Hubtel, Apple for iPhone push, the hosting providers by name, what withdrawing consent
      means (4B), and per-child renewal (3B).
    - **Seven reviewer questions**, plus draft "What changed" text for the re-accept screen.
    - It should go live before the pilot opens, when almost nobody has to accept it again.
  - **⚠️ Found while drafting: the PUBLISHED policy says identity documents are encrypted, and Sua does not encrypt
    them.** §4 says "Encrypted documents" and §8 says "identity documents … are encrypted". Only the Ghana Card
    *number* is encrypted by Sua. Document files are uploaded by presigned PUT straight to private storage, and any
    encryption there is the storage provider's, at rest.
    - The locked decision "encrypt Ghana Card numbers **and KYC documents** at the application layer" is therefore only
      half met.
    - The draft corrects the wording ("private storage", links that expire within minutes), and review note 7 asks
      whether the documents must be encrypted by Sua before the pilot.
    - Encrypting them in the app means changing how files are uploaded (the API cannot see bytes that go straight to
      storage), so it is **flagged for a decision, not built**. Until the draft is published, the live text overstates it.
  - **⚠️ Also found, and fixed in code: §8 says "administrator access … to safeguarding reports is logged", and opening
    one was not.** `WelfareReportsService.getDetail`, the only place a report's account is decrypted, wrote no audit row;
    only resolving did. It now writes `welfare_report.opened` (who opened which report, never what it says).
    `trust.e2e` asserts one row, by an admin, carrying none of the text. Probe: removing the write fails exactly that test.
  - **The draft's first description of the phone copy was wrong too** (corrected before committing). It said
    "children's first names" and "never … anyone's location". The saved parent profile holds the parent's own address,
    and the saved children hold full names, ages, classes and schools (`SAVED_QUERY_KEYS` → `parent/profile`,
    `parent/wards`).
  - **Go-live checklist:**
    - Holidays: ticked, entered by the user on 2026-11-20.
    - Legal review: now includes the draft.
    - **The browser security headers are live on the website.** The first Manual Sync (checked at 05:04 UTC on
      2026-11-20) had not applied them: Render's sua-site Headers page listed no rules. The user synced the Blueprint
      again and **approved** the changes, after which Render listed the rules on both sua-site and sua-admin. At 11:50
      UTC all six headers came back on `sua.nesisoft.com` and `sua-site-kxym.onrender.com`, uncached, and the help
      page loaded its contacts from the API in a real browser with no blocked requests. **A Blueprint sync that adds
      headers needs its changes approved; a redeploy alone does not apply them.** The console
      (`sua-admin-4ty6.onrender.com`) was checked the same way afterwards: all six headers, its bundle calls exactly
      the API its `connect-src` allows, and the sign-in page loads with the fonts and nothing blocked.
  - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · unit (api 697, shared 97, admin 57, mobile-core 156, site 23,
    scripts 18) · **full e2e 42 suites / 465 tests**.

- **Verification documents are encrypted by Sua before they are stored (DONE).** Approved 2026-11-20. Only the Ghana
  Card *number* was encrypted; the document files (Ghana Card images, certificates, GES licences) went straight to
  storage on a presigned link, so anyone with the bucket's access key could read every tutor's national ID — while
  the published Privacy Policy (§4, §8) and the locked "encrypt KYC documents at the application layer" decision both
  said otherwise. **No migration** — a key prefix (`kyc/`) is how a reader knows a file is encrypted.
  - **Documents go to the API now, not to storage.** `POST /teachers/me/documents/:docType` takes the file as the raw
    request body (type in `Content-Type`). The type is checked against `UPLOAD_CONTENT_TYPES` **before** the body is
    read, so a JSON body (already consumed by Nest's parser) never reaches the reader; `readUploadBody`
    (`common/read-upload-body.ts`) refuses an oversized `Content-Length` before reading a byte and drops a chunked body
    the moment it passes `UPLOAD_MAX_BYTES`. The upload counts against the same daily allowance as an upload link
    (`UploadQuotaService`, now exported), only after the checks pass. Profile photos keep the presigned path: an
    approved photo is public, so encrypting it would protect nothing.
  - **`DocumentFilesService`** (teachers module) stores `SUAF1 | iv | tag | ciphertext` (AES-256-GCM, new
    `CryptoService.encryptBytes`/`decryptBytes`, the same `FIELD_ENCRYPTION_KEY` as the card number) under
    `kyc/<userId>/<uuid>`, as `application/octet-stream`. **The storage key is bound in as associated data**, so a file
    moved or copied to another key — one tutor's ID put under another's record by someone with write access — fails
    to decrypt. **The file's type travels inside the encryption** (`[u16 length][type][bytes]`), not in object
    metadata anyone with bucket access could change, and it is the type the file is served as.
  - **An admin opens a document through the API.** The console opens documents in a new tab, which cannot carry its
    Bearer token, so each `downloadUrl` in `GET /admin/verifications/:teacherId` is a signed `GET /kyc-files/:id?e&v&s`
    link: made out to the admin asking, valid for `STORAGE_SIGNED_URL_TTL_SECONDS` (the lifetime the storage links had),
    MAC'd under a key derived per purpose (`CryptoService.mac`) so it cannot pass as any other link. Opening it
    re-checks that the admin is still active staff (403 otherwise), 410 once expired, and writes
    `teacher.document_viewed` (who, which document — never what it shows). The response is `Cache-Control: no-store`
    with its own page policy (`DOCUMENT_RESPONSE_CSP`) replacing helmet's. **No console change was needed.**
  - **Two pre-existing gaps closed by server-generated keys:** the old `addDocument` accepted ANY `uploads/…` key, not
    just the caller's own; and replacing a pending document never deleted the file it replaced, so superseded photos of
    national IDs stayed in storage indefinitely. Replacing now deletes it (best-effort, after the row is saved), and a
    failed save deletes the new file rather than leaving it for nobody.
  - **The old route answers 410** ("Please update the Sua Tutor app…"), kept so a build from before this gets a
    reason rather than a 404. Erasure needed no change: it deletes whatever key each document row names.
  - **Documents stored earlier:** `pnpm --filter @sua/api kyc:encrypt` (in the image: `node api/dist/teachers/
    kyc-encrypt.cli.js`) is a **dry run by default**; `--apply` reads each file, encrypts it under a new `kyc/` key,
    repoints the row only if it still names the file that was read (a tutor's newer upload is never overwritten), and
    only then deletes the plaintext — so a failed run leaves every document openable and a re-run picks up where it
    stopped. Missing files are listed, not fatal; a storage outage exits 1 with nothing changed (checked). Audit
    `teacher.document_encrypted` by the System Sentinel. **Run it on production only with the user's approval** (go-live
    checklist).
  - **Client:** `SuaApi.sendFile(path, send)` — the device adapter streams the bytes (legacy `uploadAsync` for
    image-picker files, the new `File.upload` for document-picker ones, fetch+Blob on web) and the client owns the URL,
    the token, the saved-session hold and a single refresh-and-retry on 401 (so `send` re-reads the file). A 2-minute
    deadline instead of 20s: a 10 MB certificate over weak 3G can take a minute. `DocumentUploader.upload` now returns
    the `TeacherDocumentDto`; onboarding no longer calls `addDocument`.
  - **Verified:** new `kyc-documents.e2e-spec` (11), asserting on **the bucket itself** — only ciphertext under `kyc/`,
    the original bytes nowhere in it; the admin link returns the exact bytes; altered / moved / extended / expired /
    non-staff / suspended-admin links refused; a moved file no longer decrypts; replacing deletes the old file; markup,
    SVG, JSON, unknown type, empty, oversized and a parent all refused with nothing stored; the old route 410; a legacy
    file served with its type only if accepted; `encryptStored` dry run changes nothing, apply leaves no plaintext; erased
    with the account. `crypto.service.spec` +6, `read-upload-body.spec` (4), mobile-core `client.test` +4.
    **Probes, each failing its own test(s):** storing plaintext (4); not binding the key (1); expiry unsigned (1); viewer
    not re-checked (1); legacy type trusted (1); replaced file kept (1 + the erase test); plaintext kept after
    encrypting (1 + erase). **Real browser, full Chromium on a virtual display** against the built API: signed in to the
    console, opened a tutor, clicked **View** → a new tab rendered the decrypted card (400×250); a decrypted PDF opened in
    Chrome's own viewer under the document page policy; no blocked requests (the one 404 is the browser's favicon
    request). Sweep: `pnpm -r typecheck` · `pnpm lint` · unit (api **707**, shared 97, admin 57, mobile-core **160**,
    site 23, scripts 18) · **full e2e 43 suites / 476 tests** · `pnpm build`.
  - **Docs:** API reference (2 new routes, the old one marked refused, counts), SUA-DEPLOYMENT (the key now protects
    document files — a storage restore without it is unreadable; the one-off run), go-live checklist, `.env` template,
    and the Privacy Policy **draft** (§2/§4/§8 rows and review note 7 now say documents are encrypted by Sua, and what
    that does not protect against).
  - **⚠️ Left, deliberately:** the published **Identity Verification Notice** says documents are "uploaded straight into
    private storage"; they now pass through Sua first. That understates the protection, so it waits for the notice's
    next revision rather than bumping `POLICY_VERSION_KYC_PROCESSING`, which would send every tutor back to re-save their
    card. Recorded in the draft's review note 7. **Still needs a phone:** one document upload from a rebuilt preview
    build (image and PDF), since the upload engines are native.
  - **Production, 2026-11-20:** live from 12:56 UTC (#207). The dry run of `kyc-encrypt.cli.js` reported **0** documents
    stored unencrypted, so nothing was applied and the go-live step is ticked.
  - **Found by that run's boot warning, and fixed the same day:** Render had `POLICY_VERSION_CHILD_DATA=2026-09-10`
    while the Children's Data Notice declares **2026-01-01** (its wording has never changed), most likely copied across
    when Terms and Privacy were bumped. Consents for new children were being stamped with a version that has no
    document, and since the re-consent change (3B) any child consented at 2026-01-01 counted as behind, so a parent
    could be asked to re-accept a notice nothing had changed in. The user set it back to `2026-01-01` on Render, and
    `GET /policies/child_data` now serves 2026-01-01. Nobody is asked anything as a result: a consent stamped 2026-09-10
    sorts as newer than the current version, and the gate's test is `!accepted || accepted < current`.
    **Rule: move a `POLICY_VERSION_*` value only when that document is revised, and never copy one across from
    another document.** The boot warning (`policy text declares version X but records are stamped Y`) is the check.

- **Settlement follows the plan, and credit is applied every night (DONE).** Option C, approved 2026-11. **No
  migration.**
  - **⚠️ The bug: an earlier lesson could become impossible to pay.** Paying a new month with credit stretches the
    previous month's hold over the new month (`carryForward`), and that hold still holds money for any lesson from
    that month that hasn't settled yet. `allocateForSession` took the oldest money covering the day and ignored
    every other lesson. So a new month's lesson that settled first drained it, and the earlier lesson then failed
    every settle sweep ("short of its value") until it was quarantined. **Reproduced before fixing**, through the
    real Pay-with-credit path (`escrow-settle-order.e2e`, first test).
  - **Settlement now takes exactly what the shared plan gives the lesson.** `planReserve` records per-draw
    `allocations` (by session id), and `allocateForSession` builds the plan with every other unsettled lesson plus
    this one at the amount being paid. So what settlement takes and what every refund holds back are one
    calculation by construction, the rule this module has been built on since #131.
    - Only money in a hold whose period already covers the lesson's day is taken (`stretched: false`). Money the
      plan finds by stretching a finished period is reachable only once that period moves, exactly as before.
    - **Earlier lessons have the first claim.** Ties are broken by the lesson (start time, then id), never by list
      order: settling a lesson puts it last in the list, so a list-order tie would make each of two same-day lessons
      reserve the money for the other and neither would ever settle. The probe confirms it.
  - **`orderHolds` is now soonest-ending first** (then oldest start, then id; open-ended last). It was oldest start
    first. Taking October's money (stretched to December) for a November lesson before November's own month-only
    hold leaves a December lesson with nothing. Drawing from the hold with the least future left lets every lesson
    that can be paid be paid. The tie (an old hold stretched to the same month end as the new month's own) still
    goes to the older one, so the common case behaves as before.
  - **The nightly billing sweep applies credit** (`EscrowService.applyCredit`, first step of `EscrowLifecycleService.sweep`,
    new `creditApplied` count): whenever the current month needs it (`monthsOwed(...).needsCarryForward`),
    part-credit included, so credit pays the month's first lessons the way a payment would. Before, a month covered
    entirely by credit (the app correctly said nothing was owed) only moved when the family tapped Pay; until then
    its lessons failed to settle and, after the exposure cap, paused. This was rejected once (2026-11, the 1C/7B
    entry) because a moved hold let a later lesson take an earlier one's money; plan-driven settlement removes that.
    - **Consequence, by design:** once applied, the money is part of this month and no longer shows as credit, so
      "Refund my credit instead" is offered only until the next nightly run after a month ends. A family that
      wants unused money back gets it by stopping.
  - **Two lost-update bugs fixed while here**, both made more likely by this change:
    - `carryForward` saved the whole hold row it had read, which could write back a stale `released_minor` (undoing
      a settlement that drew from it meanwhile). It now runs a targeted `UPDATE … SET period_end` that only ever
      lengthens.
    - `recordFunded` did the same when topping up a month that already has a hold, which is the normal path once a
      month can be paid in two parts. It now uses an atomic increment.
    - Both are tested by recreating what the race leaves behind (a spy draws from the hold between the read and
      the write), and both fail with the old code (`released` reads 0 where it should read the amount drawn).
  - **Verified:** new `escrow-settle-order.e2e-spec` (6). `escrow-cover.spec` +4: soonest-ending order with the
    reason, earlier lesson first, same-day tie independent of input order, and stretched money marked. **Probes,
    each failing exactly its own tests:**
    - settlement planning with only its own lesson (1, the stuck-payment test);
    - list-order tie (1 e2e + 1 unit);
    - no nightly credit (2);
    - oldest-start order (2 unit);
    - whole-row save in `carryForward` (1);
    - whole-row save in the top-up (1).

    **Sweep:** `pnpm -r typecheck` · `pnpm lint` · api unit 711 · **full e2e 44 suites / 482 tests** · `pnpm build`.
  - **What this enables next:** the two-payments-per-month option and "every lesson is paid for before it happens"
    both rely on knowing exactly which lessons the money covers, in date order. That is now the same answer
    everywhere: the plan.

- **Rolling monthly arrangements, every lesson paid for before it happens (DONE; built on PR #209).** Approved
  2026-11. **No migration**: existing columns are reused.
  - **No term, no trial.** A booking is one month (`ROLLING_BOOKING_MONTHS`). `durationMonths` is ignored and stored
    as 1, so an older build sending 3/6/12 still works. `fee_rules.min_contract_months` and `trial_days` are no longer
    used. Confirming a match starts the contract `active` with `trial_ends_on` and `end_date` NULL.
  - **No cancellation fee for anyone.** Ending an arrangement refunds every lesson not taught.
  - **Paid before it happens.**
    - A lesson is paid for when the shared plan (`planReserve`, delivered work first, then upcoming lessons in date
      order) covers all of it: `EscrowService.unpaidUpcoming`.
    - The new `call-off-unpaid` job runs every 10 minutes, Postgres only. A lesson still unpaid
      `LESSON_PAYMENT_CUTOFF_HOURS` (3) before it starts is cancelled with `payload.cause = 'not_paid'` and both sides
      are told (`lesson_called_off_unpaid`).
    - This **replaces the exposure-cap pause**: `ESCROW_EXPOSURE_WEEKS`, `pause`/`resume` and `generate`'s
      non-payment guard are gone.
  - **Ends after 14 days unpaid** (`UNPAID_ARRANGEMENT_END_DAYS`). The daily billing sweep ends an arrangement once
    14 days have passed since the first called-off lesson, if no lesson has gone ahead since and the next lesson is
    still unpaid. Money left is refunded and both sides are told (`contract_ended_unpaid`). "Paused" and the end date
    are derived from the called-off events, never stored.
  - **Stop after this month** (`GET|POST|DELETE /contracts/:id/stop`, `ContractStopService`).
    - Either side can choose it, without the other agreeing. It sets `end_date` to the month's last day and deletes
      later lessons, so an undo can bring them back.
    - Who chose it lives in `audit_log`. Only they can undo it, and only before that day.
    - When the end date passes, the lifecycle sweep settles the arrangement as `completed` and refunds unused money
      (`settleContractCancellation` with `endAs: 'completed'`). It used to be a bare status update that left the money
      in escrow.
  - **The month to pay** is this month while anything in it is owed. Otherwise it is the month of the next unpaid
    lesson, so near a month's end the family is asked to pay for next month in time. The app always sends that
    `period` when paying.
  - A family paying after lessons were called off tells the tutor (`sessions_resumed`).
  - Five new templates. `lesson_called_off_unpaid`, `contract_ended_unpaid` and `contract_stopping` are critical.
    Copy is per reader through `payload.audience`.
  - `ContractEscrowDto` gains `nextLessonAt`, `nextLessonPaid`, `callOffAt` and `endsOn`. `exposureCapSessions` is
    removed.
  - **Clients.**
    - The booking wizard drops the 3/6/12 picker.
    - The parent's Pay card and the arrangement screen warn about an unpaid next lesson with its deadline, and say
      when lessons are off and the arrangement's end date. They never name a deadline that has already passed.
    - The tutor's card says whether the next lesson is going ahead, and not to travel when it is off.
    - The shared panel has "Stop after this month" and "Keep going instead".
    - The admin console drops trial days and minimum term, and the Unfunded page shows "Lessons off".
  - **⚠️ The browser pass found a bug every test missed.** Postgres keeps microseconds and a JS `Date` only
    milliseconds. A window ending exactly at a lesson's start, read back through a `Date`, stopped just short of the
    row and reported the lesson **paid with nothing paid**. The window is now padded by a minute, and a test stores a
    microsecond timestamp.
  - **Terms:** `docs/legal/drafts/terms-of-service.DRAFT.md`, not published. Review it with the Privacy Policy draft
    and publish both together, so people re-accept only once.
  - **Verified:**
    - New `paid-before.e2e` (11). `escrow-billing`, `booking`, `contract-cancel` and `per-session-booking` updated.
      Billing prompt tests rewritten.
    - **Ten probes, each failing exactly its own tests.** They removed or broke: nothing unpaid; ending even when
      paid; the run never resetting; no 14-day grace; the lifecycle not settling; anyone undoing a stop; always
      billing the current month; telling the tutor on every payment; leaving lessons after a stop; and the
      microsecond pad.
    - Browser, both apps against a local API: the parent's Home, arrangement screen, stop and undo; the tutor's Home;
      the wizard. Zero console errors. The admin console was checked by typecheck and tests only.
    - Sweep: `pnpm -r typecheck` · `pnpm lint` · unit (api 731, shared 97, admin 57, mobile-core 163, site 23,
      scripts 18) · **full e2e 45 suites / 491 tests** · `pnpm build`.
  - **Render:** nothing to set. The two new variables default to 3 and 14. `ESCROW_EXPOSURE_WEEKS` can be deleted
    from the dashboard, and is ignored if left.

- **A month can be paid in two halves (DONE).** Approved 2026-11, the last of three PRs (after #209 and #210). **No
  migration, no new endpoint.**
  - **The rules** (`EscrowLifecycleService.payOptions`):
    - `POST /contracts/:id/escrow/fund` takes `part: 'full' | 'half'` (default full). Half is ceil(what is still owed
      ÷ 2) (`halfOfMinor` in `@sua/shared`), so two halves never fall a pesewa short.
    - Half is offered only as the month's **first** successful payment, and only when it pays for at least the next
      unpaid lesson in full. One lesson in the month means no half. Never for an earlier month's balance. Otherwise
      409 with the reason.
    - After any payment the only choice is the rest (`full`). A month is paid in at most two payments, unless its bill
      grows later (a schedule change adds lessons), when one more is accepted rather than calling those lessons off.
    - Failed and abandoned attempts don't count: only `success` escrow payments whose `raw_response.escrow.periodStart`
      is that month. The part is recorded in `raw_response.escrow.part`.
  - **Money covers lessons in date order (#210), so a half pays the month's first lessons.** New
    `EscrowService.unmetUpcoming` returns how much of each unpaid lesson the money does not reach, in date order.
    `unpaidUpcoming` is now a thin wrapper over it.
  - **A pending checkout is reused only for the same month AND the same amount.** It used to reuse any pending checkout
    for the month, so "Pay half" with a full checkout pending would have handed back the full charge. If two checkouts
    both succeed, the extra lands in the month's hold and comes back as credit, as before.
  - **`dueOn` = lead days before the first lesson the money does not cover** (`ContractEscrowDto.firstUncoveredAt`).
    That is the month's first lesson when nothing is paid, and the lesson the rest pays for after a half.
  - **⚠️ `overdue` had to change, or every half-payer would have been chased.** It meant "money owed and the month's
    first lesson has passed", which is true the moment a half-payer's first (paid) lesson happens. It now means "money
    owed and a lesson this month was called off for non-payment since the last payment". That is the same moment as
    before for a family that paid nothing (the first lesson is called off at the cut-off), and never for one following
    the plan. It is also no longer overdue right after a late payer pays half.
  - **Reminder for the rest:** the billing sweep sends `escrow_funding_due` with `payload.rest = true` under its own
    once-a-day key, `rest`. The month's `due` key was already spent asking for the first payment, so sharing it would
    mean no reminder ever went out. The copy reads "The rest of December's lessons, GH₵X, is due" and stays one SMS
    segment.
  - **`ContractEscrowDto` gains** `halfMinor` (null unless offered), `paidInPart` and `firstUncoveredAt`.
  - **Parent app:**
    - The Pay card and the arrangement screen show **Pay half now (GH₵Y)** next to the full button, then **Pay the rest
      (GH₵Z)** with "Pay by 13 Dec — Esi's lessons from 16 Dec go ahead once it's in".
    - The due title now names the month ("GH₵400.00 due for December"); it said "this month" even when the month was
      the next one.
  - **Terms draft** carries the clause. It is still unpublished and goes out with the Privacy draft.
  - **Verified:**
    - New `two-part-payment.e2e-spec` (7): ceil and date order; a second half refused; the rest; overdue stays false
      after a paid lesson but is still true after a call-off, until the family pays; one-lesson and earlier-month
      refusals; failed attempts don't count; reuse by amount; the rest reminder once; an unknown part 400.
    - **Five probes, each failing its own test(s):**
      - reuse any amount → 1;
      - the old overdue → 3 (the overdue chase then replaces the reminder for the rest);
      - no `rest` key → 1;
      - half after a payment → 1;
      - floor instead of ceil → 1.
    - Renderer spec +3, billing prompt +4.
    - **Browser** (parent web build against a local API and a stub gateway): the Home card offered half and sent
      `{"period":"2026-12","part":"half"}`. After the signed webhook it read "GH₵200.00 left to pay for December · Pay by
      13 Dec — Esi's lessons from 16 Dec go ahead once it's in". The arrangement screen paid the rest (`part` omitted, so
      full), and the card then went away. An unpaid arrangement's screen offers half. No page errors.
    - Sweep: `pnpm -r typecheck` · `pnpm lint` · unit (api 734, shared 97, admin 57, mobile-core 167, site 23,
      scripts 18) · **full e2e 46 suites / 498 tests** · `pnpm build`.
  - **⚠️ A local e2e trap:** the e2e fake S3 listens on **127.0.0.1:9100**. Anything else on that port (I had put a
    payment-gateway stub there for the browser check) fails every storage suite with `EADDRINUSE`. The failure shows as
    a cascade of unrelated-looking 500s and `Cannot read properties of undefined (reading 'close')`.

- **Sua can create and close the Google Meet room for online lessons; tutor links are restricted (DONE).** Approved
  2026-12: build both the full Google plan (switched off until the Google account exists) and the smaller safeguards,
  with the recommended answers (Workspace Business Starter; replace tutor links at switch-on; the Terms carry "only
  in the Sua room" now, the Child Safety policy at its next revision). Migration **`0020`**.
  - **Why:** a tutor's own room cannot be closed by Sua, so a tutor suspended under safeguarding, or whose
    arrangement had ended, could keep meeting the child there. A room Sua owns can be locked at that moment.
  - **One setting, `MEETING_ROOM_PROVIDER = tutor | google`** (default `tutor`; a blank value counts as `tutor`, so
    a `sync: false` key Render creates empty cannot stop the API starting). `google` refuses to boot without
    `GOOGLE_MEET_SERVICE_ACCOUNT_JSON` + `GOOGLE_MEET_ORGANIZER` (`googleMeetConfigIssue`, never echoes the key).
  - **Tutor setting (live now):**
    - Only https links to Google Meet, Zoom or Teams are accepted (`isAllowedMeetingLink` in `@sua/shared`).
      It is parsed by hand: React Native's `URL` has no `hostname`, and a look-alike host, a user name before the
      host, a port, a backslash or whitespace are all refused.
    - The same rule is applied on **read**, so a link stored before it existed is never shown.
    - A link is no longer shown once the arrangement is not live (`visibleRoomLink`). This covers ended, cancelled
      and suspended arrangements, and includes the link a past lesson used.
    - An admin can clear a tutor's link (both sides told).
  - **Google setting:**
    - **Rooms are created and closed by one service.** `MeetingRoomService.reconcile` creates an **OPEN** room
      (anyone with the link joins without asking) for a live online arrangement, and **locks** it (RESTRICTED,
      plus ending the call in progress) when the arrangement is not live, has no online line, or has no link left
      after an erasure. It reopens on reinstatement.
    - **Why OPEN:** nobody from Sua is in the call to let people in, and Business Starter has no co-hosts.
    - **Why lock rather than delete:** a Google room cannot be deleted. The API has create, get, patch and
      endActiveConference only, verified against Google's reference.
    - **Called on confirm** (`BookingMatchService`, after the save and never inside it), **on mode change and
      cancellation** (`AmendmentsService`), and **first thing on a safeguarding freeze and on reinstatement**
      (`SafeguardingService`).
    - **The 15-minute `meeting-rooms` job** is the safety net: one SELECT at idle and no Redis. `reconcile`
      re-reads the contract after every step until nothing is left to do, so two runs racing each other end in the
      state the contract's current status calls for.
    - **Attaching a room is a compare-and-set** (`WHERE meeting_space IS NULL`); the losing room is locked.
      `idx_contracts_meeting_space` means one room never serves two arrangements.
  - **Failures never undo the action that asked for the room.** They are logged and retried, and admins get
    `ops_meeting_room_failed` (critical): on the second failed **creation**, but at once for a room that will
    not **close**.
  - **The link is never in a notification, an SMS, an audit row or the admin console.** `GET
    /admin/contracts/:id/meeting-room` returns status only, and `POST …/meeting-room/reset` (reason ≥10, audited
    with the old room's id) replaces a leaked room.
  - **`GoogleMeetProvider`** signs its own service-account JWT with `sub` = the organizer (domain-wide
    delegation, the single `meetings.space.created` scope). It keeps the token in memory, not Redis, and retries
    once on a 401.
    - It never builds a URL from an unchecked room id, and refuses a reply that is not a Google Meet room.
    - If Google refuses the full room settings (a feature the edition lacks), it falls back to access-only settings
      rather than leaving every arrangement roomless.
    - Room settings: recording, transcripts and notes off, no attendance report, moderation off.
  - **Old tutor builds still work:** `PUT /contracts/:id/meeting-link` answers **410** ("update the app"), and a
    link sent with a join is **ignored, not refused**, so an old build still opens the lesson.
  - **`SessionDto.meetingRoomBy`** (`sua`|`tutor`) drives the apps:
    - a Sua room shows as "Lesson room — Google Meet, set up by Sua", with no link field and no "Add your meeting
      link" Home card;
    - the parent's card tells families not to share the link and that a child needs no Google account (first
      name only);
    - the child's join page says the same for a Meet link.
  - **New templates:** `lesson_room_ready` (not critical), `lesson_room_changed` (critical: the old link no longer
    works) and `ops_meeting_room_failed`. The tutor's `meeting_link_missing` nudge is sent only when the tutor
    provides the room.
  - **Console:** a "Lesson room" card on the booking page (status, never the link, with Replace room), and the
    new job on the Scheduler page.
  - **Policy and site — nothing published changes now:**
    - The **Privacy Policy draft** names Google Meet as a processor for online lessons (video and sound in transit,
      the joining name, Google's meeting log; lessons not recorded). Its publish steps say to switch `google` on
      **the same day**.
    - The **Terms draft** says lessons happen only in Sua's room: don't share the link, don't record a lesson.
    - A new **Children's Data Notice draft** (`docs/legal/drafts/childrens-data-notice.DRAFT.md`) says what an
      online lesson means for a child. Publishing it asks each parent to re-accept per child (3B).
    - The **site FAQ** follows a build setting, `SITE_ONLINE_LESSON_ROOMS` (`tutor` default, `sua` on switch-on
      day), so it never describes rooms the API is not creating.
    - The API **warns at boot** if `google` is on while the privacy policy does not name Google Meet.
  - **Setup is in `SUA-DEPLOYMENT.md` §2a:**
    1. Workspace Business Starter, one licence, with the domain verified by a TXT record in Vercel and mail left
       at Hostinger.
    2. In Meet's admin settings, allow guests and turn "host must join first" off.
    3. In a Cloud project, enable the Meet REST API and create a service account.
    4. Grant it domain-wide delegation for the one scope.
    5. Set the two keys on Render.
    6. Run **`meet:test`** (`node api/dist/contracts/meeting-rooms/meet-test.cli.js --keep-open`, then
       `--lock spaces/<id>`) and join the test room from a phone with no Google account.
    7. Switch on.

    `nesisoft.com` mail is on Hostinger (MX checked), so there is probably no Workspace yet.
  - **Verified:**
    - Unit tests: shared +29 (the link rule); API +17 (the Google client against a local HTTP stand-in — JWT
      signature verified with the public key, request bodies, fallback, 401 retry, room-id checks — plus the
      setting, the join page and the freeze hook).
    - New `meeting-rooms.e2e-spec` (14), against a fake that records Google's side.
    - **Seven probes, each failing exactly its own test(s):** reads ignoring live status (2), freeze not closing
      (1), no compare-and-set (1), lock failure waiting for a second failure (1), tutor allowed any site (1), sweep
      never locking (2), and a join link overriding Sua's room (1).
    - **Real browser, against a local API using the real Google client and a stand-in for Google:**
      - the console's card before and after "Confirm match";
      - the console showed no Meet link anywhere;
      - both apps' lesson screens, with no link field and no Home card for the tutor;
      - Replace room (disabled until a 10-character reason; old room RESTRICTED and its call ended, new room
        OPEN, audit without a link);
      - in tutor mode, a WhatsApp link refused on screen and never sent, and a Zoom link saved.

      Zero console errors.
    - **Sweep:** `pnpm -r typecheck` (6) · `pnpm lint` · unit (api **762**, shared **126**, admin **58**,
      mobile-core 167, site **24**, scripts 18) · **full e2e 47 suites / 512 tests**.
  - **⚠️ Not verifiable here:** a real Google account. Whether this Workspace edition accepts every room setting
    (the fallback covers a refusal), whether guests with no account get straight in on Android, and the exact
    admin-console menu names are all confirmed by `meet:test` and one phone, before switching on.

- **Expo 58.1.1, the tutor app's map module, Dependabot 20 → 14, and a phone test script (DONE).** Four items
  approved together after #214 merged (2026-12-18). **No migration; no API code change.**
  - **Expo `~58.0.23` → `~58.1.1`**, the newest SDK 58 release at least 14 days old (published 2026-12-02; 58.1.4
    is two days old). Every `expo-*` package in both apps and mobile-core moved to that release's
    `bundledNativeModules.json`, installed with `--config.minimum-release-age=20160`. React Native 0.88.1, React
    19.3.0, gesture-handler, reanimated and worklets are unchanged, and there is still one copy of React and React
    Native in the tree. `expo install --check` and `expo-doctor` still list "outdated" packages: they compare with
    58.1.4, which is younger than 14 days. That is the rule working, not a gap.
  - **⚠️ `expo-doctor` found a real gap: the tutor app did not install `expo-maps`.** The shared lesson-location
    picker loads it, and the tutor has had a picker since the pin-correction work. The workspace hoists the package,
    so its JavaScript resolved and typecheck, lint, the tests and the web bundle all passed. But Expo links a native
    module only when the APP lists it, so a tutor's iPhone build would have had no native map. `requireNativeView`
    does not throw when the view is missing, so the map would have shown as an empty box, the failure the Android
    gate exists to prevent. Fixed three ways:
    - **the tutor app installs `expo-maps`;**
    - **the picker uses the map only when its native module is linked** (`requireOptionalNativeModule`, the name from
      the new `mapNativeModule` in `meeting/android-maps.ts`, tested against the names expo-maps' own build asks for).
      This also gives Expo Go, which has no `expo-maps`, the GPS-only picker instead of an empty box;
    - **`store-config.test.mjs` fails if an app leaves out a native peer of mobile-core**, unless it is listed with a
      reason (the parent leaves out `expo-image-manipulator`: only tutors upload a profile photo). Probed: removing
      `expo-maps` from the tutor app fails exactly that test.
  - **Dependabot: `pnpm audit` 20 → 14, none critical or high** (GitHub reported 17, 5 high). Eight in-major
    overrides, each at least 14 days old: `cross-spawn@7` 7.1.2 (the critical and two highs, eslint), `ws@6/7/8`
    6.2.7 / 7.5.14 / 8.23.1 (the three highs, Expo's dev server), `terser@5` 5.51.4, `semver@6/7` 6.3.2 / 7.8.6,
    `node-forge@1` 1.4.4 and `glob@13` 13.0.7. The 14 left each need a major-version jump under a parent that pins
    the old one:
    - `minimatch` (typescript-eslint, TypeORM's glob) and the other `glob` advisories (`@nestjs/cli`, jest, TypeORM):
      tooling, or patterns Sua writes itself.
    - `fast-xml-parser` 4 (the React Native CLI's doctor): dev tooling.
    - `css-what` 6 (react-native-svg's `css-select`): this one ships in the apps, but only
      `react-native-svg/css` reaches it and nothing in Sua imports that. The QR code uses the main entry.
  - **`docs/SUA-PHONE-TEST.md`**: everything a browser cannot check, in thirteen sections with pass criteria and a
    results table. It covers install and splash, OTP, tutor onboarding (camera, gallery, PDF, profile photo), parent
    booking, paying through Paystack and returning to the app, push in the foreground, background and after a full
    close, sign-out and account takeover, the lesson location, in-person check-in (camera denied, typed code, expired
    code), switching to online and the child's join link, offline relaunch with the saved copy, the share sheet, help
    and emergency links, account closing and iPhone. It says up front that preview builds use the **live** API, and
    what that means for money and for push.
  - **Go-live checklist:** three items ticked on evidence checked 2026-12-18. The scheduler is on one instance
    (`render.yaml` sets it, and every Blueprint sync applies it). The first admin exists and the console is hosted
    (the holidays were entered through it). Migrations 1–20 are applied in production, so #214 is deployed. The
    device-test line now points at the phone test, and the link-preview line records that the tags and image are
    served (only the WhatsApp paste remains).
  - **⚠️ Found, NOT changed: the "Check-in opens 15 minutes before the session" note is not enforced.**
    *(✅ enforced since — see "Check-in opens 15 minutes before a lesson")*
    `SessionLifecycleService.arrive` accepts an arrival at any time before the lesson. The phone test relies on that
    to run check-in early. Whether the API should enforce a window (and what happens to a tutor who arrives early) is
    a product decision.
  - **Verified:** `pnpm install --frozen-lockfile` · `pnpm -r typecheck` (6) · `pnpm lint` · unit (api 762, shared
    126, admin 58, mobile-core **169**, site 24, scripts **19**) · `pnpm build` · **full e2e 47 suites / 512 tests**. Both apps' web bundles
    were exported on the new versions and walked in Chromium against a local API with fresh OTP sign-ins: every tab,
    the lesson, the booking, help, Find from Home and back, and the lesson-location screen in both apps. The only
    errors were the two expected 404s for a test tutor who is not in search.
  - **Still needs a phone:** everything native, which is what the new script is for.

- **Check-in opens 15 minutes before a lesson, and the API enforces it (DONE).** Approved 2026-12. The tutor app said
  "Check-in opens 15 minutes before the session" while `arrive` accepted an arrival at any time. **No migration.**
  - **The rule is one shared constant**, `CHECKIN_OPENS_MINUTES_BEFORE = 15`, with `checkinOpensAt`/`checkinIsOpen`
    in `@sua/shared` `sessions.ts`. `api/src/sessions/checkin-window.ts` throws a **400** naming the time in Accra
    ("Check-in opens today at 3:45pm, 15 minutes before the lesson starts.", via the reminders' `whenPhrase`).
  - **Held to it: the steps that START a lesson.** A tutor's in-person `arrive`, either side's first online `join`,
    a child's `student-join` redeem, and **"Parent not home"** (`no-access`).
    - Not held to it: re-showing the code from `teacher_arrived`, and rejoining an `open` lesson (a dropped call).
  - **⚠️ "Parent not home" was a money hole.** It pays the tutor `no_access_fee_bps` of the lesson from the family's
    escrow, and it was accepted from `scheduled` at any time, so a tutor could claim it days ahead. Including it went
    slightly past the letter of "enforce the check-in window", deliberately: a tutor can only know nobody is home at
    the door.
  - **A child's join code:** an early redeem is refused **before** the code is spent, so the same link works once
    the window opens. The code now lives `STUDENT_JOIN_CODE_TTL_SECONDS` after the window opens, not after issue,
    because a link a parent sends the evening before would otherwise expire unused. The join page keeps the button
    ("Try again") after a refusal, and its "ask for a new link" line now applies only to an expired code.
  - **Apps:** the shared `useCheckinWindow` hook (`mobile-core/src/checkin`) holds back the tutor's **I've arrived**,
    **Join session** and **Parent not home** buttons, and the parent's **Join session**, with a note saying when
    check-in opens. One timer wakes the screen at the moment it opens, rather than a once-a-second tick, and is
    capped at an hour because `setTimeout` fires at once above 2^31 ms. An unreadable start time reads as open: the
    API is the gate.
  - **Phone test §8/§9** now say to book the hour you will test at, since a lesson can no longer be checked into early.
  - **Fixtures:** lessons a test is about to join now start 10 minutes ahead (`checkinOpen: true` in the Phase-7 and
    meeting-room suites, a 10-minute default in `sessions.e2e`). One meeting-room assertion was passing for the wrong
    reason (the window's 400 standing in for a refused link) and now checks the message.
  - **Verified:** `sessions.e2e` +4. Probes: each of the four guards removed fails exactly its own test.
    Browser (both web builds against a local API): a lesson 2 hours away shows "Check-in opens at …" with every
    check-in button greyed out, in both apps and both modes; 10 minutes away the note goes and the buttons work.

- **Store reviewers can sign in, to demo accounts walled off from real users (DONE).** Approved 2026-12, as
  recommended. Apple and Google test from abroad and cannot receive an SMS sent to a Ghanaian number, and there was
  no other way in: expect an "unable to sign in" rejection without it. **No migration.**
  - **Which accounts are demo accounts is an `audit_log` row** (`entity_type = review_account`,
    `review.account_marked`, actor System Sentinel). It is written only by the new **`review:accounts`** command,
    which creates the account and its mark in ONE transaction, so a crash cannot leave an unmarked account a later
    run would mistake for a real person's. The schema has no column for it, and the row is also the record of who
    set it up and when (the payout-switch pattern). `ReviewAccountsService` (leaf `ReviewAccountsModule`) reads them,
    cached 30s.
  - **The fixed code.** `APP_REVIEW_CODE` (empty = off) is issued INSTEAD of an SMS, only for a marked account.
    - It goes through the normal challenge: expiry, attempt cap and single use all apply, so it is no faster to
      guess than a real code. The response is identical either way.
    - **A real person's number always gets a real SMS**, even if someone lists it by mistake: the code applies only
      to an account the command created.
    - A bad code (wrong length, one repeated digit, a run like `123456`) is **ignored with a boot warning**, never
      fatal: taking the API down over a demo setting would stop every real user signing in.
  - **The wall:**
    - **Search:** `GET /teachers` and `GET /teachers/:id` now read a sign-in when one is sent (new
      `OptionalJwtAuthGuard`). An `Authorization` header that is present must be valid (401), so an expired token
      refreshes rather than quietly getting the anonymous list. A demo parent sees only demo tutors; everyone else,
      signed in or not, never sees one (404 by id).
    - **Booking:** `createBooking` refuses across the wall in both directions, with the same "not available" message.
    - **No "unmark", on purpose.** A demo tutor that lost its mark would drop straight into real families' search.
      `--remove` erases the account instead; it stays marked and hidden, and its number is free again.
  - **The command:** `review:accounts --tutor <+233…> --parent <+233…>` creates or refreshes; `--list`; `--remove`.
    - **The demo tutor:** approved with no documents, which is fine only because nobody real can see it. It has a
      `verification_reviews` row saying so, teaches JHS and SHS at the middle of today's price band, is open Mon–Sat
      8am–8pm in central Accra, has signed the current Child Safety version, and carries the verified badge and a
      wallet.
    - **The demo parent:** one child (Esi Demo, JHS) and booking credit for five booking fees, so booking a lesson
      settles the fee from credit and never reaches a live card payment. That is the existing credit mechanism: no
      money moves and no ledger post.
    - **Names:** everyone's surname is "Demo", because Home titles itself after the surname ("The Demo home"); the
      browser pass caught "The (Demo) home" with an earlier naming.
    - **Re-runnable:** it tops the credit back up and re-adds a removed child, refuses a number that belongs to a
      real account, a demo account of the other role, or a demo account that is not active (e.g. suspended after a
      reviewer filed a safety concern), and never prints the code.
  - **Docs:** `SUA-DEPLOYMENT.md` §6 "Store-review demo accounts" (setup and what the code can and cannot do).
    `SUA-STORE-SUBMISSION.md` §5 carries the reviewer note to paste into App Store Connect and Play Console. Also the
    go-live checklist, both env templates, and `render.yaml` (`APP_REVIEW_CODE`, `sync: false`; blank = off).
    `setup-e2e` pins the code empty so a shell cannot hand every demo account the fixed code in other suites.
  - **Verified:**
    - New `review-accounts.e2e-spec` (12), `otp.service.spec` +3, `review-code.spec` (2).
    - **Probes, each failing exactly its own tests:** the code given to any account (1), no search wall (2), no
      booking wall (1), anonymous answer on a bad token (2), and the command adopting a real account (1).
    - **⚠️ The first probe passed with the guard removed:** the "real number" test used a number with no account,
      so the account check never ran. The test now signs in as an existing real account.
    - **The command, run for real** against the dev database: create, refresh, list, a real number refused, and a
      weak code reported.
    - **Browser:** a reviewer types the demo number and the fixed code into the real Sua Parent login, lands on Home
      with no SMS logged, and Find returns only "Kofi Demo". Zero console errors.
    - **Sweep:** `pnpm -r typecheck` · `pnpm lint` · unit (api 772, shared 129, admin 58, mobile-core 172, site 24,
      scripts 19) · `pnpm build` · **full e2e 48 suites / 528 tests**.
  - **⚠️ Method note:** shared runs **Jest**, not Vitest. A new test that imported `vitest` passed when run by hand
    with `npx vitest` and failed the real `pnpm test`. Run a package's tests with its own script.
  - **Needed from the user before submitting:** two numbers Nesisoft owns, the command run in the API's Shell,
    `APP_REVIEW_CODE` set on Render, and the §5 note pasted into both stores with the real numbers.

- **Store listings written, and the account-deletion web page Google requires (DONE).** `docs/SUA-STORE-LISTINGS.md`
  holds both apps' listing text for both stores (counted against each limit), Google's **Data safety** answers, Apple's
  **App Privacy** answers, the IARC and Apple age-rating answers, the other App content declarations, and a screenshot
  plan. Every answer was worked out from the code, not from what a tutoring app usually does. **No migration.**
  - **⚠️ The submission runbook was wrong about deletion.** It said in-app deletion meant "no web URL needed". Google
    requires a **web page** where someone can ask for deletion *without* the app, naming the app or developer and saying
    what is deleted and kept. New `site` page **`delete-account.html`** (linked from every footer and the help page):
    the in-app route, a without-the-app route (message support with name, app and number; we confirm with that number;
    **finish within 30 days**, told by SMS), and what is deleted vs kept, mirroring `DataRightsService.eraseUser` —
    keep the two in step. Its contacts load from `GET /support` at view time like the help page; `help.js` gained a
    `data-mode="delete"` that skips the emergency numbers and never sends the reader back to the app when no contact
    is published. `build.test.mjs` +1, and the page is in every link and preview check.
  - **Requests through that page are erased by an admin, and an admin erasure skips the in-app checks.** So the
    console now asks first: new **`GET /admin/compliance/users/:id/deletion-check`** (the same
    `checkAccountDeletion` the apps use; 404 for an unknown id), and the Compliance erasure dialog lists anything
    outstanding — arrangements running, earnings unpaid, a withdrawal on its way, an open dispute — with the erase
    button off until the operator ticks that they have dealt with it. Procedure: `SUA-DEPLOYMENT.md` §11.
  - **Erasure missed the tutor's saved mobile money number** (`payout_preferences.momo_number`). It is now cleared, and
    auto-withdraw switched off (reported as `payout_preferences`); each payout row keeps the number it was sent to, as an
    accounting record.
  - **Facts the forms rest on, found by reading the code:** the apps send **no location at check-in** (`scanOpen` is
    called without coordinates), so neither form declares one; parents see a **monthly** report built from lesson
    notes, not each lesson's notes (the listing says so); Sua Parent uploads no photos; neither app has analytics, ads or
    crash reporting.
  - **⚠️ Flagged, NOT built — Apple guideline 1.2** *(✅ built since — see "Reviews can be reported, and taken down by a
    person")*: a parent's review appears on the tutor's public profile at once,
    a tutor cannot report it, and no admin control hides it (`isPublished` is always `true`; only SQL removes one).
    A "Report this review" action and a console hide/unhide would close it.
  - **Decisions left to the user** (in the listings doc): the 30-day deletion promise *(✅ kept, 2026-12-18)*; the
    company's legal name for the copyright line *(✅ "Nesisoft", 2026-12-18)*; `supportsTablet` (true means iPad screenshots are required); the Play financial-features answer
    once the lawyer has ruled on escrow; and, if Play warns about `AD_ID`, blocking that permission.
  - **Verified:** `account-deletion.e2e` +2 (the admin check returns the wallet blocker, 404s an unknown id and 403s a
    parent; erasure clears the saved MoMo number). Probes: removing the existence check and the MoMo scrub each fail
    exactly their own test. Real browser: the deletion page in all three contact states (published, none, failed),
    desktop and phone, no overflow, reached from help and the footer; the console's erasure dialog for a parent with two
    live arrangements (erase off until ticked) and one with none, zero console errors.

- **"from Nesisoft" is back, drawn natively, in the same frame as the logo (DONE).** The user asked for it back, like
  "from Meta" on Facebook, WhatsApp and Instagram. The first version (#86–#88) was removed because it was drawn in
  JavaScript after the native splash, so it arrived a beat after the logo. **The old reasoning was wrong:** a native
  splash is not limited to a centred icon. This version is drawn by the phone itself, before any app code runs.
  **No app-code or API change.**
  - **New local config plugin `mobile/plugins/with-splash-branding.js`**, listed in both `app.json`s **before**
    `expo-splash-screen`.
    - **Android 12+:** the theme attribute `android:windowSplashScreenBrandingImage`, the platform's own slot for
      this. Android draws it in a fixed **200×80dp** box **60dp** above the bottom edge, **stretched to fill**. Both
      numbers were read from the Android source (`splash_screen_view.xml`, WM Shell `dimen.xml`,
      `SplashScreenView.Builder`), so every image is exactly 5:2.
    - **Android 11 and earlier** (core-splashscreen 1.2.0 read from its AAR):
      - **Starting window.** It shows the theme's `android:windowBackground`, so that becomes a layer-list:
        androidx's own `compat_splash_screen_no_icon_background` (reused by name, so the logo cannot move), plus the
        line in the same box.
      - **Exit fade.** androidx fades an overlay inflated from its `splash_screen_view` layout, and Expo uses that
        fade. The plugin overrides the layout with a copy that adds the line and keeps androidx's
        `splashscreen_icon_view` id. Without it, the line would vanish just as the logo starts to fade: the old
        complaint in reverse.
    - **iOS:** an image view in the launch storyboard (centreX, bottom 60pt, 200×80pt) plus a
      `SplashScreenBranding` image set. expo-splash-screen shows the same storyboard again while the app loads, so
      the line stays until the fade.
  - **Order is enforced, not just documented.** Expo runs config mods in reverse order of registration, and
    expo-splash-screen rebuilds `Theme.App.SplashScreen` and the storyboard from scratch. Listed after it, Android's
    change would be overwritten and Expo refuses the storyboard mod with a providers error that does not say what to
    fix. So the plugin checks `pluginHistory` and names the fix. Both failure modes were reproduced in a scratch
    prebuild.
  - **The images are code:** `scripts/gen-splash-branding.mjs` renders the old design with Playwright: "from" in 55%
    white Hanken 13, the Nesisoft badge 22px, and "Nesisoft" in white Bricolage SemiBold 19, at the bottom of the
    box. It uses the site's committed fonts and `brand/nesisoft.png`, and refuses a fallback face. It writes 5
    Android densities, 3 iOS scales and a `manifest.json` holding a hash of the source.
  - **Verified:**
    - `with-splash-branding.test.mjs` (9, in the root `test`): plugin order in both apps; images fresh and exactly
      5:2; the theme items added once, and refused before expo-splash-screen has made the style; the Android XML;
      the storyboard edit run against **expo-splash-screen's own template and logo step**.
    - **Probes, each failing exactly its own test:** a design change without redrawing, and a duplicate theme item.
    - **Real `expo prebuild`** of both apps for both platforms (in a scratch copy): the style carries both items,
      the drawables, layout and image set are in place, and the storyboard has the view and constraints.
  - **⚠️ Not verified here:** compiling the Android resources (no Android SDK; downloading Google's resource
    compiler was not allowed), and seeing it on a phone. Both happen on the next preview build, and phone test
    §1.2a says what to look for. iOS caches launch screens: reinstall before judging one.

- **Reviews can be reported, and taken down by a person (DONE).** Apple guideline 1.2 (user-generated content): a
  parent's review appeared on the tutor's public profile the moment it was written, nobody could report one, and the
  only way to take one down was editing the database. **No migration.** User decisions recorded with this change
  (2026-12-18): the copyright line is **"2026 Nesisoft"**, and the account-deletion page's **30-day** promise stays.
  - **Reports and decisions are `audit_log` rows.** `reviews.is_published` (in the schema since `0001`, and already
    honoured by every reader) is the only state that changes. A report is a `review.reported` row; a decision is
    `review.reports_dismissed` (keep), `review.hidden` or `review.unhidden`. A report made after a review's latest
    decision is "open", and a decision closes every report before it. The queue and its history therefore cannot
    disagree (the payout switch and review accounts use the same pattern). `ReviewModerationService`, trust module.
  - **`POST /reviews/:id/report`** (parent, teacher), reason only (`REVIEW_REPORT_REASONS`, matching Terms §10).
    - **Who can report what:** a tutor may report reviews about themselves (403 otherwise). A parent may report any
      review they can see, but not their own (400). A hidden review is 404.
    - **Repeats and alerts:** reporting again before a decision returns `{reported: false}` and adds nothing. The first
      report on a review pages the admins with `ops_review_reported`, which is **critical** (SMS): admins have no app
      in which to read an in-app alert.
    - **No free text:** the reviewer can read the review itself, and a typed note would be a second copy of what it
      says that nothing erases.
  - **A report never hides a review by itself.** The tutor is the subject of every review, so letting a report take
    one down would let a tutor remove every critical review of themselves. A person decides.
  - **Console:** `GET /admin/reviews?filter=reported|hidden|all` and `POST /admin/reviews/:id/keep|hide|unhide`, each
    with a reason of at least 10 characters, kept in the audit log and never sent. A decision locks the review row
    and recomputes the tutor's `rating_avg` in the same transaction (`ReviewsService.recomputeRating` now takes a
    manager). After commit, people are told (none of these templates is critical):
    - the author: `review_removed` (points at Terms §10) or `review_restored`;
    - each person whose report it closes: `review_report_decided` (outcome only).

    New **Reviews** page: one card per review with its text, the open reports (who, the tutor or a parent, why,
    when) and the last decision.
  - **Contact details are masked out of review text** with `maskPii`, as chat is. New reviews are masked when stored,
    and `toReviewDto` masks on the way out too, so a review written before this never shows a phone number on the
    public, unauthenticated profile. The console shows the text as stored.
  - **Apps:** a shared `ReportReviewButton` (mobile-core `trust`), a small right-aligned link rather than a button.
    It sits under each review on the tutor's Reviews screen, and on a tutor's profile in Sua Parent, except on the
    parent's own review.
    - The parent's lesson screen says when Sua has taken their review down.
    - Inbox wording for the four templates, plus routes: the tutor goes to `/reviews`, the parent to
      `/teacher/<id>`.
  - **Docs:**
    - The API reference (5 routes, counts) and the submission runbook (§5 risk 4 + the reviewer note).
    - The listings doc: "Nesisoft", the 30 days, and a guideline 1.2 section replacing the gap note.
    - SUA-DEPLOYMENT §11 "Reported reviews": look at the page every working day.
    - The **Terms draft** §10, with a change-table row. The published Terms §10 already allows removing such reviews,
      so nothing published changes.
  - **Verified:**
    - New `review-moderation.e2e-spec` (8). **Seven probes, each failing its own tests:**
      - a tutor reporting any review (3);
      - paging staff on every report (2);
      - no rating recompute (1);
      - a report hiding the review (6);
      - no masking on write (1);
      - no masking on read (1);
      - keep with nothing reported (1).
    - Route tests +1.
    - **Real browser,** both apps' web builds and the console against a local API with seeded reviews:
      - the tutor reports, the server receiving `{"reason":"abusive"}`; reporting again adds no row;
      - the parent sees no Report link on their own review and reports the other one;
      - the console lists both reports with names and roles; its button stays off until the reason is 10 characters;
      - taking the review down moves the rating 3 → 5 and writes `review.hidden` with `openReports: 2`;
      - the tutor's inbox shows "We took the review down", which opens `/reviews`;
      - the author's lesson screen explains that the review was taken down.

      No page errors.
  - **Not built:** a user-to-user "block". A family and a tutor only meet through an arrangement, which either side
    can stop; that is the answer if Apple asks, and it is in the listings doc.
