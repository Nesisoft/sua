# Sua — UI/UX Development Plan

*Companion to `SUA-DEVELOPMENT-PLAN.md` (API phases 0–9), `SUA-ARCHITECTURE.md`,
and `sua_engine_init.sql`. This plan governs the **client tier** — the two mobile
apps, the admin web console, and the ward touchpoints — built against the
already-complete API (Phases 0–8).*

**Design reference:** `docs/Sua Prototype.html` (brand green `#0F6B4F`, serif "s").
Every screen below maps to an endpoint that **already exists** in the API.

---

## 0. Status

- **API — Phases 0–8 COMPLETE** (identity, teacher trust spine, discovery/booking,
  session lifecycle, money engine, trust & ops, comms, virtual sessions, hardening
  & Act 843). The UI is a pure client of this API.
- **UI Phase Part 1 (UI‑1) — DONE:** `@sua/mobile-core` (shared client, auth store,
  React Query hooks, theme + UI kit, device adapters) + **Sua Teacher** app
  end-to-end + **Sua Parent** scaffold. See the CLAUDE.md "UI Phase — Part 1" note.

## 1. Clients

| Client | Nature | Status |
|---|---|---|
| **Sua Teacher** | Expo app (`mobile/apps/teacher`) | Core journey built (UI‑1); needs completion + device-native hardening |
| **Sua Parent** | Expo app (`mobile/apps/parent`) | Scaffold only — the largest remaining build |
| **Admin web** | React + Vite (`admin/`) | Phase‑1 verification console exists; ~80% greenfield |
| **Ward (student)** | **Not an account** | Two thin, PII-free touchpoints only |

**The Ward is deliberately not an app** (architecture §2.6; Phases 3 & 7). A student
has exactly two UI touchpoints, both without PII and with the parent notified on
every action:
1. **Ward-device scanner** — a paired, scan-only mode: redeem a parent-issued
   pairing code, then scan the teacher's QR to open in-person sessions.
2. **Account-free student join** — a one-time deep link/code to join a *virtual*
   session with **no login**.
Age-based device strategy (`deviceStrategyForLevel`, shipped in UI‑1): Primary →
parent's device, JHS → own device + parent notify, SHS/Tertiary → own device.

> **Tier‑3 (USSD/SMS) has no UI** — it lives inside the API via Hubtel.

## 2. Cross-cutting foundations (shared)

- **Design system** — extend the `@sua/mobile-core` UI kit; mirror the tokens
  (brand `#0F6B4F`, spacing, type) into an admin design system. Prototype is the
  visual reference. The written rules (tokens, contrast, type scale, components,
  accessibility, known gaps) are in
  [`design-system/sua/MASTER.md`](../design-system/sua/MASTER.md).
- **Data/auth layer** — React Query + a zustand auth store (built in mobile-core;
  replicate the pattern for admin).
- **State conventions** — explicit loading / empty / error state on every screen
  (pattern established in UI‑1).
- **Localization** — English + **Twi** (`i18next` + `expo-localization`);
  low-literacy support (icon-forward, plain language).
- **Accessibility** — WCAG AA, RN accessibility props, large touch targets;
  Android-first, low-end device budget.
- **Offline / 3G** — React Query cache persistence + a draft queue: view schedule,
  draft session logs, view past logs + cached wallet offline (architecture §2.7);
  check-in scan, payments, payouts, and dispute submission require connectivity.
- **Push + deep links** — FCM via `registerForPush` → `PUT /me/devices`;
  notification inbox; deep-link routing for student-join, session, and chat.
- **Telemetry** — Sentry crash reporting; the API already emits `kpi.*` structured
  logs, so the analytics layer never scrapes transactional tables.

## 3. Screen inventory (nothing left out)

### 3a. Sua Teacher — remaining after UI‑1
UI‑1 shipped: auth (OTP), 3-gate onboarding, Home, Sessions + mutual-scan check-in,
Wallet (balance/ledger/payout), Messages, Profile basics + data export. Remaining:

| Screen / flow | API |
|---|---|
| Contract **amendments** (propose/respond: mode · schedule · rate) | `/contracts/:id/amendments`, `/amendments/:id/{respond,withdraw}` |
| **Progress summaries** viewer (per ward, monthly) | `/contracts/:id/progress-summaries` |
| **Availability** editor + subjects/rates management | `/teachers/me/profile`, `/teachers/me/subjects` |
| **Public profile preview** + reviews received | `/teachers/:id`, `/teachers/:id/reviews` |
| **Notifications inbox** screen + read; device management | `/me/notifications`, `/me/devices` |
| **Payout preferences** (auto-withdraw threshold, MoMo) + statements | `/wallet/me/payout-preferences` |
| **Consent management / withdrawal**; **suspended-state** UX (safeguarding) | `/me/consents/:type/withdraw`; JWT-401 handling |
| **Device-native hardening** — real image-picker upload, camera QR, push | adapters already interfaced in mobile-core |

### 3b. Sua Parent — full greenfield

**Onboarding & wards**
| Screen | API |
|---|---|
| Register (parent role) + Act 843 consent | `/auth/otp/*` |
| Parent profile + coarse address (geohash5) | `/parents/me` |
| Ward CRUD + **child-data consent** + device-strategy hint | `/parents/me/wards` |

**Discovery & booking**
| Screen | API |
|---|---|
| Search (subject · level · mode · distance · rate band · min-rating · name) | `GET /teachers` (filters) |
| Teacher profile (badges, verified reviews, rate, distance, languages) | `/teachers/:id`, `/teachers/:id/reviews` |
| Booking configurator (per ward · subject, mode, days/wk, hrs/session, duration ≥ 3 mo, multi-ward discount preview, estimated total + booking fee) | `POST /bookings` |
| **Paystack checkout** (MoMo/card/bank) — booking fee | booking pay + signed webhook |
| Matching status → contract created | booking status |

**Sessions & money**
| Screen | API |
|---|---|
| Sessions list + detail | `/sessions/me`, `/sessions/:id` |
| **Scan-to-open** the teacher's QR; generate close-code; virtual join; no-access view | `/sessions/:id/{scan-open,close-code,join}` |
| **Ward-device pairing** (issue code) + **student-join link** (virtual) | `/parents/me/wards/:id/devices`, `/sessions/:id/student-join-code` |
| **Monthly escrow funding** (Paystack prepay) | `/contracts/:id/escrow/fund` |
| Payment history + refund status | `/payments`, wallet views |
| **Monthly progress summaries** (headline differentiator) | `/me/progress-summaries` |

**Trust & comms**
| Screen | API |
|---|---|
| Leave a **review** after a contract | `/contracts/:id/review` |
| Raise a **dispute** + add evidence + track resolution | `/sessions/:id/dispute`, `/disputes/:id/*` |
| Messaging list + masked thread; notifications inbox | `/me/conversations`, `/contracts/:id/messages`, `/me/notifications` |
| Amendments (propose/respond); data export + consents; sign out | `/amendments/*`, `/me/data-export`, `/me/consents/*` |

### 3c. Admin web — expand the Phase‑1 console
| Area | API |
|---|---|
| **Live-ops dashboard** (active sessions, late/no-show, parent-not-home, alerts) | `/admin/dashboards/live-ops`, `/admin/metrics` |
| **Verification** queue + detail (exists) + KYC signed docs (admin-only) | `/admin/verifications/*` |
| **Booking match** (set commission, confirm → contract) | `/admin/bookings/*` |
| **Payments** — escrow, settlements, **reconciliation**, **failed-payout fallback + retry**, escrow refunds | `/admin/reconciliation`, `/admin/payouts/failed`, `/admin/payouts/:id/retry` |
| **Disputes** queue + evidence viewer + ruling (ledger effect) | `/admin/disputes/:id/resolve` |
| **Safeguarding** cases (complaints, auto-pause, reinstatement) | `/admin/safeguarding/*` |
| **KPIs** (completion, dispute-resolution, payout-success, retention, approval-time) | `/admin/kpi/*` |
| **Compliance** (consent coverage, DSAR/erase, retention) | `/admin/compliance/*` |
| **Audited conversation read** (dispute/safeguarding review) | `/admin/conversations/:id/messages` |
| **Catalog** (subjects, pricing bands, fee rules) + **scheduler triggers** | `/catalog/*`, `/admin/scheduler/*` |

### 3d. Ward touchpoints
- **Ward-device scanner** — pair via code (`/ward-devices/pair`), then scan-only
  open (`/sessions/:id/ward-scan-open`). Minimal, locked-down mode.
- **Account-free student join** — deep-link landing → redeem code
  (`/sessions/student-join`), no login.

## 4. Sequencing — shippable slices

Each slice is independently demoable, mirroring the API's phase discipline.

| Slice | Scope |
|---|---|
| **UI‑1** ✅ | mobile-core + Teacher app end-to-end + Parent scaffold |
| **UI‑2** | Teacher completion (amendments, progress, availability, reviews, inbox, consents, suspended-state) + device-native hardening |
| **UI‑3** | Parent A — auth/onboarding/wards + discovery + teacher profile |
| **UI‑4** | Parent B — booking configurator + Paystack payment + matching/contract |
| **UI‑5** | Parent C — sessions (scan-to-open, ward pairing, student-join) + escrow funding + progress |
| **UI‑6** | Parent D — reviews + disputes + messaging + notifications + profile/consents |
| **UI‑7** | Ward — device-scanner mode + account-free student-join landing |
| **UI‑8** | Admin A — dashboard/live-ops + verification + booking match + contracts |
| **UI‑9** | Admin B — payments/reconciliation/payouts + disputes + safeguarding + KPIs + compliance + catalog + scheduler |
| **UI‑10** | Hardening — i18n (en/tw), a11y, offline/3G, deep links, Detox/Playwright e2e, EAS builds, pilot readiness |

## 5. Stack additions per client

- **Mobile** — already Expo + expo-router + React Query + zustand + `@sua/mobile-core`.
  Add: `react-hook-form` (heavy forms), `i18next` + `expo-localization`, **Paystack**
  (hosted checkout via WebView = low-risk default), `@shopify/flash-list` (long
  lists), `Detox` (e2e).
- **Admin** — add `react-router`, React Query, a table lib + `recharts` (KPI charts),
  shared design tokens, `Playwright` (e2e). Reuse `@sua/shared` DTOs (already does).
- **Ward join landing** — simplest is an Expo Router **web** route reusing
  mobile-core; a small standalone static page is the alternative.

## 6. QA, non-functional, release

- **Testing** — mobile-core unit (pattern set) → component (RTL) → e2e (Detox
  mobile / Playwright admin) → manual **Android-first low-end 3G** device matrix →
  accessibility audit.
- **Non-functional** — bundle/image budgets for 3G; offline cache + draft queue;
  secure token storage (done); Sentry; CI = typecheck + lint + test + EAS build.
- **Release** — Play Store first (Android-dominant market) via EAS + internal track;
  admin web deploy; pilot instrumentation feeds the existing KPIs. This is what
  unblocks the Phase‑8 **operational pilot** (real users, a full billing cycle).

## 7. Decisions

**Resolved (2026-07):**
1. **Paystack on mobile → hosted checkout in a WebView.** The app opens the
   `authorizationUrl` the API already returns (via `expo-web-browser`
   `openAuthSessionAsync`); Paystack's page covers MoMo (MTN/Telecel/AirtelTigo) +
   card + bank, card data never touches the app, and the existing signed webhook
   settles. Reuses the backend as-is; no native payment SDK. Applies to the
   booking fee (UI‑4) and monthly escrow funding (UI‑5).
2. **Account-free student join → a universal web page (no install).** The shared
   one-time link opens a lightweight web page (an Expo Router **web** route reusing
   `mobile-core`) that redeems the code via the public `POST /sessions/student-join`
   and shows the join / external-video link. Works on any device with a browser,
   no app and no account — the whole point of account-free join (UI‑7). No app
   deep-link / universal-link setup needed.

**Still open (resolve before UI‑3 / UI‑9):**
3. **Twi localization depth** — full app coverage vs. key flows first.
4. **Distance UX** — coarse-geohash "~X km" text vs. a fuzzy map (no precise
   coordinates are ever stored).

---

## Build sequencing summary

| Slice | Client | Demoable outcome |
|---|---|---|
| UI‑1 | Core + Teacher | Tutor onboards → runs a verified session → gets paid |
| UI‑2 | Teacher | Full teacher app incl. amendments, progress, device-native |
| UI‑3–6 | Parent | Search → book → pay → sessions → progress → review/dispute |
| UI‑7 | Ward | Paired scanner + account-free virtual join |
| UI‑8–9 | Admin | Verification → match → payments → disputes → safeguarding → KPIs |
| UI‑10 | All | Localized, accessible, offline-tolerant, e2e-tested, store-ready |

Completing UI‑1 → UI‑10 delivers the full client tier for all roles and unblocks
the pilot. Build in this order; each slice is planned (plan mode) and approved
before implementation, exactly like the API phases.
