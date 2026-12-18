# Sua — Go-Live Checklist

The ordered, end-to-end sequence to take Sua from "code complete" to "live with real
users." Each numbered block gates the next. This is the **master checklist**; the
detailed how-to lives in two runbooks:

- **[Deployment Runbook](SUA-DEPLOYMENT.md)** — standing up the backend + admin.
- **[Store Submission Runbook](SUA-STORE-SUBMISSION.md)** — the two mobile apps.

> **Status:** the entire **code side** is complete (API phases 0–8, both apps, admin,
> per-session/per-level model, security hardening, app icons). Everything below is
> **operational** — external accounts, the actual deploy, store review, legal, and the
> pilot. Nothing here needs new engineering (the one item that did, in-app account
> deletion for iOS, has shipped).

---

## 0. Prerequisites — external accounts & legal (start early; several have lead time)

- [ ] **Paystack** live account — business verified, **Transfers enabled** (payouts), live keys.
- [ ] **Paystack settlement set to MANUAL** — payouts draw from the Paystack balance, and auto-settlement
      sweeps it to your bank so every transfer fails. See SUA-DEPLOYMENT §2.
- [ ] **Paystack balance funded** above what tutors could withdraw — check admin → Reconciliation →
      *Money at the gateway*, and confirm the figure matches the Paystack dashboard on day one.
- [ ] **SMS gateway** — **Hubtel** (default: Client ID + Secret + approved Sender ID; confirm your account's req/min limit) *or* **Arkesel** (self-serve). A **USSD short code** is tier-3/optional and expects Hubtel's callback shape.
- [ ] **Firebase** project — FCM service-account JSON (HTTP v1).
- [ ] **APNs key** (.p8) from Apple Developer → Keys, for iPhone push — and set it only **after** the privacy policy names Apple (see `SUA-DEPLOYMENT.md` §2).
- [x] **Object storage** — S3-compatible **private** bucket (e.g. Cloudflare R2) + keys. — ✅ the live `/health/ready` reports storage **up** (checked 2026-11-14). Still do one real upload from a preview build: it is the only way to confirm the upload-link checksum fix against R2 ([phone test](SUA-PHONE-TEST.md) 3.3–3.7).
- [x] **Host + domain + TLS** — public HTTPS (needed for the Paystack webhook + USSD callback). — ✅ API at `https://sua-api-poeu.onrender.com`, website at `https://sua.nesisoft.com` (checked 2026-11-14).
- [ ] **Apple Developer** (organization, **D-U-N-S**) + **Google Play Console** (organization) — *both have multi-day lead time.*
- [ ] **Legal reviewed** — drafts of all five documents live in `docs/legal/` and are already published (API `/legal/:type`, the website's `/legal/`, and in-app): the Terms, the Privacy Policy, the Child Safety & Code of Conduct, the **Identity Verification Notice** and the **Children's Data Notice**. **A Ghanaian lawyer must review them before the pilot** — see the checklist at the foot of each. The two notices were published under version `2026-01-01`, the version existing consents already carry; each checklist says why and what the remedy is if the reviewer disagrees. **Give the reviewer `docs/legal/drafts/privacy-policy.DRAFT.md` too** (decision 2B): one corrected Privacy Policy covering every gap found since 2026-09-10 (IP addresses, the copy kept on the phone, a child's age and school, notification text reaching Google and Hubtel, Apple for iPhone push, the hosting providers by name, what withdrawing consent means). It is not published; its header lists the six steps to publish it, and it should go live **before the pilot opens**, when almost nobody has to accept it again. Also: **Act 843 data-controller registration**; financial/payment-handling compliance reviewed (in particular whether holding escrow requires Bank of Ghana authorisation).
- [x] **[iOS blocker] in-app account-deletion path** — ✅ shipped (Profile → Privacy → Delete my account).

## 1. Deploy the backend  → [Deployment Runbook](SUA-DEPLOYMENT.md)

- [x] Provision Postgres 16 + Redis 7 (TLS) + storage bucket. — ✅ Postgres on Supabase, Redis on Upstash; the live `/health/ready` reports database, Redis and storage **up** (checked 2026-11-15).
- [x] **Database and Redis set by hand, outside the Blueprint.** `DATABASE_URL` = Supabase's **session** pooler (port **5432**, never 6543) with `?sslmode=verify-full&sslrootcert=/repo/api/certs/supabase-root-2021.crt` (the CA ships in the image; fallbacks in the runbook §3); `REDIS_URL` = Upstash `rediss://`. Then on the Render Blueprint page: **Manual Sync**, delete any Render Postgres / Key Value a sync recreated, and check the pre-deploy log carries **no** `WARNING:` line about the database. Rotate both passwords if they were ever pasted anywhere. — ✅ done 2026-11-15: both URLs set by hand, the recreated Render Postgres / Key Value deleted, both passwords rotated, the pre-deploy log clean, and `/health/ready` up on the new credentials.
- [ ] Fill the secret store from [`.env.production.example`](../.env.production.example); generate + **back up** `FIELD_ENCRYPTION_KEY` / `BLIND_INDEX_KEY`. (Filled — the live API boots, which it cannot do with a required variable missing. **Confirm the two keys are backed up somewhere other than Render**: lose them and every encrypted Ghana Card number and verification document is unreadable.)
- [x] **Encrypt documents uploaded before 2026-11-20:** done 2026-11-20: the dry run on production reported **0** documents stored unencrypted, so there was nothing to apply. For the record, the procedure was: once the encryption change is deployed, open the API's Shell and run `node api/dist/teachers/kyc-encrypt.cli.js` (a dry run: it says how many and changes nothing), then the same with `--apply`. Re-run the dry run afterwards: it should report 0, or only records whose file is missing (SUA-DEPLOYMENT "Encrypting documents uploaded before encryption").
- [ ] Flip integrations to prod: `PAYSTACK_SECRET_KEY=sk_live_…`, `OTP_SENDER=sms` + `SMS_SENDER=hubtel` (+ creds), `PUSH_SENDER=fcm` (+ their creds).
- [x] Run migrations once (`db:migrate` applies every pending file); deploy the API container. — ✅ the live API reports migrations 1–20 applied (checked 2026-12-18).
- [x] `SCHEDULER_ENABLED=true` on **exactly one** instance (nothing settles/pays out otherwise). — ✅ `render.yaml` sets it to `"true"` with `numInstances: 1`, and it is not a `sync: false` key, so every Blueprint sync applies it (checked 2026-12-18). If you ever add a second instance, read the SCALE-UP note in `render.yaml` first.
- [x] `GET /health/ready` → 200 (Redis + storage + migrations OK). — ✅ (checked 2026-11-14).
- [x] Create the first admin (`admin:create`). — ✅ the console has been used with a staff sign-in (the holidays were entered through it on 2026-11-20), and `admin:create` is the only way a staff account is made.
- [x] Build + host the admin web (`VITE_API_URL` baked in); log in. — ✅ live at `https://sua-admin-4ty6.onrender.com` (answers 200, checked 2026-12-18), and signed in to for the holidays above.
- [x] **Browser security headers live:** after the merge that added them, click **Manual Sync** on the Render Blueprint page (Auto Sync is off) and **approve** the changes it lists, then open the console and the website and check the response carries `Content-Security-Policy` (browser dev tools → Network → the page → Headers). If the console then fails to load data, its CSP `connect-src` does not match `VITE_API_URL` — SUA-DEPLOYMENT §7. — ✅ **Website:** a check at 11:50 UTC on 2026-11-20 found all six headers on `sua.nesisoft.com` and its onrender.com address, on uncached responses, and the help page loaded its contact numbers from the API in a real browser with no blocked requests. (The first sync, at 05:04, had not applied them; re-syncing and approving did.) ✅ **Console:** the same check on `sua-admin-4ty6.onrender.com` found all six (its own CSP, with Google Fonts and `connect-src` = the API), its bundle calls exactly the API that `connect-src` allows, and its sign-in page loads in a real browser with the fonts and nothing blocked. Signing in and loading data was not checked from outside (it needs a staff OTP); if a page ever shows no data, compare `connect-src` with `VITE_API_URL` first.
- [x] Build + host the **public website** (`site/`, `SITE_API_URL` baked in): landing page, legal documents, help. Check `/legal/privacy.html` renders and names the version `POLICY_VERSION_PRIVACY` is set to. — ✅ live at `https://sua.nesisoft.com`; its privacy page names 2026-09-10, the version the API serves.
- [ ] **Link previews:** set `SITE_URL` to the site's domain once there is one (on Render it otherwise uses the `onrender.com` address). Paste the site's link into a WhatsApp chat **without sending** and confirm the Sua card appears above the message box. (`SITE_URL` ✅ set to `https://sua.nesisoft.com`. Checked 2026-12-18: every preview tag is an absolute `sua.nesisoft.com` address and the image is served as a 59 KB PNG. Only the WhatsApp check remains.)

## 2. Wire integrations & verify

- [ ] Paystack webhook → `POST /payments/paystack/webhook` (raw body preserved).
- [ ] Paystack **callback URL left BLANK** in the dashboard — Sua sends a per-transaction one (`/pay/:paymentId`). A dashboard-wide callback overrides it and loses the payment id, which drops the parent back to "I've paid — re-check".
- [ ] USSD callback → the public API (optional, tier-3). SMS needs no inbound wiring.
- [ ] **Smoke test** (Deployment Runbook §10): OTP SMS arrives → teacher onboard + approve → parent book + pay (test mode) → match → generate → check-in → **settle → ledger reconciles to zero**.
- [x] **Enter the public holidays for the pilot period** (admin → Catalog → Holidays) — Christmas, Boxing Day, New Year and the rest. Nothing is pre-loaded, and lessons are created four weeks ahead, so enter them early. — ✅ entered 2026-11-20. Add any further dates the same way; each one tells the affected families and tutors.
- [x] Seed baseline catalog if needed (levels/subjects/pricing bands/fee rules via the admin Catalog). — ✅ the live catalogue serves 4 levels, 47 subjects, 4 pricing bands and 1 fee rule (checked 2026-11-15). Check the bands and the fee rule hold the rates you mean to launch with.
- [ ] **Rehearse the payout fallback** before real money moves: in admin → Payouts, switch automatic payouts
      off, have a test tutor withdraw, pay it **by hand** from the company MoMo number and record the
      transaction ID, then switch payouts back on. Then move that much from Paystack back to the company
      number and record it on Reconciliation as **Took money out** — *Unexplained* should not move. It is the
      lever for a Paystack incident or a suspicious withdrawal, and the time to learn it is not during one.
      See SUA-DEPLOYMENT §11.
- [ ] **Google Meet lesson rooms (optional, decision 2026-12).** If online lessons should run in rooms Sua sets up:
      set up Google Workspace Business Starter, the Meet API, a service account with domain-wide delegation, and
      the two `GOOGLE_MEET_*` keys on Render, then run `meet:test` and join the test room from a phone with no
      Google account (SUA-DEPLOYMENT §2a). Switch `MEETING_ROOM_PROVIDER=google` (and the site's
      `SITE_ONLINE_LESSON_ROOMS=sua`) **on the day** the revised Privacy Policy, Terms and Children's Data Notice
      are published — not before. Until then tutors add their own Meet, Zoom or Teams links, which still works.
- [ ] **Check the gateway fees Sua booked** against the Paystack dashboard after the first live charge and
      the first live payout (admin → Reconciliation → "Gateway fees booked to date"). Both parsers were
      written without being able to read Paystack's docs from the build environment, so they book nothing
      rather than guess: a total still at zero after real money has moved means a fee field was not read,
      and the treasury drift will be off by every fee since.

## 3. Ship the mobile apps  → [Store Submission Runbook](SUA-STORE-SUBMISSION.md)

- [ ] Pre-submission config (mostly done): drop `eas submit` credentials into `credentials/`. Already ✅: both apps' `EXPO_PUBLIC_API_URL` points at the live API (pinned by `store-config.test.mjs`), both apps' `eas init` (incl. the tutor slug migration), iOS `bundleIdentifier`, usage strings, `version`, and the `eas.json` env/submit scaffolding.
- [x] **Firebase: `com.nesisoftinc.suatutor` registered** in project `sua-gh`, with the regenerated `google-services.json` committed to both apps — ✅ done. (`store-config.test.mjs` keeps app.json and that file in step; a red test there means an Android build would fail with "No matching client found for package name".)
- [ ] **Phone test** on fresh preview builds — follow [`SUA-PHONE-TEST.md`](SUA-PHONE-TEST.md): camera, file pickers, GPS, maps, push and tapping a push, QR check-in, the share sheet, deep links and the native splash, none of which a browser can check. Build from `main` after 2026-12-18 (`pnpm build:preview`): older builds cannot upload documents and lack the tutor app's map module. Run it again on the production builds below.
- [ ] `production` builds (Android `.aab` + iOS `.ipa`) via EAS.
- [ ] **Store-review demo accounts:** in the API's Shell, `node api/dist/identity/review-accounts.cli.js --tutor +233… --parent +233…` with two numbers Nesisoft owns, then set `APP_REVIEW_CODE` (6 random digits) on `sua-api` and check the boot log says `Store-review sign-in is on`. Reviewers abroad cannot receive SMS, so without this expect an "unable to sign in" rejection. Run the command again before each submission — [Deployment Runbook §6](SUA-DEPLOYMENT.md), "Store-review demo accounts".
- [ ] Store listings: paste the text, the **data-safety / privacy-label** answers and the rating answers from [SUA-STORE-LISTINGS.md](SUA-STORE-LISTINGS.md) (written 2026-12-18 from what the code collects), give Play the account-deletion link `https://sua.nesisoft.com/delete-account.html`, make the screenshots, feature graphic and 512px Play icon (§6 there), and add the **reviewer note** from [Store Submission §5](SUA-STORE-SUBMISSION.md) with the demo numbers and code filled in.
- [ ] **Support contact set** — at least one of `SUPPORT_EMAIL` / `SUPPORT_PHONE_E164` /
      `SUPPORT_WHATSAPP_E164` on the API host, and the **support URL** (`/help`) in both
      listings. Both stores block release without a support URL and email, and the
      published Privacy Policy tells users they can reach us. Point the listings at
      `https://sua.nesisoft.com/help.html` and `https://sua.nesisoft.com/legal/privacy.html`.
      (The contacts are ✅ live — the API publishes a phone, WhatsApp and email, checked
      2026-11-14. Only the two listing fields remain.)
- [ ] **Emergency numbers CONFIRMED** — `GET /support` publishes police, DOVVSU and two
      helplines by default, and they are **unverified**. Check each against the publishing
      body and correct or suppress it with `EMERGENCY_*` on the API host (an empty value
      removes that contact, no deploy needed). A wrong number on a child-safety path is
      worse than none.
- [ ] `eas submit` both apps → send for review.
- [ ] **After the first release**, flip the store flags in `packages/shared/src/app-store.ts`: `playListed: true` per app, and `iosAppId` to the numeric id Apple assigned. Until then the website's download buttons say "coming soon" and the app's wrong-app recovery falls back to a search hint — both on purpose, because a Play URL built from the package name 404s before launch.
- [ ] Release: Play staged rollout / App Store phased release.

## 4. Pilot

- [ ] Recruit a small cohort (a handful of teachers + parents).
- [ ] Run a **full billing cycle**: real booking → escrow funding → sessions → settlement → **teacher payout to MoMo**.
- [ ] Watch `GET /admin/metrics` (KPIs, stuck sessions, failed payouts) + `GET /admin/reconciliation` daily.
- [ ] **Record every move in or out of Paystack** — each settlement of Sua's earnings to the bank and each
      top-up — on Reconciliation → *Money moved in and out*, with Paystack's reference. *Unexplained* should
      stay at zero; anything left there is money nobody can account for.
- [ ] Confirm the failed-payout fallback queue and dispute/safeguarding flows work with real data.
- [ ] Gather feedback; iterate before a wider launch.

---

## Rollback / abort

- **Backend:** redeploy the previous image tag; restore a pre-migration DB snapshot if a migration must be undone (the runner is forward-only — snapshot **before** each migrating release).
- **Mobile:** halt the Play staged rollout / pause the App Store phased release.
- **Money safety net:** to stop money leaving, switch automatic payouts off in admin → Payouts — requests are still accepted and queue for review, and nothing is sent until you switch them back on. To stop everything scheduled (settlement, payouts, billing), set `SCHEDULER_ENABLED=false` while you investigate — the ledger stays consistent (idempotent, balanced postings) and no funds move until you re-enable it.
