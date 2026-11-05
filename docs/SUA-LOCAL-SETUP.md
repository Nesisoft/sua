# Sua — local setup (new machine)

Everything needed to run the whole stack on a fresh PC: the API, the admin
console, and both Expo apps (Sua Tutor + Sua Parent), against local Postgres,
Redis and MinIO.

Run every command **from the repo root** unless a step says otherwise.

---

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node | **22** (`.nvmrc`) | `engines` allows ≥20, but 22 is what CI uses |
| pnpm | **10.33.0** | `corepack enable` installs the pinned version automatically |
| Docker Desktop | current | runs Postgres 16 + Redis 7 + MinIO |
| Git | current | |

```bash
node -v          # v22.x
corepack enable  # once per machine — provisions pnpm from package.json
pnpm -v          # 10.33.0
docker info      # Docker daemon must be running
```

For the phones: install **Expo Go** (SDK 57) from the store, or use an Android
emulator / iOS simulator. Phone and PC must be on the **same Wi‑Fi**.

---

## 2. Clone and install

```bash
git clone https://github.com/Nesisoft/sua.git
cd sua
pnpm install
```

## 3. API environment

```bash
cp .env.example api/.env
```

The defaults work out of the box against docker compose (dev secrets, `OTP_SENDER=log`,
`SMS_SENDER=log`, `PUSH_SENDER=log`, Paystack test keys). Nothing else to edit for
a local run — see §9 for the two values that matter when testing on a physical phone.

## 4. Start the databases

```bash
docker compose up -d
```

Brings up:

| Service | Port | Notes |
|---|---|---|
| Postgres 16 | `5432` | creates `sua` **and** `sua_test` (first init only) |
| Redis 7 | `6379` | OTP challenges, refresh allowlist, rate limits |
| MinIO (S3) | `9000` API / `9001` console | bucket `sua-kyc` auto-created; login `minioadmin` / `minioadmin` |

```bash
docker compose ps       # all healthy?
docker compose logs -f  # follow
docker compose down     # stop (keeps data)
docker compose down -v  # stop AND wipe the volumes
```

## 5. Build the shared package

**Required before starting either mobile app.** Metro resolves `@sua/shared`
through `node_modules` → `dist/index.js`, and `dist/` is gitignored, so a fresh
clone has nothing to load and the bundle fails with "Unable to resolve @sua/shared".

```bash
pnpm --filter @sua/shared build
```

(The API and admin don't need this — both map `@sua/shared` to its source, via
`tsconfig-paths` and a Vite alias respectively. Build it anyway; it's ~1s.)

## 6. Migrate the database

```bash
pnpm --filter @sua/api db:migrate    # creates the DB if absent, applies every pending migration
pnpm --filter @sua/api db:reset      # dev only: drop + re-migrate from scratch
```

`docs/sua_engine_init.sql` is applied as migration `0001`; everything after it
lives in `api/db/migrations/NNNN_*.sql`. The runner is checksum-guarded — never
edit an applied migration.

---

## 7. Run it

Each of these is a long-running process; use a separate terminal per line.

### API — http://localhost:3000

```bash
pnpm --filter @sua/api start:dev
```

```bash
curl http://localhost:3000/health        # liveness
curl http://localhost:3000/health/ready  # DB + Redis + storage + migrations
```

### Admin console — http://localhost:5173

```bash
pnpm --filter @sua/admin dev
```

Talks to `http://localhost:3000` by default. Point it elsewhere with
`VITE_API_URL=http://…  pnpm --filter @sua/admin dev` (baked in at build time).

Admin/super-admin accounts are **never** created by public registration — provision one:

```bash
pnpm --filter @sua/api admin:create --phone +233241234567 --name "Ops Lead"
pnpm --filter @sua/api admin:create --phone +233241234567 --super
```

Then sign in with phone OTP. With `OTP_SENDER=log` the code is printed in the
**API terminal** — no SMS is sent. To move an existing staff account to a new
number (keeps the same user id and history):

```bash
pnpm --filter @sua/api admin:phone --list
pnpm --filter @sua/api admin:phone --from +233241234567 --to +233201112222
```

### Public website — http://127.0.0.1:4321

```bash
pnpm --filter @sua/site preview            # build, then serve site/dist
```

Static files, built by a plain Node script — no framework and no dev server with
hot reload; re-run the command after a change. The legal pages come from
`docs/legal/*.md`, so editing a policy and rebuilding is the whole loop.

The help page reads Sua's contact details from the API at view time, so start the
API too and point the build at it:

```bash
SITE_API_URL=http://127.0.0.1:3000 pnpm --filter @sua/site build
```

With nothing set it points at the deployed API, which is fine for checking layout
but will not show your local `SUPPORT_*` values.

A local build also warns that it has no `SITE_URL`. That is expected: link
previews need the site's public `https` address, which a local build does not
have, so the pages are built without a preview image.

### Sua Tutor app — Metro on :8081

```bash
pnpm --filter @sua/teacher start
```

### Sua Parent app — Metro on :8082

```bash
pnpm --filter @sua/parent start
```

Distinct ports on purpose: **both apps run at once, on two phones, against the
one API.** `start` runs `mobile/scripts/start-expo.mjs`, which detects this
machine's current LAN IPv4 (skipping WSL/Hyper‑V/Docker adapters) and sets
`REACT_NATIVE_PACKAGER_HOSTNAME` + `EXPO_PUBLIC_API_URL=http://<ip>:3000` — so
there is no IP to edit when you change network. It prints what it resolved.

Useful variants (note: **no `--`** before the flags — pnpm forwards them as-is):

```bash
pnpm --filter @sua/teacher start -c          # clear the Metro cache (after any dep change)
pnpm --filter @sua/teacher start --go        # force Expo Go (dev-client is now the default)
pnpm --filter @sua/teacher start --tunnel    # phone on a different network
pnpm --filter @sua/teacher web               # browser bundle (no camera/native modules)
SUA_LAN_IP=192.168.1.20 pnpm --filter @sua/parent start
SUA_API_URL=http://10.0.2.2:3000 pnpm --filter @sua/parent start   # Android emulator
SUA_DRY_RUN=1 pnpm --filter @sua/teacher start                     # print config, don't launch
```

`expo-dev-client` is installed, so `expo start` defaults to **dev-client** mode.
Add `--go` to use Expo Go instead.

---

## 8. Checks, tests, build

```bash
pnpm typecheck                          # all packages
pnpm lint
pnpm test                               # unit: api + shared + admin + mobile-core + build scripts
pnpm --filter @sua/api test:e2e         # integration — needs docker compose up (uses sua_test + Redis DB 1)
pnpm build                              # shared → api (nest) → admin (vite)
pnpm format                             # prettier
```

Single-suite e2e while iterating:

```bash
pnpm --filter @sua/api test:e2e booking.e2e-spec
```

---

## 9. Testing on a physical phone

Two things differ from the emulator/browser:

1. **KYC uploads.** The presigned PUT URL points at `STORAGE_ENDPOINT`, and SigV4
   signs the host so it can't be rewritten after the fact. `127.0.0.1` resolves to
   the *phone*, so uploads fail. Set it to this machine's LAN IP in `api/.env` and
   restart the API:

   ```
   STORAGE_ENDPOINT=http://192.168.1.20:9000
   ```

2. **Push notifications** need a dev/prod EAS build plus Firebase — they do not
   work in Expo Go (remote push was removed in SDK 53). Exercise notifications via
   the in-app Inbox instead; the API records every notification either way.

Preview APKs (needs `npx eas-cli login` first):

```bash
pnpm build:preview                       # both apps → mobile/dist/sua-{parent,tutor}-preview-v<ver>-<id>.apk
pnpm build:preview --app parent
```

---

## 10. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Unable to resolve @sua/shared` in Metro | shared not built (`dist/` is gitignored) | `pnpm --filter @sua/shared build` |
| `column … does not exist` / 500s on dev | migrations not applied | `pnpm --filter @sua/api db:migrate` |
| `checksum changed on disk` | a migration file was edited, or CRLF drift | don't edit applied migrations; the runner self-heals pure line-ending changes |
| `/health/ready` 503 | Postgres / Redis / MinIO down | `docker compose ps`, then `docker compose up -d` |
| Phone can't reach Metro | Expo advertised a virtual adapter | the start script fixes this; else `SUA_LAN_IP=<ip>` or `--tunnel` |
| Phone loads the app but every call fails | wrong API host | check the `[sua] API:` line; override with `SUA_API_URL` |
| No OTP arrives | `OTP_SENDER=log` (correct for local) | read the 6-digit code from the API terminal |
| Native crash / stale bundle after a dep change | Metro cache | restart with `-c` |
| Port already in use | old process | change with `--port`, or `SUA_API_PORT` / `PORT` for the API |
| e2e fails to connect | `sua_test` missing (volume pre-dated the initdb script) | `docker compose down -v && docker compose up -d`, then migrate |

## 11. One-shot: zero to running

```bash
corepack enable
git clone https://github.com/Nesisoft/sua.git && cd sua
pnpm install
cp .env.example api/.env
docker compose up -d
pnpm --filter @sua/shared build
pnpm --filter @sua/api db:migrate
pnpm --filter @sua/api admin:create --phone +233241234567 --name "Ops Lead"
```

Then, one terminal each:

```bash
pnpm --filter @sua/api start:dev      # :3000
pnpm --filter @sua/admin dev          # :5173
pnpm --filter @sua/teacher start      # :8081  (Sua Tutor)
pnpm --filter @sua/parent start       # :8082  (Sua Parent)
```
