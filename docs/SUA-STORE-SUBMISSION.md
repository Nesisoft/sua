# Sua — Mobile Store Submission Runbook

How to get **Sua Teacher** and **Sua Parent** (Expo / React Native, built with
**EAS**) onto the **Google Play Store** and **Apple App Store**.

> **Read the [Deployment Runbook](SUA-DEPLOYMENT.md) first.** The apps talk to the
> production API, so the backend must already be live (§9 there covers the EAS build
> profiles). This runbook picks up from a deployed API and takes the two apps through
> config, build, listing, review, and release.

Both apps share one codebase (`mobile/`) and the `@sua/mobile-core` package; each is
a separate store listing with its own identifiers:

| | Sua Teacher | Sua Parent |
|---|---|---|
| Expo slug | `sua-teacher` | `sua-parent` |
| Expo owner | `nesisoft-inc` | `nesisoft-inc` |
| Android package | `com.nesisoftinc.suateacher` | `com.nesisoftinc.suaparent` |
| iOS bundle id | **not set — add before iOS build** (see §2) | **not set — add before iOS build** (see §2) |
| EAS project | linked (`extra.eas.projectId`) | **needs `eas init`** (see §2) |

---

## 1. Accounts & access you need first

| Account | Cost | Notes |
|---|---|---|
| **Expo / EAS** | free tier ok | Owner `nesisoft-inc`; `eas login` with an org member. |
| **Apple Developer Program** | **$99 / year** | Enroll as an **organization** (needs a **D-U-N-S number** for the legal entity — can take days to obtain; start early). |
| **Google Play Console** | **$25 one-time** | Enroll as an **organization** account (see the closed-testing note in §7). |
| **Store credentials for `eas submit`** | — | iOS: an **App Store Connect API key** (`.p8`). Android: a **Google Play service-account JSON** with the *Release Manager* role. |

You also need the **published legal URLs** — a public **Privacy Policy** and **Terms
of Service** (the same versions set in `POLICY_VERSION_PRIVACY` / `POLICY_VERSION_TERMS`).
Both stores hard-require a reachable privacy-policy URL.

---

## 2. Pre-submission config to add

These are one-time edits to the two `app.json` files (and one `eas init`) that the
current config is missing. Do them before the first **production** build.

**a) Parent app — link its EAS project** (Teacher is already linked):
```bash
cd mobile/apps/parent && eas init
```
This writes `extra.eas.projectId` into `mobile/apps/parent/app.json`.

**b) iOS bundle identifiers** — add to **each** app's `app.json` under `expo.ios`
(no iOS build can be produced without one):
```jsonc
// mobile/apps/teacher/app.json  →  expo.ios
"ios": { "bundleIdentifier": "com.nesisoftinc.suateacher", "supportsTablet": true }
// mobile/apps/parent/app.json   →  expo.ios
"ios": { "bundleIdentifier": "com.nesisoftinc.suaparent",  "supportsTablet": true }
```

**c) iOS permission usage strings** — the apps use the **camera** (QR check-in +
KYC capture) and the **photo library / document picker** (KYC upload). iOS rejects a
build that accesses these without an `NS*UsageDescription`. Add to `expo.ios.infoPlist`:
```jsonc
"infoPlist": {
  "NSCameraUsageDescription": "Sua uses the camera to scan session check-in QR codes and capture verification documents.",
  "NSPhotoLibraryUsageDescription": "Sua lets you attach verification documents from your photo library."
}
```
(The Teacher app needs both; the Parent app needs at least the camera string for
check-in QR scanning.)

**d) Marketing version** — both apps show `"version": "0.0.0"`. Set a real public
version, e.g. `"1.0.0"`. (Build/version *codes* are managed by EAS —
`appVersionSource: "remote"` + `autoIncrement` in `eas.json` — so you only maintain
the human-facing `version`.)

**e) Point the build at prod** — the app reads `EXPO_PUBLIC_API_URL`. Set it for the
production build, either as an `env` block on the `production` profile in `eas.json`
or inline at build time:
```bash
EXPO_PUBLIC_API_URL=https://api.yourdomain.com eas build --profile production --platform all
```

**f) Wire `eas submit` credentials** — the `submit.production` block in both
`eas.json` files is empty. Either fill it in (ASC API key path / Google
service-account JSON path) or run `eas submit` interactively the first time and let
EAS store the credentials.

> ⚠️ **Blocker to resolve before iOS submission — in-app account deletion.**
> Apple **Guideline 5.1.1(v)** requires any app with account creation to let users
> **initiate account deletion from within the app**; Google Play has an equivalent
> **Data deletion** requirement (in-app path *or* a declared web URL). Sua currently
> exposes erasure **admin-side only** (`POST /admin/compliance/users/:id/erase`) plus
> self-serve consent withdrawal (`POST /me/consents/:type/withdraw`) and data export
> (`GET /me/data-export`) — there is **no self-serve delete-account flow**. Before
> iOS submission, add **one** of:
> 1. an in-app "Delete my account" action calling a new self-serve erasure endpoint
>    (reuses the Phase-8 anonymize-and-preserve-ledger logic), **or**
> 2. a public **account-deletion request web page**, linked in-app and declared in
>    Play's Data-safety "Data deletion" field.
> Option 1 is the cleaner long-term fix; option 2 unblocks submission fastest.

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

Gather these before you submit — both stores block release until the listing is
complete.

**Text (per app):**
- App name (`Sua Teacher` / `Sua Parent`), subtitle/short description, full description.
- **Category:** Education.
- Keywords (iOS), tags (Android).
- Support URL + support email; marketing URL (optional).
- **Privacy Policy URL** (required, both stores).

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
- **Android Data safety form** — declare what's collected and that it's encrypted in
  transit and (for KYC/Ghana Card) at rest; link the deletion path (§2 blocker).
- **iOS App Privacy ("nutrition label")** — declare data types (contact/phone,
  identifiers, financial info for payouts, sensitive KYC), each mapped to a purpose.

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

> **Give reviewers a working account.** Login is **phone-OTP**, which a store reviewer
> can't easily complete. Provide, in the "App review information" / "Test
> instructions" field: a **demo phone number + how to obtain its OTP** (a seeded test
> account, or a documented reviewer path), and a short note that the app is a Ghana
> tutoring marketplace using phone-OTP auth. Without this, expect a rejection for
> "unable to sign in."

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
| iOS rejected 5.1.1(v) | no in-app account deletion | Resolve the §2 blocker. |
| iOS rejected 3.1.1 | reviewer thinks payments need IAP | Reviewer note: real-world tutoring service (§5.1). |
| iOS build fails on missing usage string | camera/photo permission | Add `NS*UsageDescription` (§2c). |
| Play "Data safety incomplete" | form not filled / deletion path missing | Complete Data safety + declare deletion (§4, §2). |
| Play production locked | closed-testing requirement | Confirm org account or run the 14-day test (§7). |

---

## Prerequisites checklist (quick copy)

- [ ] Prod API live and reachable over HTTPS; apps point at `EXPO_PUBLIC_API_URL`.
- [ ] Apple Developer (org, D-U-N-S) + Google Play Console (org) accounts active.
- [ ] Privacy Policy + Terms published at stable URLs.
- [ ] Parent app `eas init` done; iOS `bundleIdentifier` + usage strings added to both.
- [ ] Real `version` set; `EXPO_PUBLIC_API_URL` wired for the production profile.
- [ ] **In-app / web account-deletion path shipped** (§2 blocker).
- [ ] Listing text, screenshots, feature graphic, content rating, data disclosures ready.
- [ ] Demo account + OTP instructions written for reviewers.
- [ ] `eas submit` credentials configured (ASC API key / Play service-account JSON).
