# Sua — Backend API Reference

> Complete reference for every REST endpoint exposed by the Sua API (NestJS + PostgreSQL 16 + Redis 7), grouped by audience. Generated from the controllers/DTOs — **237 endpoints across 61 controllers**. `api-reference.spec` fails the build if this file and the controllers disagree, in either direction. Money is always integer minor units (pesewas); dates are ISO-8601 strings.

_Sua is a verified home-tutoring marketplace for Ghana (Nesisoft). The low-tech tier (USSD/SMS via Hubtel) lives inside this API — it is not a separate service._

## Conventions

- **Base URL** — the API has **no global route prefix**; paths below are relative to the host (dev: `http://localhost:3000`). Configure clients with `EXPO_PUBLIC_API_URL` (mobile) / `VITE_API_URL` (admin).
- **Content type** — `application/json` for all request/response bodies unless noted (file bytes go to object storage separately; see `POST /storage/uploads`).
- **Money** — every monetary value is an **integer in minor units (pesewas)** with an ISO currency code (default `GHS`). Never floats. Every money movement is one balanced double-entry ledger transaction.
- **Dates** — ISO-8601 strings (e.g. `2026-07-09T10:30:00.000Z`); plain dates as `YYYY-MM-DD`.
- **IDs** — UUIDs unless stated (curriculum level ids are small integers).

## Authentication & roles

Auth is **phone-first OTP → JWT** (no email/password primary path).

1. `POST /auth/otp/request` with a Ghana phone → an OTP is delivered (SMS via Hubtel in prod; log-only in dev).
2. `POST /auth/otp/verify` with the code → **registers** a new `parent`/`teacher` (role + Act-843 consent required) **or logs in** an existing user, returning an **access token** + **refresh token**. Clients send `app` (`parent` | `teacher` | `admin`) so an account can only sign in to its own front end.
3. Send the access token on protected calls: `Authorization: Bearer <accessToken>`.
4. `POST /auth/refresh` rotates the refresh token (single-use, with reuse detection); `POST /auth/logout` revokes it.

**Roles:** `parent`, `teacher`, `admin`, `super_admin`, `system`. Public OTP registration mints `parent`/`teacher` only; admins are provisioned out-of-band (`pnpm --filter @sua/api admin:create`). Role guards are enforced per route (the **Auth** line on each endpoint states who may call it). A user whose account is `suspended` (safeguarding) is rejected with `401` at the JWT layer on every protected call.

## Errors

Standard NestJS error envelope:

```jsonc
{ "statusCode": 400, "message": "Amount must be positive", "error": "Bad Request" }
// validation failures return message as a string[] of individual violations
```

| Status | Meaning |
|---|---|
| `400` | Validation / bad state (e.g. wrong session status, invalid amount) |
| `401` | Missing/invalid token, or a suspended account |
| `403` | Authenticated but wrong role, not a party to the resource, or signing in to the wrong app |
| `404` | Not found or not owned by the caller |
| `409` | Conflict (e.g. Ghana Card already registered, ward still referenced) |
| `429` | Rate limited (global throttler; stricter per-route limits on public endpoints) |

## Rate limiting & webhooks

- A global throttler applies to all routes; `POST /ussd` (20/min) and `POST /sessions/student-join` (10/min) have stricter per-route limits.
- `POST /payments/paystack/webhook` is public but verified by an **HMAC-SHA512 signature** (`x-paystack-signature`) over the raw body, and settles **idempotently** on the provider reference.
- **Pagination:** list endpoints return full result sets at pilot scale (no pagination) unless a note says otherwise.

## Contents

- [Public — no authentication](#public-no-authentication) — 27 endpoints
- [Shared — any authenticated user (cross-role)](#shared-any-authenticated-user-cross-role) — 46 endpoints
- [Teacher](#teacher) — 31 endpoints
- [Parent](#parent) — 23 endpoints
- [Ward device (account-free)](#ward-device-account-free) — 3 endpoints
- [Admin & operations](#admin-operations) — 107 endpoints

---

## Public — no authentication

Reachable without a token. Auth bootstrapping, reference/catalog reads, public teacher discovery, the Paystack webhook, the USSD callback, and health probes.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/otp/request` | Requests an OTP challenge for a Ghana phone number (AuthService.requestOtp → OtpService.requestOtp, which generates and delivers a one-time code via the OtpSender and stores the challenge in Redis). |
| `POST` | `/auth/otp/verify` | Verifies the OTP code and either registers a new parent/teacher account or logs in an existing user, then issues a JWT access+refresh token pair. Rejects an account signing in to a different app than its role allows (403) (AuthService.verifyOtp → OtpService.verifyOtp, UsersService.registerOrVerify, ConsentService.recordMany, TokenService.issuePair). |
| `POST` | `/auth/refresh` | Rotates a refresh token: validates it, detects reuse against the Redis allowlist, revokes the old jti, and issues a fresh access+refresh pair (AuthService.refresh → TokenService.rotate). |
| `GET` | `/teachers` | Public discovery search over APPROVED, accepting-bookings, active teachers with subject/level/rate/capability/rating/geohash-distance filters and sorting. |
| `GET` | `/teachers/:id` | Returns a single approved teacher's public discovery profile by user id. |
| `GET` | `/teachers/:id/photo` | Redirects to a freshly signed URL for a tutor's APPROVED profile photo. |
| `GET` | `/catalog/currencies` | Lists all configured currencies from the seeded reference data (CatalogService.listCurrencies → currencies.find()). |
| `GET` | `/catalog/levels` | Lists curriculum levels ordered by sortOrder ascending (CatalogService.listLevels → levels.find({ order: { sortOrder: 'ASC' } })). |
| `GET` | `/catalog/subjects` | Lists all subjects in the catalog (CatalogService.listSubjects → subjects.find()). |
| `GET` | `/catalog/pricing-bands` | Lists per-level min/max hourly rate bands used to validate teacher and amendment rates (CatalogService.listPricingBands → pricingBands.find()). |
| `GET` | `/catalog/fee-rules` | Lists platform fee-rule configuration (booking fee, commission, discounts, trial/escrow windows) (CatalogService.listFeeRules → feeRules.find()). |
| `POST` | `/payments/paystack/webhook` | Receives Paystack webhook events, verifies the HMAC-SHA512 signature against the raw body, and on charge.success settles the matching payment — posting the booking-fee ledger entry and advancing the booking to 'matching', or recording the monthly escrow hold for escrow_funding. |
| `GET` | `/teachers/:teacherId/reviews` | Lists a teacher's published reviews together with their aggregate rating and review count. |
| `POST` | `/ussd` | Handles the Hubtel USSD callback — identifies the caller by MSISDN and returns the menu / next-session / last-session status, recording an attendance acknowledgement to the audit log. |
| `GET` | `/health` | Liveness probe: runs an empty Terminus health check to confirm the process is up and serving. |
| `GET` | `/health/ready` | Readiness probe: checks that Postgres (TypeORM ping), Redis (PING→PONG), object storage (ping), and DB migrations (no pending versions) are all reachable/applied. |

### Identity & auth

#### `POST` /auth/otp/request

Requests an OTP challenge for a Ghana phone number (AuthService.requestOtp → OtpService.requestOtp, which generates and delivers a one-time code via the OtpSender and stores the challenge in Redis).

**Auth:** Public — no auth

**Request:**

```ts
{ phoneE164: string }  // must match +233 followed by 9 digits (Ghana E.164)
```

**Response:**

```ts
{ status: string }  // always { status: 'otp_sent' }
```

**Notes:** Returns 202 Accepted (@HttpCode). Body is validated: phoneE164 must be Ghana E.164 (+233XXXXXXXXX). Does not reveal whether the phone is registered. OTP delivery is a log-only dev sender in early phases; real Hubtel SMS in Phase 6. **Store review (decision 2026-12):** for an account the `review:accounts` command created, and only while `APP_REVIEW_CODE` is set, the code is that fixed value and **no SMS is sent**; expiry, the attempt cap and single use apply as for any code. Every other number gets a real SMS. The response is identical either way.

#### `POST` /auth/otp/verify

Verifies the OTP code and either registers a new parent/teacher account or logs in an existing user, then issues a JWT access+refresh token pair (AuthService.verifyOtp → OtpService.verifyOtp, UsersService.registerOrVerify, ConsentService.recordMany, TokenService.issuePair).

**Auth:** Public — no auth

**Request:**

```ts
{ phoneE164: string, code: string /* 4-8 digits */, app?: 'parent'|'teacher'|'admin', role?: 'parent'|'teacher', fullName?: string, acceptTerms?: boolean, acceptPrivacy?: boolean, device?: { platform: 'ios'|'android'|'web', pushToken?: string, label?: string } }
```

**Response:**

```ts
{ user: { id: string, role: string, status: string, phoneE164: string|null, fullName: string|null, phoneVerifiedAt: Date|null, createdAt: Date }, created: boolean, accessToken: string, refreshToken: string, tokenType: 'Bearer', expiresIn: number /* access-token TTL in seconds */ }
```

**Notes:** Returns 200 OK (@HttpCode). Captures caller IP (@Ip) for consent records. NEW accounts require role plus acceptTerms===true and acceptPrivacy===true (else 400); on creation, terms+privacy consents are recorded (Act 843) and a user.registered audit row written. Existing users log in without re-sending role/consent (a conflicting role → 409). **app names the front end signing in** (Sua Parent / Sua Tutor / the operations console) and an account may only sign in to its own: a mismatch → **403** (parent/teacher one role each; admin admits admin+super_admin). The check runs after the OTP is validated (so a role cannot be probed without holding the SIM) but before it is consumed (so the same code still works in the correct app). app is optional for backwards compatibility with already-installed clients; when omitted no app check is applied. A registration whose role contradicts app → 400. Public registration mints parent/teacher only. Optional device is persisted (addDevice). created flags first-time registration vs login.

#### `POST` /auth/refresh

Rotates a refresh token: validates it, detects reuse against the Redis allowlist, revokes the old jti, and issues a fresh access+refresh pair (AuthService.refresh → TokenService.rotate).

**Auth:** Public — no auth (bearer is the refresh token in the body)

**Request:**

```ts
{ refreshToken: string }
```

**Response:**

```ts
{ accessToken: string, refreshToken: string, tokenType: 'Bearer', expiresIn: number /* seconds */ }
```

**Notes:** Returns 200 OK (@HttpCode). Refresh tokens are single-use with reuse detection: a validly-signed token missing from the Redis allowlist (already rotated/revoked) → 401; owner mismatch → 401 and the jti is deleted. Invalid/expired signature → 401.

### Teachers

#### `GET` /teachers

Public discovery search over APPROVED, accepting-bookings, active teachers with subject/level/rate/capability/rating/geohash-distance filters and sorting.

**Auth:** Public — no auth required. A sign-in is read when one is sent (`OptionalJwtAuthGuard`): an `Authorization` header that is present must be valid (**401** otherwise), so the app refreshes rather than being served the anonymous list.

**Request:**

```ts
query: ListTeachersQueryDto { subjectId?: string(uuid), levelId?: number(int 1–4), capability?: 'in_person'|'virtual'|'both', minRateMinor?: number(int ≥0), maxRateMinor?: number(int ≥0), minRating?: number(0–5), near?: string(≤12, geohash5), radiusKm?: number(≥0), q?: string(≤80, name search), sort?: 'rating'|'distance'|'rate_asc'|'rate_desc' }
```

**Response:**

```ts
PublicTeacherDto[] — each { id: string, fullName: string|null, capability: 'in_person'|'virtual'|'both', languages: string[], bio: string|null, yearsExperience: number|null, serviceGeohash5: string|null, serviceRadiusKm: number, photoUrl: string|null, ratingAvg: number, completedSessions: number, subjects: TeacherSubjectDto[], badges: TeacherBadgeDto[], distanceKm?: number }
```

**Notes:** Safe fields only — no PII (no phone/email/Ghana Card). Only approved + acceptingBookings + users.status='active' teachers **that have set ≥1 availability window** appear (an approved teacher with no availability is not yet bookable). The DTO includes `availabilityWindows: TeacherAvailabilityWindow[]` to drive the parent's schedule picker. Loads up to 500 profiles then filters in-app (no dedicated search index at pilot). distanceKm (haversine over geohash5 centroids, 0.1km rounding) added only when `near` supplied; radiusKm filters by it. Default sort is 'rating' desc. No pagination. **Store-review demo accounts are walled off:** a demo parent (one `review:accounts` created) sees only demo tutors, and every other caller, signed in or not, never sees one.

#### `GET` /teachers/:id

Returns a single approved teacher's public discovery profile by user id.

**Auth:** Public — no auth required; a sign-in that is sent is read and must be valid, as for `GET /teachers`.

**Request:**

```ts
path: { id: string(uuid) } — ParseUUIDPipe
```

**Response:** `PublicTeacherDto (same shape as an element of GET /teachers)`

**Notes:** Safe fields only (no PII). 404 unless the teacher is verification_status='approved', acceptingBookings=true, and users.status='active'. Also 404 across the store-review wall (a demo tutor to anyone but a demo parent, a real tutor to a demo parent).

#### `GET` /teachers/:id/photo

Redirects (302) to a freshly signed URL for a tutor's APPROVED profile photo.

**Auth:** Public — no auth. Per-route `@Throttle` of 300/min (the throttler keys per handler, so this never consumes a caller's budget for other routes; the global 60/min would 429 avatars after three screens of a 20-card search page).

**Request:**

```ts
path: { id: string(uuid) } — ParseUUIDPipe
```

**Response:** `302 Found` with `location: <presigned storage URL>`, `cache-control: private, max-age=60`. `404` when the tutor has no approved photo.

**Notes:** Serves `teacher_profiles.photo_key` ONLY — a photo still awaiting review is not reachable from any public route. A redirect rather than a URL in `PublicTeacherDto` because the bucket is private and signed URLs expire in `STORAGE_SIGNED_URL_TTL_SECONDS` (300s): one embedded in a search result would 403 on every card minutes after the search. The signed target pins `ResponseContentType` to the type validated at submission, so a file stored as `image/svg+xml` can never come back as a script-bearing document. The cache window is deliberately shorter than the signed URL's life.

### Catalog

#### `GET` /catalog/currencies

Lists all configured currencies from the seeded reference data (CatalogService.listCurrencies → currencies.find()).

**Auth:** Public — no auth (global ThrottlerGuard rate limiting applies; no per-route @Throttle)

**Request:** _none_

**Response:**

```ts
Currency[] — { code: string /* char(3), PK */, name: string, symbol: string, minorUnit: number /* smallint, default 2 */, isActive: boolean }
```

**Notes:** Read-only reference lookup. Money uses these minorUnit conventions (pesewas for GHS). No pagination — returns all rows unordered.

#### `GET` /catalog/levels

Lists curriculum levels ordered by sortOrder ascending (CatalogService.listLevels → levels.find({ order: { sortOrder: 'ASC' } })).

**Auth:** Public — no auth (global ThrottlerGuard rate limiting applies; no per-route @Throttle)

**Request:** _none_

**Response:**

```ts
CurriculumLevel[] — { id: number /* smallint, PK */, code: string, name: string, examContext: string | null, sortOrder: number /* smallint */ }
```

**Notes:** Ordered by sortOrder ASC. Used by the parent ward form to set wards.level_id (which drives the age-based device strategy). No pagination.

#### `GET` /catalog/subjects

Lists all subjects in the catalog (CatalogService.listSubjects → subjects.find()).

**Auth:** Public — no auth (global ThrottlerGuard rate limiting applies; no per-route @Throttle)

**Request:** _none_

**Response:**

```ts
Subject[] — { id: string /* uuid, PK */, name: string, levelId: number /* smallint, FK curriculum_levels.id */, isActive: boolean }
```

**Notes:** Seeded with the baseline GES set (migration 0003). Returns both active and inactive rows (no isActive filter). No pagination/ordering.

#### `GET` /catalog/pricing-bands

Lists per-level min/max hourly rate bands used to validate teacher and amendment rates (CatalogService.listPricingBands → pricingBands.find()).

**Auth:** Public — no auth (global ThrottlerGuard rate limiting applies; no per-route @Throttle)

**Request:** _none_

**Response:**

```ts
PricingBand[] — { id: string /* uuid, PK */, levelId: number /* smallint */, currency: string /* char(3) */, minRateMinor: number /* bigint minor units */, maxRateMinor: number /* bigint minor units */, effectiveFrom: string /* date */, effectiveTo: string | null /* date */ }
```

**Notes:** Rates are integer minor units (pesewas). Returns all rows including expired/future bands (no effective-date filter). No pagination.

#### `GET` /catalog/fee-rules

Lists platform fee-rule configuration (booking fee, commission, discounts, trial/escrow windows) (CatalogService.listFeeRules → feeRules.find()).

**Auth:** Public — no auth (global ThrottlerGuard rate limiting applies; no per-route @Throttle)

**Request:** _none_

**Response:**

```ts
FeeRule[] — { id: string /* uuid, PK */, currency: string /* char(3) */, bookingFeeMinMinor: number /* bigint */, bookingFeeMaxMinor: number /* bigint */, bookingFeePctBps: number /* int, default 0 */, commissionBps: number /* int, default 1500 */, ward2DiscountBps: number /* int, default 1000 */, ward3plusDiscountBps: number /* int, default 1500 */, noAccessFeeBps: number /* int, default 4000 */, trialDays: number /* int, default 14 — unused since rolling monthly */, minContractMonths: number /* int, default 3 — unused since rolling monthly */, escrowAutoreleaseHours: number /* int, default 72 */, disputeWindowHours: number /* int, default 48 */, effectiveFrom: string /* date */, effectiveTo: string | null /* date */ }
```

**Notes:** Minor-unit fee bounds are integer pesewas; all rates are basis points (bps). Clients compute the exact booking fee via clampMinor(applyBps(total, bookingFeePctBps), min, max). Commission default 1500 bps (15%). Returns all rows including expired/future (no effective-date filter). No pagination.

### Payments

#### `POST` /payments/paystack/webhook

Receives Paystack webhook events, verifies the HMAC-SHA512 signature against the raw body, and on charge.success settles the matching payment — posting the booking-fee ledger entry and advancing the booking to 'matching', or recording the monthly escrow hold for escrow_funding.

**Auth:** Public — no JWT; authenticated by Paystack HMAC signature in the x-paystack-signature header (HMAC-SHA512 over the raw request body)

**Request:**

```ts
raw Paystack event JSON (parsed from rawBody): { event: string, data: { reference: string, amount?: number, channel?: string } } — the handler only acts on event === 'charge.success' with a data.reference
```

**Response:**

```ts
{ received: true }
```

**Notes:** Returns HTTP 200 (@HttpCode(OK)). Requires rawBody:true at bootstrap so the raw buffer is available for HMAC verification. Invalid/missing signature → 401 Unauthorized. Fully idempotent: non-'charge.success' events, unknown references, and amount mismatches are acknowledged with no action, and a payment already in status 'success' is a no-op. On a genuine success it marks the payment 'success', refines the channel from the event, and either (booking_fee) posts a balanced double-entry ledger txn (momo_clearing −amount / platform_revenue +amount, reference 'booking:fee:<paymentId>') and flips the booking from draft/payment_pending/paid to 'matching', or (escrow_funding) calls EscrowService.recordFunded to post momo→escrow and create the escrow_holds row; finally writes a 'payment.succeeded' audit_log entry.

### Trust & safeguarding

#### `GET` /teachers/:teacherId/reviews

Lists a teacher's published reviews together with their aggregate rating and review count.

**Auth:** Public — no auth (PublicReviewsController has no JwtAuthGuard; shown on the teacher's discovery profile)

**Request:** _none_

**Response:**

```ts
TeacherReviewsResponse = { teacherId: string, ratingAvg: number | null, count: number, reviews: ReviewDto[] }  where ReviewDto = { id: string, contractId: string, parentId: string, teacherId: string, rating: number, comment: string | null, isPublished: boolean, createdAt: string }
```

**Notes:** Published reviews only (isPublished=true), ordered by createdAt DESC. ratingAvg is the teacher_profiles denormalised rating_avg (null if the profile has none); count is the number of published reviews returned. No pagination. Phone numbers and email addresses in `comment` are masked (`maskPii`, as in chat) — on write for new reviews and on read for older ones, because this endpoint needs no sign-in. A review an admin has taken down is not listed.

### Communications

#### `POST` /ussd

Handles the Hubtel USSD callback — identifies the caller by MSISDN and returns the menu / next-session / last-session status, recording an attendance acknowledgement to the audit log.

**Auth:** Public — no JWT; optional USSD shared-secret header (x-ussd-secret, 403 on mismatch); per-route rate limited (@Throttle 20 req / 60s)

**Request:**

```ts
header: { 'x-ussd-secret'?: string }; body (UssdRequest): { sessionId: string, msisdn: string, type?: string, message?: string, serviceCode?: string }
```

**Response:**

```ts
UssdResponse: { type: 'Response' | 'Release', message: string }  // 'Response' keeps the session open for more input, 'Release' ends it; returned with HTTP 200
```

**Notes:** Public webhook (Hubtel USSD callback shape). If USSD_SHARED_SECRET env is set, the x-ussd-secret header must match or 403. Returns HTTP 200 (@HttpCode). Stateless: transient menu state stored in Redis keyed by USSD sessionId (120s TTL). Caller looked up by normalized MSISDN → E.164; unregistered numbers get a 'not registered' Release. Menu: 1=next session, 2=last session (then 1=confirm attendance). Attendance confirmation writes an audit_log row ('ussd.attendance_confirmed') only and does NOT drive the session state machine — mutual-scan check-in remains the sole co-presence mechanism.

### Legal documents

#### `GET` /policies

Lists the published legal documents and the version stamped onto consent records for each (PoliciesService.list).

**Auth:** Public — no auth

**Request:** _none_

**Response:**

```ts
PolicySummaryDto[]  // [{ type: PolicyType, title: string, version: string, previousVersions: string[] /* oldest first */ }]
```

**Notes:** Unauthenticated by design — someone deciding whether to sign up must be able to read the terms first, and both app stores require a privacy policy reachable without an account. Five documents: the Terms, the Privacy Policy, the Child Safety & Code of Conduct a tutor signs, and the two notices behind purpose-specific consents — the **Identity Verification Notice** (`kyc_processing`, given when a tutor saves their Ghana Card) and the **Children's Data Notice** (`child_data`, given when a parent adds a child). They live in `docs/legal/*.md` and are loaded at boot; `version` is the env var (`POLICY_VERSION_TERMS` / `_PRIVACY` / `_CHILD_SAFETY` / `_KYC_PROCESSING` / `_CHILD_DATA`), and the service warns at boot if the text's own front matter disagrees with it, or if `SMS_SENDER` names a gateway the privacy policy does not disclose as a processor. `previousVersions` lists the replaced versions that can still be read (below).

#### `GET` /policies/:type

Returns one document's Markdown body plus its title and version (PoliciesService.get).

**Auth:** Public — no auth

**Request:** `:type` is `terms` | `privacy` | `child_safety` | `kyc_processing` | `child_data`; optional query `?version=YYYY-MM-DD` for an earlier version

**Response:**

```ts
PolicyDocumentDto {
  type: PolicyType, title: string, version: string, body: string /* Markdown */,
  current: boolean,           // false = this is a replaced version
  currentVersion: string,     // the version in force today
  previousVersions: string[], // readable replaced versions, oldest first
}
```

**Notes:** An unknown type is **404** (an unrecognised policy simply does not exist), not 400. Both apps fetch rather than bundle the text, so what a user reads can never drift from the version stamped on their consent; the teacher onboarding signs `version` from here rather than a compiled-in constant. **`?version=`** returns the text of a replaced version — the one a consent row says someone accepted — from `docs/legal/archive/<slug>/<version>.md`; naming the current version (or omitting it) returns the current document. A version that is not an ISO date is refused before it reaches a file path, and an unknown one is **404** "That version of this document is not available". The archive is guarded by `policy-archive.spec`: bumping a document without archiving the outgoing text fails the build.

#### `GET` /legal

The same documents as a plain HTML index page (renderPolicyPage).

**Auth:** Public — no auth

**Request:** _none_

**Response:** `text/html` — a list linking to each document.

**Notes:** App-store listings need a URL, not an API response. The public website (`sua.nesisoft.com/legal/`) now builds the same pages from the same files; these remain the fallback. Rendered server-side with no inline script (helmet's CSP is `script-src 'self'`).

#### `GET` /legal/:type

One document as an HTML page.

**Auth:** Public — no auth

**Request:** `:type` is `terms` | `privacy` | `child_safety` | `kyc_processing` | `child_data`; optional query `?version=YYYY-MM-DD`

**Response:** `text/html`

**Notes:** Unknown type → 404, and the same `?version=` rules as `GET /policies/:type`. A replaced version opens with a notice naming the version that replaced it and a link to it; the current page links every replaced version.

### Support

#### `GET` /support

The published ways to reach Sua, read by both apps' in-app help screen (SupportService.channels).

**Auth:** Public — no auth

**Request:** _none_

**Response:**

```ts
SupportChannelsDto {
  phoneE164: string|null, whatsappE164: string|null, email: string|null, hours: string|null,
  available: boolean,
  emergency: { id: 'police'|'dovvsu'|'child_helpline'|'domestic_violence', name: string, numbers: string[], detail: string }[]
}
```

**Notes:** Rate-limited 30/min. **Unauthenticated by design** — every other inbound route (dispute, conduct complaint, welfare report) sits behind the JWT guard, so anyone who cannot sign in was categorically outside all of them. Sua's own channels come from `SUPPORT_PHONE_E164` / `SUPPORT_WHATSAPP_E164` / `SUPPORT_EMAIL` / `SUPPORT_HOURS`, all **empty by default**: a hardcoded default would publish a number nobody answers. `available` is false when nothing is configured, and the service refuses a value that cannot produce a working link (e.g. a local-format number behind `wa.me/`) and warns at boot. `emergency` follows the OPPOSITE rule and **ships with defaults** — these are public national services that answer whether or not Sua has a line, and every "contact the police first" notice needs a number to give. Set `EMERGENCY_POLICE_NUMBERS` / `EMERGENCY_DOVVSU_NUMBERS` / `EMERGENCY_CHILD_HELPLINE_NUMBERS` / `EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS` (comma-separated) only to correct or suppress one; an empty value removes that contact. Emergency numbers are **not** validated as E.164 — `112` is a short code and `0800 800 800` is a domestic toll-free line.

#### `GET` /help

The public help page — the Support URL an app-store listing requires (renderHelpPage).

**Auth:** Public — no auth

**Request:** _none_

**Response:** `text/html` — the configured channels as live `wa.me` / `tel:` / `mailto:` links, plus what to do when none is published.

**Notes:** Rate-limited 30/min. No inline script (CSP `script-src 'self'`). With nothing configured the page still serves and says so rather than showing a placeholder.

### Payment return (after hosted checkout)

#### `GET` /pay/:paymentId

The page the payment gateway returns a parent's browser to after hosted checkout. Hands off to the Sua Parent app, which re-verifies the charge.

**Auth:** Public — no auth

**Request:** _none_ — `:paymentId` identifies the charge; the gateway also appends its own `?reference=…&trxref=…`

**Response:** `text/html` — "back to the app", plus a manual "Open the Sua app" button

**Notes:** Rate-limited. **Reveals nothing about the payment** — no amount, no status, not even whether the id exists: a browser can be pointed here by anyone, and the gateway redirects on abandon too. Settlement is decided by the signed webhook and by the payer-restricted `POST /me/payments/:id/reconcile`, which the app runs once it has the parent's own token. The page cannot be a raw `suaparent://` callback (browsers refuse an unknown scheme from a server redirect, and it would dead-end without the app installed), so the gateway returns to https and this page deep-links. The payment id is in the **path**, not a query parameter, because the gateway appends its own query string on redirect. Everything is client-side, so pointing `PAYMENT_RETURN_BASE` at a static site later needs no server behind it.

#### `GET` /pay/app.js

The return page's hand-off, served as a file rather than inline.

**Auth:** Public — no auth

**Request:** _none_

**Response:** `application/javascript`

**Notes:** Declared **before** `/pay/:paymentId` so the param route cannot swallow it and return HTML as JavaScript. It exists because helmet's CSP (`script-src 'self'`) silently blocks an inline `<script>`. The payment id is read from `location.pathname` and checked against the characters a UUID is made of before being used to build a URL — and there is deliberately **no regex** in the emitted script, because a regex written inside a template literal that emits code loses a level of escaping before the browser sees it.

### Verification documents (signed link)

#### `GET` /kyc-files/:id

Opens one tutor verification document for the admin a link was made out to: the API reads the encrypted file from storage, decrypts it and sends the original bytes. The links come only from `GET /admin/verifications/:teacherId` (each document's `downloadUrl`).

**Auth:** None by header — the console opens these in a new tab, which cannot carry its Bearer token. The query string is the credential: `e` (expiry, Unix seconds), `v` (the admin's user id) and `s` (a MAC over document id, admin id and expiry, under a key derived from `FIELD_ENCRYPTION_KEY`).

**Request:**

```ts
// path: id (uuid) — the document; query: e, v, s as above
```

**Response:**

```ts
// 200: the file's bytes, Content-Type = the type it was uploaded with (an image type, application/pdf or application/octet-stream)
```

**Notes:** 403 for an altered link, a link made for another document, a link whose admin is no longer active staff, or no link at all; 410 once it has expired (`STORAGE_SIGNED_URL_TTL_SECONDS`, 300s by default); 404 for an unknown document. The admin is re-checked on every open, not only when the link was made. Each open writes `teacher.document_viewed` (who, which document — never what it shows). Sent with `Cache-Control: no-store` and its own page policy (`default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'none'; …`), replacing helmet's site-wide one so a PDF opens in the browser's own viewer. A document stored before encryption is served as stored, its type trusted only if Sua accepts it (otherwise `application/octet-stream`).

### Student join (account-free)

#### `GET` /join/:code

The page a child opens from the link their parent shared for a virtual lesson.

**Auth:** Public — no auth

**Request:** _none_ — `:code` is the one-time join code

**Response:** `text/html` — the lesson, a Join button, or "Invalid or expired join code".

**Notes:** Rate-limited. **Rendering the page does NOT redeem the code.** The code is single-use, and a link pasted into WhatsApp is fetched by a preview crawler before the child taps anything — that would spend it. Joining is an explicit button that posts to `POST /sessions/student-join`. The API serves this itself (as it does `/legal/:type`) because there is no web front end, and the link is built from the request's own origin (`x-forwarded-proto` / `x-forwarded-host`), so it is correct on localhost and behind Render's proxy with nothing to configure.

#### `GET` /join/app.js

The join page's behaviour, served as a file rather than inline.

**Auth:** Public — no auth

**Request:** _none_

**Response:** `application/javascript`

**Notes:** Declared **before** `/join/:code` so the param route cannot swallow it and return HTML as JavaScript. It exists because helmet's CSP (`script-src 'self'`) silently blocks an inline `<script>` — and `page.on('pageerror')` does not catch a CSP violation, so the first version's Join button did nothing while the browser check looked clean. The code is read from `location.pathname`, so no user-controlled value is ever written into executable script.

### Health

#### `GET` /health

Liveness probe: runs an empty Terminus health check to confirm the process is up and serving.

**Auth:** Public — no auth

**Request:** _none_

**Response:**

```ts
HealthCheckResult { status: 'ok'|'error', info?: Record<string,{ status: string }>, error?: Record<string,{ status: string }>, details: Record<string,{ status: string }> } — for liveness, no indicators run so status is 'ok' with empty info/details
```

**Notes:** No guards; safe for load-balancer/orchestrator liveness probes. Returns HTTP 200 on 'ok', 503 (ServiceUnavailable) on 'error'.

#### `GET` /health/ready

Readiness probe: checks that Postgres (TypeORM ping), Redis (PING→PONG), object storage (ping), and DB migrations (no pending versions) are all reachable/applied.

**Auth:** Public — no auth

**Request:** _none_

**Response:**

```ts
HealthCheckResult { status: 'ok'|'error', info?: {...}, error?: {...}, details: Record<'database'|'redis'|'storage'|'migrations', { status: 'up'|'down', message?: string, applied?: number[] }> } — 'migrations' includes applied version numbers when up; failing indicators carry a 'message'
```

**Notes:** Aggregates four HealthIndicators (database via Terminus' `TypeOrmHealthIndicator`; redis, storage and migrations as custom indicators built on Terminus 11's `HealthIndicatorService`). Returns HTTP 200 when all report `up`, 503 (ServiceUnavailable) if any reports `down`; the 'migrations' indicator is `down` when discovered migration versions are not all present in schema_migrations. (The response shape is unchanged — the NestJS 11 / Terminus 11 upgrade migrated the custom indicators off the deprecated `HealthIndicator`/`HealthCheckError` API to `HealthIndicatorService.check(key).up()/.down()`.)

---

## Shared — any authenticated user (cross-role)

Require a valid JWT. Several are shared by parents **and** teachers (messaging, disputes, amendments, complaints); the per-endpoint **Auth** line states the exact roles.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/logout` | Revokes the supplied refresh token by deleting its jti from the Redis allowlist (AuthService.logout → TokenService.revoke). |
| `GET` | `/auth/me` | Returns the current authenticated user's public profile, resolved from the JWT subject (AuthService.me → UsersService.findById → toPublicUser). |
| `PUT` | `/me/devices` | Registers or refreshes the caller's device push token (FCM) for notification fan-out, upserting by pushToken so token rotation does not accumulate duplicate user_devices rows. |
| `GET` | `/sessions/me` | Lists the caller's sessions ordered by scheduled start (teacher: sessions they teach; parent: sessions across their contracts). |
| `GET` | `/sessions/:id` | Returns one session with its full event timeline and log; caller must be the session's teacher, the contract's parent, or an admin. |
| `POST` | `/sessions/:id/join` | Virtual dual-tap: the caller marks their side joined; the session opens once both teacher and parent sides have joined within the window. |
| `POST` | `/contracts/:contractId/amendments` | Proposes a mutual contract amendment (mode_change \| schedule_change \| rate_change \| contract_cancellation) pending counter-party approval. `contract_cancellation` ends the whole contract (Phase D) with the money settlement below. |
| `GET` | `/contracts/:contractId/amendments` | Lists all amendments for a contract, newest first. |
| `GET` | `/amendments/:id` | Fetches a single contract amendment by id. |
| `POST` | `/amendments/:id/respond` | Counter-party approves or rejects a proposed amendment; approval applies the change to the contract. |
| `POST` | `/amendments/:id/withdraw` | Proposing party withdraws their own still-open amendment. |
| `POST` | `/sessions/:sessionId/dispute` | A contract party (parent or teacher) opens a dispute on a logged/verified session, transitioning it to 'disputed' (freezing auto-settlement) and auto-snapshotting evidence. |
| `GET` | `/disputes/mine` | Lists all disputes on the caller's own contracts (as parent or teacher), newest first, without evidence. |
| `GET` | `/disputes/:id` | Returns full dispute detail (including the evidence snapshot list) if the caller is a party to the dispute's contract. |
| `POST` | `/disputes/:id/evidence` | A party adds a free-text statement to an active dispute; the first statement moves the dispute from 'open' to 'evidence_gathering'. |
| `POST` | `/disputes/:id/withdraw` | The party who raised the dispute withdraws it; a session-scoped dispute returns the session to 'verified' so it settles normally. |
| `POST` | `/conduct/complaints` | Files a conduct/welfare complaint about a teacher, records it, and hands it to the safeguarding evaluator which applies the two-tier auto-pause policy. |
| `GET` | `/me/conversations` | Lists the caller's per-contract conversation threads, each with its most recent message and the caller's unread count. |
| `GET` | `/contracts/:contractId/messages` | Returns the full message thread for a contract, auto-creating the conversation if one does not yet exist. |
| `POST` | `/contracts/:contractId/messages` | Sends a message on the contract thread; the body is PII-masked server-side before storage and the counter-party is notified. |
| `POST` | `/contracts/:contractId/messages/read` | Marks every message in the thread not sent by the caller as read (sets read_at = now()). |
| `GET` | `/me/notifications` | Lists the signed-in user's own notification inbox, newest-first (NotificationsService.listForUser). |
| `POST` | `/me/notifications/:id/read` | Marks one of the caller's notifications as read, setting its status to 'read' (NotificationsService.markRead). |
| `GET` | `/me/progress-summaries` | Every monthly progress report across the caller's own contracts (parent or tutor), newest period first. |
| `GET` | `/contracts/:contractId/progress-summaries` | Lists the monthly progress summaries for one contract, visible to that contract's parent or teacher (or any admin), newest period first. |
| `GET` | `/me/data-export` | Exports the calling user's Act 843 DSAR bundle — their user record, teacher/parent profile, wards, consents, plus the sessions/payments/reviews tied to their contracts — never including the Ghana Card ciphertext or blind index. |
| `POST` | `/me/consents/:type/withdraw` | Withdraws a consent that can stand alone (`kyc_processing`). The Terms and Privacy Policy are refused with a route to closing the account, and children's data with a route to removing the child. |

### Identity & auth

#### `POST` /auth/logout

Ends the caller's session on this phone: revokes the supplied refresh token (deletes its jti from the Redis allowlist) and, when `pushToken` is given, forgets that push token for the caller so the phone stops receiving the account's notifications (AuthService.logout → TokenService.revoke + UsersService.removeDevice).

**Auth:** JWT (any authenticated user)

**Request:**

```ts
{ refreshToken: string, pushToken?: string (max 512) }
```

**Response:** `204 No Content`

**Notes:** Returns 204 (@HttpCode). Guarded by JwtAuthGuard (valid access token required). Revoking an invalid/expired refresh token is a silent no-op. The device is removed for the AUTHENTICATED caller only, never for whoever the body's refresh token belongs to, so naming another account's token removes nothing. The revoke runs first; a failed device cleanup is logged and does not fail the request. `pushToken` is optional so older builds still sign out; a phone they leave registered is taken over by the next account that registers it (see `PUT /me/devices`).

#### `GET` /auth/me

Returns the current authenticated user's public profile, resolved from the JWT subject (AuthService.me → UsersService.findById → toPublicUser).

**Auth:** JWT (any authenticated user)

**Request:** _none_

**Response:**

```ts
{ id: string, role: string, status: string, phoneE164: string|null, fullName: string|null, phoneVerifiedAt: Date|null, createdAt: Date } | null  // PublicUser, or null if the user id no longer exists
```

**Notes:** Guarded by JwtAuthGuard. Never returns sensitive/KYC fields — only the safe PublicUser shape.

#### `PUT` /me/devices

Registers or refreshes the caller's device push token (FCM) for notification fan-out, upserting by pushToken so token rotation does not accumulate duplicate user_devices rows.

**Auth:** JWT (any authenticated user)

**Request:**

```ts
{ platform: 'ios'|'android'|'web', pushToken?: string (max 512), label?: string (max 120) }
```

**Response:** `204 No Content`

**Notes:** @UseGuards(JwtAuthGuard); no @Roles so any logged-in user. Idempotent upsert: if a row with the same (userId, pushToken) exists it updates platform/label/lastSeenAt, else inserts a new user_devices row (pushToken/label stored as null when omitted). Registering a token also TAKES THE PHONE OVER: any other account's row with the same token is deleted, since an app install is signed in to one account at a time and a token held elsewhere is stale (a sign-out that never reached the server, or a build that predates `pushToken` on `POST /auth/logout`). Returns HTTP 204 (empty body). Powers Phase-6 push (FCM) delivery.

### Sessions

#### `GET` /sessions/me

Lists the caller's sessions ordered by scheduled start (teacher: sessions they teach; parent: sessions across their contracts).

**Auth:** JWT (teacher or parent role)

**Request:** _none_

**Response:**

```ts
SessionDto[] where SessionDto = { id: string, contractId: string, contractSubjectId: string, teacherId: string, wardId: string, subjectId: string, mode: SessionMode, status: SessionStatus, scheduledStart: string, scheduledEnd: string, openedAt: string|null, closedAt: string|null, durationMinutes: number|null, amountMinor: number, currency: string, createdAt: string }
```

**Notes:** SessionsController. amountMinor is integer pesewas (gross). A parent with no contracts returns []; any other role returns [].

#### `GET` /sessions/:id

Returns one session with its full event timeline and log; caller must be the session's teacher, the contract's parent, or an admin.

**Auth:** JWT (teacher, parent, or admin/super_admin)

**Request:** _none_

**Response:**

```ts
SessionDetailDto = SessionDto & { events: SessionEventDto[], log: SessionLogDto|null }; SessionEventDto = { id: string, eventType: SessionEventType, actorId: string|null, payload: Record<string,unknown>, createdAt: string }; SessionLogDto = { sessionId: string, topicsCovered: string, engagement: number|null, homework: string|null, parentNotes: string|null, submittedAt: string }
```

**Notes:** SessionsController. 403 if not a participant; 404 if session not found. events ordered by createdAt ASC.

#### `POST` /sessions/:id/join

Virtual dual-tap: the caller marks their side joined; the session opens once both teacher and parent sides have joined within the window.

**Auth:** JWT (teacher or parent role)

**Request:**

```ts
VirtualOpenDto { externalLink?: string }
```

**Response:**

```ts
VirtualJoinResponse = { status: SessionStatus, bothJoined: boolean }
```

**Notes:** SessionsController. HTTP 200. Requires mode 'virtual'; teacher must own the session / parent must own the contract; rejects suspended contracts. Sets Redis 'vjoin:<id>:<role>' with TTL = VIRTUAL_JOIN_WINDOW_MINUTES; when both sides present and not already open, sets openedAt and transitions -> open (session_opened). `externalLink` is the tutor's room under the tutor setting only (a non-Meet/Zoom/Teams link is **400**, a parent sending one **403**); when Sua provides the room it is **ignored, not refused**, so an older Sua Tutor build that still sends a link can open the lesson. `SessionDto.externalLink` is shown only while the arrangement is live, and `SessionDto.meetingRoomBy` (`sua`|`tutor`) says who provides the room. **Check-in window (decision 2026-12):** refused with **400** ("Check-in opens today at 3:45pm, 15 minutes before the lesson starts.") earlier than `CHECKIN_OPENS_MINUTES_BEFORE` (15) minutes before `scheduledStart`. Rejoining a lesson that is already `open` (a dropped call) is always allowed.

### Contracts & amendments

#### `PUT` /contracts/:id/meeting-link

The tutor sets (or clears) the room, **outside a join** (MeetingLinkService.set, migration 0015). Under `MEETING_ROOM_PROVIDER=tutor` (the default) only.

**Auth:** JWT + role `teacher` — must be the contract's tutor, else **404**

**Request:**

```ts
{ externalLink: string | null }   // REQUIRED key: an https link to Google Meet, Zoom or Microsoft Teams (max 512), or null to clear
```

**Response:**

```ts
MeetingLinkDto {
  contractId: string,
  meetingLink: string|null,   // null = no room set
  setAt: string|null          // ISO timestamp of the last change
}
```

**Notes:** Before 0015 the link existed only on a `session_opened` payload, so a tutor acting on the 24h-ahead `meeting_link_missing` reminder had nowhere to put one and every contract's FIRST virtual lesson showed the family "your tutor has not shared one yet". **Tutor-only** because the room is theirs to provide; `POST /sessions/:id/join` admits both parties but now **403s a parent who supplies a link**, since a join-time link also becomes the standing room. Settable while `confirmed_by IS NOT NULL` and status ∈ `pending|trial|active` — `suspended` excluded, like the meeting point. A session that has already opened keeps whatever link its `session_opened` payload recorded: that is what THAT lesson used. Writes a `contract.meeting_link_set` audit row carrying `{changed, cleared}` and **never the link itself**. `externalLink` is a **required key** (send `null` to clear): with it optional, an empty body passed validation and then silently wiped the family's room. There is deliberately **no GET** — both parties read the room through `SessionDto.externalLink`, where they actually need it. **Since 0020:** any other site (including plain `http`) is **400** with `MEETING_LINK_REFUSED`; a contract with a room Sua created is **409**; and under `MEETING_ROOM_PROVIDER=google` the route is **410 Gone** ("Sua sets up the lesson room for you now. Please update the Sua Tutor app.") — Sua creates and manages the room (see `GET /admin/contracts/:id/meeting-room`).

#### `GET` /contracts/:contractId/meeting-point

Where an in-person lesson happens, and the counterpart's phone number (MeetingPointService.get).

**Auth:** JWT + roles `parent`, `teacher` — **party-scoped in the service**; a non-party gets **403**

**Request:** _none_

**Response:**

```ts
MeetingPointDto {
  contractId: string,
  needsLocation: boolean,                  // false for a fully virtual contract
  location: { latitude: number, longitude: number, label: string|null, setAt: string|null } | null,
  contact: { userId: string, fullName: string|null, phoneE164: string|null, role: 'parent'|'teacher' } | null,
  disclosed: boolean
}
```

**Notes:** **This reverses the original "coarse geohash only, never precise coordinates" rule, with explicit approval (2026-09), and the Terms + Privacy Policy were rewritten and re-versioned to `2026-09-10` for it.** Disclosure is gated on `confirmed_by IS NOT NULL` **and** contract status ∈ `pending|trial|active` — `confirmed_by` because an unconfirmed booking is a scaffold the parent can abandon, and `pending` only alongside it because the lifecycle sweep advances to `trial` asynchronously. **`suspended` is excluded**, so a tutor under safeguarding review stops seeing where the child lives immediately, without waiting for an outcome. Every **tutor** read writes a `contract.meeting_point_read` audit row (the parent's own reads are not recorded — looking at your own home is not a disclosure), and the audit row carries `{hasLabel}`/`{hadLocation}`, **never the coordinates**. Roles alone prove nothing here (every parent has the `parent` role), which is why the check is in the service.

#### `PUT` /contracts/:contractId/location

The parent pins where lessons happen (MeetingPointService.setLocation).

**Auth:** JWT + roles `parent`, `teacher` — **parent-only in the service**; anyone else gets **404**

**Request:**

```ts
{ latitude: number, longitude: number, label?: string /* ≤280 chars */ }
```

**Response:**

```ts
MeetingPointDto  // the refreshed meeting point
```

**Notes:** A tutor gets **404**, not 403 — a non-owner must not learn the contract exists, and a tutor must never write the place they are sent to. `@IsLatitude`/`@IsLongitude` bound the values but accept `0,0` and a swapped pair, both of which look like real places; the semantic check is `isPlausibleCoordinate` (shared, unit-tested, rejects 0,0 **by name** — it is ~380km off the coast and is what a device returns when it never got a fix), applied in the service so client and API use exactly the same rule. A DB CHECK (`contracts_location_complete`) also forbids a half-set pair. Per **contract**, not per parent — the venue is not always the home. The parent is told at confirmation (`contact_shared`), not on their own pin-drop.

#### `POST` /contracts/:contractId/location/suggestion

The tutor proposes a correction to the pin after actually going there (MeetingPointService.suggestLocation).

**Auth:** JWT + roles `parent`, `teacher` — **tutor-only in the service**; anyone else gets **404**

**Request:**

```ts
{ latitude: number, longitude: number, label?: string /* ≤280 chars */ }
```

**Response:**

```ts
MeetingPointDto  // the refreshed meeting point, now carrying `suggestion`
```

**Notes:** Exists because a tutor followed the pin, reached the right building and was led to the **opposite side of the house** — with no way to say so. It carries money: an unfindable house becomes `no_access`, which releases `no_access_fee_bps` of the lesson from the family's escrow for a lesson nobody taught. **Writes `suggested_location_*` and never `location_*`** (migration `0016`): only the parent approving applies it, which is what keeps the published Privacy Policy's "the exact spot **you** pin on the map" true with no version bump — and so no second forced re-consent days after the 2026-09-10 one. Gated on `isDisclosed`, not merely `isLive`, so a **safeguarding-suspended tutor cannot propose** any more than they can read. Same `isPlausibleCoordinate` guard as the parent's pin. One outstanding suggestion per contract — a newer one overwrites it. Writes a `contract.location_suggested` audit row carrying `{hasLabel, hadLocation}` and **never the coordinates**, and sends the parent the **critical** `lesson_location_suggested` notification.

#### `POST` /contracts/:contractId/location/suggestion/approve

The parent accepts the tutor's correction, making it the real location (MeetingPointService.approveSuggestion).

**Auth:** JWT + roles `parent`, `teacher` — **parent-only in the service**; anyone else gets **404**

**Request:** _none_

**Response:**

```ts
MeetingPointDto  // `location` now holds the corrected point; `suggestion` is null
```

**Notes:** The only path by which a tutor-authored coordinate ever becomes the real location, and it is an act of the parent's. The tutor's note replaces the parent's **only when they actually wrote one**, so an empty suggestion cannot silently wipe the family's own "blue gate opposite the Shell station". `location_set_by` records the **parent** — they approved it; the tutor's authorship lives in the `contract.location_suggestion_approved` audit row. The suggestion is cleared, so a second approve is **400**. Notifies the tutor (`lesson_location_suggestion_approved`, not critical — it needs no action).

#### `POST` /contracts/:contractId/location/suggestion/reject

The parent declines the correction; nothing moves (MeetingPointService.rejectSuggestion).

**Auth:** JWT + roles `parent`, `teacher` — **parent-only in the service**; anyone else gets **404**

**Request:** _none_

**Response:**

```ts
MeetingPointDto  // `location` unchanged; `suggestion` is null
```

**Notes:** The tutor **is** told (`lesson_location_suggestion_rejected`). A correction that silently vanishes leaves them unable to tell "pending" from "refused" — and they are the one who has to find the door again next week; the same close-the-loop rule the welfare-report flow follows. **400** when there is nothing outstanding.

#### `GET` /contracts/:id/escrow

This month's escrow position for one contract (EscrowLifecycleService.statusForParty).

**Auth:** JWT + roles `parent`, `teacher` — party-scoped; an admin gets **403**

**Request:** _none_

**Response:**

```ts
ContractEscrowDto {
  contractId: string, period: string /* 'YYYY-MM' */, currency: string,
  dueMinor: number,                       // this month's lessons, in total
  fundedMinor: number, heldMinor: number,
  outstandingMinor: number,               // still to pay for this month — what Pay charges
  earlierBalances: { period: string, amountMinor: number }[],  // earlier months owing for lessons taught
  funded: boolean,                        // outstandingMinor === 0 (and there is something to pay for)
  dueOn: string|null,                     // lead days before the first lesson the money does not cover
  firstSessionOn: string|null,
  overdue: boolean,                       // money owed AND a lesson this month called off for it since the last payment
  halfMinor: number|null,                 // what "pay half" charges, only while it is on offer
  paidInPart: boolean,                    // a payment is in for the month and some is still owed: pay the rest
  firstUncoveredAt: string|null,          // the first lesson this month the money does not cover
  creditMinor: number,                    // paid for but never delivered, carried forward
  unfundedSessions: number, unfundedMinor: number,   // delivered with no funded hold (work from before paid-before)
  nextLessonAt: string|null,              // the next lesson on the timetable
  nextLessonPaid: boolean|null,           // does the money in cover it (money covers lessons in date order)
  callOffAt: string|null,                 // when it is called off if still unpaid (LESSON_PAYMENT_CUTOFF_HOURS before)
  paused: boolean,                        // DERIVED: lessons are being called off and the next is unpaid too
  endsOn: string|null,                    // while paused: the day the arrangement ends if nothing is paid
  contractStatus: ContractStatus
}
```

**Notes:** Open to **both** parties on purpose — a tutor needs to know whether the month behind their upcoming lessons is funded, not just the parent. It is a party-scoped read, so an admin is refused (they use `GET /admin/escrow/unfunded`). Every lesson is paid for before it happens (decision 2026-11): `nextLessonPaid` asks the same plan settlement pays from (`EscrowService.unpaidUpcoming`), and a lesson still unpaid at `callOffAt` is called off. `paused` and `endsOn` are derived from the lessons called off for not being paid for (a `cancelled` event with `payload.cause = 'not_paid'`) and what has happened since, so they can never drift out of step with the money. `outstandingMinor` and `earlierBalances` come from `EscrowService.monthsOwed`, the same calculation the Pay button charges: every way money reaches a month counts (paid for it, credit carried forward, lessons no longer happening), and a month that is over owes only for work actually delivered. It replaced comparing the month's lessons with the hold for that exact month, which read a month paid partly with credit as unpaid and charged it again. A short month still does **not** pause lessons. `contractStatus` is here because both parties read this endpoint, making it the one place a shared screen can tell whether an arrangement is live, ended, or frozen by a safeguarding review.

#### `POST` /contracts/:id/escrow/refund-credit

Asks for carried-forward credit back instead of it covering next month (EscrowService.refundSurplus).

**Auth:** JWT + role `parent` (party-scoped)

**Request:** _none_

**Response:**

```ts
{ refundedMinor: number }  // pesewas moved escrow_holding → refund_clearing
```

**Notes:** Returns 200 (@HttpCode). Posts one balanced `escrow_holding → refund_clearing` transaction and marks the holds refunded; **idempotent** on `escrow:refund:<holdId>`, so asking twice refunds once. Only counts holds whose period has **ended** and subtracts the reserve for delivered-but-unsettled lessons — the current month legitimately holds money for lessons still to come, and a lesson taught near month-end is still `logged` when the period closes. This creates the obligation (and a named row in the refunds worklist); **the MoMo reversal to the parent stays a manual ops step**, as there is no parent wallet to pay from.


#### `GET` /me/escrow

What the caller owes across every live arrangement, worst first (EscrowLifecycleService.listForParty).

**Auth:** JWT + roles `parent`, `teacher`

**Request:** _none_

**Response:**

```ts
ContractEscrowDto[]  // one per trial/active contract the caller is a party to, plus
                     // `counterpartName` and `wardNames` (first names only), which only
                     // this list endpoint sets — a contract UUID is not actionable
```

**Notes:** Ordered paused → overdue (or owing for an earlier month) → due. Sua bills monthly in advance but nothing on any screen said so: funding sat behind Wallet → a booking → its detail, and the only nudge was a notification. **A tutor gets this too** — they have the same question about the month behind their lessons, and whether their next lesson is going ahead. Ward names come from `contract_subjects` (the per-ward billing line under the per-session model, so it exists for anything that can be owed on), **not** `contract_wards`, which carries the multi-ward discount and is not always seeded. Counterpart names and wards are batched, never resolved per contract. The parent client turns this into one prompt (the most urgent thing to say) with a **Pay now** action; the tutor client only surfaces a contract once an unpaid lesson has actually been **taught** — a merely-due or even overdue month with nothing delivered costs the tutor nothing and is the family's own business.

#### `GET` /contracts/:id/stop

Whether a rolling arrangement is stopping, and what this caller may do about it (ContractStopService.status).

**Auth:** JWT + roles `parent`, `teacher` — party-scoped; anyone else **403**

**Request:** _none_

**Response:**

```ts
ContractStopDto {
  contractId: string,
  stopsOn: string|null,                 // 'YYYY-MM-DD' the arrangement ends, or null while it rolls on
  requestedBy: 'parent'|'teacher'|null, // who chose "stop after this month"
  canStop: boolean,                     // this caller may choose it now
  canUndo: boolean                      // this caller chose it, and the day has not passed
}
```

**Notes:** Arrangements roll month to month with no term (decision 2026-11). The decision is `contracts.end_date`; who chose it and what it replaced come from the audit trail (`contract.stop_scheduled` / `contract.stop_withdrawn`), so the setting and its history cannot disagree and no column was invented for it.

#### `POST` /contracts/:id/stop

Stop after this month — either party, no approval needed (ContractStopService.stop).

**Auth:** JWT + roles `parent`, `teacher` — party-scoped; anyone else **403**

**Request:** _none_

**Response:**

```ts
ContractStopDto
```

**Notes:** Sets `end_date` to the last day of the current month. Lessons carry on until then; lessons after it are taken off the timetable now (deleted, so an undo can bring them back), so nobody is billed or reminded for them. The day after, the lifecycle sweep ends the arrangement and refunds any money not used (`advance-contracts`). The other side is told (`contract_stopping`, critical). **409** when the arrangement is not running or already ends by then. Stopping straight away is still the request-and-agree `contract_cancellation`, which is now always penalty-free.

#### `DELETE` /contracts/:id/stop

The one who chose to stop changes their mind (ContractStopService.undo).

**Auth:** JWT + roles `parent`, `teacher` — party-scoped; anyone else **403**

**Request:** _none_

**Response:**

```ts
ContractStopDto
```

**Notes:** Restores the end date the stop replaced (null for a rolling arrangement) and regenerates the next 28 days of lessons. Only the party who chose the stop, and only before its day has passed — the other side gets **409**. The other side is told (`contract_stop_withdrawn`).

#### `POST` /contracts/:contractId/amendments

Proposes a mutual contract amendment (mode_change | schedule_change | rate_change) on a trial/active contract, pending counter-party approval.

**Auth:** JWT (parent or teacher role; caller must be a party to the contract)

**Request:**

```ts
{ amendmentType: 'mode_change'|'schedule_change'|'rate_change'|'contract_cancellation', changePayload: { contractSubjectId?: string, reason?: string, mode?: 'in_person'|'virtual', hourlyRateMinor?: number (pesewas, >=0), schedules?: { weekday: number (0-6), startTime: string 'HH:MM' (24h), durationMinutes: number (15-480) }[] } }
```

**Response:**

```ts
ContractAmendmentDto { id: string, contractId: string, contractSubjectId: string|null, requestedBy: string, amendmentType: 'mode_change'|'schedule_change'|'rate_change'|'ward_add', changePayload: Record<string,unknown>, status: 'proposed'|'approved'|'rejected'|'applied'|'cancelled', respondedBy: string|null, respondedAt: string|null (ISO), appliedAt: string|null (ISO), createdAt: string (ISO) }
```

**Notes:** 201 Created. Subject-level changes require the contract to be 'trial' or 'active' (else 400); caller must be a party (else 403). ward_add is rejected at validation (deferred). Per-type required fields: mode_change→mode (and must differ from current), rate_change→hourlyRateMinor (validated against the active pricing_bands row for the subject's level/currency), schedule_change→>=1 slot. **contract_cancellation** (Phase D) takes no contractSubjectId (optional `reason`); allowed on a **confirmed** contract in 'pending'|'trial'|'active' (rejects a second open cancellation). On the counter-party's approval the contract is cancelled: future scheduled/reminded sessions are cancelled and every pesewa not owed for delivered work is refunded to refund_clearing. **No penalty**, whoever cancels and whenever (decision 2026-11 — the one-lesson fee for a family cancelling after the trial went with the trial). To stop at the end of the month without asking, see `POST /contracts/:id/stop`. Delivered (settled/verified/logged) sessions are untouched. Records an 'amendment_proposed' notification to the counter-party and an 'amendment.proposed' audit_log entry. Amendment is created with status='proposed'.

#### `GET` /contracts/:contractId/amendments

Lists all amendments for a contract, newest first.

**Auth:** JWT (parent or teacher role; caller must be a party to the contract)

**Request:** _none_

**Response:** `ContractAmendmentDto[]`

**Notes:** Caller must be a party to the contract (else 403); contract must exist (else 404). Ordered by createdAt DESC.

#### `GET` /amendments/:id

Fetches a single contract amendment by id.

**Auth:** JWT (parent or teacher role; caller must be a party to the amendment's contract)

**Request:** _none_

**Response:** `ContractAmendmentDto`

**Notes:** 404 if the amendment is not found; 403 if the caller is not a party to the parent contract.

#### `POST` /amendments/:id/respond

Counter-party approves or rejects a proposed amendment; approval applies the change to the contract.

**Auth:** JWT (parent or teacher role; caller must be the counter-party, i.e. NOT the proposer)

**Request:**

```ts
{ decision: 'approve'|'reject' }
```

**Response:**

```ts
ContractAmendmentDto (status 'applied' on approve, 'rejected' on reject; respondedBy/respondedAt set, appliedAt set on approve)
```

**Notes:** 200 OK. Amendment must still be 'proposed' (else 400); caller must be a party (else 403) and must NOT be the proposing party (else 403). On approve, applies the change and mutates state: mode_change → sets contract_subjects.mode + flips FUTURE scheduled sessions of that subject; rate_change → future-only rate update (funded month keeps its amount); schedule_change → replaces contract_schedules, deletes future scheduled sessions, and regenerates over a rolling 28-day horizon. Records an 'amendment_responded' notification to the proposer and an 'amendment.approved'/'amendment.rejected' audit_log entry.

#### `POST` /amendments/:id/withdraw

Proposing party withdraws their own still-open amendment.

**Auth:** JWT (parent or teacher role; caller must be the proposing party)

**Request:** _none_

**Response:** `ContractAmendmentDto (status 'cancelled')`

**Notes:** 200 OK. Only the proposing party (requestedBy) may withdraw (else 403); amendment must still be 'proposed' (else 400). Sets status='cancelled' and records an 'amendment.cancelled' audit_log entry. No counter-party notification.

### Trust & safeguarding

#### `POST` /reviews/:id/report

Reports a review showing on a tutor's profile — Apple guideline 1.2 (ReviewModerationService.report).

**Auth:** JWT + roles `parent`, `teacher`

**Request:**

```ts
{ reason: 'abusive'|'personal_details'|'not_genuine'|'spam'|'other' }
```

**Response:**

```ts
{ reported: boolean }  // false when this person had already reported it and Sua has not decided yet
```

**Notes:** Returns 200 (@HttpCode). A tutor may report reviews **about themselves** (403 otherwise); a parent may report any review they can see, but **not their own** (400). A hidden or unknown review is 404 — it is shown nowhere, so there is nothing to report. **A report never takes a review down by itself:** the tutor is the subject of every review, so letting a report hide one would let them remove every critical review of themselves; an admin decides. Reasons only, no free text — the reviewer can read the review, and a typed note would be a second copy of what it says that nothing erases. Stored as an `audit_log` row `review.reported` (no schema change). The **first** report on a review since its last decision pages the admins with `ops_review_reported` (critical → SMS fallback, since admins have no app to read an in-app alert in); later reports on the same review do not page again.

#### `POST` /welfare-reports

Raises a welfare concern about a **child or household** — the path every tutor's signed child-safety declaration promises (WelfareReportsService.create).

**Auth:** JWT + roles `teacher`, `parent`, `admin`, `super_admin`

**Request:**

```ts
{ category: 'welfare'|'safety'|'neglect'|'other', detail: string /* 10–4000 chars */, contractId?: string, wardId?: string }
```

**Response:**

```ts
WelfareReportDto { id, reporterId, reporterName, contractId: string|null, wardId: string|null, wardName: string|null, category, status: 'open'|'reviewing'|'resolved', assignedTo: string|null, outcome: null, createdAt, resolvedAt: null }
```

**Notes:** Returns 201. **A separate table from `conduct_complaints`, deliberately** (migration `0010`): that pipeline is strictly teacher-as-subject (`teacher_id NOT NULL`) and drives the tutor auto-pause, whereas a tutor reporting what they saw in a home is the *opposite* subject relationship — recording it there would make the **reporter** the subject of a safeguarding case. `contractId`/`wardId` are optional because a reporter must never be blocked by a field they cannot fill. **Triage is ALERT-ONLY:** filing pages the admins (`ops_welfare_report`, critical → SMS fallback) for same-day review and changes nothing else — **no auto-pause** (suspending a family's tutoring on one unverified report could cut a child off from the adult who noticed something) and **the parent is NOT notified** (in a genuine case they may be the subject of the concern). `detail` is **encrypted at rest** (AES-256-GCM, the same helper as Ghana Card numbers) and `MinLength(10)` because an empty "concern" burns a same-day escalation and tells the reviewer nothing. The audit row records *that* a report was filed, never its contents.

#### `GET` /welfare-reports/me

The reporter's own history — confirmation a concern was received and reviewed (WelfareReportsService.listMine).

**Auth:** JWT + roles `teacher`, `parent`, `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
WelfareReportDto[]  // WITHOUT `outcome` and `assignedTo`; never `detail`
```

**Notes:** **`outcome` and `assignedTo` are deliberately withheld.** `referred_externally` would tell a tutor that Sua reported this family to an outside agency — and that tutor is in the family's home twice a week; `supported` discloses that the family is receiving intervention. The reviewing admin is not the reporter's business either. The ward's **first name IS** resolved: it is a child they already teach, it discloses nothing new, and with two reports open it is the only way to tell them apart. The clients render status in the reporter's words (`open` → "Received", `resolved` → "Reviewed"), since "open" is queue language.


#### `POST` /sessions/:sessionId/dispute

A contract party (parent or teacher) opens a dispute on a logged/verified session, transitioning it to 'disputed' (freezing auto-settlement) and auto-snapshotting evidence.

**Auth:** JWT (parent or teacher role) — class-level @Roles('parent','teacher')

**Request:**

```ts
{ reason: string }  // 3–2000 chars
```

**Response:**

```ts
DisputeDetailDto { id: string, contractId: string, sessionId: string|null, raisedBy: string, raisedRole: 'parent'|'teacher'|'admin', reason: string, status: DisputeStatus ('open'|'evidence_gathering'|'under_review'|'resolved'|'withdrawn'), resolution: DisputeResolution ('full_refund'|'partial_refund'|'teacher_favour'|'none'), refundMinor: number, resolvedBy: string|null, rulingNote: string|null, createdAt: string, resolvedAt: string|null, evidence: DisputeEvidenceDto[] }  // DisputeEvidenceDto { id: string, evidenceType: string, refId: string|null, snapshot: Record<string,unknown>, createdAt: string }
```

**Notes:** Returns 201 Created. Only callable by a party of the session's contract (partyOf → 403 if neither parent nor teacher). Session must be 'logged' or 'verified' else 400; a second active dispute on the same session is rejected 400. Side effects: transitions session logged/verified→disputed (writes a 'dispute_opened' session_event), auto-snapshots evidence (session_log + check-in events + masked message thread + raiser statement), notifies the counterparty ('dispute_opened'), and writes an audit_log ('dispute.opened'). Money settled at admin resolution only (refundMinor starts 0).

#### `GET` /disputes/mine

Lists all disputes on the caller's own contracts (as parent or teacher), newest first, without evidence.

**Auth:** JWT (parent or teacher role) — class-level @Roles('parent','teacher')

**Request:** _none_

**Response:**

```ts
DisputeDto[]  // each: { id, contractId, sessionId: string|null, raisedBy, raisedRole: 'parent'|'teacher'|'admin', reason, status: DisputeStatus, resolution: DisputeResolution, refundMinor: number, resolvedBy: string|null, rulingNote: string|null, createdAt: string, resolvedAt: string|null }
```

**Notes:** Ordered by createdAt DESC. Returns [] if the caller has no contracts. Summary rows only — no evidence array (that is on the detail route).

#### `GET` /disputes/:id

Returns full dispute detail (including the evidence snapshot list) if the caller is a party to the dispute's contract.

**Auth:** JWT (parent or teacher role) — class-level @Roles('parent','teacher')

**Request:** _none_

**Response:**

```ts
DisputeDetailDto { ...DisputeDto fields, evidence: DisputeEvidenceDto[] (ordered createdAt ASC) }
```

**Notes:** 404 if the dispute id is unknown. Service's detailFor allows admin/super_admin to bypass the party check, but this controller is @Roles('parent','teacher') only, so in practice 403 is thrown for a non-party caller. :id is validated by ParseUUIDPipe (400 on malformed UUID).

#### `POST` /disputes/:id/evidence

A party adds a free-text statement to an active dispute; the first statement moves the dispute from 'open' to 'evidence_gathering'.

**Auth:** JWT (parent or teacher role) — class-level @Roles('parent','teacher')

**Request:**

```ts
{ statement: string }  // 1–4000 chars
```

**Response:** `DisputeDetailDto  // updated dispute with the new statement appended to evidence[]`

**Notes:** Returns 200 OK (explicit @HttpCode(200), not 201). 403 if the caller is not a party (parentId/teacherId) to the dispute's contract; 400 if the dispute is already closed (status not in open|evidence_gathering|under_review); 404 if the dispute is unknown. Persists a DisputeEvidence row (evidenceType='statement', snapshot={statement, by:userId}). No ledger effect.

#### `POST` /disputes/:id/withdraw

The party who raised the dispute withdraws it; a session-scoped dispute returns the session to 'verified' so it settles normally.

**Auth:** JWT (parent or teacher role) — class-level @Roles('parent','teacher')

**Request:** _none_

**Response:** `DisputeDetailDto  // dispute now status='withdrawn' with resolvedAt set`

**Notes:** Returns 200 OK (explicit @HttpCode(200)). Only the raiser (raisedBy === userId) may withdraw, else 403; 400 if the dispute is already closed; 404 if unknown. Side effects: sets status='withdrawn' + resolvedAt; if the session is still 'disputed' transitions it back to 'verified' (writes a 'verified' session_event, sets verifiedAt if unset); notifies the counterparty ('dispute_withdrawn'); writes an audit_log ('dispute.withdrawn').

#### `POST` /conduct/complaints

Files a conduct/welfare complaint about a teacher, records it, and hands it to the safeguarding evaluator which applies the two-tier auto-pause policy.

**Auth:** JWT (roles: parent, teacher, admin, super_admin) — JwtAuthGuard + RolesGuard

**Request:**

```ts
{ teacherId: string /* UUID */, category: 'conduct'|'welfare'|'safety'|'inappropriate', detail?: string /* max 4000 */ }
```

**Response:**

```ts
ConductComplaintDto { id: string, teacherId: string, complainantId: string|null, category: string, detail: string|null, isWelfare: boolean, createdAt: string } (HTTP 201)
```

**Notes:** Returns 404 if teacherId is not a user with role='teacher'. Sets isWelfare=true for 'welfare'/'safety' categories (same-day senior escalation, freezes teacher contracts); writes an audit_log 'complaint.created' row; then calls SafeguardingService.evaluate — 3 conduct complaints in 30 days auto-pauses the teacher (dropped from discovery, new bookings blocked). complainantId is the caller's JWT userId.

### Communications

#### `GET` /me/conversations

Lists the caller's per-contract conversation threads, each with its most recent message and the caller's unread count.

**Auth:** JWT (parent or teacher role) — @Roles('parent','teacher')

**Request:** _none_

**Response:**

```ts
ConversationListItem[] — each { id: string, contractId: string, createdAt: string, lastMessage: MessageDto | null, unreadCount: number } where MessageDto = { id: string, conversationId: string, senderId: string, body: string, readAt: string | null, createdAt: string }
```

**Notes:** Threads are the conversations for every contract where the user is parentId or teacherId; returns [] when the user is party to no contracts. Ordered by conversation createdAt DESC. No pagination.

#### `GET` /contracts/:contractId/messages

Returns the full message thread for a contract, auto-creating the conversation if one does not yet exist.

**Auth:** JWT (parent or teacher role) — @Roles('parent','teacher'); caller must be a party to the contract

**Request:** `— (path: contractId: string (UUID, ParseUUIDPipe))`

**Response:**

```ts
MessagesResponse — { conversation: ConversationDto { id: string, contractId: string, createdAt: string }, messages: MessageDto[] { id: string, conversationId: string, senderId: string, body: string, readAt: string | null, createdAt: string } }
```

**Notes:** 403 ForbiddenException if caller is neither the contract's parent nor teacher; 404 NotFoundException if the contract does not exist. Messages ordered createdAt ASC. Conversation lazily created via getOrCreate.

#### `POST` /contracts/:contractId/messages

Sends a message on the contract thread; the body is PII-masked server-side before storage and the counter-party is notified.

**Auth:** JWT (parent or teacher role) — @Roles('parent','teacher'); caller must be a party to the contract

**Request:**

```ts
{ body: string }  // SendMessageDto: @IsString, 1–4000 chars (MinLength 1, MaxLength 4000)
```

**Response:**

```ts
MessageDto — { id: string, conversationId: string, senderId: string, body: string, readAt: string | null, createdAt: string }
```

**Notes:** HTTP 201 Created (@HttpCode). Body run through maskPii() (redacts Ghana/E.164 phones + emails to '••••') before persistence — stored/returned body is the masked text. Records a queued 'message_received' notification for the other party (recipient = the party who is not the sender). 403/404 as on the GET. Conversation auto-created.

#### `POST` /contracts/:contractId/messages/read

Marks every message in the thread not sent by the caller as read (sets read_at = now()).

**Auth:** JWT (parent or teacher role) — @Roles('parent','teacher'); caller must be a party to the contract

**Request:** `— (path: contractId: string (UUID))`

**Response:** `204 No Content`

**Notes:** HTTP 204 (@HttpCode). No-op (still 204) if no conversation exists for the contract. 403 if not a party; 404 if contract not found. Updates only rows where sender_id != caller AND read_at IS NULL.

#### `GET` /me/notifications

Lists the signed-in user's own notification inbox, newest-first (NotificationsService.listForUser).

**Auth:** JWT (any authenticated user)

**Request:** _none_

**Response:**

```ts
NotificationDto[] where NotificationDto = { id: string, channel: NotificationChannel, template: string, payload: Record<string, unknown>, status: NotificationStatus, createdAt: string, sentAt: string | null }
```

**Notes:** Rows ordered by createdAt DESC, scoped to the caller's userId. NotificationChannel = 'push'|'sms'|'in_app'|'email'|'ussd'; NotificationStatus = 'queued'|'sent'|'delivered'|'failed'|'read'. No pagination.

#### `POST` /me/notifications/:id/read

Marks one of the caller's notifications as read, setting its status to 'read' (NotificationsService.markRead).

**Auth:** JWT (any authenticated user)

**Request:** `— (path param :id is a UUID; no body)`

**Response:** `204 No Content`

**Notes:** Returns 204 (@HttpCode NO_CONTENT). :id validated by ParseUUIDPipe (400 on non-UUID). Update is scoped to { id, userId }, so it is idempotent and a no-op if the notification is not owned by / not found for the caller.

#### `GET` /me/progress-summaries

Every monthly progress report across the caller's own contracts, newest period first (ProgressSummaryService.listForParty).

**Auth:** JWT + roles `parent`, `teacher`

**Request:** _none_ — the party is resolved from the JWT

**Response:**

```ts
ProgressSummaryDto[] {
  id, contractId, wardId,
  periodStart: 'YYYY-MM-DD', periodEnd: 'YYYY-MM-DD',
  sessionsCompleted: number, avgEngagement: number|null,
  summary: { topics: string[], homework: string[], narrative: string },
  generatedAt: string,
  wardName?: string|null        // the child's FIRST name, batched server-side
}
```

**Notes:** **Role-aware** — a parent gets their contracts, a tutor gets theirs. It was parent-only, and `GET /contracts/:contractId/progress-summaries` (which does admit a teacher) had **no client at all**, so the tutor who writes the session logs these are rolled up from could never see the result: a parent could quote a report back at them with nowhere to look it up, and thin logs produced a thin report with no feedback loop saying so. **No new disclosure either way** — a summary is about a child the tutor already teaches, built from words the tutor themselves wrote. `wardName` is resolved in one batched lookup (never per row) because `GET /parents/me/wards` is parent-only and always will be; **first name only**, the same rule `SessionDto.wardName` follows. Returns `[]` when the caller has no contracts. Read-only — rows are pre-generated by the scheduled `progress` job, which notifies **both** parties (`progress_summary_ready`, non-critical so it stays in-app and never spends the SMS minute-budget interactive OTP logins share).

#### `GET` /contracts/:contractId/progress-summaries

Lists the monthly progress summaries for one contract, visible to that contract's parent or teacher (or any admin), newest period first.

**Auth:** JWT — @Roles('parent','teacher','admin','super_admin'); service further restricts to the contract's parent or teacher, or any admin

**Request:** `— (path param contractId: string UUID via ParseUUIDPipe; no body/query)`

**Response:**

```ts
ProgressSummaryDto[] where ProgressSummaryDto = { id: string, contractId: string, wardId: string, periodStart: string (YYYY-MM-DD), periodEnd: string (YYYY-MM-DD), sessionsCompleted: number, avgEngagement: number | null, summary: { topics: string[], homework: string[], narrative: string }, generatedAt: string (ISO) }
```

**Notes:** contractId must be a valid UUID (ParseUUIDPipe → 400 otherwise). Service ProgressSummaryService.listForContract 404s if the contract is missing and 403s ('Not a party to this contract') if a non-admin caller is neither the contract's parentId nor teacherId. Ordered by periodStart DESC. Read-only, no pagination.

### Compliance (Act 843)

#### `GET` /me/consents/status

Whether the caller still needs to accept a revised legal document (ReconsentService.status).

**Auth:** JWT (any authenticated user)

**Request:** _none_

**Response:**

```ts
ConsentStatusDto {
  upToDate: boolean,                       // true → the app proceeds straight to its tabs
  outdated: OutdatedConsentDto[]           // [{ type: 'terms'|'privacy'|'child_data', title, currentVersion, acceptedVersion: string|null,
                                           //    wards?: [{ wardId, firstName, acceptedVersion: string|null }] }]  // child_data only
}
```

**Notes:** Both apps call this once per launch and gate their tab stack on it. A consent is stored **per (type, version) and never updated in place** — the history of what someone agreed to is the record's whole point — so "outstanding" means the published version has moved past the newest one this user granted. Versions are ISO dates so the **max** is taken, not the newest row (an out-of-order backfill must not read as a downgrade); withdrawn consents do not count. **`child_data` is judged per child** (decision 3B): it is listed only for a parent with children, and only while at least one child's newest consent (`on_behalf_of_ward`) is behind `POLICY_VERSION_CHILD_DATA`; `wards` names those children, first names only, oldest child first. `child_safety` is published but is deliberately **not** in this set: tutors sign it per version through verification (`safety_declarations`), so including it would put it in front of every parent too. The client gate **fails open** — while this is loading or failing, the app runs normally, because blocking a signed-in user behind a network call would turn a dropped connection into "the app is broken".

#### `POST` /me/consents/reaccept

Accepts the revised documents, writing a fresh consent row per type at the currently published version (ReconsentService.reaccept).

**Auth:** JWT (any authenticated user)

**Request:**

```ts
{ types: ('terms'|'privacy'|'child_data')[] }  // non-empty
```

**Response:**

```ts
ConsentStatusDto  // the post-acceptance state, which the client seeds straight into its cache
```

**Notes:** Returns 200 (@HttpCode). **Every outstanding type must be named** — accepting revised Terms while declining the revised Privacy Policy is not a state the product has, so a partial accept is **400**. Idempotent on retry. Accepting `child_data` writes **one row per child listed in `wards`**, each naming that child, so the record says which child the agreement was for; the rows and the `user.consents_reaccepted` audit row commit in one transaction. The response is the new status so the gate cannot flash back over the app the user just unlocked.

#### `GET` /me/account/deletion-check

Pre-flight for self-serve deletion: can this account be deleted, and if not, who can clear each blocker (DataRightsService.checkAccountDeletion).

**Auth:** JWT (any authenticated user)

**Request:** _none_

**Response:**

```ts
AccountDeletionCheckDto {
  canDelete: boolean,
  blockers: [{
    code: 'live_contracts'|'wallet_balance'|'pending_payouts'|'open_disputes',
    message: string,                        // safe to show in-app
    resolution: 'you'|'waiting'|'support',  // who can actually clear it
    count?: number,
    amountMinor?: number                    // wallet_balance only, pesewas
  }]
}
```

**Notes:** Four outstanding-obligation guards — live contracts (`pending|trial|active|suspended`), an unwithdrawn `teacher_wallet` balance, in-flight payouts (`requested|processing`), and open disputes. **`resolution` is decided per case, not per code**: withdrawing a dispute is raiser-only and nothing times a dispute out, so a dispute the *other* party opened is `support` (Sua finishes it via the admin erase path) while the caller's own is `you`. `pending_payouts` is `waiting` — a transfer settles or fails on its own. A right the user cannot exercise, and is not told how to exercise, is not a right; the app shows a **Get help** action for any `support` blocker.

#### `POST` /me/account/delete

Deletes the caller's own account — anonymize-and-preserve-ledger (DataRightsService.deleteOwnAccount).

**Auth:** JWT (any authenticated user) — **admin/super_admin are refused (403)**

**Request:** _none_

**Response:**

```ts
EraseUserResponse { userId: string, scrubbed: Record<string, number> }  // rows anonymized per table
```

**Notes:** Returns 200 (@HttpCode). Required by Apple 5.1.1(v) / Play data-deletion. Re-runs the four guards and **409s** with the blockers if any hold — refusing is always the safe direction, because erasure is irreversible and must never strand money. Staff are **403** (provisioned out-of-band, so another admin's job). Same erasure as the admin path: PII is scrubbed across users / teacher & parent profiles / wards / referees / contract lesson locations, KYC document rows and storage objects are deleted, consents are withdrawn and `status` becomes `deactivated` — while ledger, session and payment rows are **kept** so the books still reconcile. Because the JWT guard rejects a non-active user, deletion also signs the user out everywhere.

#### `GET` /me/data-export

Exports the calling user's Act 843 DSAR bundle — their user record, teacher/parent profile, wards, consents, plus the sessions/payments/reviews tied to their contracts — never including the Ghana Card ciphertext or blind index.

**Auth:** JWT (any authenticated user)

**Request:** _none_

**Response:**

```ts
DataExportDto = { generatedAt: string, user: { id: string, role: UserRole, phoneE164: string|null, email: string|null, fullName: string|null, status: string, createdAt: string }, teacherProfile: Record<string,unknown>|null (Ghana Card fields stripped), parentProfile: Record<string,unknown>|null, wards: Record<string,unknown>[], consents: ConsentRecordDto[] { consentType: string, policyVersion: string, granted: boolean, onBehalfOfWard: string|null, grantedAt: string, withdrawnAt: string|null }, sessions: { id, status, scheduledStart }[], payments: { id, type, status, amountMinor }[], reviews: { id, rating, comment }[] }
```

**Notes:** DSAR self-service export. safeTeacherProfile() strips ghanaCardNumber + ghanaCardBlindIndex; sessions/payments/reviews are trimmed subsets (not full rows). amountMinor is pesewas. 404 if the user is not found.

#### `POST` /me/consents/:type/withdraw

Withdraws the caller's currently-active consent of the given type by stamping withdrawnAt on all matching non-withdrawn consent rows. Only a consent that can stand on its own (`WITHDRAWABLE_CONSENT_TYPES`: `kyc_processing`) is withdrawn here.

**Auth:** JWT (any authenticated user)

**Request:**

```ts
path: { type: 'terms'|'privacy'|'kyc_processing'|'child_data' }; no body
```

**Response:**

```ts
{ withdrawn: number }
```

**Notes:** Returns HTTP 200 (explicit @HttpCode). 400 BadRequest if :type is not a known consent type, and 400 for `marketing` — a value the schema permits but Sua never asks for, so there is nothing to withdraw. **409 for `terms`/`privacy`** with `{ message, route: 'close_account' }` (decision 4B): Sua can't run an account without them, and a bare withdrawal only locked the app behind the re-consent gate, whose one exit was to accept again — closing the account (`POST /me/account/delete`) is the withdrawal, and erasure marks every consent withdrawn. **409 for `child_data`** with `{ message, route: 'remove_child' }` (decision 3B): a child's details can't be kept without it, so the route is removing the child (`DELETE /parents/me/wards/:id`, which ends that child's consent) or closing the account. `withdrawn` = number of consent rows updated; a type the caller never consented to, or a second tap, returns `{ withdrawn: 0 }`. A `compliance.consent_withdrawn` audit_log row (actor = the caller) is written only when at least one row was actually withdrawn.

---

## Teacher

Require a JWT with the `teacher` role. Onboarding/verification, profile, availability, subjects, KYC, and the teacher wallet + payouts.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/teachers/me` | Returns the authenticated teacher's own onboarding profile, lazily creating a fresh 'registered' profile row on first access. |
| `GET` | `/teachers/me/status` | Returns a compact Gate-2 completeness checklist driving the 'what's left to submit' onboarding UI. |
| `PUT` | `/teachers/me/profile` | Partial-updates the teacher's Gate-1 profile fields (and fullName on the user row), writing an audit record. |
| `PUT` | `/teachers/me/availability` | Teacher self-pause/resume: toggles accepting_bookings to hide from discovery and block new bookings without touching existing contracts. |
| `GET` | `/teachers/me/availability/windows` | The teacher's recurring weekly availability windows: `TeacherAvailabilityWindow[]` ({ weekday 0–6, startTime 'HH:MM', endTime 'HH:MM' }). |
| `PUT` | `/teachers/me/availability/windows` | Replace the teacher's weekly availability windows. Body `{ windows: TeacherAvailabilityWindow[] }` (validated: HH:MM, end>start, no same-day overlap). Setting ≥1 window is what makes an approved teacher bookable — with none they stay out of discovery. |
| `POST` | `/teachers/me/subjects` | Adds or updates (upsert on subjectId) a subject the teacher offers with a per-subject hourly rate validated against the level's active pricing band. |
| `DELETE` | `/teachers/me/subjects/:id` | Removes a subject from the teacher's profile by its teacher_subjects row id. |
| `PUT` | `/teachers/me/ghana-card` | Captures the teacher's Ghana Card PIN (AES-256-GCM encrypted + HMAC blind index), enforcing one-card-per-teacher and recording KYC-processing consent. |
| `POST` | `/teachers/me/documents` | Registers a KYC document object-store key (previously uploaded via POST /storage/uploads); a still-pending same-type doc is superseded in place, otherwise a new history row is created. |
| `POST` | `/teachers/me/references` | Adds a referee (name, phone, relationship) to the teacher's profile. |
| `POST` | `/teachers/me/safety-declaration` | Records the teacher's signed Child-Safety & Code-of-Conduct declaration, requiring the submitted version to match the platform's current policy version. |
| `POST` | `/teachers/me/submit` | Submits the completed profile for admin review, transitioning verification_status to documents_submitted and recording the transition (System-Sentinel as actor). |
| `POST` | `/sessions/:id/arrive` | Teacher marks arrival at an in-person session and mints a single-use HMAC open check-in token (nonce) for the parent/ward to scan. |
| `POST` | `/sessions/:id/scan-close` | Teacher scans the parent's close-code nonce to close an open in-person session, computing duration. |
| `POST` | `/sessions/:id/virtual-close` | Teacher closes an open virtual session (no scan), computing duration. |
| `POST` | `/sessions/:id/no-access` | Teacher reports the parent/ward was not available, moving the session to the no_access edge state. |
| `POST` | `/sessions/:id/log` | Teacher submits the post-session log (topics, engagement, homework), moving the session to logged. |
| `GET` | `/wallet/me` | Returns the authenticated teacher's wallet: current balance plus the 50 most recent ledger transactions with all their entries (legs). |
| `GET` | `/wallet/me/payout-preferences` | Returns the teacher's payout preferences, falling back to defaults if none saved. |
| `PUT` | `/wallet/me/payout-preferences` | Upserts the teacher's payout preferences (auto-withdraw toggle, threshold, MoMo number/channel) and returns the merged result. |
| `GET` | `/wallet/me/payouts` | Lists all of the teacher's payouts (withdrawals), newest requested first. |
| `POST` | `/wallet/me/payouts` | Requests a withdrawal to MoMo: validates balance, creates the payout, and attempts the transfer once via the payout provider. |
| `POST` | `/storage/uploads` | Mints a presigned PUT URL for a verification document or profile photo, with the file's type and size signed into it (10 MB limit, 30 links a day). |

### Teachers

#### `GET` /teachers/me/availability/windows

The tutor's recurring weekly availability (TeachersService.getAvailabilityWindows).

**Auth:** JWT + role `teacher`

**Request:** _none_

**Response:**

```ts
TeacherAvailabilityWindow[]  // [{ weekday: 0-6 (Sun=0), startTime: 'HH:MM', endTime: 'HH:MM' }]
```

**Notes:** Distinct from `PUT /teachers/me/availability`, which is the accepting-new-bookings toggle. Stored in `teacher_availability` (migration `0008`), unique per (teacher, weekday, start), `end > start`.

#### `PUT` /teachers/me/availability/windows

Replaces the tutor's weekly availability (TeachersService.setAvailabilityWindows).

**Auth:** JWT + role `teacher`

**Request:**

```ts
{ windows: [{ weekday: number /* 0-6 */, startTime: 'HH:MM', endTime: 'HH:MM' }] }
```

**Response:**

```ts
TeacherProfileDto  // including the refreshed availabilityWindows
```

**Notes:** **Replace-all**, validated and applied in one transaction. **A tutor with zero windows is hidden from discovery** (`enrichPublic` skips them, on top of approved + active + accepting + ≥1 priced level), so setting availability is a required post-approval step — without it they are unbookable and, before the visibility card existed, never found out why. The slot maths lives in shared `availability.ts` (`slotWithinWindows`, `slotsOverlap`, `validateAvailabilityWindows`) so the parent's booking picker and the API's booking validation apply exactly the same rule; `timeToMinutes` accepts both `'HH:MM'` and the DB's `'HH:MM:SS'`.

#### `GET` /teachers/me/levels

The tutor's per-level session rates (TeachersService.getLevels).

**Auth:** JWT + role `teacher`

**Request:** _none_

**Response:**

```ts
TeacherLevelDto[]  // [{ levelId: number, levelCode: string, levelName: string, hourlyRateMinor: number, currency: string }]
```

**Notes:** Under the per-session/per-level model (migration `0009`) a lesson is billed **once per session at the tutor's level rate × session hours**, not per subject — so `teacher_levels` is both the price and the set of levels the tutor teaches, and it is what discovery matches on. `teacher_subjects` are *strengths* (rate always 0).

#### `PUT` /teachers/me/levels

Replaces the tutor's per-level rates (TeachersService.setLevels).

**Auth:** JWT + role `teacher`

**Request:**

```ts
{ levels: [{ levelId: number, hourlyRateMinor: number /* pesewas */, currency?: string /* default GHS */ }] }
```

**Response:**

```ts
TeacherProfileDto  // including the refreshed levels
```

**Notes:** **Replace-all in one transaction.** A duplicate `levelId` → 400. Each rate is validated against the **active `pricing_bands` row for that level**, and the error is formatted in Cedis via the shared `formatMinor` ("between GH₵70.00 and GH₵120.00 per hour") — it once reported the band in minor units against a field that takes Cedis, so a tutor read "4000–5000", typed it, and looped on the same error forever. **Gate-2 submission gates on ≥1 priced level** (`hasLevels`), not on subjects, and a tutor with zero priced levels is skipped by discovery. Writes a `teacher.levels_set` audit row.

#### `DELETE` /teachers/me/references/:id

Removes one of the tutor's referees (TeachersService.removeReference).

**Auth:** JWT + role `teacher`

**Request:** _none_

**Response:** 204 No Content

**Notes:** 404 if the reference is not theirs. Mirrors `DELETE /teachers/me/subjects/:id`. The onboarding shows referees as removable cards and hides the add form once `MIN_TEACHER_REFERENCES` (2) are provided — removing one brings it back, so this is how a referee is *replaced* before submission.


#### `GET` /teachers/me

Returns the authenticated teacher's own onboarding profile, lazily creating a fresh 'registered' profile row on first access.

**Auth:** JWT (teacher role) — JwtAuthGuard + RolesGuard @Roles('teacher')

**Request:** _none_

**Response:**

```ts
TeacherProfileDto { userId: string, fullName: string|null, phoneE164: string|null, capability: 'in_person'|'virtual'|'both', languages: string[], bio: string|null, yearsExperience: number|null, serviceGeohash5: string|null, serviceRadiusKm: number, photoUrl: string|null, acceptingBookings: boolean, verificationStatus: TeacherVerifStatus, approvedAt: string|null, rejectedReason: string|null, ratingAvg: number, completedSessions: number, hasGhanaCard: boolean, safetyDeclarationSigned: boolean, kycConsentGranted: boolean, subjects: TeacherSubjectDto[], documents: TeacherDocumentDto[], references: TeacherReferenceDto[], badges: TeacherBadgeDto[], availabilityWindows: TeacherAvailabilityWindow[] }
```

**Notes:** Self view only — document downloadUrl is NOT included (admin-only); Ghana Card number is never returned (hasGhanaCard boolean only). Side effect: auto-provisions the profile row if absent.

#### `GET` /teachers/me/status

Returns a compact Gate-2 completeness checklist driving the 'what's left to submit' onboarding UI.

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
TeacherVerificationStatusDto { verificationStatus: TeacherVerifStatus, rejectedReason: string|null, checklist: { hasProfile: boolean, hasSubjects: boolean, hasGhanaCard: boolean, requiredDocuments: { docType: DocumentType, uploaded: boolean, status: DocumentStatus|null }[], referencesProvided: number, safetyDeclarationSigned: boolean, kycConsentGranted: boolean, canSubmit: boolean }, documentNotes: { docType: DocumentType, status: DocumentStatus, reviewNote: string|null }[] }
```

**Notes:** canSubmit requires: ≥1 subject, Ghana Card captured, all REQUIRED_TEACHER_DOCUMENTS uploaded (not rejected), ≥2 references, signed current-version safety declaration, and kyc_processing consent. documentNotes lists rejected-document reviewer notes.

#### `PUT` /teachers/me/profile

Partial-updates the teacher's Gate-1 profile fields (and fullName on the user row), writing an audit record.

**Auth:** JWT (teacher role)

**Request:**

```ts
UpdateTeacherProfileDto { fullName?: string(≤160), capability?: 'in_person'|'virtual'|'both', languages?: string[](≤10, each ≤40), bio?: string(≤2000), yearsExperience?: number(0–80), serviceGeohash5?: string(≤12), serviceRadiusKm?: number(1–200), photoUrl?: string(≤1024) }
```

**Response:** `TeacherProfileDto (same shape as GET /teachers/me)`

**Notes:** All fields optional (partial update). fullName is written to the users table, not teacher_profiles. serviceGeohash5 is coarse ~5km only (privacy §2.4). Emits audit action teacher.profile_updated.

#### `PUT` /teachers/me/availability

Teacher self-pause/resume: toggles accepting_bookings to hide from discovery and block new bookings without touching existing contracts.

**Auth:** JWT (teacher role)

**Request:**

```ts
SetAvailabilityDto { acceptingBookings: boolean }
```

**Response:** `TeacherProfileDto (same shape as GET /teachers/me)`

**Notes:** When false: teacher is filtered out of GET /teachers + GET /teachers/:id and rejected for new bookings; existing contracts/sessions unaffected. Distinct from safeguarding users.status='suspended'. Emits audit teacher.bookings_paused / teacher.bookings_resumed.


#### `PUT` /teachers/me/photo

Submits a profile photo for review. The tutor's already-approved photo, if any, stays live and public until this one is approved.

**Auth:** JWT + `@Roles('teacher')`

**Request:**

```ts
SetTeacherPhotoRequest — {
  key: string          // object key from POST /storage/uploads — NEVER a URL
  contentType: string  // must be in PROFILE_PHOTO_CONTENT_TYPES (jpeg/png/webp/heic/heif)
}
```

**Response:** `TeacherPhotoReviewDto — { status: 'none'|'pending'|'rejected', pendingPhotoUrl: string|null, pendingSince: string|null, reviewNote: string|null }`

**Notes:** Takes an object KEY, not a URL — this replaces `UpdateTeacherProfileDto.photoUrl`, which accepted any string and was emitted raw on the unauthenticated `GET /teachers`, so a tutor could have aimed every searching parent's browser at a host of their choosing. 400 unless the key is under `uploads/<callerUserId>/` and the content type is in the raster allowlist (`image/svg+xml` is refused: an SVG can carry script and is opened in an admin's browser during review). A re-submission replaces the one waiting and deletes the superseded object, and clears any previous rejection note. Admins are notified (`ops_teacher_photo_pending`); audit `teacher.photo_submitted`.

#### `DELETE` /teachers/me/photo

Withdraws the tutor's photo entirely — the approved one and anything awaiting review — and deletes both objects.

**Auth:** JWT + `@Roles('teacher')`

**Request:** _none_

**Response:** `TeacherPhotoReviewDto`

**Notes:** Families fall back to the tutor's initials. Audit `teacher.photo_removed`.
#### `POST` /teachers/me/subjects

Adds or updates (upsert on subjectId) a subject the teacher offers with a per-subject hourly rate validated against the level's active pricing band.

**Auth:** JWT (teacher role)

**Request:**

```ts
AddTeacherSubjectDto { subjectId: string(uuid), mode: 'in_person'|'virtual'|'both', hourlyRateMinor: number(int ≥0, pesewas), currency?: string(len 3, default 'GHS') }
```

**Response:** `TeacherProfileDto (same shape as GET /teachers/me)`

**Notes:** Returns HTTP 200 (not 201). Upserts on (teacherId, subjectId). hourlyRateMinor must fall within the active pricing_bands min/max for the subject's level in the given currency, else 400. currency is upper-cased. Emits audit teacher.subject_added.

#### `DELETE` /teachers/me/subjects/:id

Removes a subject from the teacher's profile by its teacher_subjects row id.

**Auth:** JWT (teacher role)

**Request:**

```ts
path: { id: string(uuid) } — ParseUUIDPipe
```

**Response:** `TeacherProfileDto (same shape as GET /teachers/me)`

**Notes:** :id is the teacher_subjects row id (not the catalog subjectId) and is scoped to the caller. 404 if the row isn't found on the caller's profile.

#### `PUT` /teachers/me/ghana-card

Captures the teacher's Ghana Card PIN (AES-256-GCM encrypted + HMAC blind index), enforcing one-card-per-teacher and recording KYC-processing consent.

**Auth:** JWT (teacher role)

**Request:**

```ts
SetGhanaCardDto { number: string — matches /^GHA-\d{9}-\d$/i, e.g. 'GHA-123456789-0' }
```

**Response:**

```ts
{ hasGhanaCard: true }
```

**Notes:** Number stored encrypted; blind index enforces uniqueness → 409 Conflict if already registered to another teacher. Raw number is never returned. First capture records Act-843 kyc_processing consent (POLICY_VERSION_KYC_PROCESSING — its own version, deliberately not the Privacy Policy's: a privacy revision for an unrelated reason must not supersede a purpose-specific consent that has no renewal flow) using the caller IP. Emits audit teacher.ghana_card_set.

#### `POST` /teachers/me/documents

**Refused (410).** The old two-step upload — a presigned link straight to storage, then this call with the object key. The file it registered reached storage unencrypted, so it is no longer accepted; documents go to `POST /teachers/me/documents/:docType`.

**Auth:** JWT (teacher role)

**Request:**

```ts
AddTeacherDocumentDto { docType: DocumentType, fileKey: string(≤512, must match /^uploads\//) }
```

**Response:**

```ts
// 410 { message: 'Please update the Sua Tutor app to upload documents. …' }
```

**Notes:** Kept so a build of the tutor app from before encryption gets a reason to update rather than a 404. Nothing is stored.

#### `POST` /teachers/me/documents/:docType

Uploads a verification document. The request body is the file itself (not JSON, not a form), with its type in `Content-Type`; the API encrypts it (AES-256-GCM, under `FIELD_ENCRYPTION_KEY`, bound to its storage key) before storing it under `kyc/<userId>/<uuid>`. A still-pending document of the same type is replaced in place and its old file deleted; a new upload after accept/reject creates a fresh row (keeps history).

**Auth:** JWT (teacher role)

**Request:**

```ts
// path: docType — DocumentType ('ghana_card_front'|'ghana_card_back'|'academic_certificate'|'ges_licence'|'degree_certificate'|'professional_cert')
// headers: Content-Type — one of UPLOAD_CONTENT_TYPES (parameters and case ignored), Content-Length ≤ UPLOAD_MAX_BYTES (10 MiB)
// body: the file's bytes
```

**Response:**

```ts
TeacherDocumentDto { id: string, docType: DocumentType, status: DocumentStatus ('pending'|'accepted'|'rejected'), reviewNote: string|null, uploadedAt: string, reviewedAt: string|null }
```

**Notes:** Returns HTTP 201. 400 for an unknown document type, a type Sua does not accept (checked before the body is read), or an empty file; 413 over the size limit (refused from `Content-Length` before anything is read). Counts against the same daily allowance as `POST /storage/uploads` (30 a day, 429 after), counted only once the file passes the checks. Emits audit `teacher.document_added` with `{ docType, encrypted: true }`.

#### `POST` /teachers/me/references

Adds a referee (name, phone, relationship) to the teacher's profile.

**Auth:** JWT (teacher role)

**Request:**

```ts
AddTeacherReferenceDto { refName: string(≤160), refPhone: string — matches /^[+0-9][0-9 ()-]{6,19}$/ (local 0XX or E.164), relationship: string(≤120) }
```

**Response:** `TeacherProfileDto (same shape as GET /teachers/me)`

**Notes:** Returns HTTP 200 (not 201). ≥2 references required before submit. Emits audit teacher.reference_added.

#### `POST` /teachers/me/safety-declaration

Records the teacher's signed Child-Safety & Code-of-Conduct declaration, requiring the submitted version to match the platform's current policy version.

**Auth:** JWT (teacher role)

**Request:**

```ts
SignSafetyDeclarationDto { policyVersion: string(≤40) }
```

**Response:**

```ts
{ signed: true, policyVersion: string }
```

**Notes:** Returns HTTP 200. 400 if policyVersion != POLICY_VERSION_CHILD_SAFETY. Idempotent — re-signing the same version is a no-op (no duplicate row). Signature IP captured. Emits audit teacher.safety_declaration_signed.

#### `POST` /teachers/me/submit

Submits the completed profile for admin review, transitioning verification_status to documents_submitted and recording the transition (System-Sentinel as actor).

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
TeacherVerificationStatusDto (same shape as GET /teachers/me/status, reflecting verificationStatus='documents_submitted')
```

**Notes:** Returns HTTP 200. Allowed only from 'registered' | 'more_info_required' | 'rejected' (else 400). A rejected teacher must wait TEACHER_REAPPLY_AFTER_DAYS=30 days (else 403). 400 with { message, checklist } if checklist.canSubmit is false. Writes a verification_reviews row with reviewerId=System-Sentinel (00000000-0000-0000-0000-000000000001) for reliable submission-time KPI. Emits audit teacher.submitted_for_review.

### Sessions

#### `POST` /sessions/:id/arrive

Teacher marks arrival at an in-person session and mints a single-use HMAC open check-in token (nonce) for the parent/ward to scan.

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
CheckinTokenResponse = { sessionId: string, kind: 'open'|'close' (here 'open'), nonce: string, expiresAt: string }
```

**Notes:** SessionsController. HTTP 200. Transitions status scheduled/reminded/teacher_arrived -> teacher_arrived and records qr_generated; rejects virtual sessions (open by dual-tap) and suspended contracts (403). Token TTL = CHECKIN_TOKEN_TTL_SECONDS; hash stored server-side, only the nonce is returned. **Check-in window (decision 2026-12):** refused with **400** ("Check-in opens today at 3:45pm, 15 minutes before the lesson starts.") earlier than `CHECKIN_OPENS_MINUTES_BEFORE` (15) minutes before `scheduledStart`. Re-showing the code from `teacher_arrived` is not held to it.

#### `POST` /sessions/:id/scan-close

Teacher scans the parent's close-code nonce to close an open in-person session, computing duration.

**Auth:** JWT (teacher role)

**Request:**

```ts
ScanDto { nonce: string, lat?: number, lng?: number, deviceId?: string }
```

**Response:** `SessionDto`

**Notes:** SessionsController. HTTP 200. Consumes the single-use close token (validates HMAC, expiry, not-yet-consumed); requires status 'open'; sets closedAt + durationMinutes and transitions -> closed (session_closed event).

#### `POST` /sessions/:id/virtual-close

Teacher closes an open virtual session (no scan), computing duration.

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:** `SessionDto`

**Notes:** SessionsController. HTTP 200. Requires mode 'virtual' and status 'open'; sets closedAt + durationMinutes and transitions -> closed.

#### `POST` /sessions/:id/no-access

Teacher reports the parent/ward was not available, moving the session to the no_access edge state.

**Auth:** JWT (teacher role)

**Request:**

```ts
NoAccessDto { note?: string }
```

**Response:** `SessionDto`

**Notes:** SessionsController. HTTP 200. Allowed only from scheduled/reminded/teacher_arrived; transitions -> no_access (parent_not_available event, note in payload) and queues a session_no_access notification to the parent. **Check-in window (decision 2026-12):** refused with **400** ("Check-in opens today at 3:45pm, 15 minutes before the lesson starts.") earlier than `CHECKIN_OPENS_MINUTES_BEFORE` (15) minutes before `scheduledStart`. It pays the tutor from the family's escrow, so it is held to the window from scheduled/reminded (not from teacher_arrived, which is already inside it). Settles at no_access_fee_bps in Phase 4.

#### `POST` /sessions/:id/log

Teacher submits the post-session log (topics, engagement, homework), moving the session to logged.

**Auth:** JWT (teacher role)

**Request:**

```ts
SubmitSessionLogDto { topicsCovered: string(<=2000), engagement: 1|2|3, homework?: string(<=2000), parentNotes?: string(<=2000) }
```

**Response:**

```ts
SessionLogDto = { sessionId: string, topicsCovered: string, engagement: number|null, homework: string|null, parentNotes: string|null, submittedAt: string }
```

**Notes:** SessionsController. HTTP 201. Requires status 'closed'; persists the log, transitions -> logged (log_submitted event), and queues a session_log_submitted notification to the parent. logged starts the Phase-4 dispute/settlement window.

### Wallet & money

#### `GET` /wallet/me/earnings

The tutor's earnings pipeline — what is coming in, not just what has settled (EarningsService.getEarnings).

**Auth:** JWT + role `teacher`

**Request:** _none_

**Response:**

```ts
TeacherEarningsDto {
  currency: string,
  availableMinor: number,            // settled, in teacher_wallet — withdrawable now
  inFlightMinor: number,             // delivered, not yet settled (closed/logged/verified) → net
  upcomingMinor: number,             // scheduled/reminded/teacher_arrived/open → net, projected
  thisMonthProjectedMinor: number,   // net of every earning session this calendar month, incl. settled
  escrowSecuredMinor: number         // net share of funded-but-unreleased escrow, capped at the pipeline it backs
}
```

**Notes:** Read-only; no ledger writes. It is a **server** endpoint rather than a client derivation because net earnings need each contract's `commissionBps`, which the client never has — a client-side estimate would simply be wrong. Net of an unsettled session is `splitCommission(amountMinor, commissionBps).netMinor` (the same function the settlement engine uses); a settled session carries its actual `netToTeacherMinor`. `no_access` and the terminal non-earning statuses (`cancelled`/`expired`/`teacher_no_show`/`disputed`) are excluded. `escrowSecuredMinor` is **capped at the pipeline it backs**, so parent over-funding cannot inflate it. Two bounded session queries plus batched contract/hold lookups — no N+1. The UI labels **"Available now" vs "Coming in"** and never sums them: they are distinct views, not addends.


#### `GET` /wallet/me

Returns the authenticated teacher's wallet: current balance plus the 50 most recent ledger transactions with all their entries (legs).

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
WalletDto { accountId: string, currency: string, balanceMinor: number, transactions: LedgerTransactionDto[] } where LedgerTransactionDto = { id: string, reference: string, description: string|null, sessionId: string|null, createdAt: string, entries: LedgerEntryDto[] } and LedgerEntryDto = { id: string, accountId: string, accountType: LedgerAccountType, amountMinor: number (+credit/-debit), currency: string, createdAt: string }. LedgerAccountType = 'teacher_wallet'|'platform_revenue'|'escrow_holding'|'momo_clearing'|'refund_clearing'.
```

**Notes:** balanceMinor and amountMinor are integer minor units (pesewas). Ensures a zero-balance teacher_wallet ledger account exists (currency defaults to GHS). Transactions capped at 50, newest first.

#### `GET` /wallet/me/payout-preferences

Returns the teacher's payout preferences, falling back to defaults if none saved.

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
PayoutPreferenceDto { autoWithdraw: boolean, thresholdMinor: number, momoNumber: string|null, momoChannel: PaymentChannel }. PaymentChannel = 'mtn_momo'|'telecel_cash'|'airteltigo_money'|'card'|'bank'|'wallet'.
```

**Notes:** Defaults when unset: autoWithdraw=false, thresholdMinor=20000 (pesewas), momoNumber=null, momoChannel='mtn_momo'.

#### `PUT` /wallet/me/payout-preferences

Upserts the teacher's payout preferences (auto-withdraw toggle, threshold, MoMo number/channel) and returns the merged result.

**Auth:** JWT (teacher role)

**Request:**

```ts
{ autoWithdraw?: boolean, thresholdMinor?: number (>=0), momoNumber?: string (<=40 chars), momoChannel?: PaymentChannel }
```

**Response:**

```ts
PayoutPreferenceDto { autoWithdraw: boolean, thresholdMinor: number, momoNumber: string|null, momoChannel: PaymentChannel }
```

**Notes:** Partial update — only provided fields are changed; creates the preference row on first save. thresholdMinor in pesewas. Drives the auto-withdraw scheduler job.

#### `GET` /wallet/me/payouts

Lists all of the teacher's payouts (withdrawals), newest requested first.

**Auth:** JWT (teacher role)

**Request:** _none_

**Response:**

```ts
PayoutDto[] where PayoutDto = { id: string, teacherId: string, amountMinor: number, currency: string, channel: PaymentChannel, momoNumber: string, status: PayoutStatus, isAuto: boolean, attemptCount: number, lastError: string|null, requestedAt: string, completedAt: string|null }. PayoutStatus = 'requested'|'processing'|'paid'|'failed'|'cancelled'.
```

**Notes:** Ordered by requestedAt DESC. No pagination.

#### `POST` /wallet/me/payouts

Requests a withdrawal to MoMo: validates balance, creates the payout, and attempts the transfer once via the payout provider.

**Auth:** JWT (teacher role)

**Request:**

```ts
{ amountMinor: number (>=1, integer pesewas), momoNumber?: string (<=40 chars), channel?: PaymentChannel }
```

**Response:**

```ts
PayoutDto { id, teacherId, amountMinor, currency, channel, momoNumber, status: PayoutStatus, isAuto: boolean, attemptCount: number, lastError: string|null, requestedAt: string, completedAt: string|null }
```

**Notes:** Returns HTTP 200 (not 201). 400 if no MoMo number on file (neither in body nor preferences), amount not positive, or amount exceeds wallet balance. On provider success posts a balanced ledger txn (teacher_wallet -X / momo_clearing +X, reference `payout:<id>`) and marks status='paid'; 'pending' stays 'processing'; failure retries up to PAYOUT_MAX_ATTEMPTS then status='failed' → admin fallback queue. channel/momoNumber default to the saved preference (channel ultimately 'mtn_momo').

### Storage

#### `POST` /storage/uploads

Mints a short-lived presigned S3-compatible PUT URL namespaced to the current tutor (StorageService.getSignedUploadUrl) so the app can upload a file directly to the private bucket. Used for the profile photo; verification documents go to `POST /teachers/me/documents/:docType` instead, so the API can encrypt them.

**Auth:** JWT + role `teacher` — every file Sua takes is a tutor's; a parent or staff account gets 403.

**Request:**

```ts
{ contentType: string (<=127 chars, allowlisted), sizeBytes: number (integer, 1..UPLOAD_MAX_BYTES = 10 MiB), filename?: string (<=255 chars) }
```

**Response:**

```ts
SignedUpload { url: string, key: string, contentType: string, sizeBytes: number, expiresIn: number }  // url = presigned PUT URL; key = 'uploads/<userId>/<uuid>'; contentType and sizeBytes = what was SIGNED into the URL — the PUT must carry exactly that type and that many bytes; expiresIn = STORAGE_SIGNED_URL_TTL_SECONDS
```

**Notes:** Returns 201 Created (@HttpCode). Object key is generated server-side as `uploads/<user.userId>/<randomUUID>` — the client-supplied `filename` is accepted by the DTO but NOT used to build the key.

- **Type.** `contentType` is **required** and allowlisted against `UPLOAD_CONTENT_TYPES` (raster image types, `application/pdf`, `application/octet-stream`; matched case-insensitively) — anything else, notably `text/html` and `image/svg+xml`, is 400. It is **signed into the URL**, so a PUT carrying any other `content-type` fails signature verification. (`ContentType` on the PutObjectCommand alone does nothing on a presigned URL — the presigner drops it.) The response echoes the normalised type; send that exact string.
- **Size.** `sizeBytes` is **required**, and a file over `UPLOAD_MAX_BYTES` (10 MiB) is 400 with "This file is X MB; the limit is 10 MB." The size is signed into the URL as `content-length`, so the store refuses a PUT of any other length; the HTTP stack sets that header from the actual file, so the client must measure the file it then sends. Leaving `sizeBytes` out is a 400 — optional would let a client skip the limit.
- **Daily cap.** At most `UPLOAD_LINKS_PER_DAY` (30) links per tutor per UTC day, counted in Redis; the next is 429. A request refused for its type or size does not count. The cap **fails open** if Redis is unreachable (the signed size still holds).
- Bucket is private; downloads use a separately-minted signed GET URL. No idempotency (each call mints a fresh UUID key).

---

## Parent

Require a JWT with the `parent` role. Parent profile, wards (minors) + their scanner devices, discovery-to-booking, escrow funding, reviews, and progress reports.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/parents/me` | Returns the current parent's profile, lazily creating an empty profile row if none exists (ensureProfile). |
| `PUT` | `/parents/me/profile` | Partially updates the parent's profile (address fields + geohash on parent_profiles, fullName on the users row) and returns the refreshed profile. |
| `GET` | `/parents/me/wards` | Lists all of the parent's wards (minors), ordered by creation time, each with its resolved curriculum-level code and computed device strategy. |
| `POST` | `/parents/me/wards` | Creates a ward (minor) for the parent after affirming Act 843 child-data consent, recording the consent (on-behalf-of-ward) and an audit entry. |
| `PUT` | `/parents/me/wards/:id` | Partially updates one of the parent's own wards (ownership-scoped) and returns the refreshed ward. |
| `DELETE` | `/parents/me/wards/:id` | Deletes one of the parent's own wards, refusing if it is referenced by any booking/contract. |
| `POST` | `/parents/me/wards/:wardId/devices` | Issues a one-time pairing code for a ward's scanner device (WardDeviceService.create), storing only its blind-index hash and leaving the device inactive until paired. Switched off for the pilot (403). |
| `GET` | `/parents/me/wards/:wardId/devices` | Lists all scanner devices paired/issued for a ward (WardDeviceService.list). |
| `POST` | `/parents/me/wards/:wardId/devices/:deviceId/revoke` | Revokes a ward device (WardDeviceService.revoke), deactivating it and stamping revokedAt. |
| `POST` | `/bookings` | Creates a draft booking and scaffolds a pending contract that persists the parent's per-(ward,subject) selections and schedules, snapshotting the teacher's current per-subject rates and computing the estimated total and booking fee. |
| `GET` | `/bookings` | Lists the authenticated parent's bookings, newest first, each with its linked contract id/status if scaffolded. |
| `GET` | `/bookings/:id` | Returns full detail for one of the parent's own bookings, including the scaffolded contract's lines, per-ward discounts, and an indicative projected multi-ward discount. |
| `POST` | `/bookings/:id/pay` | Initializes a Paystack hosted-checkout payment for the booking fee and returns the authorization URL. If the parent's accrued booking-fee credit fully covers the fee, it is settled internally (no checkout) and `settled: true` is returned. |
| `POST` | `/bookings/:id/cancel` | Cancels a booking before admin match confirmation. Any fee already paid is non-refundable but accrues to the parent's booking-fee credit for their next booking; the scaffolded pending contract is cancelled. |
| `POST` | `/sessions/:id/scan-open` | Parent scans the teacher's open QR nonce to open an in-person session, capturing GPS. |
| `POST` | `/sessions/:id/close-code` | Parent mints a single-use HMAC close token (nonce) for the teacher to scan to close the session. |
| `POST` | `/sessions/:id/student-join-code` | Parent issues a one-time, TTL'd code/link so an account-free student can join a virtual session. |
| `POST` | `/contracts/:id/escrow/fund` | Initializes an escrow payment for one month of a contract — this month, or an EARLIER month that still owes for lessons already taught — by creating an escrow_funding payment row and a Paystack hosted-checkout transaction, returning the checkout URL. |
| `POST` | `/contracts/:contractId/review` | Submits the parent's review (1–5 rating + optional comment) for a contract that has at least one verified session, publishes it, and recomputes the teacher's denormalised rating_avg. |
| `GET` | `/contracts/:contractId/review` | Returns the calling parent's own review for the given contract, or null if they have not reviewed it yet. |

### Parents & wards

#### `GET` /parents/me

Returns the current parent's profile, lazily creating an empty profile row if none exists (ensureProfile).

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:** _none_

**Response:**

```ts
ParentProfileDto { userId: string, fullName: string|null, phoneE164: string|null, addressLine: string|null, city: string|null, region: string|null, addressGeohash5: string|null, addressVerifiedAt: string|null (ISO), bookingFeeCreditMinor: number }
```

**Notes:** fullName/phoneE164 are read from the users row; the rest from parent_profiles. addressGeohash5 is a coarse ~5km geohash only (never precise coordinates, privacy §2.4). Auto-creates a blank profile on first access.

#### `PUT` /parents/me/profile

Partially updates the parent's profile (address fields + geohash on parent_profiles, fullName on the users row) and returns the refreshed profile.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:**

```ts
{ fullName?: string(<=160), addressLine?: string(<=255), city?: string(<=120), region?: string(<=120), addressGeohash5?: string(<=12) }
```

**Response:**

```ts
ParentProfileDto { userId: string, fullName: string|null, phoneE164: string|null, addressLine: string|null, city: string|null, region: string|null, addressGeohash5: string|null, addressVerifiedAt: string|null (ISO), bookingFeeCreditMinor: number }
```

**Notes:** All fields optional; only provided (!== undefined) fields are written. fullName updates the users table. Writes an audit_log 'parent.profile_updated' entry. No precise coordinates accepted — coarse geohash only.

#### `GET` /parents/me/wards

Lists all of the parent's wards (minors), ordered by creation time, each with its resolved curriculum-level code and computed device strategy.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:** _none_

**Response:**

```ts
WardDto[] where WardDto = { id: string, fullName: string, age: number|null, levelId: number|null, levelCode: string|null, classLabel: string|null, schoolName: string|null, deviceStrategy: 'parent_device'|'own_device_with_parent_notify'|'own_device', createdAt: string (ISO) }
```

**Notes:** deviceStrategy is derived from levelId (deviceStrategyForLevel): 1=Primary→parent_device, 2=JHS→own_device_with_parent_notify, 3=SHS/4=Tertiary→own_device, null/unknown→parent_device. levelCode resolved from curriculum_levels.

#### `POST` /parents/me/wards

Creates a ward (minor) for the parent after affirming Act 843 child-data consent, recording the consent (on-behalf-of-ward) and an audit entry.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:**

```ts
{ fullName: string(<=160), age?: int 1-120, levelId?: int 1-4, classLabel?: string(<=40), schoolName?: string(<=160), acceptChildDataConsent: boolean }
```

**Response:**

```ts
WardDto { id: string, fullName: string, age: number|null, levelId: number|null, levelCode: string|null, classLabel: string|null, schoolName: string|null, deviceStrategy: 'parent_device'|'own_device_with_parent_notify'|'own_device', createdAt: string (ISO) }
```

**Notes:** 201 Created. acceptChildDataConsent must be true or 400 (Act 843 safeguarding). Records a 'child_data' consent (policy version POLICY_VERSION_CHILD_DATA, onBehalfOfWard=ward.id, with source IP) and an audit_log 'parent.ward_added'. Only schema-defined minor fields are stored.

#### `PUT` /parents/me/wards/:id

Partially updates one of the parent's own wards (ownership-scoped) and returns the refreshed ward.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:**

```ts
path :id = ward UUID (ParseUUIDPipe); body { fullName?: string(<=160), age?: int 1-120, levelId?: int 1-4, classLabel?: string(<=40), schoolName?: string(<=160) }
```

**Response:**

```ts
WardDto { id: string, fullName: string, age: number|null, levelId: number|null, levelCode: string|null, classLabel: string|null, schoolName: string|null, deviceStrategy: 'parent_device'|'own_device_with_parent_notify'|'own_device', createdAt: string (ISO) }
```

**Notes:** Only provided (!== undefined) fields are written. 404 if the ward doesn't exist or isn't owned by the caller. No consent re-capture (unlike create). Does not accept acceptChildDataConsent. A change is recorded in `audit_log` (`parent.ward_updated`, in the same transaction as the save) naming WHICH fields changed — never their values, so a child's name or school is not copied out of `wards` where erasure would not reach it; a class-level change also records `levelFrom`/`levelTo`. Re-sending unchanged values writes nothing.

#### `DELETE` /parents/me/wards/:id

Deletes one of the parent's own wards, refusing if it is referenced by any booking/contract.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard @Roles('parent')

**Request:** `path :id = ward UUID (ParseUUIDPipe); no body`

**Response:** `204 No Content`

**Notes:** 404 if the ward doesn't exist or isn't owned. 409 Conflict if the ward is referenced by any contract_wards or contract_subjects row (booking/contract). On success writes an audit_log 'parent.ward_removed'.

#### `POST` /parents/me/wards/:wardId/devices

Issues a one-time pairing code for a ward's scanner device (WardDeviceService.create), storing only its blind-index hash and leaving the device inactive until paired.

**Auth:** JWT (parent role)

**Request:**

```ts
{ deviceLabel?: string }  // max 80 chars
```

**Response:**

```ts
CreateWardDeviceResponse { id: string, wardId: string, deviceLabel: string|null, isActive: boolean, authorisedAt: string, revokedAt: string|null, pairingCode: string }
```

**Notes:** **Switched off (decision 5A):** answers **403** "Checking in from a child's own device is switched off…" unless `WARD_DEVICE_CHECKIN_ENABLED=true`. It is false for the pilot: a lesson a child opened could not be closed by anyone present. Otherwise HTTP 201. pairingCode is returned ONCE (only time it is exposed); stored as a blind-index hash. Device created isActive=false. Writes audit_log 'parent.ward_device_issued'. Parent must own the ward or 404.

#### `GET` /parents/me/wards/:wardId/devices

Lists all scanner devices paired/issued for a ward (WardDeviceService.list).

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
WardDeviceDto[] { id: string, wardId: string, deviceLabel: string|null, isActive: boolean, authorisedAt: string, revokedAt: string|null }
```

**Notes:** Ordered by authorisedAt ASC. Never returns the pairing code or device secret. Parent must own the ward or 404.

#### `POST` /parents/me/wards/:wardId/devices/:deviceId/revoke

Revokes a ward device (WardDeviceService.revoke), deactivating it and stamping revokedAt.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:** `204 No Content`

**Notes:** HTTP 204. Sets isActive=false + revokedAt=now. Writes audit_log 'parent.ward_device_revoked'. Parent must own the ward (404) and device must exist for that ward (404).

### Booking

#### `POST` /bookings

Creates a draft booking and scaffolds a pending contract that persists the parent's per-(ward,subject) selections and schedules, snapshotting the teacher's current per-subject rates and computing the estimated total and booking fee.

**Auth:** JWT (parent role)

**Request:**

```ts
{ teacherId: string(uuid), durationMonths?: int 1..36 /* ignored: rolling monthly */, currency?: string(len 3), lines: Array<{ wardId: string(uuid), subjectId: string(uuid), mode: 'in_person'|'virtual', hoursPerSession: number 0.25..8 (<=2dp), sessionsPerWeek: int 1..14, schedule?: Array<{ weekday: int 0..6, startTime: string 'HH:MM' 24h, durationMinutes: int 15..480 }> }> (min 1) }
```

**Response:**

```ts
BookingDetailDto { id, parentId, teacherId: string; status: BookingStatus; currency: string; durationMonths: number; estimatedTotalMinor: number; bookingFeeMinor: number; contractId: string|null; contractStatus: ContractStatus|null; createdAt: string(ISO); lines: BookingLineDto[] { wardId, subjectId, subjectName, mode: DeliveryMode, hourlyRateMinor, hoursPerSession, sessionsPerWeek }; wardDiscounts: WardDiscountPreview[] { wardId, wardIndex, discountBps }; projectedDiscountMinor: number }
```

**Notes:** 201 Created. Money in integer pesewas. Validates: teacher approved + acceptingBookings + user status 'active'. Rolling monthly (decision 2026-11): `durationMonths` is ignored and stored as 1, and `fee_rules.min_contract_months` is no longer enforced; no duplicate (ward,subject) lines; all wards belong to the parent; teacher offers each subject in the requested mode. **Availability:** the teacher must have set availability windows; each line's `schedule` slots (≥1) must fit inside a window and must not double-book the teacher (an existing overlapping slot on any of the teacher's live contracts, or another slot within the same booking) → 400 otherwise. estimated_total = ONE month: Sigma rate*hours*sessions/wk*weeks (weeks=round(52/12)=4); booking_fee=clamp(applyBps(total, bookingFeePctBps), min, max). Creates a 'draft' Booking + 'pending' Contract with contract_wards/subjects/schedules; multi-ward discount_bps snapshotted (10%/15% by ward index). Writes a 'booking.created' audit_log. No ledger postings here (Phase 4).

#### `GET` /bookings

Lists the authenticated parent's bookings, newest first, each with its linked contract id/status if scaffolded.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
BookingDto[] { id, parentId, teacherId: string; status: BookingStatus; currency: string; durationMonths: number; estimatedTotalMinor: number; bookingFeeMinor: number; contractId: string|null; contractStatus: ContractStatus|null; createdAt: string(ISO) }
```

**Notes:** Ordered by createdAt DESC. Returns [] when the parent has no bookings. No pagination.

#### `GET` /bookings/:id

Returns full detail for one of the parent's own bookings, including the scaffolded contract's lines, per-ward discounts, and an indicative projected multi-ward discount.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
BookingDetailDto { ...BookingDto, lines: BookingLineDto[], wardDiscounts: WardDiscountPreview[], projectedDiscountMinor: number }
```

**Notes:** Path param id is a UUID (ParseUUIDPipe). Scoped to the caller (where id + parentId); 404 Not Found if the booking isn't theirs. projectedDiscountMinor is indicative only (money applied at settlement, Phase 4).

#### `POST` /bookings/:id/pay

Initializes a Paystack hosted-checkout payment for the booking fee and returns the authorization URL.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
PayBookingResponse {
  paymentId: string; reference: string; authorizationUrl: string;
  // authorizationUrl is '' and settled is true when the fee was covered by credit
  settled?: boolean; creditAppliedMinor?: number;
}
```

**Notes:** 200 OK (explicit @HttpCode). Path param id is a UUID. 404 if not the parent's booking; 400 if status is not 'draft'|'payment_pending' or bookingFeeMinor <= 0. Delegates to PaymentsService.initializeBookingFee (real Paystack, hosted checkout). Booking-fee credit is applied whole-fee only: when the parent's credit >= the fee it is consumed and the booking settles internally (payment channel `wallet`, status `success`, no gateway, no new ledger post) → `settled: true`; otherwise the full fee is charged via Paystack. Gateway settlement happens idempotently via the Paystack webhook, not this call.

#### `POST` /bookings/:id/cancel

Cancels a booking before admin match confirmation. The booking fee is never refunded to cash — a fee already paid accrues to the parent's booking-fee credit for their next booking.

**Auth:** JWT (parent role)

**Request:**

```ts
CancelBookingDto { reason?: string }
```

**Response:**

```ts
CancelBookingResponse { booking: BookingDetailDto; creditedMinor: number }
```

**Notes:** 200 OK (explicit @HttpCode). Path param id is a UUID. 404 if not the parent's booking; 400 if the booking is past the cancellable window (allowed from `draft`|`payment_pending`|`paid`|`matching`, i.e. before `contract_created`). The scaffolded pending contract is cancelled (`cancelledBy: 'parent'`). `creditedMinor` is the fee carried to credit (0 if the fee was never paid). A late gateway success for a cancelled booking is also credited (never stranded).

### Sessions

#### `POST` /sessions/:id/scan-open

Parent scans the teacher's open QR nonce to open an in-person session, capturing GPS.

**Auth:** JWT (parent role)

**Request:**

```ts
ScanDto { nonce: string, lat?: number, lng?: number, deviceId?: string }
```

**Response:** `SessionDto`

**Notes:** SessionsController. HTTP 200. Caller must be the contract's parent; requires mode 'in_person' and status 'teacher_arrived'; consumes the open token, records qr_scanned, sets openedAt/openLat/openLng and transitions -> open. GPS is a transient signal (scrubbed later by retention).

#### `POST` /sessions/:id/close-code

Parent mints a single-use HMAC close token (nonce) for the teacher to scan to close the session.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
CheckinTokenResponse = { sessionId: string, kind: 'open'|'close' (here 'close'), nonce: string, expiresAt: string }
```

**Notes:** SessionsController. HTTP 200. Caller must be the contract's parent; requires status 'open'; records close_code_generated. Token TTL = CHECKIN_TOKEN_TTL_SECONDS.

#### `POST` /sessions/:id/student-join-code

Parent issues a one-time, TTL'd code/link so an account-free student can join a virtual session.

**Auth:** JWT (parent role)

**Request:** _none_

**Response:**

```ts
StudentJoinCodeResponse = { sessionId: string, code: string, link: string, expiresAt: string }
```

**Notes:** SessionsController. HTTP 201. Caller must be the contract's parent; requires mode 'virtual' and status scheduled/reminded/open; rejects suspended contracts. Code (8 hex chars) stored in Redis 'sjoin:<code>' with TTL = STUDENT_JOIN_CODE_TTL_SECONDS, single-use; link = STUDENT_JOIN_LINK_BASE/<code>; writes an audit_log row.

### Payments

#### `GET` /me/payments

The caller's own inbound charges — booking fees and escrow funding (PaymentsService.listForPayer).

**Auth:** JWT + role `parent`

**Request:** _none_

**Response:**

```ts
PaymentDto[] { id, bookingId: string|null, contractId: string|null, paymentType, channel, amountMinor, currency, status, provider: string|null, providerRef: string|null, createdAt, updatedAt }
```

**Notes:** Answers "it says pending but I paid — can I check?". Surfaced on the parent booking detail.

#### `POST` /me/payments/:id/reconcile

Re-verifies a charge against the gateway and settles it if it actually succeeded (PaymentsService.reconcile).

**Auth:** JWT + role `parent` — **restricted to the payer** (another parent gets 403)

**Request:** _none_

**Response:**

```ts
ReconcilePaymentResponse extends PaymentDto { settled: boolean }
```

**Notes:** Returns 200 (@HttpCode). The fix for a **missed or late webhook**: calls Paystack's verify and, on success, runs the shared `settleSucceeded` — the same path the webhook takes, so the `status==='success'` guard plus ledger-reference idempotency prevent a double-post. This is the reliable "I've paid — re-check" action the booking wizard prefers over re-opening checkout, because it creates no new payment row.


#### `GET` /me/refunds

A family's own refunds, so they can see money owed without having to ask (RefundsService.listForParent).

**Auth:** JWT + role `parent`

**Request:** _none_

**Response:** `RefundDto[]`

**Notes:** The `refund_owed` notification says "open the app to see the amount", and for a while no screen existed. A `failed` row is shown honestly rather than as "on its way".


#### `POST` /contracts/:id/escrow/fund

Initializes the monthly escrow prepayment for a contract by creating an escrow_funding payment row and a Paystack hosted-checkout transaction, returning the checkout URL for the parent to pay that month's total.

**Auth:** JWT (parent role)

**Request:**

```ts
body: {
  period?: string,        /* 'YYYY-MM', defaults to current month */
  part?: 'full' | 'half', /* defaults to 'full' */
}; path: id (contract UUID)
```

**Response:**

```ts
FundEscrowResponse {
  paymentId: string|null, reference: string|null, authorizationUrl: string|null,  // null when credit covers it
  amountMinor: number,            // what is charged now
  creditAppliedMinor?: number,    // carried-forward credit put towards it
  settled?: boolean,              // true when credit covered it and nothing is charged
  part?: 'full' | 'half',         // what this charge is
  periodStart: string, periodEnd: string
}
```

**Notes:** HTTP 200 (not 201). :id is validated as a UUID (ParseUUIDPipe). Verifies the contract belongs to the caller (403 if not, 404 if missing). 400 'No sessions scheduled for that month to fund' if the month has no lessons at all. **Charges what the month still owes** (`EscrowService.monthsOwed`, the figure `GET /me/escrow` shows as `outstandingMinor` / `earlierBalances`), never the month's whole bill: paid-for money, carried-forward credit and lessons no longer happening all count. A month already covered is **409** ('This month is already paid for.' / 'Nothing is owed for that month.' for an earlier one); credit that covers it is applied with no charge (`settled: true`). An earlier month is charged only for lessons actually delivered, and its money tops up THAT month's hold, so each month's money stays in that month (decision 2026-11, 1C). Lessons are generated only from now on, so paying an earlier month never creates lessons in the past. **Two halves (decision 2026-11):** `part: 'half'` charges half of what is still owed, rounded up. It is allowed only as the month's FIRST successful payment, only when it pays for at least the next unpaid lesson in full, and never for an earlier month — otherwise **409** with the reason (the status's `halfMinor` is null in exactly these cases). After any payment the choice is the rest, `part: 'full'`. Failed or abandoned attempts are not payments. A second tap while a charge for the same month **and the same amount** is in flight returns the SAME checkout; a different amount opens a new one. Creates a Payment row (status initiated -> pending, provider Paystack, providerRef 'sua_<uuid>') carrying the escrow period in raw_response.escrow; the actual escrow_holds row + double-entry ledger posting (momo_clearing -X / escrow_holding +X) happen later in the signed Paystack webhook, idempotently. authorizationUrl is the Paystack hosted checkout link.

### Trust & safeguarding

#### `POST` /contracts/:contractId/review

Submits the parent's review (1–5 rating + optional comment) for a contract that has at least one verified session, publishes it, and recomputes the teacher's denormalised rating_avg.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard, @Roles('parent')

**Request:**

```ts
{ rating: number /* int 1–5 */, comment?: string /* max 2000 chars */ }
```

**Response:**

```ts
ReviewDto = { id: string, contractId: string, parentId: string, teacherId: string, rating: number /* 1–5 */, comment: string | null, isPublished: boolean, createdAt: string /* ISO */ }
```

**Notes:** Returns 201 Created. One review per contract — 400 if already reviewed (schema UNIQUE(contract_id, parent_id)). Requires ≥1 session on the contract with verifiedAt set (excludes no_access) — 400 otherwise. 403 if caller is not the contract's parent; 404 if the contract does not exist. Review is created with isPublished=true. Side effects: recomputes teacher.rating_avg (AVG of published, 2dp), records a 'review_received' notification for the teacher, and writes an audit_log 'review.submitted'.

#### `GET` /contracts/:contractId/review

Returns the calling parent's own review for the given contract, or null if they have not reviewed it yet.

**Auth:** JWT (parent role) — JwtAuthGuard + RolesGuard, @Roles('parent')

**Request:** _none_

**Response:**

```ts
ReviewDto | null  (ReviewDto = { id: string, contractId: string, parentId: string, teacherId: string, rating: number, comment: string | null, isPublished: boolean, createdAt: string })
```

**Notes:** 403 if the caller is not the contract's parent; 404 if the contract does not exist. Returns null (not 404) when the parent owns the contract but has not left a review.

---

## Ward device (account-free)

Called by a paired student/ward device or an account-free student link — **no user JWT**. Authenticated instead by a one-time pairing code or a standing device secret; attendance always stays tied to the parent account.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/ward-devices/pair` | A ward device redeems its one-time pairing code for a standing device secret (WardDeviceService.pair), activating the device. Switched off for the pilot (403). |
| `POST` | `/sessions/:id/ward-scan-open` | A paired ward device opens an in-person session on the parent's behalf by scanning the teacher's open QR. Switched off for the pilot (403). |
| `POST` | `/sessions/student-join` | An account-free student redeems a one-time code (no login) to perform the parent-side virtual join, opening the session if the teacher has already joined. |

### Parents & wards

#### `POST` /ward-devices/pair

A ward device redeems its one-time pairing code for a standing device secret (WardDeviceService.pair), activating the device.

**Auth:** Public — no auth (pairing code supplied in body)

**Request:**

```ts
{ pairingCode: string, deviceLabel?: string, pushToken?: string }  // pairingCode max 64, deviceLabel max 80, pushToken max 512
```

**Response:**

```ts
PairWardDeviceResponse { wardDeviceId: string, wardId: string, deviceSecret: string }
```

**Notes:** **Switched off (decision 5A):** answers **403** "Checking in from a child's own device is switched off…" unless `WARD_DEVICE_CHECKIN_ENABLED=true`. It is false for the pilot: a lesson a child opened could not be closed by anyone present. Otherwise HTTP 200. Single-use: 400 'Invalid or already-used pairing code' if the code is unknown, the device is already active, or it was revoked. On success replaces the stored code-hash with a hash of a freshly generated deviceSecret, sets isActive=true, and stores deviceLabel/pushToken if provided. deviceSecret is returned once and must be persisted on the device for scan credentials.

### Sessions

#### `POST` /sessions/:id/ward-scan-open

A paired ward device opens an in-person session on the parent's behalf by scanning the teacher's open QR.

**Auth:** Public — no JWT; authenticated by the paired ward-device secret in the body (wardDeviceId + deviceSecret)

**Request:**

```ts
WardScanDto extends ScanDto { nonce: string, lat?: number, lng?: number, deviceId?: string, wardDeviceId: string (uuid), deviceSecret: string(<=128) }
```

**Response:** `SessionDto`

**Notes:** WardSessionController (no JwtAuthGuard). **Switched off (decision 5A):** answers **403** "Checking in from a child's own device is switched off…" unless `WARD_DEVICE_CHECKIN_ENABLED=true`. It is false for the pilot: a lesson a child opened could not be closed by anyone present. Otherwise HTTP 200. Validates the ward-device credential and that the device's wardId matches the session (401 otherwise); opens like scan-open and queues a ward_opened_session notification to the parent.

#### `POST` /sessions/student-join

An account-free student redeems a one-time code (no login) to perform the parent-side virtual join, opening the session if the teacher has already joined.

**Auth:** Public — no JWT; one-time code in body; per-route rate limited (@Throttle 10 requests / 60s)

**Request:**

```ts
RedeemStudentJoinDto { code: string(len 4-64) }
```

**Response:**

```ts
VirtualJoinResponse = { status: SessionStatus, bothJoined: boolean }
```

**Notes:** WardSessionController (no JwtAuthGuard). HTTP 200, @Throttle 10/min. Looks up Redis 'sjoin:<code>' (400 if invalid/expired), deletes it (single-use), performs the parent-side dual-tap join (attendance stays tied to the parent's account, payload viaStudent:true), rejects suspended contracts, and queues a ward_joined_session notification to the parent. Held to the check-in window like the parent's own join; an early redeem is refused **before** the code is spent, so the same link works once the window opens. `POST /sessions/:id/student-join-code` issues a code that lives `STUDENT_JOIN_CODE_TTL_SECONDS` after the window opens, not after issue.

---

## Admin & operations

Require a JWT with the `admin` or `super_admin` role. Verification console, booking match, disputes, safeguarding, money ops (reconciliation/payouts/refunds), compliance (Act 843), KPIs/live-ops, audited conversation read, and scheduler triggers.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/auth/admin/ping` | Role-guard smoke/demo endpoint that confirms admin-level access and echoes the caller's role. |
| `GET` | `/admin/reconciliation` | Runs the ledger reconciliation check: for every account compares its denormalised balance against the sum of its entries and reports any drift. |
| `GET` | `/admin/payouts/failed` | Lists payouts stuck in the manual fallback queue (status='failed'), oldest first. |
| `POST` | `/admin/payouts/:id/retry` | Admin re-triggers a stuck/failed payout after asking the gateway about its last attempt; a new attempt gets a fresh reference. |
| `GET` | `/admin/payouts/control` | Whether tutor withdrawals are sent automatically, and who last changed that, when and why. |
| `POST` | `/admin/payouts/pause` | Switches automatic payouts off (reason required). Requests are still accepted and queued; money already moving is still recorded. Pages every admin. |
| `POST` | `/admin/payouts/resume` | Switches automatic payouts back on; queued withdrawals go out on the next hourly sweep. |
| `GET` | `/admin/payouts/awaiting` | Withdrawals waiting for a person: queued while payouts are off, or claimed to be paid by hand. |
| `POST` | `/admin/payouts/:id/claim-manual` | Step 1 of a hand payment: takes the payout out of automatic sending after checking the gateway has nothing live for it. |
| `POST` | `/admin/payouts/:id/mark-paid` | Step 3 of a hand payment: records the MoMo transaction id of money sent from Sua's own number, booked as Sua's own money (`teacher_wallet −X / platform_revenue +X`). |
| `POST` | `/admin/payouts/:id/release-manual` | Undoes a hand-payment claim nobody acted on, handing the payout back to automatic sending. |
| `POST` | `/admin/payouts/:id/cancel` | Cancels a withdrawal after an investigation; the money returns to the tutor's available balance. The reason stays internal. |
| `POST` | `/admin/contracts/:id/escrow-refund` | Refunds all unreleased escrow for a contract into refund_clearing (e.g |
| `POST` | `/admin/contracts/:id/cancel` | Admin force-cancels a contract (bypasses counter-party approval). Body `{ initiatedBy: 'parent'\|'teacher', reason? }` (no penalty either way since decision 2026-11); runs the same settlement as an approved contract_cancellation. Returns the recorded (applied) ContractAmendmentDto. |
| `GET` | `/admin/contracts/:id/meeting-room` | The arrangement's lesson room: who provides it (`sua`\|`tutor`) and whether it works (`ready`, `pending`, `missing`, `locked`, `hidden`, `none`). Never the link. |
| `POST` | `/admin/contracts/:id/meeting-room/reset` | Gives a live arrangement a new room (Google setting: new Meet room, old one locked) or clears the tutor's link (tutor setting). Body `{ reason }` (≥10). Both parties told. |
| `GET` | `/admin/sessions` | Lists sessions (newest-scheduled first, max 200) with optional `?status=` + `?contractId=` filters. Returns SessionDto[]. |
| `POST` | `/admin/sessions/:id/cancel` | Admin cancels a single `scheduled`/`reminded` session (`→ cancelled`); a delivered/in-progress/settled session is rejected (400). No escrow move. Body `{ reason? }`. Returns the updated SessionDto. |
| `POST` | `/admin/sessions/:id/resolve` | Resolves a lesson delivered but never written up (`open`/`closed` only). `settle` → `verified` (the sweep then pays it, so the family keeps its dispute window); `refund` → `cancelled`, freeing the escrow. Body `{ outcome, note }` — the note is mandatory (≥10). Returns the updated SessionDto. |
| `GET` | `/admin/disputes` | Lists the dispute queue (optionally filtered by status), newest first. |
| `GET` | `/admin/disputes/:id` | Returns a single dispute with its auto-snapshotted evidence. |
| `POST` | `/admin/disputes/:id/resolve` | Rules on a dispute: applies the resolution to the ledger, closes the dispute, and notifies both parties. |
| `GET` | `/admin/safeguarding-cases` | Lists safeguarding cases newest-first, optionally filtered by case status. |
| `GET` | `/admin/safeguarding-cases/:id` | Returns one safeguarding case plus the full complaint log for its teacher. |
| `POST` | `/admin/safeguarding-cases/:id/assign` | Assigns the case to an admin and moves it from open to investigating. |
| `POST` | `/admin/safeguarding-cases/:id/resolve` | Resolves a case with an outcome, either reinstating the teacher or cancelling their frozen contracts. |
| `GET` | `/admin/complaints` | Lists conduct complaints for a given teacher, newest-first. |
| `GET` | `/admin/conversations/:contractId/messages` | Admin read-only access to a contract's message thread for dispute/safeguarding review, writing an audit-log entry on every read. |
| `GET` | `/admin/compliance/consent-coverage` | Reports every parent/teacher still missing a required Act 843 consent — terms + privacy for all, kyc_processing for teachers, and child_data for parents who have at least one ward. |
| `GET` | `/admin/compliance/users/:id/deletion-check` | What would stop this person deleting their own account (live arrangements, earnings in the wallet, a withdrawal in progress, an open dispute) — read by the console before an erasure, which skips those checks. |
| `POST` | `/admin/compliance/users/:id/erase` | Right-to-erasure — anonymizes the user's PII (user, teacher/parent profiles, wards, referees, the saved mobile money number), deletes KYC document rows + their storage objects, withdraws all live consents, and deactivates the account, while preserving ledger/session/payment rows for financial audit. |
| `GET` | `/admin/verifications` | Lists the teacher-verification queue, optionally filtered to one verification status (defaults to the active review statuses). |
| `GET` | `/admin/verifications/kpi/approval-time` | Returns the average and max admin review turnaround (submission to approval) across all approved teachers. |
| `GET` | `/admin/verifications/:teacherId` | Returns the full verification detail for one teacher (profile, subjects, documents, references, badges, and review history). |
| `POST` | `/admin/verifications/:teacherId/claim` | Claims a submitted application for review, transitioning it from documents_submitted to under_review. |
| `POST` | `/admin/verifications/:teacherId/documents/:documentId/review` | Accepts or rejects a single uploaded teacher document, recording the reviewer, note, and timestamp. |
| `POST` | `/admin/verifications/:teacherId/references/:referenceId/contact` | Records the outcome of contacting a teacher's referee, stamping the contact time. |
| `POST` | `/admin/verifications/:teacherId/decision` | Records the verification decision (approve, request more info, or reject) and runs the approval side effects when approved. |
| `POST` | `/admin/verifications/:teacherId/badges` | Grants (or un-revokes) a trust badge on a teacher and returns the teacher's active badges. |
| `POST` | `/admin/verifications/:teacherId/badges/:badge/revoke` | Withdraws a trust badge, dropping it from search and the tutor's profile. The reason is recorded. |
| `GET` | `/admin/bookings` | Lists the booking-match queue (paid bookings awaiting an admin match), oldest first, with parent/teacher names resolved server-side. |
| `GET` | `/admin/bookings/:id` | Returns the full admin detail for one booking (plan lines, multi-ward discounts, and estimated totals) via BookingService.getDetailForAdmin. |
| `POST` | `/admin/bookings/:id/confirm` | Confirms the match: sets commission bps + start/trial/end dates on the scaffolded contract, moves it into its trial window (status `trial`, §5.2), and flips the booking to contract_created. |
| `POST` | `/admin/bookings/:id/reject` | Rejects the match (no suitable teacher): sets booking to refunded, cancels the scaffold contract, and reverses the booking-fee revenue into refund_clearing. |
| `GET` | `/admin/dashboards/live-ops` | Returns a live-ops snapshot for the operations dashboard: current open sessions plus 24h counts of late/no-show/no-access events and open disputes/safeguarding cases. |
| `GET` | `/admin/metrics` | Single Phase-8 observability snapshot combining the four KPIs, the live-ops view, and alert counters (failed payouts, stuck open sessions) computed in parallel. |
| `GET` | `/admin/kpi/completion-rate` | Computes the session completion-rate KPI: verified sessions divided by all scheduled sessions. |
| `GET` | `/admin/kpi/dispute-resolution-time` | Computes the mean hours from dispute creation to resolution over resolved disputes. |
| `GET` | `/admin/kpi/payout-success-rate` | Computes the payout success-rate KPI: paid payouts divided by (paid + failed). |
| `GET` | `/admin/kpi/teacher-retention` | Computes teacher retention: approved teachers with at least one verified session divided by all approved teachers. |
| `POST` | `/admin/scheduler/generate` | Materialises sessions from contract_schedules for confirmed pending/trial/active contracts over a rolling 28-day window (SessionSchedulingService.generateForActiveContracts). |
| `POST` | `/admin/scheduler/reminders` | Transitions scheduled sessions falling inside the SESSION_REMINDER_LEAD_HOURS window to 'reminded' and records reminder notifications (SessionSchedulingService.runDueReminders). |
| `POST` | `/admin/scheduler/timeouts` | Sweeps scheduled/reminded sessions past the late and no-show thresholds, flagging late arrivals and teacher no-shows (SessionSchedulingService.sweepTimeouts). |
| `POST` | `/admin/scheduler/settle` | Two-window settlement: verifies logged sessions past the dispute window then settles verified sessions past the escrow auto-release window (SettlementService.verifyDueSessions + settleDueSessions). |
| `POST` | `/admin/scheduler/auto-payouts` | Runs auto-withdrawals for wallets whose payout_preferences.autoWithdraw is on (with a MoMo number) and retries payouts stuck in 'processing' (PayoutService.autoWithdrawDue + retryDue). |
| `POST` | `/admin/scheduler/dispatch-notifications` | Drains queued notifications — FCM push primary, Hubtel SMS fallback for critical templates, in-app delivered otherwise (NotificationsService.dispatchQueued). |
| `POST` | `/admin/scheduler/progress` | Generates due monthly per-ward progress summaries by rolling up the just-ended month's verified sessions and logs (ProgressSummaryService.generateDue). |
| `POST` | `/admin/scheduler/monitor` | Detects stuck 'open' sessions (past STUCK_SESSION_HOURS) and failed payouts, emitting Redis-deduped admin alerts (MonitoringService.runAll). |
| `POST` | `/admin/scheduler/retention` | Scrubs transient check-in GPS (sessions.open_lat/open_lng) from settled sessions older than the retention window (RetentionService.purgeDue). |
| `POST` | `/admin/scheduler/advance-contracts` | Advances the contract lifecycle (§5.2): `trial → active` once trial_ends_on passes (or at once with none), `trial`/`active` → `completed` once end_date passes, refunding unused money. Returns `{ toTrial, toActive, toCompleted }` (ContractLifecycleService.advanceDue). |

### Identity & auth

#### `GET` /auth/admin/ping

Role-guard smoke/demo endpoint that confirms admin-level access and echoes the caller's role.

**Auth:** JWT (admin/super_admin role)

**Request:** _none_

**Response:**

```ts
{ ok: boolean, role: string }  // e.g. { ok: true, role: 'admin' }
```

**Notes:** Guarded by JwtAuthGuard + RolesGuard with @Roles('admin','super_admin'); any other role → 403. Demonstrates RBAC; carries no business logic.

### Wallet & money

#### `GET` /admin/escrow/unfunded

Live contracts whose current month has not been paid for — the ops chase list (EscrowLifecycleService.listUnfunded).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
UnfundedContractDto[] {
  contractId, parentId, teacherId, period /* 'YYYY-MM' */,
  dueMinor, fundedMinor, currency,
  outstandingMinor: number,      // still to pay for this month, after credit
  earlierBalanceMinor: number,   // owed for earlier months' lessons, summed
  overdue: boolean, paused: boolean,
  unfundedSessions: number, unfundedMinor: number,
  shortfallMinor: number         // escrow short of the lessons it has to cover
}
```

**Notes:** Worst first — paused, then overdue, then the size of the hole. `outstandingMinor` and `earlierBalanceMinor` are the figures the family's Pay button charges; the console's "Still owed" sums them. Sua bills monthly in advance, and before the escrow-billing lifecycle **nothing in the product ever asked a parent to pay** (`computeMonthAmount` had exactly one caller, the parent-initiated pull), so non-funding was the default failure mode and stayed invisible until settlement died. An unfunded month does **not** stop lessons — a family is not cut off over a late MoMo payment — but once the tutor's unpaid delivered work reaches `ESCROW_EXPOSURE_WEEKS × sessionsPerWeek` (default ~1 week) upcoming sessions pause until it is funded. `paused` is derived, never stored.


#### `GET` /admin/refunds

The ops worklist of money Sua owes back to parents, oldest first (RefundsService.listOwed).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
RefundDto[] {
  id, parentId, parentName: string|null, parentPhoneE164: string|null,
  bookingId: string|null, contractId: string|null,
  amountMinor: number, currency: string, status: PaymentStatus, reason: RefundReason,
  sourceRef: string|null,   // the ledger reference of the credit that created the obligation
  paidRef: string|null, note: string|null, failReason: string|null,
  createdAt, updatedAt
}
```

**Notes:** Five code paths credit `refund_clearing` (dispute full/partial refund, contract cancellation, escrow surplus, admin escrow refund, no-match booking reject) and **paying it is a manual MoMo transfer** — there is no parent wallet to pay from. So this queue *is* the mechanism: without it a refund is a balanced ledger entry with nobody's name on it. An obligation is a `pending` row of `payment_type='refund'` (no migration — the type is in `0001`), recorded **inside** each settle transaction and idempotent on the credit's own `sourceRef`, so a replayed refund owes the family once. Oldest first, because the family that has waited longest is at the top. `parentName`/`parentPhoneE164` are resolved because you cannot send MoMo to a UUID.

#### `GET` /admin/refunds/paid

Recently settled refunds, for audit (RefundsService.listPaid).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:** `RefundDto[]`

**Notes:** **`success` only.** It once returned `failed` rows too under the heading "what was paid" — a failed send was not paid.

#### `GET` /admin/refunds/stuck

Refunds ops tried to send and could not (RefundsService.listStuck).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:** `RefundDto[]` — each carrying `failReason`

**Notes:** Still owed, still backed by cash in `refund_clearing`, and previously **visible nowhere in the console**: `listOwed` filtered them out, nothing rendered `listPaid`, and `markPaid` refused them outright. They need a *different* action — chase the family for a working number, not send a transfer — which is why they are their own list. `failReason` (what ops typed when the send failed) was recorded since the queue was built and never returned, so the operator picking the row up again could not see the one thing they needed.

#### `GET` /admin/refunds/summary

Totals, plus whether the worklist agrees with the ledger (RefundsService.summary).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
RefundsSummaryDto {
  currency: string,
  owedCount: number, owedMinor: number,       // pending/initiated — the active worklist
  stuckCount: number, stuckMinor: number,     // counted separately, still owed
  staleCount: number,                         // owed longer than REFUND_ALERT_AFTER_HOURS (default 72)
  ledgerBalanceMinor: number,
  driftMinor: number,                         // refund_clearing − (owed + stuck)
  oldestOwedAt: string|null
}
```

**Notes:** **`driftMinor` is the number that matters** — it is what proves the queue is *complete* rather than merely plausible. Non-zero means money was credited with no obligation row behind it, or left without being recorded. Stuck refunds are subtracted for exactly that reason: marking one failed must not permanently pin the alarm on and destroy the only signal the queue has. The `monitor` job alerts on ageing, stuck and drift (`ops_refund_backlog`, critical), deduped on the **reason string** so an unchanged backlog stays quiet for a day while one that grows raises a fresh alert.

#### `POST` /admin/refunds/:id/mark-paid

Records the manual transfer, discharging the debt in the ledger (RefundsService.markPaid).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ providerRef: string /* 3–120 chars, REQUIRED */, sentFrom: 'company_momo' | 'paystack' /* REQUIRED */, channel?: PaymentChannel, provider?: string, note?: string /* ≤500 */ }
```

**Response:** `RefundDto` (now carrying `sentFrom`, `null` on a refund paid before it was asked)

**Notes:** Returns 200 (@HttpCode). **`sentFrom` is required and decides the books** (a decision, 2026-11-14), so it is never defaulted: `paystack` posts `refund_clearing −X / momo_clearing +X` (the money left the gateway balance); `company_momo` posts `refund_clearing −X / platform_revenue +X` (it left Sua's own number, so the family's money still at the gateway is now Sua's). Either way under `refund:paid:<id>`, so it can post only once. **`providerRef` is required** — an untraceable "paid" is worse than none. A **`failed` row is deliberately still payable**: `markFailed` moves no money and nothing in the product can raise a replacement (`recordOwed` is idempotent on `sourceRef` and only settlement paths call it), so refusing here stranded the family's money in `refund_clearing` forever.

#### `POST` /admin/refunds/:id/mark-failed

Records that ops could not send it — a dead number, a rejected transfer (RefundsService.markFailed).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ reason: string }
```

**Response:** `RefundDto`

**Notes:** Returns 200 (@HttpCode). **Moves no money** — the obligation stands and the cash stays in `refund_clearing`. The row moves to `GET /admin/refunds/stuck` and stays payable once ops has a working number.


#### `POST` /admin/refunds/goodwill

Pays a family back for a lesson that has **already settled** (SettlementService.goodwillRefund).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ sessionId: string; amountMinor: number; reason: string }   // reason >= 10 chars
```

**Response:** `RefundDto`

**Notes:** Returns 201. A dispute can only be raised before a session settles, so this is the only route for a family who comes to us after the window closed. **The tutor is not clawed back** — their wallet may already be empty and `settled` is terminal; Sua absorbs it, posting `platform_revenue −X / refund_clearing +X` (the same shape as a no-match booking-fee refund), and the obligation joins the ordinary refunds worklist. `amountMinor` is capped at what the lesson actually took from the family (`netToTeacherMinor + commissionMinor`) — for a wasted trip that is only the no-access compensation share, because the rest never left escrow. One per lesson: a second attempt is **409** rather than a silent no-op. Writes an `audit_log` `session.goodwill_refund` row carrying the amount, the cap and the reason. 400 if the session is not settled.


#### `GET` /admin/treasury

Sua's cash position at the payment gateway (TreasuryService.position).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:** `TreasuryPositionDto`

```ts
{
  currency: string;
  balanceMinor: number | null;   // null = could not be read; NOT zero
  readAt: string; readError: string | null;
  expectedMinor: number;          // −momo_clearing: what the books say is there
  driftMinor: number | null;      // balance − expected
  owedToOthersMinor: number;      // escrow + tutor wallets + refunds owed
  withdrawableNowMinor: number;   // what every tutor could withdraw today
  escrowHeldMinor: number; refundsOwedMinor: number; platformRevenueMinor: number;
  legacyHandPaidMinor: number;    // hand payouts booked the OLD way (as leaving the gateway), before 2026-11-14
  chargeFeesBookedMinor: number;  // gateway fees on incoming charges booked so far
  payoutFeesBookedMinor: number;  // gateway fees on outgoing transfers booked so far
}
```

**Notes:** Teacher payouts are gateway transfers issued with `source: 'balance'`, so this balance is the hard ceiling on everything the platform can pay out — `GET /admin/reconciliation` only ever compares the books to themselves and reads `ok` whether or not the money exists. Because every ledger transaction balances, `expectedMinor` (`−momo_clearing`) equals escrow + tutor wallets + refunds owed + Sua's own revenue, so the identity is free. `balanceMinor: null` means the gateway could not be asked (no credential, a currency it does not list, or a failed call — `readError` says which) and **must not be rendered as an empty balance**. Money Sua moves itself — earnings taken out, a top-up put in — is recorded with `POST /admin/treasury/movements`, and hand payments from the company number are booked as Sua's own money, so neither shows in the drift; an unexplained `driftMinor` usually means a move nobody recorded (an automatic sweep to a bank), or a charge the webhook never recorded. `legacyHandPaidMinor` names hand payouts recorded before 2026-11-14, which were booked as leaving the gateway: moving that much from the gateway to the company number closes it, and that move must **not** be recorded as a movement. Gateway fees are posted to the ledger as an expense — on each charge (`gateway:fee:<paymentId>`) and on each payout transfer (`gateway:transfer-fee:<payoutId>`, read from the transfer's `fee_charged`) — from the moment each shipped, so money moved before that is not fee-adjusted. A fee that cannot be read with confidence is not booked rather than guessed; `chargeFeesBookedMinor`/`payoutFeesBookedMinor` are there to be checked against the gateway's own dashboard.


#### `POST` /admin/treasury/movements

Records money Sua itself moved in or out of the gateway balance (TreasuryMovementsService.record).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `RecordTreasuryMovementRequest`

```ts
{
  requestId: string;             // UUID, minted once per intended move — the idempotency key
  direction: 'out' | 'in';
  amountMinor: number;           // integer, 1 … 10^10
  externalRef: string;           // 3–120 chars: the gateway's or bank's reference for the move
  note: string;                  // 10–500 chars: why it moved
}
```

**Response:** `TreasuryMovementDto` — `{ id, direction, amountMinor, currency, externalRef, note, recordedBy, recordedByName, recordedAt }`

**Notes:** Returns 200. `out` posts `platform_revenue −X / momo_clearing +X` (Sua's own earnings taken out to the bank or the company number); `in` posts `momo_clearing −X / platform_revenue +X` (a top-up). Either way the expectation moves exactly as much as the real balance, so `GET /admin/treasury` → `driftMinor` stays put. **`out` is capped at Sua's own share** (every `platform_revenue` account, summed) and refused with **409** above it: the rest belongs to families and tutors, and withdrawals draw on it. Posted under `treasury:move:<requestId>` in one transaction with an `audit_log` row (`treasury.money_moved`, entity `treasury_movement`, carrying the amount, reference and note — nothing personal), behind a transaction-scoped advisory lock so two operators cannot together take out more than the share. Sending the same `requestId` again returns the original movement and records nothing. Records only — it moves no money.

#### `GET` /admin/treasury/movements

The most recent money moves, newest first (TreasuryMovementsService.list).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:** `TreasuryMovementDto[]` (up to 50)

**Notes:** The ledger transactions under `treasury:move:` are the money truth (the direction is the sign of the `momo_clearing` leg); the audit row supplies who recorded each, the reference and the note.


#### `GET` /admin/payouts/held

Withdrawals parked because the gateway balance was short (PayoutService.listHeldForFunding).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:** `AdminPayoutDto[]` (PayoutDto + `teacherName`)

**Notes:** `status: 'processing'` with `attemptCount: 0` — nothing was sent and no attempt was spent. A platform-funding problem is not the payout's fault, so it does not consume the tutor's attempt budget, the tutor is **not** sent `payout_failed`, and the row stays reserved against their wallet so no duplicate is minted. The ordinary reconcile sweep resumes it automatically once the balance is topped up.


#### `GET` /admin/reconciliation

Runs the ledger reconciliation check: for every account compares its denormalised balance against the sum of its entries and reports any drift.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
ReconciliationReportDto { ok: boolean, checkedAt: string, accounts: ReconciliationAccountDto[] } where ReconciliationAccountDto = { accountId: string, accountType: LedgerAccountType, ownerId: string|null, currency: string, balanceMinor: number, computedMinor: number, driftMinor: number }
```

**Notes:** ok is true only when every account's driftMinor === 0 (balanceMinor === computedMinor). Read-only; amounts in pesewas.

#### `GET` /admin/payouts/failed

Lists payouts stuck in the manual fallback queue (status='failed'), oldest first.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
PayoutDto[] { id, teacherId, amountMinor, currency, channel, momoNumber, status: PayoutStatus, isAuto, attemptCount, lastError: string|null, requestedAt, completedAt }
```

**Notes:** Filtered to status='failed', ordered by requestedAt ASC (oldest first) so ops clears the backlog in order.

#### `POST` /admin/payouts/:id/retry

Admin re-triggers a stuck/failed payout: resets the attempt counter and re-attempts the transfer once.

**Auth:** JWT (admin/super_admin)

**Request:** `— (path param :id is the payout UUID)`

**Response:**

```ts
PayoutDto { id, teacherId, amountMinor, currency, channel, momoNumber, status: PayoutStatus, isAuto, attemptCount, lastError: string|null, requestedAt, completedAt }
```

**Notes:** Returns HTTP 200. :id validated as UUID (ParseUUIDPipe) → 400 if malformed. 404 if payout not found; 400 if already 'paid'; 409 if cancelled, being paid by hand, or automatic payouts are switched off. The gateway is asked about the current attempt first: a transfer that already succeeded is recorded rather than re-sent, and one still pending is refused (400). `attemptCount` is never reset — it is what makes each gateway reference unique. A `failed` payout is only put back in flight when the tutor's balance still covers it (409 otherwise: a failed payout stops reserving the money, so the tutor may have withdrawn it again).

#### `GET` /admin/payouts/control

Whether tutor withdrawals are sent automatically (PayoutControlService.state).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:**

```ts
PayoutControlDto { automatic: boolean, since: string|null, byUserId: string|null, byName: string|null, reason: string|null }
```

**Notes:** The setting has no table of its own: it is derived from the newest `audit_log` row with `entity_type = 'payout_control'` (`payouts.paused` / `payouts.resumed`), so the setting and its history cannot disagree. `since: null` means it has never been changed (automatic).

#### `POST` /admin/payouts/pause

Switches automatic payouts off.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `PausePayoutsRequest { reason: string }` — 10–500 characters.

**Response:** `PayoutControlDto`

**Notes:** Returns HTTP 200. Nothing is SENT automatically while off: tutor requests and auto-withdrawals are accepted and stay `requested` (the money is set aside), and the hourly sweep re-sends nothing. Money that already moved is still recorded — the sweep still verifies sent transfers and `transfer.*` webhooks still apply. Repeating it while already off adds no audit row. Pages every admin (`ops_payouts_paused`, critical → SMS fallback); the monitor re-pages once a day after the first 24 hours.

#### `POST` /admin/payouts/resume

Switches automatic payouts back on.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `ResumePayoutsRequest { note?: string }`

**Response:** `PayoutControlDto`

**Notes:** Returns HTTP 200. Nothing is sent inline: queued `requested` payouts go out on the next hourly `auto-payouts` sweep (or run that job now from the scheduler), and only once they are more than 5 minutes old. Notifies admins in-app (`ops_payouts_resumed`).

#### `GET` /admin/payouts/awaiting

Withdrawals waiting for a person (PayoutService.listAwaitingReview).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:**

```ts
AdminPayoutDto[]  // PayoutDto + { teacherName: string|null }, oldest first
```

**Notes:** `status: 'requested'` (queued, nothing sent) plus `status: 'processing'` with `paidByHand: true` (claimed for a hand payment).

#### `POST` /admin/payouts/:id/claim-manual

Step 1 of paying a withdrawal by hand from Sua's own mobile money number.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `— (path param :id is the payout UUID)`

**Response:** `AdminPayoutDto` (now `processing`, `paidByHand: true`)

**Notes:** Returns HTTP 200. Allowed on `requested`, `processing` and `failed`. Before claiming, the gateway is asked about the current attempt (skipped when nothing was ever sent): `success` → recorded as paid and refused (409: do not send money); `pending` → 409; unreachable → 409; not found but attempted in the last 10 minutes → 409 (it may still land). A claimed payout is skipped by the sweep, retries, `process()` and the funding list, even with automatic payouts on. Reviving a `failed` payout requires the tutor's balance to still cover it. Repeating the claim returns the claimed payout. Audited (`payout.hand_claimed`).

#### `POST` /admin/payouts/:id/mark-paid

Step 3: records the money an operator sent by hand.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `MarkPayoutPaidRequest { providerRef: string, note?: string }` — `providerRef` is the MoMo transaction id (3–120 chars).

**Response:** `AdminPayoutDto` (`paid`)

**Notes:** Returns HTTP 200; 409 unless the payout is claimed for a hand payment, or if it is already paid. Posts `teacher_wallet −X / platform_revenue +X` under the same reference as a gateway payout (`payout:<id>`), so it can never post twice: the money left Sua's own number, so the tutor's share still at the gateway is now Sua's (a decision, 2026-11-14 — until then it was booked as leaving the gateway, which left the gateway holding more than the books expected). Moving that cash back across is then recorded with `POST /admin/treasury/movements` (`out`). The tutor gets `payout_paid` worded for a hand payment. Audited (`payout.hand_paid`).

#### `POST` /admin/payouts/:id/release-manual

Undoes a hand-payment claim.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `— (path param :id is the payout UUID)`

**Response:** `AdminPayoutDto`

**Notes:** Returns HTTP 200; 409 if the payout is not claimed. A payout never sent goes back to `requested`; one sent before goes back to `processing`, where the sweep asks the gateway about its last attempt first. Audited (`payout.hand_released`).

#### `POST` /admin/payouts/:id/cancel

Cancels a withdrawal — the outcome when an investigation says do not pay.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `CancelPayoutRequest { reason: string }` — 10–500 characters, internal.

**Response:** `AdminPayoutDto` (`cancelled`)

**Notes:** Returns HTTP 200. Allowed on `requested`, `processing` and `failed`; runs the same gateway check as a claim unless the payout is already claimed. A cancelled payout no longer reserves the tutor's balance, so the money is back in what they can withdraw. The tutor gets `payout_cancelled`, which never carries the reason (it may be about fraud); the reason is kept in the audit row (`payout.cancelled`).

#### `POST` /admin/contracts/:id/escrow-refund

Refunds all unreleased escrow for a contract into refund_clearing (e.g. on cancellation) and returns the total refunded.

**Auth:** JWT (admin/super_admin)

**Request:** `— (path param :id is the contract UUID)`

**Response:**

```ts
{ refundedMinor: number }
```

**Notes:** Returns HTTP 200. :id validated as UUID (ParseUUIDPipe) → 400 if malformed. For each hold posts a balanced ledger txn (escrow_holding -remaining / refund_clearing +remaining, reference `escrow:refund:<holdId>`) and marks it refunded; MoMo reversal to the parent remains a manual ops step. refundedMinor is total pesewas moved (0 if nothing to refund).

### Payments

#### `GET` /admin/payments

Ops view of inbound payments (PaymentsService.listAll).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `?status=pending|initiated|success|failed|refunded|reversed` (optional; an unrecognised value is ignored rather than rejected)

**Response:** `PaymentDto[]`

**Notes:** The console defaults the filter to `pending` — the rows that need a human.

#### `POST` /admin/payments/:id/reconcile

Re-verifies any charge against the gateway and settles it idempotently (PaymentsService.reconcile).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:** `ReconcilePaymentResponse extends PaymentDto { settled: boolean }`

**Notes:** Returns 200 (@HttpCode). Same service as the payer-facing route, unscoped. Safe to re-run.

### Trust & safeguarding

#### `GET` /admin/welfare-reports

The welfare-report queue — metadata only (WelfareReportsService.list).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `?status=open|reviewing|resolved` (optional)

**Response:**

```ts
WelfareReportDto[]  // newest first; NO `detail`
```

**Notes:** The listing **deliberately omits the narrative** — it is the most sensitive free text in the product and can contain a minor's personal data, so need-to-know plus Act 843 minimisation means only the per-report detail call decrypts it. Ward names are **first name only**.

#### `GET` /admin/welfare-reports/:id

One report, with the narrative decrypted (WelfareReportsService.getDetail).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
WelfareReportDetailDto extends WelfareReportDto { detail: string, resolutionNote: string|null }
```

**Notes:** **The only endpoint anywhere that decrypts `detail`.** One report at a time, by design. Each opening writes an `audit_log` row `welfare_report.opened` naming who opened which report — never what it says (the privacy policy says administrator access to safeguarding reports is logged).

#### `POST` /admin/welfare-reports/:id/resolve

Closes a report with an outcome (WelfareReportsService.resolve).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ outcome: 'no_action'|'supported'|'referred_externally', note?: string }
```

**Response:**

```ts
WelfareReportDetailDto
```

**Notes:** Returns 200 (@HttpCode). Notifies the reporter with `welfare_report_resolved` — **not critical** (it needs no action, and SMS-ing it would spend the gateway minute-budget that OTP logins share), and the copy carries **no outcome and no detail**: a push body is read off a lock screen, sometimes in the very household the concern is about, so it is titled "Sua safeguarding" and says only that the report was reviewed.



#### `GET` /admin/reviews

The console's review queue (ReviewModerationService.list).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** query `filter?: 'reported'|'hidden'|'all'` (default `reported`)

**Response:**

```ts
AdminReviewDto[] { id, contractId, rating, comment: string|null, isPublished, createdAt, teacherId, teacherName, parentId, parentName,
  openReports: { reporterId, reporterName, reporterRole: 'parent'|'teacher'|null, reason, reportedAt }[],
  lastDecision: { action: 'keep'|'hide'|'unhide', reason: string|null, byName: string|null, at } | null }
```

**Notes:** `reported` = reviews with a report still waiting on a decision, oldest report first; `hidden` = taken-down reviews; `all` = the newest. At most 200. A report is "open" when it was made after the latest decision on that review — reports and decisions are both `audit_log` rows, so the queue and its history cannot disagree. `comment` is the text as stored (new reviews are stored with phone numbers and emails already masked).

#### `POST` /admin/reviews/:id/keep

Leaves a reported review up and closes the reports against it (ReviewModerationService.moderate).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ reason: string /* 10–1000 chars, kept in the audit log, never sent */ }
```

**Response:**

```ts
AdminReviewDto
```

**Notes:** Returns 200 (@HttpCode). 400 if the review is taken down (put it back instead) or nobody has reported it since its last decision. Writes `review.reports_dismissed` and tells each person whose report it closes (`review_report_decided`, outcome `kept`, not critical).

#### `POST` /admin/reviews/:id/hide

Takes a review down (ReviewModerationService.moderate).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ reason: string /* 10–1000 chars */ }
```

**Response:**

```ts
AdminReviewDto
```

**Notes:** Returns 200 (@HttpCode). Sets `reviews.is_published = false` and recomputes the tutor's `rating_avg` **in the same transaction**, under a row lock so two admins cannot decide one review at once. Nothing is deleted. Writes `review.hidden` (reason + how many reports it closed). Tells the author (`review_removed`, which points at Terms §10 and never carries the admin's reason) and each person whose report it closes (`review_report_decided`, outcome `removed`). Hiding needs no report — an admin can take down a review they found themselves. 400 if already taken down.

#### `POST` /admin/reviews/:id/unhide

Puts a taken-down review back (ReviewModerationService.moderate).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ reason: string /* 10–1000 chars */ }
```

**Response:**

```ts
AdminReviewDto
```

**Notes:** Returns 200 (@HttpCode). The review shows again and counts towards the rating (recomputed in the same transaction). Writes `review.unhidden` and tells the author (`review_restored`). 400 if it is already showing.

#### `GET` /admin/disputes

Lists the dispute queue (optionally filtered by status), newest first.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
query: { status?: 'open'|'evidence_gathering'|'under_review'|'resolved'|'withdrawn' }
```

**Response:**

```ts
DisputeDto[] where DisputeDto = { id: string, contractId: string, sessionId: string|null, raisedBy: string, raisedRole: 'parent'|'teacher'|'admin', reason: string, status: 'open'|'evidence_gathering'|'under_review'|'resolved'|'withdrawn', resolution: 'full_refund'|'partial_refund'|'teacher_favour'|'none', refundMinor: number, resolvedBy: string|null, rulingNote: string|null, createdAt: string, resolvedAt: string|null }
```

**Notes:** Ordered by createdAt DESC. No pagination. Omitting status returns all disputes. Money fields (refundMinor) are integer pesewas.

#### `GET` /admin/disputes/:id

Returns a single dispute with its auto-snapshotted evidence.

**Auth:** JWT (admin/super_admin)

**Request:** `— (path param :id is a UUID, validated by ParseUUIDPipe)`

**Response:**

```ts
DisputeDetailDto = DisputeDto & { evidence: DisputeEvidenceDto[], settlement: DisputeSettlementPreviewDto | null } where DisputeEvidenceDto = { id: string, evidenceType: string /* session_log|checkin|message|statement */, refId: string|null, snapshot: Record<string,unknown>, createdAt: string }
// DisputeSettlementPreviewDto = { currency, sessionAmountMinor, statusAtDispute, poolMinor, maxRefundMinor,
//   commissionBps, teacherFavourMinor, fullRefundMinor /* what a full_refund would actually return */ }
```

**Notes:** 404 if the dispute is not found. `settlement` says what each ruling would move, computed by the same escrow calculation the ruling itself uses; `fullRefundMinor` is less than the lesson (or 0) when the month was paid short. Evidence ordered by createdAt ASC; snapshots are immutable evidence captured at dispute creation (session log, check-in events, masked messages, statements).

#### `POST` /admin/disputes/:id/resolve

Rules on a dispute: applies the resolution to the ledger, closes the dispute, and notifies both parties.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ resolution: 'full_refund'|'partial_refund'|'teacher_favour'|'none', refundMinor?: number, rulingNote?: string }
```

**Response:**

```ts
DisputeDetailDto (the updated dispute with status 'resolved', its resolution/refundMinor/resolvedBy/rulingNote/resolvedAt set, plus evidence[])
```

**Notes:** Returns HTTP 200 (not 201). refundMinor is integer pesewas, required and >0 for partial_refund (else 400); rulingNote max 2000 chars. 400 if the dispute is already closed (not in open/evidence_gathering/under_review). For a session-scoped dispute the session must be in 'disputed' status (else 400/404); settlement.settleDispute posts the double-entry ledger effect: full_refund cancels the session and refunds **whatever escrow actually holds for that lesson** once every other unsettled lesson's claim is left alone — the whole lesson in a month paid in full, less or nothing in a month paid short, and it never fails for want of it (decision 2026-11, 7B); the dispute's `refundMinor` and the family's notification carry the amount that actually moved, partial_refund refunds refundMinor and settles the remainder, teacher_favour/none settle normally. Contract-level disputes (no sessionId) apply no automatic ledger effect (ops-handled). Writes an audit_log 'dispute.resolved' entry and queues 'dispute_resolved' notifications to parent + teacher.

#### `GET` /admin/safeguarding-cases

Lists safeguarding cases newest-first, optionally filtered by case status.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
query: { status?: 'open'|'investigating'|'resolved' }
```

**Response:**

```ts
SafeguardingCaseDto[] — { id: string, teacherId: string, trigger: string, severity: 'standard'|'senior_escalation', status: 'open'|'investigating'|'resolved', outcome: string|null, assignedTo: string|null, createdAt: string, resolvedAt: string|null }[]
```

**Notes:** status is validated via @IsIn(SAFEGUARDING_STATUSES) but omitting it returns all cases. No pagination.

#### `GET` /admin/safeguarding-cases/:id

Returns one safeguarding case plus the full complaint log for its teacher.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
SafeguardingCaseDetailDto — SafeguardingCaseDto fields + complaints: ConductComplaintDto[] (each { id: string, teacherId: string, complainantId: string|null, category: string, detail: string|null, isWelfare: boolean, createdAt: string })
```

**Notes:** :id validated by ParseUUIDPipe (400 on non-UUID). 404 'Safeguarding case not found' if missing. complaints ordered createdAt DESC.

#### `POST` /admin/safeguarding-cases/:id/assign

Assigns the case to an admin and moves it from open to investigating.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ assignedTo: string /* UUID */ }
```

**Response:**

```ts
SafeguardingCaseDto — { id, teacherId, trigger, severity, status, outcome, assignedTo, createdAt, resolvedAt }
```

**Notes:** Returns HTTP 200 (not 201). Sets assignedTo; if status='open' transitions to 'investigating'. Writes an audit_log 'safeguarding.assigned' (actor = signed-in admin). :id ParseUUIDPipe; 404 if case missing.

#### `POST` /admin/safeguarding-cases/:id/resolve

Resolves a case with an outcome, either reinstating the teacher or cancelling their frozen contracts.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ outcome: 'reinstated'|'suspended'|'legally_referred', note?: string /* max 2000 */ }
```

**Response:**

```ts
SafeguardingCaseDto — { id, teacherId, trigger, severity, status:'resolved', outcome, assignedTo, createdAt, resolvedAt }
```

**Notes:** Returns HTTP 200. Side effects: outcome='reinstated' sets users.status='active', restores 'suspended' contracts to 'trial' (if within trial window) or 'active', notifies 'account_reinstated'; 'suspended'/'legally_referred' cancels frozen contracts (cancelledBy='admin') and notifies 'account_safeguarding_action'. Writes audit_log 'safeguarding.resolved'. 400 'Case already resolved' if status already 'resolved'; 404 if missing. :id ParseUUIDPipe.

#### `GET` /admin/complaints

Lists conduct complaints for a given teacher, newest-first.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
query: { teacherId?: string /* UUID */ }
```

**Response:**

```ts
ConductComplaintDto[] — { id: string, teacherId: string, complainantId: string|null, category: string, detail: string|null, isWelfare: boolean, createdAt: string }[]
```

**Notes:** Returns an empty array [] when teacherId is omitted (no global list). teacherId validated by @IsUUID. Ordered createdAt DESC.

### Communications

#### `GET` /admin/conversations/:contractId/messages

Admin read-only access to a contract's message thread for dispute/safeguarding review, writing an audit-log entry on every read.

**Auth:** JWT (admin/super_admin) — @Roles('admin','super_admin')

**Request:** `— (path: contractId: string (UUID))`

**Response:**

```ts
MessagesResponse — { conversation: ConversationDto { id: string, contractId: string, createdAt: string }, messages: MessageDto[] { id: string, conversationId: string, senderId: string, body: string, readAt: string | null, createdAt: string } }
```

**Notes:** Side effect: records an audit_log row (action 'conversation.read', entityType 'conversations', changes { contractId, messageCount }) with the admin as actor. No party check (admins are not contract parties); 404 if the contract does not exist. Conversation auto-created; messages ordered createdAt ASC.

### Compliance (Act 843)

#### `GET` /admin/compliance/child-safety

Approved tutors who have not signed the Child Safety policy now in force (ChildSafetyRenewalService.report, decision 6B).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
ChildSafetyRenewalReportDto {
  currentVersion: string,      // POLICY_VERSION_CHILD_SAFETY
  publishedAt: string,         // when this server first saw that version in force (ISO)
  deadline: string,            // publishedAt + CHILD_SAFETY_RESIGN_GRACE_DAYS (ISO)
  graceDays: number,           // default 14
  unsigned: [{ teacherId, fullName: string|null, phoneE164: string|null, signedVersion: string|null, hidden: boolean }]
}
```

**Notes:** Lives on `AdminChildSafetyController` in the teachers module (the compliance module cannot import teachers, which imports it). Only **approved, active** tutors are listed; before approval onboarding requires the current version anyway. `publishedAt` is recorded in `audit_log` (`entity_type='policy_publication'`, action `policy.child_safety_published`, `changes.version`) at boot and on any read, so the grace starts with the deploy that changes the env var. `hidden` is true for everyone listed once `deadline` has passed: they are absent from `GET /teachers`, `GET /teachers/:id` 404s, and `POST /bookings` refuses them, until they sign. Lessons already booked carry on.

#### `GET` /admin/compliance/consent-coverage

Reports every parent/teacher still missing a required Act 843 consent — terms + privacy for all, kyc_processing for teachers, and child_data for parents who have at least one ward.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
ConsentCoverageDto = { totalChecked: number, gaps: ConsentGapDto[] } where ConsentGapDto = { userId: string, role: UserRole, missing: ConsentType[] }
```

**Notes:** Only parent/teacher roles are checked (totalChecked counts them). A consent counts as held only if granted && !withdrawnAt. No pagination — full scan of users/consents/wards.

#### `GET` /admin/compliance/users/:id/deletion-check

What would stop this person deleting their own account — the same check the apps run before **Delete my account** (`GET /me/account/deletion-check`). An erasure skips these checks on purpose (it is how a stuck account is closed), so the console's erasure dialog reads this first and makes the operator acknowledge anything outstanding. A deletion request that arrives through the website (Google Play's required web route) would otherwise be erased with earnings still in the wallet or lessons still booked.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
path: { id: string (UUID, ParseUUIDPipe) }; no body
```

**Response:**

```ts
AccountDeletionCheckDto { canDelete: boolean; blockers: { code: 'live_contracts' | 'wallet_balance' | 'pending_payouts' | 'open_disputes'; message: string; resolution: 'you' | 'waiting' | 'support'; count?: number; amountMinor?: number }[] }
```

**Notes:** 404 for an id that names no account, so a typo is not read as "nothing in the way". The `message` text is written to the account holder ("You have…"); the console shows its own wording from `code`, `count` and `amountMinor`. Reading it is not audited: it discloses nothing the console does not already show.

#### `POST` /admin/compliance/users/:id/erase

Right-to-erasure — anonymizes the user's PII (user, teacher/parent profiles, wards, referees, the saved mobile money number), deletes KYC document rows + their storage objects, withdraws all live consents, and deactivates the account, while preserving ledger/session/payment rows for financial audit.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
path: { id: string (UUID, ParseUUIDPipe) }; no body
```

**Response:**

```ts
EraseUserResponse = { userId: string, erased: true, anonymized: string[], anonymizedAt: string }
```

**Notes:** Returns HTTP 200 (explicit @HttpCode). 400 if :id is not a valid UUID (ParseUUIDPipe); 404 if user not found. All DB scrubbing runs in one transaction (user tombstoned to phoneE164=`erased:<id>`, status='deactivated'); KYC storage objects deleted best-effort AFTER commit (failures only warn-logged). `anonymized` lists which tables were scrubbed. Writes a `compliance.user_erased` audit_log row (actor = the admin). Ledger/session/payment rows are intentionally retained so books still reconcile.

### Admin

#### `GET` /admin/verifications

Lists the teacher-verification queue, optionally filtered to one verification status (defaults to the active review statuses).

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
query: { status?: TeacherVerifStatus }  // 'registered'|'documents_submitted'|'under_review'|'more_info_required'|'approved'|'rejected'
```

**Response:**

```ts
VerificationQueueItemDto[]  // { teacherId: string, fullName: string|null, phoneE164: string|null, verificationStatus: TeacherVerifStatus, subjectCount: number, documentCount: number, referenceCount: number, submittedAt: string|null, createdAt: string }[]
```

**Notes:** No status filter => defaults to active queue statuses (documents_submitted, under_review, more_info_required). Ordered by profile updatedAt ASC. Not paginated. submittedAt is the latest 'documents_submitted' review timestamp.

#### `GET` /admin/verifications/kpi/approval-time

Returns the average and max admin review turnaround (submission to approval) across all approved teachers.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
ApprovalTimeKpiDto  // { sampleSize: number, averageSeconds: number, maxSeconds: number }
```

**Notes:** Route declared before ':teacherId' so the KPI path is never shadowed. Computed from verification_reviews (submission->approval deltas); returns zeros when sampleSize is 0.

#### `GET` /admin/verifications/:teacherId

Returns the full verification detail for one teacher (profile, subjects, documents, references, badges, and review history).

**Auth:** JWT (admin/super_admin)

**Request:** `—  // path: teacherId (UUID, ParseUUIDPipe)`

**Response:**

```ts
VerificationDetailDto = TeacherProfileDto & { reviews: VerificationReviewDto[] }  // TeacherProfileDto: { userId, fullName: string|null, phoneE164: string|null, capability: TeachingCapability, languages: string[], bio: string|null, yearsExperience: number|null, serviceGeohash5: string|null, serviceRadiusKm: number, photoUrl: string|null, acceptingBookings: boolean, verificationStatus: TeacherVerifStatus, approvedAt: string|null, rejectedReason: string|null, ratingAvg: number, completedSessions: number, hasGhanaCard: boolean, safetyDeclarationSigned: boolean, kycConsentGranted: boolean, subjects: TeacherSubjectDto[], documents: TeacherDocumentDto[], references: TeacherReferenceDto[], badges: TeacherBadgeDto[] }; VerificationReviewDto: { id, reviewerId, fromStatus: TeacherVerifStatus, toStatus: TeacherVerifStatus, note: string|null, createdAt: string }
```

**Notes:** Delegates to TeachersService.getVerificationDetail — this admin view is the only place document links are minted: each TeacherDocumentDto.downloadUrl is a `GET /kyc-files/:id` link on the API, made out to the admin asking and valid for `STORAGE_SIGNED_URL_TTL_SECONDS`. Raw Ghana Card number is never returned. 404 if the teacher profile does not exist.

#### `POST` /admin/verifications/:teacherId/claim

Claims a submitted application for review, transitioning it from documents_submitted to under_review.

**Auth:** JWT (admin/super_admin)

**Request:** `—  // path: teacherId (UUID); no body`

**Response:** `VerificationDetailDto  // same shape as GET /admin/verifications/:teacherId`

**Notes:** HTTP 200. Only allowed when verificationStatus is 'documents_submitted' (else 400). Writes a verification_reviews row and an audit_log 'admin.teacher_review_claimed'.

#### `POST` /admin/verifications/:teacherId/documents/:documentId/review

Accepts or rejects a single uploaded teacher document, recording the reviewer, note, and timestamp.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ status: 'accepted'|'rejected', note?: string }  // ReviewDocumentDto; note maxLength 1000
```

**Response:**

```ts
TeacherDocumentDto  // { id: string, docType: DocumentType, status: DocumentStatus, reviewNote: string|null, uploadedAt: string, reviewedAt: string|null, downloadUrl?: string }
```

**Notes:** HTTP 200. Only permitted while the application is 'documents_submitted' or 'under_review' (else 400); 404 if the document doesn't belong to the teacher. Sets reviewedBy/reviewNote/reviewedAt; audit_log 'admin.document_reviewed'.

#### `POST` /admin/verifications/:teacherId/references/:referenceId/contact

Records the outcome of contacting a teacher's referee, stamping the contact time.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ outcome: string }  // LogReferenceContactDto; required, maxLength 1000
```

**Response:**

```ts
TeacherReferenceDto  // { id: string, refName: string, refPhone: string, relationship: string, contactedAt: string|null, outcome: string|null }
```

**Notes:** HTTP 200. Sets contactedAt=now and outcome. 404 if the reference doesn't belong to the teacher. Audit_log 'admin.reference_contacted'.

#### `POST` /admin/verifications/:teacherId/decision

Records the verification decision (approve, request more info, or reject) and runs the approval side effects when approved.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ decision: 'approved'|'more_info_required'|'rejected', note?: string }  // VerificationDecisionDto; note maxLength 1000, required (service-enforced 400) for more_info_required/rejected
```

**Response:** `VerificationDetailDto  // same shape as GET /admin/verifications/:teacherId`

**Notes:** HTTP 200. Requires current status 'under_review' (else 400). On 'approved': enforces all REQUIRED_TEACHER_DOCUMENTS (ghana_card_front, ghana_card_back, academic_certificate) are accepted (else 400), sets approvedAt, provisions a zero-balance teacher_wallet ledger account, grants the 'verified' badge (+ 'ges_licensed' when an accepted ges_licence exists), and emits the approval-time KPI log. On 'rejected': stores rejectedReason. Every path writes a verification_reviews row + an audit_log ('admin.teacher_approved'/'admin.teacher_rejected'/'admin.teacher_more_info_required').

#### `POST` /admin/verifications/:teacherId/badges

Grants (or un-revokes) a trust badge on a teacher and returns the teacher's active badges.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ badge: BadgeType, detail?: string }  // GrantBadgeDto; badge in 'verified'|'school_verified'|'community_referred'|'ges_licensed'; detail maxLength 160
```

**Response:**

```ts
TeacherBadgeDto[]  // { badge: BadgeType, detail: string|null, grantedAt: string }[]
```

**Notes:** HTTP 200. Idempotent upsert — an existing badge is un-revoked (revokedAt cleared) and its grantedBy/detail updated rather than duplicated. 404 if the teacher profile doesn't exist. Returns only non-revoked badges; audit_log 'admin.badge_granted'.

#### `POST` /admin/verifications/:teacherId/badges/:badge/revoke

Withdraws a trust badge from a teacher and returns the teacher's remaining active badges.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ reason: string }  // RevokeBadgeDto; reason minLength 5, maxLength 500
```

**Response:**

```ts
TeacherBadgeDto[]  // the badges still held, after the revoke
```

**Notes:** HTTP 200. Sets `teacher_badges.revoked_at`, which **every reader already honoured** — public discovery, the tutor's own profile and the admin detail all filter `revoked_at IS NULL` — while nothing could set it, so a badge once granted was permanent. The row is kept rather than deleted so the grant history survives and a re-grant un-revokes it. Idempotent: revoking an already-revoked badge is a no-op (200), so a double-click cannot fail. 400 if `:badge` is not a BadgeType or the reason is under 5 characters; 404 if the teacher profile doesn't exist or has never held that badge. Audit_log 'admin.badge_revoked' carries the reason.

#### `GET` /admin/bookings

Lists the booking-match queue (paid bookings awaiting an admin match), oldest first, with parent/teacher names resolved server-side.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
query: { status?: 'draft'|'payment_pending'|'paid'|'matching'|'matched'|'contract_created'|'cancelled'|'refunded' }
```

**Response:**

```ts
AdminBookingQueueItemDto[] — { bookingId: string, parentName: string|null, teacherName: string|null, status: BookingStatus, estimatedTotalMinor: number, bookingFeeMinor: number, currency: string, createdAt: string }[]
```

**Notes:** Money fields are integer minor units (pesewas). When status is omitted the queue defaults to statuses ['matching','matched']; a status filter narrows to that single status. Ordered by createdAt ASC. Returns [] when empty.

#### `GET` /admin/bookings/:id

Returns the full admin detail for one booking (plan lines, multi-ward discounts, and estimated totals) via BookingService.getDetailForAdmin.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
BookingDetailDto — extends BookingDto { id: string, parentId: string, teacherId: string, status: BookingStatus, currency: string, durationMonths: number, estimatedTotalMinor: number, bookingFeeMinor: number, contractId: string|null, contractStatus: ContractStatus|null, createdAt: string } plus { lines: BookingLineDto[] {wardId,subjectId,subjectName,mode,hourlyRateMinor,hoursPerSession,sessionsPerWeek}, wardDiscounts: WardDiscountPreview[] {wardId,wardIndex,discountBps}, projectedDiscountMinor: number }
```

**Notes:** :id is validated as a UUID (ParseUUIDPipe). estimatedTotalMinor is the whole-term total; money in minor units. projectedDiscountMinor is indicative only (money applied at settlement, Phase 4).

#### `POST` /admin/bookings/:id/confirm

Confirms the match: sets commission bps + start/trial/end dates on the scaffolded contract, moves it into its trial window (status `trial`, §5.2), and flips the booking to contract_created.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ commissionBps?: number (int 0–10000), startDate?: string (YYYY-MM-DD) }
```

**Response:** `BookingDetailDto — same shape as GET /admin/bookings/:id (refetched after confirm)`

**Notes:** Returns HTTP 200 (not 201). :id is a UUID. Requires booking status 'matching' or 'matched' (else 400) and an existing contract scaffold (else 404). commissionBps defaults to the active fee_rules.commission_bps for the booking currency; startDate defaults to today. Rolling monthly (decision 2026-11): the contract starts `active` with trialEndsOn and endDate null — it carries on until someone stops it. The parent's `booking_matched` asks them to pay for the first month before the first lesson. Sets contract.confirmedBy = admin. Writes audit_log 'admin.match_confirmed'.

#### `POST` /admin/bookings/:id/reject

Rejects the match (no suitable teacher): sets booking to refunded, cancels the scaffold contract, and reverses the booking-fee revenue into refund_clearing.

**Auth:** JWT (admin/super_admin)

**Request:**

```ts
{ reason?: string (max 500 chars) }
```

**Response:** `BookingDetailDto — same shape as GET /admin/bookings/:id (refetched after reject)`

**Notes:** Returns HTTP 200 (not 201). :id is a UUID. Requires booking status 'matching' or 'matched' (else 400); 404 if booking missing. Booking → 'refunded'; any linked contract → 'cancelled' (cancelledBy='admin', cancelReason = reason ?? 'No suitable teacher match'). If a successful booking_fee payment exists, posts a balanced double-entry ledger reversal (platform_revenue −amount / refund_clearing +amount, reference 'booking:refund:<paymentId>') and marks the payment 'reversed' — MoMo reversal to the parent is a separate manual ops step. Writes audit_log 'admin.match_rejected'.

#### `GET` /admin/dashboards/live-ops

Returns a live-ops snapshot for the operations dashboard: current open sessions plus 24h counts of late/no-show/no-access events and open disputes/safeguarding cases.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
LiveOpsDto: { openSessions: number, recentLate: number, recentNoShow: number, recentNoAccess: number, openDisputes: number, openSafeguardingCases: number, generatedAt: string }
```

**Notes:** recentLate/recentNoShow/recentNoAccess are counts of session_events (teacher_late / teacher_no_show / parent_not_available) in the last 24h; openDisputes counts status in open|evidence_gathering|under_review; openSafeguardingCases counts status in open|investigating.

#### `GET` /admin/metrics

Single Phase-8 observability snapshot combining the four KPIs, the live-ops view, and alert counters (failed payouts, stuck open sessions) computed in parallel.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
OpsMetricsDto: { generatedAt: string, completionRate: number, disputeResolutionHours: number|null, payoutSuccessRate: number, teacherRetention: number, failedPayouts: number, stuckSessions: number, liveOps: LiveOpsDto }
```

**Notes:** Aggregates AdminKpiService.completionRate/disputeResolutionTime/payoutSuccessRate/teacherRetention + liveOps and MonitoringService.countStuck (open sessions whose scheduledEnd is older than STUCK_SESSION_HOURS). failedPayouts is taken from the payout-success KPI's failed count. disputeResolutionHours is null when no disputes are resolved.

#### `GET` /admin/kpi/completion-rate

Computes the session completion-rate KPI: verified sessions divided by all scheduled sessions.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
CompletionRateKpiDto: { metric: 'session_completion_rate', value: number, unit: 'ratio'|'hours'|'count', sampleSize: number, computedAt: string, scheduled: number, completed: number }
```

**Notes:** value = completed/scheduled (0 when none); completed counts sessions with verifiedAt set; sampleSize equals scheduled. Also emits a structured kpi.session_completion_rate log line.

#### `GET` /admin/kpi/dispute-resolution-time

Computes the mean hours from dispute creation to resolution over resolved disputes.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
DisputeResolutionKpiDto: { metric: 'dispute_resolution_time', value: number, unit: 'ratio'|'hours'|'count', sampleSize: number, computedAt: string, resolvedCount: number, averageHours: number|null }
```

**Notes:** Only disputes with status='resolved' and a resolvedAt are averaged; averageHours (and value falls back to 0) is null when none resolved; sampleSize = resolvedCount. Emits a kpi.dispute_resolution_time log line.

#### `GET` /admin/kpi/payout-success-rate

Computes the payout success-rate KPI: paid payouts divided by (paid + failed).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
PayoutSuccessKpiDto: { metric: 'payout_success_rate', value: number, unit: 'ratio'|'hours'|'count', sampleSize: number, computedAt: string, paid: number, failed: number }
```

**Notes:** value = paid/(paid+failed) (0 when total is 0); sampleSize = paid+failed. Emits a kpi.payout_success_rate log line.

#### `GET` /admin/kpi/teacher-retention

Computes teacher retention: approved teachers with at least one verified session divided by all approved teachers.

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
TeacherRetentionKpiDto: { metric: 'teacher_retention', value: number, unit: 'ratio'|'hours'|'count', sampleSize: number, computedAt: string, approved: number, retained: number }
```

**Notes:** retained = distinct teacherId across sessions with verifiedAt set; approved counts teacher_profiles with verificationStatus='approved'; value = retained/approved (0 when none); sampleSize = approved. Emits a kpi.teacher_retention log line.

#### `POST` /admin/verifications/:teacherId/reopen

Reverses a verification rejection so the ordinary decision flow applies again (AdminVerificationService.reopen).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ note: string /* 5–1000 chars, REQUIRED */ }
```

**Response:** `VerificationDetailDto`

**Notes:** A rejection locked the tutor out of earning for `TEACHER_REAPPLY_AFTER_DAYS` (30) and there was **no way to undo it**: `claim` requires `documents_submitted` and `decide` requires `under_review`, so a `rejected` profile could reach neither — a reviewer mistake was correctable only with raw SQL, and the tutor had no appeal route. Moves the profile back to `under_review` and clears `rejectedReason` (the tutor's screen should stop showing a reason that no longer stands; the rejection itself remains in `verification_reviews`). **Scoped to `rejected` only** — `more_info_required` already lets the tutor resubmit, so it is not a dead end; anything else → 400. Writes the transition plus an `admin.teacher_review_reopened` audit row and notifies the tutor (`verification_reopened`, **critical**) — they have no other way to find out. **The note is mandatory**: an unexplained reversal is as hard to audit afterwards as the mistake it corrects.

#### `POST` /admin/contracts/:id/cancel

Force-cancels a contract, bypassing counter-party approval (AmendmentsService.adminCancel).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ initiatedBy: 'parent'|'teacher', reason?: string /* ≤500 */ }
```

**Response:** the applied `ContractAmendmentDto`

**Notes:** Returns 200 (@HttpCode). Records an `applied` `contract_cancellation` amendment row and runs the same `settleContractCancellation` as the mutual path: future `scheduled`/`reminded` sessions are cancelled and everything not owed for delivered work is refunded, with **no penalty** whoever `initiatedBy` names (decision 2026-11). Delivered-but-unsettled sessions are deliberately untouched: they keep settling through the status-based sweeps.

#### `GET` /admin/contracts/:id/meeting-room

An arrangement's lesson room as ops need to see it (MeetingRoomService.status, migration 0020).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
MeetingRoomStatusDto {
  contractId: string,
  by: 'sua'|'tutor',        // who provides the room under the current setting
  online: boolean,          // the arrangement has an online lesson line
  status: 'ready'|'pending'|'missing'|'locked'|'hidden'|'none',
  setAt: string|null,       // when the current room or link was set
  lockedAt: string|null     // when Sua locked its room
}
```

**Notes:** **Deliberately without the link**: the room is for the two parties and the child, and an open Google Meet room admits anyone who has the link. `pending` = Sua has not managed to create the room yet (the 15-minute sweep keeps trying, and admins are paged on the second failure); `missing` = the tutor has not added a link (tutor setting); `hidden` = the arrangement is not live, so no link is shown; `locked` = Sua's room is closed.

#### `POST` /admin/contracts/:id/meeting-room/reset

Gives a live arrangement a new lesson room — when a link has been shared with someone it should not have been, say (MeetingRoomService.reset).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
ResetMeetingRoomRequest { reason: string /* 10–500 */ }
```

**Response:** `MeetingRoomStatusDto`, after the reset

**Notes:** Returns 200. Under `MEETING_ROOM_PROVIDER=google` Sua creates a new Google Meet room and locks the old one (a room cannot be deleted); a Google failure is **502** and changes nothing. Under the tutor setting the tutor's link is cleared and the tutor is asked for a new one. Both parties get `lesson_room_changed` (critical, SMS fallback). A contract that is not live is **400**. Writes `contract.meeting_room_reset` with the reason and the old room's id, **never a link**.

#### `GET` /admin/contracts/:contractId/meeting-point-access

Who has opened a contract's meeting point, and when (MeetingPointService.auditTrail).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
MeetingPointAuditDto {
  contractId: string,
  needsLocation: boolean, hasLocation: boolean, hasLabel: boolean,
  locationSetAt: string|null,
  disclosed: boolean,
  reads: [{ actorId: string|null, actorName: string|null, at: string }]   // newest first
}
```

**Notes:** **Metadata ONLY — no coordinates and no phone number, deliberately.** Privacy Policy §3a says the lesson location goes to "the matched tutor only", so putting it on a console screen would make the published text untrue. What §3a *does* promise is that Sua can name who looked and when, which is exactly this and nothing more. It is a **separate controller with its own guard**, so an admin route can never be reached by relaxing the party-scoped one. Reading it is not itself audited (nothing personal is disclosed), and the trail deliberately **outlives the contract** — a concern is raised after an arrangement goes wrong. An e2e asserts no coordinate ever appears in this response; adding a `location` field fails that one test and no other.

#### `GET` /admin/directory/users

Find a person by what an operator knows about them — a name or a phone number — so no console action needs a typed UUID (AdminDirectoryService.searchUsers).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `?q=<text>` (required; ≥2 characters) and optionally `?role=<UserRole>[,<UserRole>…]`

**Response:**

```ts
DirectoryUserDto[]  // { id, fullName, phoneE164, role, status } — max 20, by name
```

**Notes:** `q` is read by content. A pasted UUID matches that id exactly. Anything containing a letter is a name, matched word by word in any order and case-insensitively. Otherwise it is a phone number, matched on its digits with a leading `0` dropped, so `024 455 6677` finds `+233244556677`; fewer than three digits returns nothing. A typed `%` or `_` is matched literally. Unknown roles in `role` are ignored, and the System Sentinel is never returned. Read-only and not audited: it returns what the console already shows in the verification queue and the refunds worklist.

#### `GET` /admin/directory/contracts

Find an arrangement by the people on it — the family, the tutor or the child (AdminDirectoryService.searchContracts).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `?q=<text>` (required; ≥2 characters)

**Response:**

```ts
DirectoryContractDto[]  // { id, status, parentId, parentName, teacherId, teacherName, wardNames, startDate, confirmed } — max 20, newest first
```

**Notes:** `q` is read as for `GET /admin/directory/users`, matched against the parent and the tutor, and a name also against the children on the contract. A pasted UUID matches the contract's own id or either party's. `wardNames` are first names only. `confirmed` is false for a booking scaffold nobody has agreed to yet.

#### `GET` /admin/sessions

Every session, filterable — the operator's session list (SessionLifecycleService.listForAdmin).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `?status=<SessionStatus>` and/or `?contractId=<uuid>` (both optional; an unrecognised status is ignored)

**Response:**

```ts
SessionDto[]  // newest scheduled first, max 200; enriched with levelCode, subjectNames, wardName (first name only) and teacherName
```

**Notes:** Rows are enriched by the same batched `enrich()` the party-facing lists use, so the console shows a readable session rather than four UUIDs.

#### `POST` /admin/sessions/:id/cancel

Cancels a single not-yet-started session (SessionLifecycleService.adminCancel).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ reason?: string /* ≤500 */ }
```

**Response:** `SessionDto`

**Notes:** Returns 200 (@HttpCode). Only `scheduled`/`reminded` — anything delivered, in progress or settled is **400**. Moves no escrow; notifies with `session_cancelled`.

#### `POST` /admin/sessions/:id/resolve

Unfreezes a lesson that was delivered but never written up (SessionLifecycleService.adminResolveStuck).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{ outcome: 'settle' | 'refund', note: string /* 10–1000, required */ }
```

**Response:** `SessionDto`

**Notes:** Returns 200 (@HttpCode). Only `open`/`closed` — anything else is **400**. `closed` has a single exit in the session state machine and only the tutor can take it (submitting the log), so a removed tutor leaves the lesson frozen with no transition available at all and its escrow reserved against it indefinitely. `settle` supplies the missing **write-up only**: the session moves to `verified` and the ordinary settle sweep pays it out after the contract's own auto-release window, which leaves the family exactly the window to dispute it they would have had. `refund` moves it to `cancelled`, freeing the reserved escrow — no ledger movement here, the money becomes surplus and returns through the existing credit/refund paths. Both write an `audit_log` `session.resolved_stuck` row carrying the note, and notify both parties (`session_resolved_no_log` / `session_cancelled`).

### Tutor photos

> A tutor's photo is imagery shown to families on a child-safety product, so **every photo is checked by a person before any family sees it** (decision 2026-10). The part that shapes the data model: an already-approved photo **stays live and public the whole time a replacement is being reviewed**, so changing a photo never blanks a tutor's card and a rejection leaves them exactly as they were. Its own queue rather than a tab in the verification console, because a photo arrives both during onboarding and months later from a long-approved tutor — and the second has no verification row to hang off.

#### `GET` /admin/teacher-photos

Lists profile photos waiting on a reviewer. Nothing in this queue is visible to any family.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
TeacherPhotoQueueItemDto[] — {
  teacherId: string, fullName: string|null, phoneE164: string|null,
  verificationStatus: TeacherVerifStatus,
  pendingPhotoUrl: string|null,   // short-lived signed URL
  pendingSince: string|null,
  hasLivePhoto: boolean,          // true = this REPLACES a photo families can already see
  livePhotoUrl: string|null       // the approved one, for side-by-side comparison
}
```

**Notes:** Oldest first, capped at 200. `hasLivePhoto` is what the reviewer needs to decide well: declining a replacement leaves a working photo up, while declining a first photo leaves the tutor showing initials.

#### `POST` /admin/teacher-photos/:teacherId/approve

Makes the pending photo the one families see.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:** `TeacherPhotoQueueItemDto[]` — the refreshed queue

**Notes:** Returns 200 (@HttpCode). Copies `pending_photo_key` to `photo_key`, clears the pending columns and any rejection note, then deletes the superseded object — only once the replacement is safely live. 400 when that tutor has nothing waiting (two admins opening the same queue is ordinary; a silent success would leave the second thinking they had decided it). Notifies the tutor (`photo_approved`); audit `teacher.photo_approved`.

#### `POST` /admin/teacher-photos/:teacherId/reject

Declines the pending photo. The tutor's approved photo, if any, is left exactly as it was.

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
RejectTeacherPhotoRequest — { note: string /* 5–500, required */ }
```

**Response:** `TeacherPhotoQueueItemDto[]` — the refreshed queue

**Notes:** Returns 200 (@HttpCode). The note is **required and read verbatim by the tutor** — declining without saying why just produces the same photo again and a second review. Clears the pending columns and deletes the object; `photo_key` is untouched. 400 when nothing is waiting. Notifies the tutor (`photo_rejected`, which deliberately carries no note — it is free text with no length bound and would break the one-SMS-segment rule; the app shows it in full). Audit `teacher.photo_rejected` records whether a working photo was left in place, never the note.

### Catalog management

> **Soft-delete only, never hard-delete.** Subjects / levels / currencies toggle `isActive`; pricing bands and fee rules are effective-dated and closed with `effectiveTo`. Existing `teacher_subjects`, `teacher_levels` and `contract_subjects` rows reference these, so removing one would break referential integrity on live contracts. Migration `0006` added `curriculum_levels.is_active` — the only table that lacked a deactivation flag.

#### `POST` /admin/catalog/subjects

Creates a subject at a curriculum level (CatalogService.createSubject).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ name: string, levelId: number }`

**Response:** the created `CatalogSubject`

**Notes:** `subjects` is level-scoped with `UNIQUE(name, level_id)`, so the same name legitimately recurs across levels ("English Language" exists at Primary, JHS and SHS).

#### `PUT` /admin/catalog/subjects/:id

Edits a subject, or deactivates it (CatalogService.updateSubject).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ name?: string, levelId?: number, isActive?: boolean }`

**Response:** the updated `CatalogSubject`

**Notes:** `isActive: false` is the soft delete — it drops out of the pickers without orphaning anything that references it.

#### `POST` /admin/catalog/levels

Creates a curriculum level (CatalogService.createLevel).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ id?: number, code: string, name: string, examContext?: string|null, sortOrder?: number }`

**Response:** the created `CatalogLevel`

**Notes:** Ids are small integers; the API assigns `max(id)+1` when `id` is omitted.

#### `PUT` /admin/catalog/levels/:id

Edits a level, or deactivates it (CatalogService.updateLevel).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ code?: string, name?: string, examContext?: string|null, sortOrder?: number, isActive?: boolean }`

**Response:** the updated `CatalogLevel`

#### `POST` /admin/catalog/pricing-bands

Creates a pricing band for a level (CatalogService.createPricingBand).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ levelId: number, currency?: string /* default GHS */, minRateMinor: number, maxRateMinor: number, effectiveFrom?: string /* ISO date, default today */ }`

**Response:** the created `CatalogPricingBand`

**Notes:** Validates `minRateMinor ≤ maxRateMinor` and that the currency exists. Bands bound every tutor's per-level rate (`validateLevelRate`) and every `rate_change` amendment.

#### `PUT` /admin/catalog/pricing-bands/:id

Edits a band, or closes it (CatalogService.updatePricingBand).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ minRateMinor?: number, maxRateMinor?: number, effectiveFrom?: string, effectiveTo?: string|null }`

**Response:** the updated `CatalogPricingBand`

**Notes:** `effectiveTo` closes the band (soft-retire); `null` re-opens it. The "active" band for a level is the newest un-expired `effectiveFrom` — see the shared `activePricingBand`, which mirrors the server filter so the tutor's app can show the allowed range before submitting.

#### `POST` /admin/catalog/fee-rules

Creates a fee-rule version (CatalogService.createFeeRule).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:**

```ts
{
  currency?: string, bookingFeeMinMinor: number, bookingFeeMaxMinor: number,
  bookingFeePctBps?: number, commissionBps?: number,
  ward2DiscountBps?: number, ward3plusDiscountBps?: number, noAccessFeeBps?: number,
  trialDays?: number, minContractMonths?: number,
  escrowAutoreleaseHours?: number, disputeWindowHours?: number,   // both accept 0
  effectiveFrom?: string
}
```

**Response:** the created `CatalogFeeRule`

**Notes:** Fee rules drive the booking fee (`clamp(applyBps(total, pctBps), min, max)`), the 15% default commission snapshotted per contract, the multi-ward discounts, the 30% no-access compensation (migration `0012`) and both settlement windows. **`escrowAutoreleaseHours` and `disputeWindowHours` accept `0`** — with both at zero a single `settle` sweep runs `logged → verified → settled` in one pass, which is how the money flow is exercised without waiting 48h+72h. `0` on the dispute window means **no dispute buffer**: the parent cannot contest before the tutor is paid. That is intended for testing and is a product decision in production.

#### `PUT` /admin/catalog/fee-rules/:id

Edits a fee-rule version, or closes it (CatalogService.updateFeeRule).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** every `CreateFeeRuleRequest` field, all optional, plus `effectiveTo?: string|null`

**Response:** the updated `CatalogFeeRule`

**Notes:** Fee rules are **edited, never created or deleted from the console** in normal operation. Commission is entered in the UI as a **percent** and converted to bps on submit — the match dialog once asked for bps while the catalog asked for percent, so an operator typing `15` created a contract at 15 bps (0.15%), under-charging 100×.

#### `POST` /admin/catalog/currencies

Adds a currency (CatalogService.createCurrency).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ code: string, name: string, symbol: string, minorUnit?: number }`

**Response:** the created `CatalogCurrency`

#### `PUT` /admin/catalog/currencies/:code

Edits a currency, or deactivates it (CatalogService.updateCurrency).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ name?: string, symbol?: string, minorUnit?: number, isActive?: boolean }`

**Response:** the updated `CatalogCurrency`

### Holidays

> Public holidays — days with **no lessons**. `calendar_exceptions` has always been honoured by lesson creation (`generate` skips its dates); these routes are the only way to add or remove a row. Dates are entered by people, never pre-loaded. Adding a holiday takes that day's upcoming lessons **off** the timetable (deleted, not cancelled, so a family is not billed for them and they can come back); removing it puts them back.

#### `GET` /admin/holidays

Lists every holiday, earliest first (HolidaysService.list).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:** `HolidayDto[]` — `{ id: string, date: 'YYYY-MM-DD', label: string }`

#### `GET` /admin/holidays/impact

What adding `date` would take off the timetable, shown before anyone confirms (HolidaysService.impact).

**Auth:** JWT + roles `admin`, `super_admin`

**Query:** `date` — a calendar day, `YYYY-MM-DD`

**Response:** `HolidayImpactDto` — `{ date: string, lessons: number, arrangements: number }`

**Notes:** Counts only lessons that have not started (`scheduled`/`reminded`, start after now). 400 for anything that is not a real calendar day.

#### `POST` /admin/holidays

Adds a holiday and takes that day's upcoming lessons off every timetable (HolidaysService.add).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** `{ date: 'YYYY-MM-DD', label: string (2..60 chars) }`

**Response:** `HolidayAddedDto` — `{ holiday: HolidayDto, lessonsRemoved: number, arrangements: number }`

**Notes:** Returns 201. 400 for a past day or a day that does not exist (2026-02-30 is refused, not rolled into March); 409 if the day is already a holiday (the UNIQUE on `exception_date` decides a race). In one transaction: inserts the row, deletes that day's upcoming `scheduled`/`reminded` sessions, and writes `audit_log` `calendar.holiday_added` `{ date, label, lessonsRemoved }`. After commit, one `holiday_no_lessons` notification per affected arrangement to the parent and the tutor (`{ contractId, date, label, wardName? }` — the child's first name when exactly one is affected). Non-critical, so it never spends the SMS budget OTP logins share.

#### `DELETE` /admin/holidays/:id

Removes a holiday and puts that day's lessons back (HolidaysService.remove).

**Auth:** JWT + roles `admin`, `super_admin`

**Response:** `HolidayRemovedDto` — `{ lessonsRestored: number, arrangements: number }`

**Notes:** 404 for an unknown id. Writes `audit_log` `calendar.holiday_removed`. If the day is inside the 28-day creation window, regenerates it for every live arrangement that meets on that weekday (a paused one is left to the billing sweep) and sends `holiday_lessons_restored` to both parties of each arrangement that got a lesson back; later days are filled by the hourly sweep like any other.

### Scheduler

#### `POST` /admin/scheduler/generate

Materialises sessions from contract_schedules for confirmed pending/trial/active contracts over a rolling 28-day window (SessionSchedulingService.generateForActiveContracts).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ generated: number }
```

**Notes:** HttpCode 200. Same logic as the scheduled generate job. Horizon = now..now+28d; only contracts with confirmedBy set; skips calendar_exceptions; idempotent (no money moves).

#### `POST` /admin/scheduler/reminders

Transitions scheduled sessions falling inside the SESSION_REMINDER_LEAD_HOURS window to 'reminded' and records reminder notifications (SessionSchedulingService.runDueReminders).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ reminded: number }
```

**Notes:** HttpCode 200. Mirrors the scheduled reminders job; writes a session_events 'reminder_sent' row per session.

#### `POST` /admin/scheduler/timeouts

Sweeps scheduled/reminded sessions past the late and no-show thresholds, flagging late arrivals and teacher no-shows (SessionSchedulingService.sweepTimeouts).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
SweepResult { late: number, noShow: number }
```

**Notes:** HttpCode 200. Uses SESSION_LATE_MINUTES and SESSION_NO_SHOW_MINUTES; mirrors the scheduled timeouts job.

#### `POST` /admin/scheduler/settle

Two-window settlement: verifies logged sessions past the dispute window then settles verified sessions past the escrow auto-release window (SettlementService.verifyDueSessions + settleDueSessions).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ verified: number, settled: number }
```

**Notes:** HttpCode 200. Windows from fee_rules (disputeWindowHours, escrowAutoreleaseHours). Settlement posts one balanced double-entry ledger txn (escrow_holding -gross / teacher_wallet +net / platform_revenue +commission); idempotent on ledger reference with a FOR UPDATE session lock; disputed sessions are skipped.

#### `POST` /admin/scheduler/auto-payouts

Runs auto-withdrawals for wallets whose payout_preferences.autoWithdraw is on (with a MoMo number) and retries payouts stuck in 'processing' (PayoutService.autoWithdrawDue + retryDue).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ auto: number, retried: number }
```

**Notes:** HttpCode 200. Payouts via Paystack Transfers behind PayoutProvider; success posts teacher_wallet -X / momo_clearing +X; exhausted retries fall to the manual failed-payout queue.

#### `POST` /admin/scheduler/dispatch-notifications

Drains queued notifications — FCM push primary, Hubtel SMS fallback for critical templates, in-app delivered otherwise (NotificationsService.dispatchQueued).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
DispatchReport { processed: number, pushed: number, smsFallback: number, delivered: number, failed: number }
```

**Notes:** HttpCode 200. Batch size = NOTIFICATION_DISPATCH_BATCH_SIZE; mirrors the ~60s scheduled dispatch-notifications job.

#### `POST` /admin/scheduler/progress

Generates due monthly per-ward progress summaries by rolling up the just-ended month's verified sessions and logs (ProgressSummaryService.generateDue).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ generated: number }
```

**Notes:** HttpCode 200. Idempotent on (contract, ward, period_start); notifies the parent (progress_summary_ready); mirrors the ~24h scheduled progress job.

#### `POST` /admin/scheduler/monitor

Detects stuck 'open' sessions (past STUCK_SESSION_HOURS) and failed payouts, emitting Redis-deduped admin alerts (MonitoringService.runAll).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ stuckSessions: number, failedPayouts: number }
```

**Notes:** HttpCode 200. Raises ops_stuck_session alerts; counts surface in GET /admin/metrics; mirrors the scheduled monitor job.

#### `POST` /admin/scheduler/retention

Scrubs transient check-in GPS (sessions.open_lat/open_lng) from settled sessions older than the retention window (RetentionService.purgeDue).

**Auth:** JWT (admin/super_admin)

**Request:** _none_

**Response:**

```ts
{ purged: number }
```

**Notes:** HttpCode 200. Cutoff = now - RETENTION_SESSION_GEO_DAYS (Act 843 retention); mirrors the scheduled retention job.

#### `POST` /admin/scheduler/escrow-billing

Runs the monthly billing sweep on demand (EscrowLifecycleService.sweep).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
{ reminded: number, overdue: number, balances: number, ended: number, creditApplied: number }
```

**Notes:** Returns 200 (@HttpCode). Apply credit → end what has gone unpaid → remind → chase. First, credit left in a finished month is applied to this month (`creditApplied` counts the arrangements it moved), so a month covered by credit is paid out without the family tapping Pay. Every lesson is paid for before it happens (decision 2026-11): an unpaid lesson is called off near its start by `call-off-unpaid`, and an arrangement whose lessons have been called off for `UNPAID_ARRANGEMENT_END_DAYS` (default 14) with the next lesson still unpaid **ends** (`ended`): everything not owed for lessons already taught is refunded, with no penalty, and both sides are told (`contract_ended_unpaid`, critical). This replaced the 2026-08 exposure cap, under which lessons carried on unpaid until the tutor had about a week of unpaid work, then paused. Reminders are Redis-deduped per contract+period+kind so a daily sweep cannot nag. Also runs as a scheduled daily job.

#### `POST` /admin/scheduler/call-off-unpaid

Calls off lessons about to start that nobody has paid for (EscrowLifecycleService.callOffUnpaid, decision 2026-11).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
{ calledOff: number, arrangements: number }
```

**Notes:** Returns 200 (@HttpCode). A lesson starting within `LESSON_PAYMENT_CUTOFF_HOURS` (default 3) that the money in does not fully cover — money covers lessons in date order, work already delivered first, the same plan settlement pays from — is set `cancelled` with `payload.cause = 'not_paid'` on its event, so it costs the family nothing and counts towards the end date. Each lesson is re-read under a row lock, so a tutor checking in at the same moment is never overwritten. **Both** parties are told (`lesson_called_off_unpaid`, critical): the tutor so they do not travel, the family with the date the arrangement ends if nothing is paid. Credit left in a finished month counts as paid. Database only at idle, so it runs every 10 minutes as a scheduled job at no Redis cost.

#### `POST` /admin/scheduler/advance-contracts

Advances contract lifecycle states on demand (ContractLifecycleService.advanceDue).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
{ toTrial: number, toActive: number, toCompleted: number }
```

**Notes:** Returns 200 (@HttpCode). Since arrangements became rolling monthly (decision 2026-11), `BookingMatchService.confirm` starts a contract `active` with no `trial_ends_on` and no `end_date`. The steps still serve contracts confirmed under the old term model and any arrangement someone chose to stop: `pending → trial` (self-healing for a **confirmed** contract still stuck at `pending`; an unconfirmed scaffold is left alone), `trial → active` once `trial_ends_on < today` or straight away when it has none, and `trial`/`active` → `completed` once `end_date < today` — **settled as it ends** (`SettlementService.settleContractCancellation` with `endAs: 'completed'`, no penalty): everything not owed for lessons already taught is refunded and both sides are told (`contract_ended`). A bare status update used to leave that money in escrow with nobody's name on it. Each contract ends in its own transaction, so one failure cannot stop the rest. Also runs as a scheduled daily job.

#### `POST` /admin/scheduler/meeting-rooms

Brings every arrangement's Sua lesson room in line with its state (MeetingRoomService.sweep, migration 0020).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
{ checked: number, created: number, opened: number, locked: number, failed: number }
```

**Notes:** Returns 200 (@HttpCode). Creates the room an online arrangement is missing (Google setting only — a failed creation at confirmation is retried here), **locks** the room of any arrangement that is no longer live (ended, cancelled, the tutor suspended) or whose link was erased, and reopens one that is live again. Does nothing without the Google keys. At idle it is a single SELECT and no Redis. Also runs as a scheduled job every 15 minutes.

#### `POST` /admin/scheduler/child-safety-renewal

Reminds approved tutors to re-sign a revised Child Safety policy (ChildSafetyRenewalService.sweep, decision 6B).

**Auth:** JWT + roles `admin`, `super_admin`

**Request:** _none_

**Response:**

```ts
{ unsigned: number, notified: number, hidden: number }
```

**Notes:** Returns 200 (@HttpCode). One reminder per tutor per **stage** per version, deduped in Redis: the first notice, a week before the deadline, two days before it (all `child_safety_resign_needed`, carrying `deadline` and `daysLeft`), and once they are hidden (`child_safety_resign_overdue`). Both templates are critical (SMS fallback) — the tutors who most need this are the ones who rarely open the app. `hidden` counts the unsigned tutors once the deadline has passed. Also runs as a scheduled daily job.

---

_**237 endpoints across 61 controllers.** This file is not kept in sync by hand: `api/src/api-reference.spec.ts` extracts every `@Controller`/`@Get`/`@Post`/… from the source and fails if the set here differs in either direction — an undocumented route and a documented route that no longer exists are both build failures._
