# UX Big Bets — Implementation Handoff

Continuation of the Sua UX overhaul. The phased roadmap **P1–P4 is complete and merged**
(PRs #50, #51). Two high-leverage "big bets" remain. This doc is a self-contained brief so a
fresh Claude Code session can implement them.

## Read first (do not skip)
- **`CLAUDE.md`** — the project guide: locked decisions, architecture, the full phase history,
  and every UX decision from P1–P4. It is the source of truth for conventions.
- Key conventions to follow (from CLAUDE.md):
  - **Money is integer minor units (pesewas)** — never floats. Every money movement is one
    balanced double-entry ledger transaction. Use `splitCommission`/`applyBps`/`clampMinor` from
    `@sua/shared`.
  - **Mobile** = React Native (Expo) monorepo: `mobile/packages/mobile-core` (shared client +
    hooks + UI kit) + `mobile/apps/{parent,teacher}` (expo-router). Backend = NestJS in `api/`.
    Shared types in `packages/shared`.
  - Add a client method to `SuaApi` (`mobile-core/src/api/client.ts`) + a hook
    (`mobile-core/src/query/hooks.ts` + a key in `query/keys.ts`) + the screen.
  - Reuse the design system (`mobile-core/src/ui/index.tsx`): `Screen`, `ScreenTitle`,
    `GreenHeader`, `Card`, `Hero`, `IconTile`, `ListRow`, `SessionCard`, `Chip`, `Segmented`,
    `Button`, `ProgressSteps`, `AlertNote`, `Stars`. There is a documented **icon legend** in the
    header of `ui/index.tsx`.
  - Backend DTO additions must be **optional/additive** (don't break existing clients). Enrich
    with **batched `In()` lookups (no N+1)** — see `SessionLifecycleService.enrich()` and
    `MessagingService.listConversations` for the pattern.
  - **Verification bar per change:** `pnpm -r typecheck`, mobile `lint` (all 3 packages), relevant
    unit/e2e tests, and boot the web bundle (see "Verifying" below). Then an adversarial self-review
    of the diff before opening a PR.
  - **Branching:** Conventional-Commit branch names (`feat/…`), commit per logical unit, PR to
    `main`. **Leave `mobile/apps/teacher/app.json` + `eas.json` uncommitted** (pre-existing EAS
    config, intentionally out of scope).
  - e2e needs Postgres/Redis. On this machine they run as ephemeral containers on alt ports; run:
    `docker start sua-e2e-pg sua-e2e-redis` then prefix the command with
    `DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5434/sua_test" REDIS_URL="redis://127.0.0.1:6381/1"`.
    (See the `e2e-db-setup` memory / CLAUDE.md.)

Do these two as **separate branches/PRs**. Booking wizard first (higher impact).

---

## Big Bet 1 — Booking wizard (review step + resilient checkout)

### Why
The booking is the highest-stakes action in the app, and today it's a single dense screen that
jumps straight into an **external Paystack browser** with a fragile return — an abandoned payment
can strand a booking in `payment_pending`. Goal: a guided wizard with an explicit **review step
before any money moves**, and a resilient, resumable checkout.

### Current state (files to study)
- `mobile/apps/parent/app/booking/[teacherId].tsx` — the current single-screen configurator:
  child + subject + mode chips, days/hours steppers, 3/6/12-month term, **weekday multi-select +
  start-time picker constrained to `teacher.availabilityWindows`** (already built — reuse it),
  live fee/escrow summary, then `createBooking` → `payBooking` → Paystack hosted checkout via
  `Linking.openURL(authorizationUrl)`. Already handles `payBooking` returning `settled:true`
  (booking-fee credit fully covers the fee → skip checkout).
- `mobile/apps/parent/app/booking/detail/[id].tsx` — post-booking screen: plan summary + lines,
  **Fund this month** (escrow), the shared **AmendmentsPanel**, a **Payments** section with an
  "I've paid — re-check" button (`reconcilePayment`), and **Cancel booking**.
- mobile-core client methods (already exist): `createBooking`, `payBooking`, `getBooking`,
  `listBookings`, `reconcilePayment`, `listMyPayments`, `fundEscrow`, `cancelBooking`,
  `listFeeRules`/`useFeeRules`, `searchTeachers`/`getTeacher`/`useTeacher`, `listWards`,
  `listLevels`, `listSubjects`, `getAvailabilityWindows`.
- Backend: `api/src/booking/booking.service.ts` (`createBooking`, `payBooking`/
  `initializeBookingFee`, `cancel`, `assertSchedulable` = availability + double-booking guard);
  `api/src/payments/payments.service.ts` (`reconcile`, `settleSucceeded`, the signed Paystack
  webhook). Booking statuses: `draft → payment_pending → paid → matching → contract_created`
  (and `cancelled`). Fee math: `applyBps`/`clampMinor`, `fee_rules` default GHS 80; booking-fee
  credit via `parent_profiles.booking_fee_credit_minor`.

### What must be done (mostly client — likely NO schema change)
1. **Restructure `booking/[teacherId].tsx` into steps** using a step-index state machine on one
   screen (simplest; avoids route churn) with `ProgressSteps` as the indicator:
   1. **Child** (ward) — if none, CTA to `/wards`.
   2. **Subject & mode**.
   3. **Schedule** — term (3/6/12mo), hours/session, weekdays + start time (reuse the existing
      availability-constrained pickers).
   4. **Review** — restate everything: child, subject, mode, weekly schedule, per-session rate,
      sessions/month, **first-month escrow**, **booking fee** (from `fee_rules`), **credit
      applied**, and **amount due now**. A "Confirm & pay" button here is the FIRST money action.
   Keep per-step "Back/Next"; disable Next until the step is valid (e.g. ≥1 weekday, a time that
   fits `availabilityWindows`).
2. **Separate create from pay:** on review confirm → `createBooking` (persists the draft/pending
   booking + schedule) → `payBooking` → open Paystack via `Linking`. If `payBooking` returns
   `settled:true`, skip Paystack and go straight to `booking/detail`.
3. **Resilient / resumable checkout:** after opening Paystack, the booking is `payment_pending`.
   The user may return without completing. Handle it:
   - On the booking configurator's return and on `booking/detail`, show a prominent banner:
     **"Finish payment"** (re-open the Paystack URL if still available) and **"I've paid — re-check"**
     (calls the existing `reconcilePayment`, which re-verifies against Paystack and settles
     idempotently). `booking/detail` already has the reconcile section — make it prominent when
     status is `payment_pending`.
   - Surface resumable bookings: on parent **Home** (and/or the Wallet "bookings" list), show any
     `draft`/`payment_pending` booking with a **"Finish setup"** CTA → routes to `booking/detail`
     (or re-opens the review/pay step).
4. **Avoid duplicate bookings:** if the user re-enters the wizard for the same tutor, either resume
   an existing `payment_pending` booking or make "start fresh" explicit. Confirm `payBooking` can
   be called again on an existing `payment_pending` booking (fresh Paystack init) — if not, add
   that to `booking.service` (backend).

### Areas to look at / gotchas
- `assertSchedulable` throws on availability/double-booking violations at `createBooking` — the
  Schedule step should validate/surface these BEFORE the review step, not fail at confirm.
- The fee/credit computation already lives in the configurator — move it into the Review step so the
  numbers shown are exactly what will be charged (the exact fee comes back from `createBooking`).
- Paystack return: expo-linking deep-link back into the app is optional polish; the manual
  "I've paid — re-check" (reconcile) is the reliable fallback and already exists.
- Decision to confirm with the user: nested routes (`booking/new/step-1…`) vs a single-screen step
  machine. Recommend the single-screen step machine (less router churn, easier state).

### Testing / verification
- Backend: `api/test/booking.e2e-spec.ts` already covers book-with-schedule → generate → escrow.
  Only extend if you change `booking.service` (e.g. re-pay a pending booking).
- Client: `pnpm -r typecheck`, mobile `lint`; boot the parent web bundle and walk the wizard steps
  (unauthenticated preview shows structure; the pay step needs a live API). Confirm the review step
  shows correct fee/escrow and that an abandoned checkout leaves a resumable booking with a working
  reconcile.

---

## Big Bet 2 — Teacher earnings pipeline

### Why
The teacher wallet shows only the **available balance**. On a gig marketplace the core motivator is
seeing **what you're about to earn** — upcoming/escrowed sessions and a this-month projection.

### Current state (files to study)
- `mobile/apps/teacher/app/(tabs)/wallet.tsx` — shows `balanceMinor` + ledger transactions
  (`getWallet`/`useWallet`). Teacher **Home** (`(tabs)/index.tsx`) shows an "Available to withdraw"
  hero + `completedSessions`/rating/subjects stats.
- Backend `api/src/wallet/`: `LedgerService` (the `teacher_wallet` balance is the settled money),
  `SettlementService` (on settle: `escrow_holding −gross / teacher_wallet +net / platform_revenue
  +commission`, using `splitCommission(gross, contract.commissionBps)`). Sessions carry
  `amountMinor` (gross), and (only once settled) `commissionMinor`/`netToTeacherMinor`. Escrow:
  `escrow_holds` per contract per month (`amountMinor`, `releasedMinor`, `refundedMinor`).
- `SessionDto` (`packages/shared/src/sessions.ts`) has `amountMinor`, `status`, `scheduledStart`,
  `contractId`, `subjectName`/`wardName` — but NOT `commissionBps`/`netToTeacherMinor` for
  un-settled sessions.

### What must be done — recommend the backend endpoint (Option B)
**Option A (client-only):** derive the pipeline from `listSessions()` — but computing *net* needs
the contract's `commissionBps`, which the client doesn't have. Rejected as inaccurate.

**Option B (recommended): a backend earnings endpoint.** The API has contracts + commission +
sessions + escrow, so it can compute accurately in one call.
1. **Shared DTO** (`packages/shared/src/wallet.ts` or wherever wallet DTOs live): e.g.
   ```
   interface TeacherEarningsDto {
     currency: string;
     availableMinor: number;        // settled, in teacher_wallet (ledger balance)
     inFlightMinor: number;         // delivered but not yet settled (closed/logged/verified) → net
     upcomingMinor: number;         // scheduled/reminded/teacher_arrived/open → net (projected)
     thisMonthProjectedMinor: number; // net of all this-calendar-month sessions
     escrowSecuredMinor?: number;   // portion of upcoming/in-flight actually funded in escrow_holds
   }
   ```
2. **Backend** (`api/src/wallet/`): add `getEarnings(teacherId)` (new `EarningsService` or extend
   `WalletService`) + a `GET /wallet/me/earnings` route (teacher-guarded). Query the teacher's
   sessions, join each to its contract for `commissionBps`, and bucket by status/period; use
   `splitCommission(amountMinor, commissionBps)` for net on un-settled sessions. `availableMinor` =
   `LedgerService.balanceOf('teacher_wallet', teacherId)`. Batch the contract lookups (no N+1).
3. **Client:** `SuaApi.getEarnings` + `useEarnings` (`query/hooks.ts` + key); update teacher
   **Wallet** screen and the **Home** earnings hero to show `available` prominently plus a small
   pipeline breakdown (in-flight / upcoming / this-month) — use `Hero` + a stat row or a simple
   labeled list. Keep the existing withdraw action.

### Areas to look at / gotchas
- **Don't conflate** settled `availableMinor` (ledger) with the un-settled pipeline — label clearly
  ("Available now" vs "Coming in").
- For un-settled sessions, `netToTeacherMinor` is null → compute with `splitCommission`. Exclude
  terminal non-earning statuses (`cancelled`, `expired`, `teacher_no_show`, `disputed`; treat
  `no_access` per its 40%-fee rule if you want precision, else exclude).
- **Funded vs projected:** a scheduled session whose month isn't escrow-funded yet is projected but
  not secured — `escrowSecuredMinor` (from `escrow_holds` remaining) makes the distinction honest.
  Optional but nice.
- Money integrity: integer pesewas throughout; this endpoint is **read-only** (no ledger writes).

### Testing / verification
- e2e (`api/test/`): create a teacher with a settled session + a scheduled session, assert the
  endpoint returns `availableMinor` from the ledger and the scheduled session's net in
  `upcomingMinor`/`thisMonthProjectedMinor`.
- Client: `pnpm -r typecheck`, mobile `lint`, boot the teacher web bundle.

---

## Definition of done (both)
- `pnpm -r typecheck` green (7 packages); `pnpm --filter @sua/{mobile-core,teacher,parent} lint` green.
- New/updated unit + e2e tests pass; ledger still reconciles to zero (`GET /admin/reconciliation`)
  if any money path is touched.
- Web bundle boots clean (zero console errors).
- Adversarial self-review of the diff (correctness + money + regressions) before the PR.
- Update `CLAUDE.md` with a short entry per big bet.
- Branch per feature; PR to `main`; EAS files left uncommitted.
