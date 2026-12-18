# Sua — Mobile Store Submission Runbook

How to get **Sua Tutor** and **Sua Parent** (Expo / React Native, built with
**EAS**) onto the **Google Play Store** and **Apple App Store**.

> **Read the [Deployment Runbook](SUA-DEPLOYMENT.md) first.** The apps talk to the
> production API, so the backend must already be live (§9 there covers the EAS build
> profiles). This runbook picks up from a deployed API and takes the two apps through
> config, build, listing, review, and release.

Both apps share one codebase (`mobile/`) and the `@sua/mobile-core` package; each is
a separate store listing with its own identifiers:

| | Sua Tutor | Sua Parent |
|---|---|---|
| Expo slug | `sua-tutor` | `sua-parent` |
| Expo owner | `nesisoft-inc` | `nesisoft-inc` |
| Android package | `com.nesisoftinc.suatutor` | `com.nesisoftinc.suaparent` |
| iOS bundle id | `com.nesisoftinc.suatutor` | `com.nesisoftinc.suaparent` |
| Workspace / dir | `@sua/teacher`, `mobile/apps/teacher` | `@sua/parent`, `mobile/apps/parent` |

> **The tutor app's identifiers now say `suatutor`, renamed from `suateacher` before
> the first submission** — see §1b, because a package rename is never just an
> `app.json` edit. They are permanent once a store listing reserves them, and the
> Android package is visible forever in the app's own Play URL. `users.role = 'teacher'`
> is still the API's role name, and the pnpm workspace stays `@sua/teacher` so every
> filter and CI path keeps working; neither is user-visible. The **Expo slug** was
> migrated separately — see §1a, because it could not simply be edited.
| EAS project | linked (`extra.eas.projectId`) | linked (`extra.eas.projectId`) |

---

## 1. Accounts & access you need first

| Account | Cost | Notes |
|---|---|---|
| **Expo / EAS** | free tier ok | Owner `nesisoft-inc`; `eas login` with an org member. |
| **Apple Developer Program** | **$99 / year** | Enroll as an **organization** (needs a **D-U-N-S number** for the legal entity — can take days to obtain; start early). |
| **Google Play Console** | **$25 one-time** | Enroll as an **organization** account (see the closed-testing note in §7). |
| **Store credentials for `eas submit`** | — | iOS: an **App Store Connect API key** (`.p8`). Android: a **Google Play service-account JSON** with the *Release Manager* role. |

**Published legal URLs — already served by the API.** Both stores hard-require a
reachable privacy-policy URL, and the API publishes both documents without a login:

| Use | URL |
| --- | --- |
| Privacy Policy (store listings) | `https://<your-api-domain>/legal/privacy` |
| Terms of Service | `https://<your-api-domain>/legal/terms` |
| Machine-readable (used in-app) | `GET /policies` · `GET /policies/{terms,privacy}` |

The text lives in [`docs/legal/`](legal/) and the version the API reports is
`POLICY_VERSION_PRIVACY` / `POLICY_VERSION_TERMS` — the same value stamped on each
consent record. The API logs a warning at boot if the document's own front-matter
version and the env var disagree, which is how you catch wording edited without a
version bump.

> ⚠️ **Both documents still need review by a qualified Ghanaian lawyer before the
> pilot.** They were drafted to describe the platform's actual behaviour accurately,
> which is a starting point, not sign-off. Each carries a review checklist at the end.

---

## 1a. Expo slug migration (`sua-teacher` → `sua-tutor`) — ✅ DONE

**Status: complete.** `mobile/apps/teacher/app.json` carries `"slug": "sua-tutor"`
and `extra.eas.projectId` **`4e780ee2-ddb3-41da-9ce3-860e88889db7`** (`@nesisoft-inc/sua-tutor`), and a preview build
has run against it. The rest of this section is kept as the record of why the move was
necessary and what it cost — read it before touching either app's EAS link again.

**An Expo project's slug cannot be renamed.** Verified against eas-cli 23.2.0, not
assumed: the API's update mutation (`AppDataInput`) accepts only `id`, `privacy` and
`internalDistributionBuildPrivacy` — there is no slug or name field. A project's slug
is fixed at creation from `projectName`. Worse, if `app.json`'s slug disagrees with
the linked project, eas-cli's *only* offered fix is to overwrite the **local** value
back to the remote one (`ensureOwnerSlugConsistencyAsync`). So the slug changes only
by pointing the app at a **new** EAS project.

The move was made with (kept for reference — do **not** re-run on a linked app):

```bash
cd mobile/apps/teacher
npx eas-cli login
npx eas-cli init          # creates @nesisoft-inc/sua-tutor and writes the new projectId
git diff app.json         # confirm extra.eas.projectId is back, with a NEW value
```

**Commit the id `eas init` writes.** `mobile/scripts/build-preview.mjs` auto-runs
`eas init` whenever `extra.eas.projectId` is absent, so an uncommitted id means the
next fresh clone silently links a *third* project — with yet another keystore.

`eas init` derives the new project's name from `app.json`'s `slug`, which is why the
slug had to be set first.

### What moving project costs you

| | Impact |
|---|---|
| **Build history** | Stays on the old project `7cf75b32-ff3d-469b-8404-8076c65eb7e6` (`@nesisoft-inc/sua-teacher`). Nothing is lost; it is just not listed under the new one — builds now land on `4e780ee2-ddb3-41da-9ce3-860e88889db7`. |
| **Android signing key** | A new project has no keystore, so the first build generates a **different** one. Nothing is on Play yet, so there is no store impact — but a tester holding an older preview APK must **uninstall it first**, since Android refuses an update signed by a different key. |
| **`versionCode` counter** | `appVersionSource: "remote"` keeps it on EAS *per project*, so it restarts on the new one. Harmless today (nothing submitted); after a Play release a reset would be rejected. |
| **Old project** | Safe to leave. Delete it later from the dashboard once builds are running on `sua-tutor`. |

**To keep the same signing key** (do this before the first build on the new project):

```bash
cd mobile/apps/teacher
npx eas-cli credentials -p android    # on the OLD project: Keystore → Download
# then, after `eas init`, point the new project at the downloaded keystore
# via credentials.json (Keystore → Set up from credentials.json)
```

Only worth doing if a preview APK is already installed on testers' phones — otherwise
letting EAS generate a fresh keystore is simpler and equally safe pre-launch.

> The Android package and iOS bundle id were renamed separately — see §1b.

---

## 1b. Tutor package rename (`suateacher` → `suatutor`)

Done **before the first submission**, which is the only time it is possible: a
package name and a bundle id are permanent once a store listing reserves them, and
the Android package is visible forever in the app's own Play URL
(`…/details?id=com.nesisoftinc.suatutor`).

### ⚠️ It was not just an app.json edit — Firebase had to be updated too ✅ DONE

`google-services.json` registers Android apps **by package name**, and the Google
Services Gradle plugin hard-fails the build with *"No matching client found for
package name"* when they disagree. So the rename needed one console step that cannot
be done from this repository — now done: `com.nesisoftinc.suatutor` is registered in
the `sua-gh` project with its own Android app id, and the regenerated
`google-services.json` is committed to **both** apps (it lists every Android app in
the project, so one file covers both).

**If you ever rename a package again, the two halves must land together.** Here they
did not: the Firebase file landed on `main` first, which left `main` itself
unbuildable for the tutor app — `app.json` still said `suateacher` while the only
clients were `suaparent` and `suatutor`. `mobile/scripts/store-config.test.mjs`
asserts the match, so `pnpm test` names the package it expected and the packages it
found; a red test there means an EAS build would die.

For reference, the console step is: Firebase console → project **`sua-gh`** →
Project settings → **Add app** → Android → the package name → download
`google-services.json` → replace it in `mobile/apps/teacher/` **and**
`mobile/apps/parent/`.

### What the rename costs you

- **A new Android keystore.** EAS keys credentials by package, so the first build
  under the new package generates a fresh one. A tester holding an older preview APK
  must **uninstall first** — Android refuses an update signed by a different key.
- **A new iOS App ID.** Nothing is lost; EAS registers it at the next build.
- **Nothing else.** No Play/App Store listing exists yet, so no URL, review or
  rating is affected — which is exactly why this had to happen now.

---

## 2. Pre-submission config

One-time setup for the two apps before the first **production** build. Items marked
✅ are already committed; the rest still need doing.

**a) Parent app — link its EAS project — ✅ DONE.** Both apps now carry
`extra.eas.projectId`. (If you ever re-scaffold, re-link with
`cd mobile/apps/parent && eas init`.)

**b) iOS bundle identifiers — ✅ DONE.** Both `app.json`s now set `expo.ios`
(no iOS build can be produced without one):
```jsonc
// mobile/apps/teacher/app.json  →  expo.ios
"ios": { "bundleIdentifier": "com.nesisoftinc.suatutor", "supportsTablet": true }
// mobile/apps/parent/app.json   →  expo.ios
"ios": { "bundleIdentifier": "com.nesisoftinc.suaparent",  "supportsTablet": true }
```

**c) iOS permission usage strings — ✅ DONE.** The apps use the **camera** (QR
check-in + KYC capture) and the **photo library / document picker** (KYC upload); iOS
rejects a build that accesses these without an `NS*UsageDescription`. Both now set
`expo.ios.infoPlist`:
```jsonc
"infoPlist": {
  "NSCameraUsageDescription": "Sua uses the camera to scan session check-in QR codes and capture verification documents.",
  "NSPhotoLibraryUsageDescription": "Sua lets you attach verification documents from your photo library."
}
```
(The Teacher app needs both; the Parent app needs at least the camera string for
check-in QR scanning.)

**c2) Location — both apps — ✅ DONE.** The Parent app reads the device's
location so a family can pin where in-person lessons happen (see Privacy Policy §3a)
and set their ~5km search area; the Tutor app reads it to set the ~5km area a tutor
travels to and, optionally, to propose a correction to a family's pin. The
`expo-location` config plugin in each `app.json` supplies the iOS usage string and
the two Android location permissions. **Only foreground** — never background, never "always" — so no
background-location justification is needed for either store.

The **Google Maps SDK for Android** key is committed at
`expo.android.config.googleMaps.apiKey` in **both** apps' `app.json`. An Android Maps
key is designed to ship inside the binary and is scoped by package name plus signing
certificate — the same reasoning that makes `google-services.json` committable. Both
apps draw a map now: the parent pins the lesson location, and the tutor proposes a
correction to it.

> ⚠️ **The map does not render yet, in either app, and the blocker is not the key.**
> The `sua-gh` project has **billing disabled** — its own API answers *"You must
> enable Billing on the Google Cloud Project"* — and Google lists enabling billing
> beside the key itself as required setup for an Android map. So both apps ship with
> **`expo.extra.androidMapsEnabled: false`**, which keeps the map hidden rather than
> letting it mount and paint a grey box.

**Two things to do in the `sua-gh` Google Cloud console**, after which flipping
`androidMapsEnabled` to `true` per app is a one-line change:

1. **Enable billing** on the project.
2. **Restrict the key** to each app that uses it — `com.nesisoftinc.suaparent` *and*
   `com.nesisoftinc.suatutor`, each with its own release signing certificate (they are
   separate EAS projects, so the certificates differ; `eas credentials -p android`
   prints the SHA-1). An unrestricted Maps key is billable by anyone who extracts it
   from the APK, and a key restricted to only one of the two packages renders a grey
   box in the other.

Neither app is **broken** meanwhile — the picker falls back to "use my current
location" plus a written note, which needs no key, no billing and no Google Cloud at
all. Navigation needs no key either: "Get directions" opens a `geo:` URI or a plain
Google Maps URL. **iOS is unaffected throughout** — expo-maps renders Apple Maps
there.

`mobile/scripts/store-config.test.mjs` pins that both apps carry a non-placeholder key
and that the map is never switched on without one; the gate itself is unit-tested in
`mobile-core/src/meeting/android-maps.test.ts`.

**d) Marketing version — ✅ DONE.** Both apps are now `"version": "1.0.0"`. (Build/version *codes* are managed by EAS —
`appVersionSource: "remote"` + `autoIncrement` in `eas.json` — so you only maintain
the human-facing `version`.)

**e) Point the build at prod — ✅ DONE.** The `preview` and `production` profiles in
both `eas.json` files carry `env.EXPO_PUBLIC_API_URL=https://sua-api-poeu.onrender.com`,
the live API host. `mobile/scripts/store-config.test.mjs` fails the build if either
ever reverts to a placeholder — without a real host the app silently falls back to
`http://localhost:3000`, which on a phone reaches nothing. To build against a
different host, override inline:
```bash
EXPO_PUBLIC_API_URL=https://staging.example.com eas build --profile production --platform all
```

**f) `eas submit` credentials — ⚙️ scaffolded, fill in the real values.** The
`submit.production` block in both `eas.json` files now has placeholders:
- **Android** — drop your Play **service-account JSON** at
  `mobile/apps/<app>/credentials/play-service-account.json` (the path is set;
  `track` defaults to `internal`).
- **iOS** — drop your **App Store Connect API key** at
  `mobile/apps/<app>/credentials/asc-api-key.p8` and replace
  `ascApiKeyIssuerId` / `ascApiKeyId` with the real values.

⚠️ The `credentials/` folders and `*.p8` are **git-ignored** — never commit these.
(Alternatively, delete the `submit.production` block and run `eas submit`
interactively the first time to let EAS store the credentials.)

> ✅ **In-app account deletion — SHIPPED.** Apple **Guideline 5.1.1(v)** and Google
> Play's **Data deletion** rule both require users to be able to delete their account
> from within the app. Both apps now expose **Profile → Privacy (Act 843) → Delete my
> account**, backed by `GET /me/account/deletion-check` (pre-flight) and
> `POST /me/account/delete` (anonymizes PII, preserves the ledger, deactivates and
> signs out). Deletion is refused — with a clear reason — while the user still has a
> live contract, unwithdrawn earnings, an in-flight payout, or an open dispute.
> **For the store forms:** Google *also* requires a **web link** where someone can
> ask for deletion without the app — in-app deletion alone does not satisfy it. That
> page is `https://sua.nesisoft.com/delete-account.html`; put it in Play's Data
> safety form. Requests that arrive through it are handled by hand
> ([SUA-DEPLOYMENT.md](SUA-DEPLOYMENT.md) §11, "Account-deletion requests that arrive
> without the app"). Note in the reviewer
> instructions that the demo account must be free of those obligations for the
> reviewer to exercise the flow end-to-end.

---


## 2b. Preview builds (share an installable app before submitting)

The `preview` profile is `distribution: internal` — a sideloadable build for the
team and pilot testers, not a store upload. Android is pinned to
**`buildType: apk`** in both `eas.json`s: an `.aab` cannot be installed by hand,
and the flag makes that explicit rather than relying on the platform default.

```bash
npx eas-cli login                # or: export EXPO_TOKEN=<expo.dev access token>
pnpm build:preview               # both apps, Android, preview profile
```

`mobile/scripts/build-preview.mjs` builds each app and then **downloads each
artifact under a name that says which app it is**:

```
mobile/dist/sua-parent-preview-v1.0.0-a1b2c3d4.apk
mobile/dist/sua-tutor-preview-v1.0.0-ff001122.apk
```

The script exists because EAS gives you no way to name a *cloud* build's file:
`eas build --output` applies only to `--local` builds, and `eas build:download`
picks the name itself. So it reads the artifact URL from `eas build:list --json`
and downloads it with `curl` under a name built from the app, profile, version
and short build id.

Options: `--app parent|tutor|all` (`tutor` is accepted for the `teacher`
workspace) · `--profile <name>` · `--platform android|ios` · `--out <dir>` ·
`--skip-build` to just re-download the latest finished build. Per-app equivalents:
`pnpm --filter @sua/parent build:preview`, `pnpm --filter @sua/teacher build:preview`.

> The tutor app's Expo slug is `sua-tutor`, matching the app and the file name. If
> `eas` reports a missing project, the migration in §1a has not been finished on this
> machine's account yet.

> **iOS preview** needs an ad-hoc provisioning profile and each tester's device
> registered (`eas device:create`). Android is the default here because that is
> what the pilot ships on — iOS push and its bundle id are still open (§1).

---

## 3. Build the release binaries

```bash
eas login                                   # as an org member
# From each app dir (mobile/apps/teacher, then mobile/apps/parent):
eas build --profile production --platform android   # → .aab
eas build --profile production --platform ios       # → .ipa (EAS manages certs/provisioning)
```
- **Android** produces an **`.aab`** (App Bundle — required for Play).
- **iOS** the first time will prompt to create the App Store distribution
  certificate + provisioning profile — let EAS manage them.
- Build the **`development`** profile once earlier and test on a device (real FCM
  push + native KYC upload don't work in Expo Go — see the deployment runbook §9).

---

## 4. Store listing content (prepare once per app, per store)

> **The text, the Data safety answers, the App Privacy answers and the rating
> answers are written out in [SUA-STORE-LISTINGS.md](SUA-STORE-LISTINGS.md)**,
> worked out from what the code collects. The notes below are the background.

Gather these before you submit — both stores block release until the listing is
complete.

**Text (per app):**
- App name (`Sua Tutor` / `Sua Parent`), subtitle/short description, full description.
- **Category:** Education.
- Keywords (iOS), tags (Android).
- **Support URL** — `https://sua.nesisoft.com/help.html`, the public website (see
  [SUA-DEPLOYMENT.md](SUA-DEPLOYMENT.md) §7a). The API's own
  `https://<your-api-host>/help` is the fallback. Either works with nothing
  configured, but see below.
- **Support email** — set `SUPPORT_EMAIL` on the host. **Both stores block a listing
  without one**, and the /help page cannot offer a direct channel until at least one of
  `SUPPORT_EMAIL` / `SUPPORT_PHONE_E164` / `SUPPORT_WHATSAPP_E164` is set. It never
  shows a placeholder, so an unconfigured deployment simply publishes no way to reach
  a human.
- Marketing URL (optional) — the website's landing page, `https://sua.nesisoft.com/`.
- **Privacy Policy URL** (required, both stores) —
  `https://sua.nesisoft.com/legal/privacy.html`, with the API's
  `https://<your-api-host>/legal/privacy` as the fallback. **Both render the same
  `docs/legal/privacy-policy.md` at the same version**; a drift test fails the build
  if they ever diverge.

**Graphics (per app):**
- **App icon** — already shipped (green + serif "s", gold=Teacher / coral=Parent).
- **Screenshots** — phone (required) + tablet/iPad (if `supportsTablet`). Capture the
  key flows: Teacher = onboarding/verification, sessions/check-in, wallet; Parent =
  find-a-tutor, booking, sessions, progress.
- **Android feature graphic** (1024×500).

**Ratings & data disclosure (per app):**
- **Content rating** — complete the **IARC** questionnaire (Play) / **age rating**
  (App Store). Sua is a general-audience service used by adults (parents/teachers);
  it is **not** a child-directed app (children/wards have **no accounts** — a parent
  manages them). Do **not** enroll in Play's *Designed for Families* / iOS *Kids*
  category.
- **Android Data safety form** and **iOS App Privacy ("nutrition label")** — the
  full per-app answers are in [SUA-STORE-LISTINGS.md](SUA-STORE-LISTINGS.md) §3–§4,
  including location for **both** apps and the account-deletion web link (§2).

---

## 5. Review risk areas specific to Sua

This app touches three things reviewers scrutinize. Address each proactively.

1. **Payments = a real-world service, not digital content.** Tutoring is a
   *real-world, person-to-person service*, so external payment (Paystack) is
   **permitted** and Apple IAP / Google Play Billing are **not** required
   (Apple **3.1.3(e)/3.1.5**; Google Play real-world-services exemption). In the
   reviewer notes, state plainly that all payments are for in-person/online tutoring
   services rendered outside the app. Do **not** add IAP.
2. **Minors are involved but do not hold accounts.** The audience is adults; wards
   are parent-managed profiles with no login. Set the target audience to adults, keep
   out of the families programs, and make sure the privacy policy covers the
   child-data (Act 843) handling.
3. **Sensitive data + camera.** KYC (Ghana Card) collection and camera use for
   check-in must be justified in the data disclosures and covered by the iOS usage
   strings (§2c). The privacy policy must describe encryption and retention.
4. **User-generated content (Apple 1.2).** Parents' reviews appear on a tutor's
   profile. Every review carries a **Report** link (in Sua Tutor on the tutor's own
   reviews, in Sua Parent on a tutor's profile); a report pages Sua's staff, who keep
   the review up or take it down from the admin console's **Reviews** page, and the
   people involved are told. Phone numbers and email addresses are masked out of
   review text. Chat is one-to-one between a family and their booked tutor, and
   either side can report a concern from the lesson screen.

> **Give reviewers a working account.** Login is **phone-OTP** and the codes go by
> SMS to Ghanaian numbers, which a store reviewer abroad cannot receive. Sua has a
> built-in path for this: the `review:accounts` command creates a demo tutor and a
> demo parent that sign in with the fixed code in `APP_REVIEW_CODE`, walled off from
> every real user (setup: `SUA-DEPLOYMENT.md` §6, "Store-review demo accounts").
> Refresh them before each submission. Paste into App Store Connect → **App Review
> Information** (sign-in required, notes) and Play Console → **App access**:
>
> ```
> Sua is a tutoring marketplace in Ghana. Sign-in is by phone number and a
> one-time code. Codes are sent by SMS to Ghanaian numbers only, so these demo
> accounts accept a fixed code instead.
>
> Sua Parent: phone number <9 digits after +233>, code <APP_REVIEW_CODE>
> Sua Tutor:  phone number <9 digits after +233>, code <APP_REVIEW_CODE>
> (the app shows +233; type only the 9 digits after it)
>
> The demo accounts only see each other, and all names are made up.
> Payments are for tutoring delivered in person or online, outside the app,
> through Paystack, so in-app purchase does not apply. The demo parent's
> booking fee is paid from a booking credit, so booking a lesson does not
> ask for a card.
> Check-in and joining a lesson open 15 minutes before it starts.
> Reviews can be reported with the Report link under each one; Sua's staff
> look at every report and take down reviews that break the rules.
> Account deletion: Profile -> Privacy -> Delete my account. If you made a
> booking, cancel it first (Wallet -> the booking -> Cancel booking).
> ```

---

## 5a. After the first submission — flip the store flags

`packages/shared/src/app-store.ts` decides whether anything in the product offers
a store link. Until a listing exists, **every link must stay off**:

| Field | Set it when |
| --- | --- |
| `playListed: true` | the Play listing is live for that app |
| `iosAppId: '<numeric id>'` | Apple has assigned one — it appears in App Store Connect and in the listing URL |

A Play URL is derivable from the package name from day one, so leaving
`playListed` false is what stops the website's download button — and the app's own
"you opened the wrong Sua app" recovery — sending people to a 404. Both fall back
to telling someone what to search for while the flag is false.

`packages/shared/src/app-store.test.ts` pins this, so flipping one without the
other is a build failure rather than a dead link.

---

## 6. Submit

```bash
# From each app dir, after a successful production build:
eas submit --profile production --platform android
eas submit --profile production --platform ios
```
- `eas submit` uploads the latest build to **Play Console** (Internal/Production
  track) and **App Store Connect** respectively (using the credentials from §2f).
- Then, in each console, attach the build to the listing, fill the metadata from §4,
  and send for review.

---

## 7. Release strategy

- **Google Play:** start on a **closed / internal testing** track, then a **staged
  rollout** to production (e.g. 10% → 50% → 100%). Roll back by halting the rollout.
  > **New-account testing rule:** Play requires *personal* developer accounts created
  > after Nov 2023 to run **closed testing with ≥20 testers for 14 days** before
  > production access. **Organization** accounts are exempt — but confirm `nesisoft-inc`
  > is enrolled as an organization, or budget two weeks for this gate.
- **App Store:** submit for review, then use **phased release** (Apple's automatic
  7-day ramp) once approved. Keep the build in "Pending Developer Release" if you want
  to coordinate the go-live moment.
- **Version bumps:** thanks to `appVersionSource: remote` + `autoIncrement`, each
  `eas build --profile production` gets a fresh build number automatically; bump the
  human-facing `version` in `app.json` for each marketed release.

---

## 8. Escalation / common rejections

| Symptom | Likely cause | Fix |
|---|---|---|
| iOS rejected "can't sign in" | reviewer couldn't complete phone-OTP | Add demo phone + OTP instructions (§5). |
| iOS rejected 5.1.1(v) | reviewer didn't find account deletion | Point them to Profile → Privacy → Delete my account (§2); ensure the demo account has no live contract/earnings. |
| iOS rejected 3.1.1 | reviewer thinks payments need IAP | Reviewer note: real-world tutoring service (§5.1). |
| iOS build fails on missing usage string | camera/photo permission | Add `NS*UsageDescription` (§2c). |
| Play "Data safety incomplete" | form not filled / deletion web link missing | Complete Data safety and give `https://sua.nesisoft.com/delete-account.html` (§2, [listings](SUA-STORE-LISTINGS.md) §3). |
| Play production locked | closed-testing requirement | Confirm org account or run the 14-day test (§7). |

---

## Prerequisites checklist (quick copy)

- [ ] Prod API live and reachable over HTTPS; apps point at `EXPO_PUBLIC_API_URL`.
- [ ] Apple Developer (org, D-U-N-S) + Google Play Console (org) accounts active.
- [ ] Privacy Policy + Terms published at stable URLs.
- [x] Both apps linked to their EAS project (`eas init`), iOS `bundleIdentifier` + usage strings — ✅ done.
- [x] `EXPO_PUBLIC_API_URL` set to the real API host in both `eas.json`s, real `version`, both apps' `eas init`, Maps key in **both** apps — ✅ done (pinned by `mobile/scripts/store-config.test.mjs`). ⚠️ The map stays gated off until **billing** is enabled on `sua-gh` and the key is restricted to both packages — see §3.
- [x] **In-app account-deletion path shipped** (§2).
- [ ] Listing text, data disclosures and rating answers — written in [SUA-STORE-LISTINGS.md](SUA-STORE-LISTINGS.md); paste them in. Screenshots, the Play feature graphic and the 512px Play icon still to make (§6 there).
- [ ] Demo accounts created and refreshed (`review:accounts`), `APP_REVIEW_CODE` set, and the §5 reviewer note pasted into both stores with the real numbers.
- [ ] Drop the real `eas submit` credentials into `credentials/` (ASC API key `.p8` / Play service-account JSON — block scaffolded).
