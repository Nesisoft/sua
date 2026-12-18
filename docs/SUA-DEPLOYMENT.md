# Sua — Production Deployment Runbook

How to stand up Sua in production. Host-agnostic: works on a managed platform
(Render / Railway / Fly.io), a container host, or a VPS with Docker. The API is
already containerized (`api/Dockerfile`) and validates its whole configuration at
boot, so a misconfigured deploy fails fast instead of running half-broken.

> **Render (recommended host):** a ready **[`render.yaml`](../render.yaml)** Blueprint
> provisions the API and the website (+ optional admin static site) — wire it in the
> Render dashboard (Blueprints → New from repo), then set the values marked
> `sync: false` (the **database and Redis URLs**, encryption keys, storage, policy
> versions, integrations). The database (Supabase) and Redis (Upstash) are hosted
> outside Render and are deliberately **not** declared in the Blueprint — see §3. It
> pins one API instance (so the scheduler runs once), runs migrations as a pre-deploy
> step, and health-checks `/health/ready`. Want a different host? Ask and I'll add the
> equivalent (`fly.toml` / Railway / k8s / `docker-compose.prod.yml`).

---

## 1. What has to run

| Component | What it is | Notes |
|---|---|---|
| **API** | NestJS container (`api/Dockerfile`), listens on `:3000` | Also runs the in-process **scheduler** (see §6) |
| **PostgreSQL** | Primary datastore | **Supabase**, session pooler (port 5432), TLS via `sslmode` — §3 |
| **Redis** | OTP challenges, refresh-token allowlist, HTTP rate limits, transient session state | **Upstash**, `rediss://` (TLS) — §3 |
| **Object storage** | S3-compatible **private** bucket for KYC docs | R2 / B2 / S3 |
| **Admin web** | Static Vite build (`admin/`) | Any static host / CDN |
| **Mobile apps** | Expo (Parent + Teacher) via **EAS** | Point at the prod API |

The **low-tech tier (USSD + SMS)** lives inside the API — no separate service.

---

## 2. Before you start — external accounts

- **Paystack** (live): business verified, **Transfers enabled** (teacher payouts), live secret key, webhook + public key configured in their dashboard.
  - ⚠️ **Set settlement to MANUAL.** Teacher payouts are Transfers issued with `source: 'balance'`, so
    they are paid out of the Paystack balance. With automatic settlement Paystack sweeps that balance to
    your bank on a schedule, and every payout then fails for want of funds — with nothing in the ledger
    to say where the money went. Manual settlement keeps the float where payouts can reach it.
  - **Record every move you make yourself.** With manual settlement, Sua's own earnings stay in the
    Paystack balance until you move them out. Each time you settle to the bank — or top the balance up —
    record it on Reconciliation → *Money moved in and out* (`POST /admin/treasury/movements`) with
    Paystack's reference. Unrecorded, every move lands in *Unexplained*, until that figure means nothing
    and a real shortfall cannot be seen. Taking out is capped at Sua's own share: the rest belongs to
    families and tutors.
  - **Keep the balance funded.** `GET /admin/treasury` (admin console → Reconciliation → *Money at the
    gateway*) shows what Paystack holds against what tutors could withdraw today; the `monitor` job pages
    admins (`ops_treasury_short`) when it runs short. A withdrawal that cannot be funded is **held, not
    failed** — no attempts are spent and the tutor is not told their payout failed — and resumes on its
    own once you top up.
  - **The first live charge verifies the fee posting.** Gateway fees are now booked as a real expense
    (`platform_revenue −fee / momo_clearing +fee`, reference `gateway:fee:<paymentId>`), read from the
    webhook payload. If the field is not where expected the API logs `no usable gateway fee on payment …`
    and posts nothing rather than guessing — check that log line after the first live charge.
- **SMS gateway** — pick one (**Hubtel** is the default):
  - **Hubtel**: API **Client ID + Secret** and an approved **Sender ID** (≤11 alphanumeric chars). Sua calls the **SMS for Business** endpoint (`POST https://sms.hubtel.com/v1/messages/send`, Basic auth, PascalCase `{From,To,Content}`) for OTP codes *and* every other SMS — not the GET variant, which would put the client secret in the query string.
    > ⚠️ **Hubtel runs two separate SMS platforms and the accounts are not interchangeable.** The retail/consumer docs describe `smsc.hubtel.com` with a lowercase `{from,to,content}` body; **business** accounts live on `sms.hubtel.com` with a **PascalCase** body. Presenting business API keys to the retail host is rejected as `status 100 — "invalid api key credentials"`, which reads like a bad key but means *wrong platform*. Sua targets the business API; do not switch the host or the casing.
    > The Client ID/Secret are the **Programmable SMS API keys**: dashboard → **Messaging → Manage → Programmable SMS → API Keys** → open a key to reveal its Client ID + Client Secret. The **SMS account must also be funded** and the Sender ID approved before anything sends. See the troubleshooting entry in §11.
  - **Arkesel** (alternative, self-serve signup): API key + registered **Sender ID**.
  - **USSD short code** (tier-3, optional for launch): the `POST /ussd` endpoint expects **Hubtel's** callback shape, so USSD still needs Hubtel (or an adapter) regardless of which SMS gateway you choose.
- **Firebase**: a project + a **service-account JSON** for FCM (HTTP v1). This sends push to **Android**.
- **Apple Push Notification service (APNs)**, for **iPhones**: the API sends to Apple directly. In Apple
  Developer → Certificates, Identifiers & Profiles → **Keys** → "+", tick *Apple Push Notifications service*, and
  download the `.p8` (Apple lets you download it **once**; keep it with the encryption keys). Set
  `APNS_KEY_P8` (the whole file), `APNS_KEY_ID` (shown beside the key) and `APNS_TEAM_ID` (Membership). One key
  serves both apps; the topic is each app's bundle id. **⚠️ Leave them unset until the privacy policy names
  Apple** as a processor: the API warns at boot otherwise. Development-client builds hold sandbox tokens; the API
  retries those against Apple's sandbox host by itself.
- **Object storage**: an S3-compatible **private** bucket (e.g. `sua-kyc`) + access keys.
- **Domain + TLS** for the API (public HTTPS is required for the Paystack webhook and the USSD callback).

---

## 2a. Google Meet lesson rooms (optional — `MEETING_ROOM_PROVIDER=google`)

By default (`MEETING_ROOM_PROVIDER=tutor`) a tutor pastes a link to their own Google Meet, Zoom or Teams room,
and nothing else is accepted. With `google`, **Sua creates a Google Meet room for every online arrangement** when
the match is confirmed, from its own Google Workspace account, and **locks** it when the arrangement ends or the
tutor is suspended (migration 0020, `MeetingRoomService`). Sua owns the room, so Sua can close it — a tutor's own
room it cannot. The link is shown only to the two parties (and the child's one-time join page); never in an SMS,
a notification or the admin console.

**Why Workspace and not a free Gmail account:** a free account ends any call with three or more people (tutor,
child, parent) at **60 minutes**; Business Starter allows 24 hours. Business Starter also has **no recording, no
transcripts and no co-hosts**, so no lesson can be recorded through Meet. And Workspace's domain-wide delegation
lets the API act as one Sua account without a sign-in that expires, or Google's app review (the scope is
"sensitive").

**Set it up once (about an hour):**

1. **Google Workspace Business Starter, one licence**, on `nesisoft.com` (or a subdomain). **Leave mail where it
   is:** verify the domain with the TXT record Google gives you, added in **Vercel** (where `nesisoft.com`'s DNS
   lives), and do **not** change the MX records (mail stays at Hostinger). Create one user that owns the rooms,
   e.g. `lessons@nesisoft.com`. Nobody needs to sign in as it.
2. **Workspace admin console → Apps → Google Workspace → Google Meet** (Meet safety / meeting settings — Google
   moves these menus occasionally, so search the console for the setting name if a path differs):
   - **Access / guests:** allow people outside the organisation, and people without a Google account, to join.
   - **Host management → "Host must join before anyone else": OFF.** Sua's account never joins a lesson; with
     this on, nobody could ever start one.
   - Recording is not part of Business Starter; if the edition ever changes, keep recording **off**.
3. **Google Cloud project** (the existing `sua-gh` is fine): **APIs & Services → enable "Google Meet REST API"**.
   **IAM → Service accounts → create** one (e.g. `sua-meet`) → **Keys → add JSON key** → download it. Note its
   **Client ID** (a long number, on the service account's details page).
4. **Workspace admin console → Security → Access and data control → API controls → Domain-wide delegation → Add
   new:** the Client ID from step 3, scope **`https://www.googleapis.com/auth/meetings.space.created`** — that one
   scope and nothing else (it only reaches rooms this app created).
5. **Render → `sua-api` → Environment:** `GOOGLE_MEET_SERVICE_ACCOUNT_JSON` = the whole JSON key file,
   `GOOGLE_MEET_ORGANIZER` = the user from step 1. Leave `MEETING_ROOM_PROVIDER` unset (= `tutor`) for now.
6. **Prove it works** before switching anything on: in the `sua-api` Shell, from `/repo`,
   `node api/dist/contracts/meeting-rooms/meet-test.cli.js --keep-open` creates one real room and prints its link.
   Open it on a phone **with no Google account signed in**, type a name, and check you get **straight in** with no
   "ask to join". Then lock it: `node api/dist/contracts/meeting-rooms/meet-test.cli.js --lock spaces/<id>` (as
   printed). Google's error message names the step that is wrong (delegation, the organizer, the API not enabled).
7. **Switch on, on the day the revised Privacy Policy (and the Terms and Children's Data Notice drafts) are
   published:** `MEETING_ROOM_PROVIDER=google` on `sua-api`, and `SITE_ONLINE_LESSON_ROOMS=sua` on `sua-site`
   (then redeploy the site, so the FAQ says what the API now does). Not before the policy is published: until it
   names Google Meet the API warns at boot, and Sua would be sending children's video through a processor the
   policy does not name.

**What happens at switch-on:** within 15 minutes the `meeting-rooms` job gives every live online arrangement a Sua
room. Arrangements that already had a tutor's link get a new room, and both sides are told the link changed (once).
Tutors' apps stop showing the link field, and an older Sua Tutor build that tries to set one is told to update
(410). A link sent with a join is ignored rather than refused, so older builds can still open lessons.

**Running it:**
- **Admin console → a booking → "Lesson room":** who provides it and whether it works (`Ready`, `Being set up`,
  `Closed`, …) — never the link. **Replace room** (reason required) creates a new room and closes the old one, for
  a link shared where it should not have been.
- **`ops_meeting_room_failed`** (critical, SMS fallback) pages admins when a room cannot be **created** twice in a
  row (an online arrangement nobody can join), or **at once** when a room that should be closed will not close (an
  ended arrangement or a suspended tutor whose room is still open). The job retries every 15 minutes.
- **Switching back to `tutor`** leaves existing Sua rooms as they are (and the job still closes them as
  arrangements end, while the keys are set). Tutors cannot change a Sua room; an admin reset clears it so the tutor
  can add their own.

---

## 3. Provision infrastructure

1. **Postgres — Supabase.** Use the **session pooler** connection string
   (Project → Connect → Session pooler), which is **port 5432**:
   `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=/repo/api/certs/supabase-root-2021.crt`
   - **Keep port 5432.** Port 6543 is the *transaction* pooler. The scheduler holds a
     session-level advisory lock, which leaks behind a transaction pooler, and then
     every scheduled job (settlement, payouts, billing) is silently skipped.
   - **Verify the server, don't just encrypt.** node-postgres only encrypts when the
     URL asks it to, and the API sets no TLS options of its own. Supabase signs its
     servers with its **own** root CA, which is committed at
     `api/certs/supabase-root-2021.crt` and shipped in the image at
     `/repo/api/certs/supabase-root-2021.crt`. `verify-full` with `sslrootcert=` checks
     both that the certificate chains to it and that it names the host. If the first
     deploy is refused, the pre-deploy log says why:
     | Log line | Means | Do |
     |---|---|---|
     | `Hostname/IP does not match certificate's altnames` | The pooler's certificate is Supabase's, but does not name this host | Use `?uselibpqcompat=true&sslmode=verify-ca&sslrootcert=/repo/api/certs/supabase-root-2021.crt` — the chain is still checked |
     | `self-signed certificate in certificate chain` / `unable to get local issuer certificate` | The server's certificate does not chain to this CA (rotated, or a different project type) | Download the current one from Supabase → Database Settings → SSL Configuration, replace the file (the test pins its fingerprint), and redeploy; meanwhile `sslmode=no-verify` |
     | `ENOENT … supabase-root-2021.crt` | The path is wrong | It is `/repo/api/certs/…` inside the image |

     A failed pre-deploy leaves the running version serving, so trying `verify-full`
     is safe. `sslmode=no-verify` is the last resort: it encrypts against someone
     listening but checks nobody, and the API warns at boot while it is set. Don't use
     a bare `sslmode=require` — pg 8.x treats it as `verify-full` against the public
     CAs, which Supabase's certificate is not under, so it fails to connect.
     The CA expires on 2031-04-26; `supabase-ca.spec` fails CI 90 days before that.
   - The API logs a **warning at boot, and in the pre-deploy log**, if either is wrong.
   - Use a long random database password: the pooler is reachable from the internet.
2. **Redis — Upstash.** The `rediss://` (TLS) URL. Leave **eviction off**: the
   refresh-token allowlist, OTP challenges and rate limits are correctness-bearing.
3. A **private** storage bucket + access keys.
4. On Render, set `DATABASE_URL` and `REDIS_URL` on `sua-api` **by hand** (they are
   `sync: false` in the Blueprint). **Never wire them to a Render database or Key
   Value in `render.yaml`** — see "Render keeps changing `DATABASE_URL`" in §11.

---

## 4. Configure the environment

Copy [`.env.production.example`](../.env.production.example) into your host's
**secret store** (never commit real values) and fill it in. The API parses and
validates everything through `api/src/config/env.schema.ts` at boot; a missing or
malformed required var throws a readable aggregated error and the process exits.

**Required (no default):** `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET`, `CHECKIN_TOKEN_SECRET`, `FIELD_ENCRYPTION_KEY`,
`BLIND_INDEX_KEY`, `STORAGE_ENDPOINT/BUCKET/ACCESS_KEY/SECRET_KEY`,
`POLICY_VERSION_TERMS`, `POLICY_VERSION_PRIVACY`.

**Policy versions.** `POLICY_VERSION_TERMS` / `_PRIVACY` are the versions of the
two published documents, and bumping either forces every user to re-consent
before the app continues. The purpose-specific consents are versioned
**separately** — `POLICY_VERSION_CHILD_DATA`, `POLICY_VERSION_KYC_PROCESSING`
and `POLICY_VERSION_CHILD_SAFETY`, all defaulting to `2026-01-01` — precisely so
that revising the Privacy Policy for an unrelated reason does not mark them
superseded. None of them has a re-consent flow, so bumping one needs a capture
flow shipped alongside it.

**Generate secrets** with `openssl rand -base64 48`. ⚠️ **`FIELD_ENCRYPTION_KEY`
and `BLIND_INDEX_KEY` must be stable and backed up** — rotating or losing them
makes encrypted Ghana Card / KYC data unreadable. Since 2026-11-20 that includes
the **document files themselves**: every Ghana Card image, certificate and GES
licence in storage is encrypted under `FIELD_ENCRYPTION_KEY`, so a restore of the
bucket without the key is a bucket of unreadable files.

**Flip integrations on for prod** (they default to `log`/empty so the app boots
without them): `OTP_SENDER=sms` plus **one** SMS gateway — `SMS_SENDER=hubtel`
(+ `HUBTEL_CLIENT_ID`/`HUBTEL_CLIENT_SECRET`/`HUBTEL_SENDER_ID`) or
`SMS_SENDER=arkesel` (+ `ARKESEL_API_KEY`/`ARKESEL_SENDER_ID`) — then
`PUSH_SENDER=fcm` (+ FCM creds) and `PAYSTACK_SECRET_KEY=sk_live_…`.

> **SMS throughput.** Hubtel's *retail* docs state ~**5 requests/minute** (the
> SMS-for-Business docs state no explicit limit), and that conservative ceiling is
> shared by OTP logins *and* the critical-notification SMS fallback. The API enforces
> its own budget so it never blows past the gateway:
> `SMS_RATE_LIMIT_PER_MINUTE` (default 5) with `SMS_OTP_RESERVE_PER_MINUTE`
> (default 2) held back for interactive logins — a notification burst can never stop
> people signing in. Over-budget notifications stay **queued** and go out on the next
> 60s sweep (they are never marked failed). **Confirm your account's real limit with
> Hubtel and raise `SMS_RATE_LIMIT_PER_MINUTE` to match** — leaving it too low just
> slows notification delivery; setting it too high gets you rejected by the gateway.

---

## 5. Database migrations

The base schema (`docs/sua_engine_init.sql`) is migration `0001`; incremental SQL
migrations live in `api/db/migrations/NNNN_*.sql`. The runner applies **every
pending file in order** — there is no target to choose, so this doc deliberately
does not name a head revision (one would go stale the next time a migration
lands). The runner is checksum-guarded and line-ending-insensitive;
already-applied migrations are immutable.

- The container's `CMD` runs migrations **then** starts the API:
  `node api/dist/database/migrate.cli.js && node api/dist/main.js`.
- For a controlled rollout, run migrations as a **separate release step** instead
  (`node api/dist/database/migrate.cli.js`) and start the API with just
  `node api/dist/main.js`. **Run migrations from exactly one place** — don't let
  every replica migrate concurrently.
- `db:migrate` **auto-creates the database** if absent (no manual `CREATE DATABASE`).
- **`0019` merges duplicate platform ledger accounts** (a second `momo_clearing` or
  `escrow_holding` with no owner) before adding the index that forbids them: every
  entry moves to the oldest row and the balances are added together, so no entry or
  pesewa is lost and the books read the same. None are expected — the app never
  makes one — but to look before deploying:
  `SELECT account_type, currency, COUNT(*) FROM ledger_accounts WHERE owner_id IS NULL GROUP BY 1, 2 HAVING COUNT(*) > 1;`

---

## 6. Deploy the API

Build + run the container from `api/Dockerfile` (multi-stage, `node:22-slim`,
exposes `:3000`).

- **Build from the repo root, not `api/`.** The image is a workspace build, so the
  context is the whole repo (`render.yaml` sets `dockerContext: .`):
  `docker build -f api/Dockerfile -t sua-api .`. The root **`.dockerignore`** is the
  one Docker reads for that context — it keeps `node_modules`, `.git` and any local
  `.env` out of the image, and deliberately does **not** exclude `docs/`, which the
  API needs at runtime (`docs/sua_engine_init.sql` is migration 0001 and
  `docs/legal/*.md` backs the published policy pages).
- **The image installs `--frozen-lockfile`**, so it ships exactly the dependency
  tree CI tested. If the build fails with `ERR_PNPM_OUTDATED_LOCKFILE`, the lockfile
  and the manifests disagree — run `pnpm install` locally and commit the lockfile;
  if you added a workspace package, also add its `package.json` to the manifest
  COPYs in `api/Dockerfile`. CI builds this image on every PR (`docker-image`), so
  a drift is caught before it reaches a release.
- **The runtime image carries only the API.** The build stage's install holds every
  workspace's dependencies (with `node-linker=hoisted`, `--filter` does not narrow it),
  so the runtime stage copies out just the API's production dependency closure
  (`api/scripts/prod-closure.cjs`) plus `api/dist`, `api/db`, `packages/shared/dist`
  and `docs/`. Same files and versions CI tested, at the same paths — about 590 MB in
  all, of which 327 MB is the `node:22-slim` base. There is no `pnpm` and no source in
  the runtime image. If a deploy ever fails with `Cannot find module`, a dependency is
  being loaded that no package's manifest declares: add it to `api/package.json`.

- **Health probes** (use for orchestration):
  - `GET /health` — liveness.
  - `GET /health/ready` — readiness; checks **Redis**, **storage**, and
    **migrations up-to-date** (returns 503 until healthy).
- **Scheduler (critical):** the API runs timed in-process jobs — session
  generation, reminders, **settlement**, **payouts**, notification dispatch,
  progress summaries, monitoring, retention, and contract-lifecycle advance.
  **Nothing settles or pays out if the scheduler isn't running.**
  - Single instance → keep `SCHEDULER_ENABLED=true`.
  - **Multiple replicas → set `SCHEDULER_ENABLED=true` on EXACTLY ONE instance**
    (or a dedicated worker) and `false` on the rest. A Postgres advisory lock
    means a second scheduler is refused rather than double-running, but it would
    still spend a connection per tick being told so. The lock is session-level, so
    the database must be reached through Supabase's **session** pooler (port 5432),
    never the transaction pooler (6543).
- **Webhook body:** the app boots with `rawBody:true` for HMAC verification —
  don't strip the raw request body at a proxy for `POST /payments/paystack/webhook`.

### One-off admin commands (Render)
`api/Dockerfile`'s runtime stage ships `api/dist`, so the compiled CLIs are
inside the running image. On Render, open the **`sua-api` service → Shell** tab
(available on every paid instance type; the Blueprint uses `plan: starter`). The
shell runs *in the live container*, with `WORKDIR /repo` and the service's env
vars — including `DATABASE_URL` — already set, so the commands below hit the
production database with no extra configuration.

Call the compiled entrypoints directly, exactly as `preDeployCommand` does. This
avoids `pnpm`/`ts-node` and needs no `--` separator (that is a pnpm artifact):
```
node api/dist/identity/admin.cli.js       --phone +233241234567 --name "Ops Lead"
node api/dist/identity/admin-phone.cli.js --list
node api/dist/identity/admin-phone.cli.js --from +233241234567 --to +233553140807
node api/dist/database/migrate.cli.js
```
A CLI added since the service last deployed is **not** in the running image —
wait for the deploy of that commit to finish before reaching for it. If Shell is
unavailable, a Render **one-off Job** on the same image runs the identical command.

### First admin
Admins are provisioned out-of-band (public OTP only mints parent/teacher). Run once
against the prod DB, in the shell described above:
```
node api/dist/identity/admin.cli.js --phone +233XXXXXXXXX --name "Ops Lead"
```
Locally, the pnpm form is equivalent: `pnpm --filter @sua/api admin:create -- --phone …`.

### Changing a staff phone number
`admin:create` looks a user up **by phone**, so re-running it with a new number
creates a **second** admin — splitting one operator's review history, confirmed
contracts and safeguarding assignments across two user ids. To move an existing
admin, rename in place (same user id, history intact):
```
node api/dist/identity/admin-phone.cli.js --list
node api/dist/identity/admin-phone.cli.js --from <current +233…> --to <new +233…>
```
Staff only, and it refuses a number another user already holds. `phone_verified_at`
is cleared and re-stamped at the next OTP login. Existing sessions are **not**
revoked — if the number changed because it was compromised, suspend the account
instead.

### Encrypting documents uploaded before encryption
Documents uploaded since 2026-11-20 are encrypted by the API before they reach
storage. Ones uploaded earlier sit in storage as the tutor sent them until this
one-off run encrypts them. It is a **dry run by default** and changes nothing:
```
node api/dist/teachers/kyc-encrypt.cli.js            # how many, nothing changed
node api/dist/teachers/kyc-encrypt.cli.js --apply    # encrypt them
```
Locally: `pnpm --filter @sua/api kyc:encrypt [--apply]`. Each file is read,
encrypted under a new `kyc/` key, its record repointed, and only then the original
deleted — so a run that fails part-way leaves every document still openable, and
running it again picks up where it stopped. It must run with the **same**
`FIELD_ENCRYPTION_KEY` as the API (it does, in the service's own shell). It lists
any record whose file is missing from storage; those need a fresh upload from the
tutor.

### Store-review demo accounts (`review:accounts`)
Apple and Google test from abroad and cannot receive Sua's SMS codes, so each
store gets a demo account that signs in with a fixed code. Set it up before the
first submission:

1. Pick **two numbers Nesisoft owns** that nobody has signed up to Sua with (the
   command refuses a number that belongs to a real account).
2. In the API's Shell, create the demo tutor and demo parent:
   ```
   node api/dist/identity/review-accounts.cli.js --tutor +233XXXXXXXXX --parent +233XXXXXXXXX
   node api/dist/identity/review-accounts.cli.js --list
   ```
   The tutor is approved (without documents), teaches JHS and SHS, is open Monday
   to Saturday 8am–8pm, and sits in central Accra; the parent has one child, Esi
   Demo, in JHS, and enough booking credit for five booking fees, so booking a
   lesson never asks the reviewer for a card. Everyone's surname is "Demo".
3. Set **`APP_REVIEW_CODE`** on `sua-api` to a random code of exactly `OTP_LENGTH`
   (6) digits. A repeated digit or a run like `123456` is ignored with a warning in
   the boot log (`Store-review sign-in is OFF: …`); a good one logs `Store-review
   sign-in is on`.
4. Put the numbers and the code in each store's review notes (the text is in
   `SUA-STORE-SUBMISSION.md` §5).

**What the code can and cannot do.** It is issued instead of an SMS only for an
account this command created and marked (an `audit_log` row,
`entity_type = review_account`), so a real person's number always gets a real SMS.
Expiry, the attempt cap and single use apply as to any code. Emptying
`APP_REVIEW_CODE` switches it off at the next deploy; the demo accounts then get
real SMS like anyone else.

**Walled off.** A demo parent sees and can book only demo tutors; nobody else ever
sees a demo tutor in search, and a real family cannot book one. A reviewer who
files a concern or a welfare report still pages ops like anyone (and a safety
concern suspends the demo tutor): resolve it in the console, then run the command
again.

**Refresh before each submission** by running step 2 again: it tops the booking
credit back up and re-adds the child if a reviewer removed it, and changes nothing
else. A reviewer who deleted an account has erased it; the same command then
creates a fresh one on that number. To close one yourself:
`review-accounts.cli.js --remove +233XXXXXXXXX` (it is erased, and stays hidden
from real users). Locally: `pnpm --filter @sua/api review:accounts …`.

---

## 7. Deploy the admin web

Static build; the API base URL is baked in at **build time**:
```
VITE_API_URL=https://api.yourdomain.com pnpm --filter @sua/admin build
```
Serve `admin/dist/` from any static host / CDN. (Default without the var is
`http://localhost:3000`.)

**Browser security headers.** `render.yaml` gives `sua-admin` (and `sua-site`) a
Content-Security-Policy plus `X-Frame-Options: DENY`, `nosniff`, a referrer policy,
HSTS and a permissions policy. The console keeps its sign-in token in
`localStorage`, so the CSP is what stops an injected script running at all.
Three things to know:

- **Render applies headers on a Blueprint sync.** Auto Sync is off, so after a
  change to them, click **Manual Sync** on the Blueprint page. A service created
  from the Blueprint picks them up when it is created.
- **The CSP's `connect-src` names the API origin.** It must match `VITE_API_URL`,
  or every call from the console is refused. If the API ever moves to a new
  domain, change it in `render.yaml` for both static sites at the same time as
  the apps' `EXPO_PUBLIC_API_URL` — `render-blueprint.spec` fails the build while
  the two disagree.
- **Hosting the console somewhere else** (Cloudflare Pages, say) means setting the
  same headers there; the values are in `render.yaml`.

---

## 7a. Deploy the public website

`site/` is Sua's public face: the landing page, the published legal documents and
the help page. Plain static files — no framework, no bundler, no server.

```
pnpm --filter @sua/shared build            # the site reads shared code
SITE_URL=https://yourdomain.com SITE_API_URL=https://api.yourdomain.com pnpm --filter @sua/site build
```
Serve `site/dist/` from any static host / CDN (Cloudflare Pages, or the
`sua-site` service in `render.yaml`).

**Where it lives: `https://sua.nesisoft.com`**, served by the `sua-site` Render
service. The address is wired in three places:

- **DNS, in Vercel, not Hostinger.** `nesisoft.com` is registered at Hostinger,
  but its nameservers are `ns1.vercel-dns.com` and `ns2.vercel-dns.com`, so Vercel
  answers for every name under it and a record added in Hostinger's DNS editor is
  ignored. The record is a `CNAME` named `sua` pointing at
  `sua-site-kxym.onrender.com` (Vercel → Domains → `nesisoft.com`). Don't also add
  `sua.nesisoft.com` to a Vercel project; that is for sites Vercel hosts.
- **Render.** The domain is attached to `sua-site` (Settings → Custom Domains, and
  `domains:` in `render.yaml`). Render issues and renews its certificate; the
  domain's CAA records already allow Let's Encrypt and Google Trust Services.
- **`SITE_URL=https://sua.nesisoft.com`** on `sua-site`, so each page names the
  domain, not the `onrender.com` address, as its own (see below).

A name under `nesisoft.com` with no record of its own falls to a wildcard that
sends it to Vercel, which answers `404 DEPLOYMENT_NOT_FOUND`. A device still
holding the old answer shows exactly that for a while after a DNS change, so
clear its DNS cache or try another network before debugging the setup.
`www.sua.nesisoft.com` is not set up.

**Link previews need the site's own address.** A link shared on WhatsApp,
Facebook, X, LinkedIn or iMessage shows the Sua card (`site/assets/og-card.png`)
only if the page names it by an **absolute** URL — Meta's WhatsApp spec requires
it — and a static build has no request to read a host from:

- **On Render there is nothing to set.** The build falls back to
  `RENDER_EXTERNAL_URL`, which Render sets for a static site, at build time, to
  its `onrender.com` address.
- **With a domain, set `SITE_URL`** to it (`https://sua.nesisoft.com` today), so
  shared links and canonical URLs name the domain rather than `onrender.com`.
- **On any other host, set `SITE_URL`.** With neither variable the build warns,
  and pages preview with a title and description but no picture.
- A malformed value (not `https://`, or carrying a query) **fails the build**. On
  Render that leaves the last good deploy serving, rather than publishing tags
  that point nowhere.

To check a preview: paste a page's URL into a WhatsApp chat **without sending** —
the card should appear above the message box within about 10 seconds. Facebook's
Sharing Debugger shows exactly what Facebook read, and its "Scrape Again"
refreshes Facebook's cache after a change. The image URL carries a hash of the
picture (`?v=…`), so a new card is a new URL and no platform keeps the old one.
The card is drawn in `site/og-card.mjs` and rendered by
`pnpm --filter @sua/site og-card`. That needs Playwright, which is deliberately
not a repo dependency. A test fails if the committed PNG no longer matches its
source.

**The legal pages are built from `docs/legal/*.md` — the same files the API
serves**, parsed and rendered by the same code in `@sua/shared`. There is
deliberately no copy of the legal text in `site/`, and `site/build.test.mjs`
fails the build if one appears or if a page publishes a version its source does
not declare. A site serving a different version of the privacy policy than the
one users' consent records are stamped with is an Act 843 problem, not a broken
link.

**`SITE_API_URL` is where the help page reads Sua's contact details from, at view
time rather than build time.** That is deliberate: emptying a `SUPPORT_*`
variable on the API removes that contact on the next request, and baking the
numbers into the build would take that valve away — the site would keep
publishing a number an operator had already pulled. `GET /support` sends
`access-control-allow-origin: *` for this reason, so the site does **not** need
to be added to `CORS_ORIGINS`.

Until a domain exists, keep the store listings pointing at the API's own
`/legal/privacy` and `/help`. Once the site is live, move them — see
[SUA-STORE-SUBMISSION.md](SUA-STORE-SUBMISSION.md) §4.

---

### Student join links

A parent can hand a child a one-time link to join a virtual lesson. **The API
serves that page itself** at `GET /join/:code` — there is no separate web front
end, so nothing extra to deploy.

Leave **`STUDENT_JOIN_LINK_BASE` unset**: the link is then built from the origin
the request arrived on (`x-forwarded-proto` / `x-forwarded-host` behind Render's
proxy), so it points at this very service on every environment with no config.
Set it only if you later put a real front end in front of the join page.

> Before this, the variable defaulted to a hardcoded `https://sua.gh/join` — a
> domain that does not resolve — so every link handed to a child was dead.

The page does not redeem the code on load (a chat app's link preview would
otherwise spend a single-use code); joining is an explicit tap that posts to the
public `POST /sessions/student-join`.


### Support / help page

**The API serves the help page itself** at `GET /help`, the same way it serves the
legal documents — there is no website, and this is the only public host Sua
controls. That URL is the **Support URL both app stores require on a listing**.

Four optional variables drive it; the apps read the same values from
`GET /support`:

| Variable | Example |
| --- | --- |
| `SUPPORT_WHATSAPP_E164` | `+233244556677` |
| `SUPPORT_PHONE_E164` | `+233302000000` |
| `SUPPORT_EMAIL` | `help@yourdomain.com` |
| `SUPPORT_HOURS` | `Mon-Fri, 8am-6pm GMT` |

With **none** set, `/help` still serves and the in-app Help screen still works —
both route people into what they can already do themselves and say plainly that
no direct line is published yet. Nothing is ever faked: an unset channel is not
rendered, and no placeholder number is shown. The API logs a warning at boot
while none is configured.

> **Set at least one before store submission.** Apple and Google each require a
> support URL *and* a support email, and the published Privacy Policy tells every
> user they can reach us through the app.

The page is deliberately script-free: helmet's CSP is `script-src 'self'` and an
inline script is dropped silently.

#### Emergency contacts — the opposite rule

The help page and the in-app Help screen also publish the numbers to call
**before** Sua when a child is at risk, and the welfare-report dialog shows the
two most urgent inline. Unlike `SUPPORT_*` these **ship with defaults**, because
they are public national services rather than a Sua line: they answer whether or
not you have hired anyone, and every "contact the police first" notice in the
product needs a number to give.

| Variable | Default |
| --- | --- |
| `EMERGENCY_POLICE_NUMBERS` | `112` |
| `EMERGENCY_DOVVSU_NUMBERS` | `055 100 0900` |
| `EMERGENCY_CHILD_HELPLINE_NUMBERS` | `0800 800 800,0800 900 900` |
| `EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS` | `0800 111 222` |

Each is comma-separated. **Setting one EMPTY removes that contact from every
surface on the next request** — that is the correction valve, and it needs no
deploy. A value that cannot be dialled at all is dropped with a warning; the
numbers are deliberately *not* validated as E.164, since `112` is a short code
and `0800 800 800` is a domestic toll-free line.

They are **not listed in `render.yaml`** on purpose: a `sync: false` key that the
blueprint creates blank would read as "suppress", silently stripping every
emergency number. Add one in the Render dashboard by hand only to correct or
suppress a default.

> **⚠️ The shipped defaults are UNVERIFIED.** They were supplied for the pilot and
> have not been confirmed against the police, DOVVSU or the helplines themselves.
> **Confirm every one before launch** — a wrong number on a child-safety path is
> worse than no number at all. They live in configuration, not in the signed
> Child Safety policy, precisely so a correction is immediate and does not require
> re-issuing that document and asking every tutor to sign it again.


## 8. Wire webhooks & callbacks

- **Paystack** → dashboard webhook URL: `https://api.yourdomain.com/payments/paystack/webhook` (HMAC-SHA512 over the raw body is verified server-side).
- **Paystack callback URL** → **leave it blank in the dashboard.** Sua now passes
  `callback_url` per transaction, pointing at `GET /pay/:paymentId` on the origin
  the request arrived on. That page hands the browser to
  `suaparent://pay/<paymentId>`, and the app re-verifies the charge with the
  parent's own token — so a parent who pays comes straight back instead of having
  to find the app and tap "I've paid — re-check", which is now the fallback.
  A dashboard-wide callback would override the per-transaction one and lose the
  payment id. Set `PAYMENT_RETURN_BASE` only to move that page to another host.
  **The return is not proof of payment**: the signed webhook and the reconcile
  are the only authorities, and the page deliberately reveals nothing.
- **SMS**: nothing to wire — the gateway is called outbound. Just confirm a real OTP arrives (§10).
- **USSD** callback (`POST /ussd`) → point your short-code provider at your public API; set `USSD_SHARED_SECRET` if you use the shared-secret header. The handler expects **Hubtel's** callback shape.

---

## 9. Mobile apps (EAS)

> Full store submission (config gaps, listings, review pitfalls, release) is its own
> runbook: **[SUA-STORE-SUBMISSION.md](SUA-STORE-SUBMISSION.md)**. The essentials:

- Each app links to its own EAS project; **both are linked** (`extra.eas.projectId`
  is committed in each `app.json`). Never delete that id to "re-link" — the build
  script re-runs `eas init` when it is missing, which creates a new project.
- Point the apps at prod: `EXPO_PUBLIC_API_URL=https://api.yourdomain.com`.
- Build the **development** profile first (dev client) — real **FCM push** and the
  native KYC-upload flow don't work in Expo Go:
  `eas build --profile development --platform android`.
- Then `preview` (internal testers) and `production` (store submission).

---

## 10. Smoke test (go-live verification)

1. `GET /health` → 200; `GET /health/ready` → 200 (Redis + storage + migrations OK).
2. Request an OTP for a test phone → real SMS arrives (live SMS gateway).
3. Register a teacher, complete onboarding, admin-approve in the console.
4. Register a parent, add a child, book → pay a booking fee via **Paystack test
   mode** → confirm the webhook flips the booking to `matching`.
5. Admin confirms the match → contract enters `trial`.
6. Trigger the scheduler (`POST /admin/scheduler/generate`) → sessions materialise;
   fund escrow; run a check-in; `settle` → the ledger reconciles to zero
   (`GET /admin/reconciliation`).

---

## 11. Operations

- **Dashboards:** `GET /admin/metrics` (KPIs + live-ops + alert counters),
  `GET /admin/reconciliation` (ledger integrity), `GET /admin/dashboards/live-ops`.
- **Manual queues:** failed payouts (`GET /admin/payouts/failed` → retry),
  withdrawals waiting for a person (`GET /admin/payouts/awaiting`), verification
  queue, booking match, disputes, safeguarding cases.
- **Public holidays:** admin → Catalog → **Holidays**. No lessons are created on
  these days; adding one takes that day's upcoming lessons off every timetable and
  tells each family and tutor, removing it puts them back. Nothing is pre-loaded —
  enter each date yourself, well ahead (lessons are created four weeks out).
- **Scheduler triggers** (also run automatically): `POST /admin/scheduler/{generate,
  reminders,timeouts,settle,auto-payouts,dispatch-notifications,progress,monitor,
  retention,advance-contracts,escrow-billing}`.
- **Backups:** automate Postgres backups. **Keep `FIELD_ENCRYPTION_KEY` /
  `BLIND_INDEX_KEY` backed up separately** — a DB restore is useless without them,
  and so is a storage restore: verification documents are encrypted under the key.
- **Monitoring:** alert on `/health/ready` failing, stuck-session and failed-payout
  counters from `/admin/metrics`. **Before setting `SENTRY_DSN`**, add Sentry to the
  "Who we share data with" table in `docs/legal/privacy-policy.md` and bump
  `POLICY_VERSION_PRIVACY` — error reports carry exception messages and stack traces,
  and the policy does not name Sentry today (the API warns about this at boot).
  Request headers, cookies, query strings and IP addresses are stripped before
  anything is sent (`api/src/observability/sentry.ts`). Keep
  `SENTRY_TRACES_SAMPLE_RATE=0` unless you need traces: anything above 0 also
  traces Render's health check, every 5 seconds.

### Switching payouts off, and paying a tutor by hand

Admin → **Payouts**. Use it for a Paystack incident, a suspicious withdrawal, or a
batch you want to check before it goes out. Nothing needs configuring.

- **Switch off** (a reason of at least 10 characters is required). Nothing is
  *sent* automatically from then on, but tutors can still ask to withdraw: the money
  is set aside and each request waits under **Waiting to be paid**, and the tutor's
  wallet says Sua is checking withdrawals (never why). Transfers already on their way
  are still recorded. Every admin is paged when it is switched off, and again once a
  day after the first 24 hours, so a forgotten switch cannot stop tutors' pay quietly.
- **Pay by hand:** click **Pay by hand** → **Take it over**. Sua first asks Paystack
  whether anything is on its way for that withdrawal, and refuses if it is, or if a
  transfer was attempted in the last ten minutes. Once taken over, nothing automatic
  can send it. Then send the amount shown to the number shown **from the company
  mobile money number**, and enter the transaction ID from the confirmation message.
  It is booked as **Sua's own money** (`teacher_wallet −X / platform_revenue +X`): nothing
  left Paystack, so the tutor's share still sitting there is now Sua's. The tutor is told
  it was sent.
  **Give back** undoes a take-over nobody acted on.
- **Cancel** is the outcome of an investigation that says don't pay: the money goes
  back to the tutor's available balance and they are told it was cancelled. The
  reason is kept in the audit log, never shown to the tutor.
- **Switch back on:** queued withdrawals go out on the next hourly sweep, or at once
  if you run **Auto-payouts** on the Scheduler page.
- **Moving the cash back:** when you move the money from Paystack to the company number
  to cover hand payments, record it on Reconciliation → *Money moved in and out* as
  **Took money out**. That keeps *Unexplained* at zero.
- **Refunds sent by hand** ask the same question every time: **Sent from** the company
  MoMo number or Paystack. The books follow the answer.
- **Hand payments recorded before 14 Nov 2026** were booked as if they left Paystack, so
  Paystack holds that much more than the books expect. Reconciliation names the total
  ("Paid by hand before 14 Nov 2026"). Move that much from Paystack to the company number
  to close it, and **don't** record that move — the books already think it left.

The setting is not a column anywhere: it is the newest `payouts.paused` /
`payouts.resumed` row in `audit_log`, so who switched it, when and why is always on
record, and survives a restart or a Redis loss.

### Account-deletion requests that arrive without the app

Google Play requires a web page where someone can ask for their account to be
deleted **without** the app: `https://sua.nesisoft.com/delete-account.html`. It
asks them to message support with their name, the app and their number, and it
promises we confirm the request with that number and finish **within 30 days**,
telling them by SMS. The 30 days is a commitment Nesisoft confirmed on 2026-12-18:
do not let one run over. When one arrives:

1. **Confirm it is theirs.** Call or text the account's number back (find it in
   Compliance → *Account to erase*). Never delete on a request from another number
   or an email alone.
2. **Open the erasure dialog** (Compliance → Anonymize a user → pick the person →
   **Erase user**). It lists anything still outstanding: lesson arrangements
   running, earnings not yet paid out, a withdrawal on its way, an open dispute.
   The erase button stays off until you tick that you have dealt with them.
3. **Settle what it lists first.** End a running arrangement (Bookings → the
   booking → **Cancel contract**) so the family's unused money is refunded; ask a
   tutor where to send their earnings and pay them before erasing; rule on an open
   dispute. Erasing does none of this, and after it there is nobody to pay.
4. **Erase**, then text them that it is done.

The page says what is deleted and what is kept (`site/build.mjs`,
`deleteAccountPage`); it mirrors `DataRightsService.eraseUser`, so change both
together.

### Reported reviews

Parents' reviews show on a tutor's profile the moment they are written. Anyone
who sees one can report it (the **Report** link under each review), and the first
report on a review texts every admin (`ops_review_reported`). Apple expects
reports to be acted on promptly, so **look at the console's Reviews page every
working day.** For each review there:

- **Keep it up** if it is an honest review of the teaching, however harsh.
- **Take it down** if it breaks Terms §10: abusive, defamatory, or carrying
  someone's personal information. The tutor's rating is worked out again without
  it.
- A review taken down by mistake can be **put back** from the *Taken down* view.

Every decision needs a reason of at least 10 characters. The reason goes in the
audit log and is never sent to anyone: the author is told only that the review
broke the rules for reviews, and the people who reported it are told what was
decided. A report never takes a review down by itself, because the tutor is the
subject of every review and could otherwise remove every critical one.

### Troubleshooting: nobody can log in / no OTP arrives

`POST /auth/otp/request` returns **502** and the log line from `OtpService` reads
`OTP delivery failed for +233****567`. The nested cause names the gateway and its
verbatim response — read that first, it is almost always self-describing:

| Cause in the log | What it means | Fix |
| --- | --- | --- |
| `Hubtel SMS failed (400/401): … "status":100,"statusDescription":"invalid api key credentials"` | **Usually the wrong platform, not a wrong key.** Business API keys were sent to the retail host `smsc.hubtel.com`. | Confirm `HUBTEL_SMS_URL=https://sms.hubtel.com/v1/messages/send`. If it is already correct, re-copy the Programmable SMS keys (§2). |
| `Hubtel SMS rejected (status 2): invalid source address` | Sender ID not approved, or longer than 11 alphanumeric chars. | Get `HUBTEL_SENDER_ID` approved by Hubtel. |
| `Hubtel SMS rejected (status 12): payment required` | Account out of messaging credit. | Top the Hubtel account up. |
| `Hubtel SMS rejected (status 1): invalid destination address` | Recipient MSISDN malformed. | Should not happen — the API validates Ghana E.164 and strips the `+` itself. |
| `Hubtel SMS rejected (status 100): general invalid request` | Malformed/empty body reaching the gateway. | Check nothing rewrites the request; the body must be PascalCase `{From,To,Content}`. |
| `Hubtel SMS credentials are not configured` | `SMS_SENDER=hubtel` with an empty (or whitespace-only) key. | Set the credentials, or fall back to `OTP_SENDER=log` to unblock. |
| `SMS rate limit reached` | This minute's `SMS_RATE_LIMIT_PER_MINUTE` budget is spent — including by *failed* attempts, which still cost a gateway request. | Wait a minute; raise the budget to your account's real limit. |

Notes:

- **Check the host before you suspect the key.** `invalid api key credentials`
  most often means the request went to the wrong Hubtel platform (§2), not that
  the credential is bad.
- **Credentials are trimmed on read**, so a trailing newline from a dashboard
  paste can't corrupt the Basic header.
- **A failed send does not spend the caller's daily OTP allowance**
  (`OTP_MAX_REQUESTS_PER_DAY`); an outage can't lock a number out for 24h. The
  60-second cooldown *is* kept, and the issued code stays valid for its TTL —
  a "failure" can be a timeout on a message that actually went out.
- **Emergency unblock without a working gateway:** set `OTP_SENDER=log` and read
  the code from the API logs. Dev/staging only — it prints login codes in plaintext.
- **Swapping gateway is config-only:** `SMS_SENDER=arkesel` + `ARKESEL_API_KEY`
  (self-serve signup). `OTP_SENDER=sms` follows whichever gateway is selected.
  USSD stays Hubtel-shaped regardless.

### Troubleshooting: Render keeps changing `DATABASE_URL` / `REDIS_URL`

Symptom: you set the Supabase and Upstash URLs on `sua-api`, and after a later push
they are back to a Render Postgres (`postgresql://…@dpg-…-a/sua`) and a Render Key
Value — and the deploy fails with `getaddrinfo ENOTFOUND dpg-…-a`.

Cause: the Blueprint declared those resources. Render's documented sync rules:
- a sync **overwrites** any dashboard value that conflicts with `render.yaml`;
- a sync **recreates** any declared resource that was deleted (empty, and billed);
- a variable marked **`sync: false` is ignored** by every sync after the first.

`render.yaml` no longer declares them, and `api/src/render-blueprint.spec.ts` fails
the build if anyone adds them back. If it happens anyway (an old Blueprint, a fork):
1. Blueprint → Settings → **Auto Sync: No**, so the next push can't re-apply it.
2. Set `DATABASE_URL` and `REDIS_URL` on `sua-api` again and deploy.
3. Remove the definitions from `render.yaml`, merge, then **Manual Sync**.
4. Only then delete the recreated Render database / Key Value in the dashboard.
   Deleting first is undone by the next sync — Render's own rule for removing a
   Blueprint-managed resource is "remove it from the file, sync, then delete it".

---

## 12. Rollback

- **App:** redeploy the previous image tag.
- **Migrations:** the runner is forward-only (no down-migrations). Roll back by
  restoring a pre-migration DB snapshot, then deploying the matching image. Take a
  DB snapshot **before** each release that includes a new migration.

---

## Deferred / not in scope of this runbook

Real production Paystack/SMS-gateway/FCM/storage accounts, the domain + TLS setup,
store submissions, legal/compliance sign-off (Act 843 registration, financial
licensing, safeguarding process), and a security review — see the
**[Go-Live Checklist](SUA-GO-LIVE-CHECKLIST.md)** (the master sequence) and the
**[Store Submission Runbook](SUA-STORE-SUBMISSION.md)**. This runbook makes the
*deploy step itself* turnkey.
