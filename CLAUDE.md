# Sua — Project Guide for Claude Code

Sua is a verified home-tutoring marketplace for Ghana (built by Nesisoft).
It has three delivery tiers:
1. **Mobile app** (parents + teachers) — React Native (Expo), one role-aware app.
2. **Web admin** (operations) — React (web).
3. **Low-tech tier** (USSD + SMS fallback) — implemented INSIDE the API via Hubtel.
   This is NOT a separate app; do not scaffold one.

## Canonical sources — read before coding; these override any assumption
- `docs/SUA-DEVELOPMENT-PLAN.md` — phase order (0–9) and per-phase exit criteria. **Build in this order.**
- `docs/sua_engine_init.sql` — the **authoritative data model**. Generate migrations and ORM entities FROM this file. Do not invent, rename, or drop tables/columns.
- `docs/SUA-ARCHITECTURE.md` — locked decisions, state machines (session, contract, verification, amendment), the check-in protocol, the double-entry money flow, and the NestJS module map (§8).
- `docs/journey/*.svg` — user-journey diagrams for each flow.
- `docs/Sua_Business_Proposal.docx` — business context (rates, fees, market). Context, not a code spec.

## Locked technical decisions — do not change without explicit approval
- Backend: **NestJS (TypeScript) + PostgreSQL 16 + Redis 7**. Async/scheduled jobs: **BullMQ**.
- Mobile: **React Native (Expo)**, single role-aware app (parent + teacher).
- Admin: **React (web)**.
- Payments: **Paystack + Hubtel** — MoMo (MTN, Telecel, AirtelTigo), card, bank. SMS + USSD via Hubtel.
- Push: **Firebase Cloud Messaging**.
- Auth: **phone-first OTP + JWT** (access + refresh) with role guards. No email/password as the primary path.
- Money: **integer minor units (pesewas) + ISO currency code. NEVER floats.** Every money movement is ONE balanced double-entry ledger transaction (entries sum to zero).
- Escrow: **monthly** cadence — one `escrow_holds` row per contract per calendar month.
- Commission: 15% (1500 bps), snapshotted per contract, configurable via `fee_rules`.
- Privacy: store **coarse geohash only** (never home address/coordinates); check-in GPS is a transient signal. Encrypt Ghana Card numbers and KYC documents at the application layer.
- System-Sentinel UUID `00000000-0000-0000-0000-000000000001` owns system-originated rows.

## Monorepo layout
```
sua/
  docs/             # the canonical design docs above (move the existing files here)
  api/              # NestJS. Modules mirror SUA-ARCHITECTURE.md §8:
                    #   identity, teachers, parents, catalog, discovery, booking,
                    #   contracts, sessions, payments, wallet, trust, comms,
                    #   compliance, admin, shared. USSD + SMS live here.
  mobile/           # Expo React Native (parent + teacher)
  admin/            # React web (operations)
  packages/shared/  # shared TS types, money utils, currency, enums
```

## How we work — IMPORTANT
- Build **strictly phase by phase** per the development plan. Do NOT start a later phase until the current one meets its exit criteria.
- For each phase: enter **plan mode**, propose a plan for THAT PHASE ONLY, wait for my approval, implement, write tests, then verify against that phase's exit criteria. Then stop.
- The SQL schema is the source of truth for data. If code needs a table/column not in it, **STOP and ask** — do not invent schema.
- Where the docs are silent or ambiguous on **money, auth, payments, disputes, or child-safety/safeguarding**, **STOP and ask**. Do not guess on these.
- **Child-safety and Ghana Data Protection Act (Act 843) rules are non-negotiable**: capture consent, encrypt sensitive fields, never store a minor's PII beyond what the schema defines.
- Tests are required for: money/ledger, escrow settlement, check-in token validation (HMAC, single-use, expiry), session state transitions, and auth. The ledger must reconcile to zero imbalance.
- Conventional Commits. Commit at each completed exit criterion. Secrets live in env, never in code.
- **Keep this file current**: when a decision is made or a command changes, record it here.

## Commands (fill in as each package is scaffolded)
- API:    `cd api && pnpm install && pnpm start:dev`  · test `pnpm test` · lint `pnpm lint`
- Admin:  `cd admin && pnpm install && pnpm dev`
- Mobile: `cd mobile && pnpm install && pnpm start`
- DB:     base schema is `docs/sua_engine_init.sql`, applied as migration 0001
