# Sua

Verified home-tutoring marketplace for Ghana (by Nesisoft). Monorepo with a
NestJS API, an Expo mobile app, a React admin console, and shared TypeScript.

> Build status: **Phase 0 — Foundations** complete. See
> [`docs/SUA-DEVELOPMENT-PLAN.md`](docs/SUA-DEVELOPMENT-PLAN.md) for the phase plan
> and [`docs/SUA-ARCHITECTURE.md`](docs/SUA-ARCHITECTURE.md) for locked decisions.

## Layout

```
sua/
  docs/             canonical design docs + SQL schema (source of truth)
  api/              NestJS API (identity, money engine, sessions, USSD/SMS…)
  mobile/           Expo React Native app (parent + teacher) — skeleton
  admin/            React + Vite operations console — skeleton
  packages/shared/  shared TS types, money/currency utils, DB enum mirrors
```

## Prerequisites

- Node 22, pnpm 10 (`corepack enable`)
- PostgreSQL 16 and Redis 7 (and an S3-compatible store for KYC files)

For local dependencies: `docker compose up -d` brings up Postgres, Redis, and
MinIO. Then copy `.env.example` to `api/.env` and adjust as needed.

**Setting up a new machine? See [`docs/SUA-LOCAL-SETUP.md`](docs/SUA-LOCAL-SETUP.md)**
— the full walkthrough for the API, admin and both Expo apps, plus troubleshooting.

## Quick start (API)

```bash
pnpm install
cp .env.example api/.env
docker compose up -d                    # Postgres 16 + Redis 7 + MinIO
pnpm --filter @sua/shared build         # build shared first (required by the mobile apps)
pnpm --filter @sua/api db:migrate       # apply docs/sua_engine_init.sql as 0001 + seed
pnpm --filter @sua/api start:dev        # http://localhost:3000
```

Health: `GET /health` (liveness), `GET /health/ready` (DB + Redis + storage +
migrations). Auth: `POST /auth/otp/request` → `POST /auth/otp/verify` → JWT.

## Common commands

| Action | Command |
|---|---|
| Install | `pnpm install` |
| Lint (all) | `pnpm lint` |
| Typecheck (all) | `pnpm typecheck` |
| Unit tests (all) | `pnpm test` |
| API integration tests | `pnpm --filter @sua/api test:e2e` |
| Build (all) | `pnpm build` |
| Run migrations | `pnpm --filter @sua/api db:migrate` |
| Reset dev DB + migrate | `pnpm --filter @sua/api db:reset` |
| API dev server | `pnpm --filter @sua/api start:dev` |
| Admin dev server | `pnpm --filter @sua/admin dev` (:5173) |
| Sua Tutor app (Expo) | `pnpm --filter @sua/teacher start` (Metro :8081) |
| Sua Parent app (Expo) | `pnpm --filter @sua/parent start` (Metro :8082) |
| Provision an admin | `pnpm --filter @sua/api admin:create --phone +233241234567` |
| Preview APKs | `pnpm build:preview` |

## Phase 0 — what's included

- **Monorepo** (pnpm workspaces) with `api` / `mobile` / `admin` / `packages/shared`.
- **Database engine**: a SQL migration runner that applies `docs/sua_engine_init.sql`
  as migration `0001` (schema + seed) and tracks state in `schema_migrations`.
- **Phone-OTP auth**: request → verify → JWT access + refresh (rotating, with reuse
  detection), phone-first, with parent/teacher/admin/super_admin role guards. OTP
  challenges and refresh tokens live in Redis (no auth tables are invented).
- **Act 843 consent capture**: terms + privacy recorded at registration.
- **App-layer encryption helper** (AES-256-GCM) + blind index for Ghana Card / KYC.
- **Object storage** with presigned upload/download URLs (S3-compatible).
- **Ops**: structured logging (pino), error tracking (Sentry, no-op without DSN),
  health checks, rate limiting, CI (lint + typecheck + unit + integration + build).

Money is always integer **minor units (pesewas) + ISO currency** — never floats.
