import { z } from 'zod';

const booleanFromString = z
  .string()
  .default('false')
  .transform((v) => v.toLowerCase() === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  // Comma-separated allowed CORS origins (e.g. the admin web origin). Empty =
  // permissive (all origins) — set this in production to lock the API down.
  CORS_ORIGINS: z.string().optional().default(''),

  // How many reverse proxies sit in front of this API. Express trusts exactly
  // this many hops closest to the server when resolving `req.ip`, and that one
  // number decides whether the HTTP rate limiter and every consent record
  // identify the CALLER or the proxy.
  //
  // Count the proxies, do not guess — both errors are real:
  //   - too LOW (0 behind a proxy): every caller resolves to the edge's address,
  //     so the global 60/min is a platform-wide cap and one busy client 429s
  //     everyone. `consents.source_ip` and `safety_declarations.signature_ip`
  //     record the proxy for every user, which is no evidence at all.
  //   - too HIGH: a client can prepend its own `X-Forwarded-For` and be believed.
  //     It could then evade its own limit AND pin the bucket of any address it
  //     names, 429-ing someone else.
  // Verified against Express: with the count correct, a forged prefix is ignored.
  //
  // Defaults to 0 — "I do not know my topology" can only safely mean "trust
  // nothing". Render's edge is one hop, so `render.yaml` sets 1.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  // Database
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SUA_ENGINE_SQL_PATH: z.string().optional(),

  // Redis
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('30d'),

  // OTP
  OTP_LENGTH: z.coerce.number().int().min(4).max(8).default(6),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_REQUEST_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(60),
  OTP_MAX_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(10),
  // 'log' = dev (no send). Anything else delivers via the configured SMS_SENDER
  // gateway; the gateway names are accepted for backwards compatibility.
  OTP_SENDER: z.enum(['log', 'sms', 'hubtel', 'arkesel']).default('log'),
  // Store review (decision 2026-12): the fixed sign-in code for the demo accounts
  // the `review:accounts` command creates, so an Apple or Google reviewer can sign
  // in without receiving an SMS. Empty (the default) = off. It works ONLY for
  // accounts that command marked, never for a real person's number. Set a random
  // code of exactly OTP_LENGTH digits; anything else is ignored with a warning.
  APP_REVIEW_CODE: z.string().default(''),

  // App-layer encryption (Act 843)
  FIELD_ENCRYPTION_KEY: z.string().min(16, 'FIELD_ENCRYPTION_KEY must be at least 16 chars'),
  BLIND_INDEX_KEY: z.string().min(16, 'BLIND_INDEX_KEY must be at least 16 chars'),

  // Object storage (S3-compatible)
  STORAGE_ENDPOINT: z.string().min(1),
  STORAGE_REGION: z.string().default('auto'),
  STORAGE_BUCKET: z.string().min(1),
  STORAGE_ACCESS_KEY: z.string().min(1),
  STORAGE_SECRET_KEY: z.string().min(1),
  STORAGE_FORCE_PATH_STYLE: booleanFromString,
  STORAGE_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),

  // Consent / declaration policy versions
  POLICY_VERSION_TERMS: z.string().min(1),
  POLICY_VERSION_PRIVACY: z.string().min(1),
  POLICY_VERSION_CHILD_SAFETY: z.string().min(1).default('2026-01-01'),
  /**
   * Days an APPROVED tutor keeps appearing in search after a revised Child
   * Safety policy is first published, before they must have re-signed it
   * (decision 6B). Lessons already booked carry on either way. 0 hides an
   * unsigned tutor at once.
   */
  CHILD_SAFETY_RESIGN_GRACE_DAYS: z.coerce.number().int().min(0).default(14),
  /**
   * Decision 5A: a child's own device cannot check a lesson in. Off by default
   * and for the pilot — see `parents/ward-device-switch.ts` for why, and for
   * what has to be decided before this is turned on.
   */
  WARD_DEVICE_CHECKIN_ENABLED: booleanFromString,
  POLICY_VERSION_CHILD_DATA: z.string().min(1).default('2026-01-01'),
  /**
   * Consent to process a tutor's Ghana Card, versioned SEPARATELY from the
   * Privacy Policy that describes it.
   *
   * It used to be stamped with POLICY_VERSION_PRIVACY, so the 2026-09-10
   * revision — which changed the lesson-location disclosure and said nothing
   * about KYC — marked every existing tutor's KYC consent superseded, with no
   * flow anywhere to renew it. A compliance report that is permanently red for
   * a reason nobody can act on is how a real gap gets lost in the noise.
   *
   * Act 843 consent is specific to a PURPOSE. This one is "you may process my
   * national ID to verify who I am", and it does not lapse because an unrelated
   * section of the notice was revised. Bump this only when the KYC processing
   * itself materially changes — and note there is no re-consent flow for it, so
   * bumping it needs a capture flow shipped alongside.
   */
  POLICY_VERSION_KYC_PROCESSING: z.string().min(1).default('2026-01-01'),

  // Payments — Paystack (booking fee). Empty by default so the app boots without
  // it; the client throws a clear error if used while unset.
  PAYSTACK_SECRET_KEY: z.string().optional().default(''),
  PAYSTACK_BASE_URL: z.string().default('https://api.paystack.co'),

  // Sessions (Phase 3): check-in tokens + lifecycle timing thresholds.
  CHECKIN_TOKEN_SECRET: z.string().min(16, 'CHECKIN_TOKEN_SECRET must be at least 16 chars'),
  CHECKIN_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  SESSION_REMINDER_LEAD_HOURS: z.coerce.number().int().positive().default(24),
  SESSION_LATE_MINUTES: z.coerce.number().int().positive().default(10),
  SESSION_NO_SHOW_MINUTES: z.coerce.number().int().positive().default(20),
  VIRTUAL_JOIN_WINDOW_MINUTES: z.coerce.number().int().positive().default(10),
  SESSION_LOG_WINDOW_HOURS: z.coerce.number().int().positive().default(2),
  // In-process scheduled jobs — disabled in tests for determinism.
  SCHEDULER_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() === 'true'),

  // Monthly escrow billing. Parents are asked ESCROW_DUE_LEAD_DAYS before the
  // month's first session. Every lesson is paid for before it happens (decision
  // 2026-11): one still unpaid LESSON_PAYMENT_CUTOFF_HOURS before it starts is
  // called off and both sides are told, so the tutor does not travel to it. An
  // arrangement whose lessons have been called off for UNPAID_ARRANGEMENT_END_DAYS
  // with nothing paid ends, and any money left is refunded.
  ESCROW_DUE_LEAD_DAYS: z.coerce.number().int().min(0).default(3),
  LESSON_PAYMENT_CUTOFF_HOURS: z.coerce.number().int().min(0).max(72).default(3),
  UNPAID_ARRANGEMENT_END_DAYS: z.coerce.number().int().positive().default(14),

  // Payouts (Phase 4): attempts before a payout drops to the manual fallback queue.
  PAYOUT_MAX_ATTEMPTS: z.coerce.number().int().positive().default(4),
  // How long a gateway-balance read may be reused. Deliberately short: a stale
  // "we are short" keeps holding withdrawals after a top-up.
  TREASURY_BALANCE_CACHE_SECONDS: z.coerce.number().int().nonnegative().default(60),
  // Alert when the gateway balance falls below what every tutor could withdraw
  // today, plus this cushion. 0 = alert only once it is genuinely short.
  TREASURY_FLOOR_MINOR: z.coerce.number().int().nonnegative().default(0),

  // Safeguarding (Phase 5): auto-pause when a teacher hits N conduct complaints in a window.
  SAFEGUARDING_COMPLAINT_THRESHOLD: z.coerce.number().int().positive().default(3),
  SAFEGUARDING_COMPLAINT_WINDOW_DAYS: z.coerce.number().int().positive().default(30),

  // Comms (Phase 6): notification fan-out + SMS/push providers (log-only by default).
  NOTIFICATION_DISPATCH_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  // Outbound SMS budget per minute, shared by OTP + notification fallback (Hubtel's
  // retail docs state ~5/min; the business docs state none — raise this to the
  // account's real ceiling). SMS_OTP_RESERVE_PER_MINUTE is held back for
  // interactive logins so a notification burst can't stop people signing in.
  SMS_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(5),
  SMS_OTP_RESERVE_PER_MINUTE: z.coerce.number().int().min(0).default(2),
  // SMS gateway. log = dev sender (no send); hubtel / arkesel = live delivery.
  SMS_SENDER: z.enum(['log', 'hubtel', 'arkesel']).default('log'),
  // Hubtel **SMS for Business** (POST + Basic auth). Host is sms.hubtel.com — NOT
  // the retail smsc.hubtel.com, which rejects business API keys as "invalid api
  // key credentials". See HubtelSmsSender for the full note.
  HUBTEL_SMS_URL: z.string().default('https://sms.hubtel.com/v1/messages/send'),
  HUBTEL_CLIENT_ID: z.string().optional().default(''),
  HUBTEL_CLIENT_SECRET: z.string().optional().default(''),
  HUBTEL_SENDER_ID: z.string().default('Sua'),
  // Arkesel (self-serve onboarding — the Hubtel alternative).
  ARKESEL_SMS_URL: z.string().default('https://sms.arkesel.com/api/v2/sms/send'),
  ARKESEL_API_KEY: z.string().optional().default(''),
  ARKESEL_SENDER_ID: z.string().default('Sua'),
  // Push (FCM HTTP v1). log = dev sender (no send); fcm = live delivery.
  PUSH_SENDER: z.enum(['log', 'fcm']).default('log'),
  FCM_PROJECT_ID: z.string().optional().default(''),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional().default(''),
  FCM_BASE_URL: z.string().default('https://fcm.googleapis.com'),
  // iPhones (decision 2026-11): sent to Apple directly. iOS push stays off until
  // all three are set, and PUSH_SENDER must be 'fcm' for any real push at all.
  // APNS_KEY_P8 is the whole .p8 file from Apple Developer → Keys (newlines or
  // \n-escaped). ⚠️ The privacy policy names no Apple processor yet, so leave
  // these unset in production until it does (PoliciesService warns at boot).
  APNS_KEY_P8: z.string().optional().default(''),
  APNS_KEY_ID: z.string().optional().default(''),
  APNS_TEAM_ID: z.string().optional().default(''),
  APNS_BASE_URL: z.string().default('https://api.push.apple.com'),
  APNS_SANDBOX_URL: z.string().default('https://api.sandbox.push.apple.com'),
  // USSD (tier-3). Optional shared-secret header + advertised service code.
  USSD_SHARED_SECRET: z.string().optional().default(''),
  USSD_SERVICE_CODE: z.string().optional().default('*713#'),

  // Lesson rooms for online lessons (migration 0020).
  //   tutor  (default) — the tutor pastes a link to their own Google Meet, Zoom
  //          or Teams room; nothing else is accepted.
  //   google — Sua creates a Google Meet room for each online arrangement from
  //          its Google Workspace account, and locks it when the arrangement
  //          ends or the tutor is suspended. Needs the two keys below (checked
  //          at boot). ⚠️ Switch on only once the revised Privacy Policy that
  //          names Google Meet is published (PoliciesService warns at boot).
  // Blank counts as unset: a `sync: false` key Render creates empty must not stop
  // the API starting (an empty string is not a valid choice).
  MEETING_ROOM_PROVIDER: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
    z.enum(['tutor', 'google']).default('tutor'),
  ),
  // The service account's whole JSON key, with domain-wide delegation for the
  // one scope https://www.googleapis.com/auth/meetings.space.created.
  GOOGLE_MEET_SERVICE_ACCOUNT_JSON: z.string().optional().default(''),
  // The Workspace user the rooms belong to (e.g. lessons@nesisoft.com). The
  // service account acts as this user; it never joins a lesson.
  GOOGLE_MEET_ORGANIZER: z.string().optional().default(''),
  GOOGLE_MEET_BASE_URL: z.string().default('https://meet.googleapis.com'),

  // Virtual sessions (Phase 7): account-free student join codes.
  STUDENT_JOIN_CODE_TTL_SECONDS: z.coerce.number().int().positive().default(1800),
  // Empty by default: the API serves the join page itself, so the link is built
  // from the request's own origin unless this is set. The previous default was a
  // hardcoded https://sua.gh/join, which does not resolve — every link was dead.
  STUDENT_JOIN_LINK_BASE: z.string().default(''),

  // Where Paystack sends the parent's browser after hosted checkout.
  //
  // Empty by default for the same reason as STUDENT_JOIN_LINK_BASE: the API
  // serves the return page itself, so the URL is built from the request's own
  // origin and is correct on localhost, on Render and on any future host with
  // nothing to configure. Point it at the site once a real domain exists — the
  // page is entirely client-side (it reads the payment id from its own path and
  // hands off to the app), so a static host can serve it unchanged.
  //
  // The return is a ROUTING HINT, never proof of payment: the browser can be
  // redirected by anyone. Settlement is decided by the signed webhook and by the
  // payer-restricted reconcile, which re-verifies against the gateway.
  PAYMENT_RETURN_BASE: z.string().default(''),

  // How a person reaches Sua for help. ALL OPTIONAL AND EMPTY BY DEFAULT — a
  // hardcoded default here would publish a number nobody answers, which is worse
  // than publishing none. With every one unset the help surfaces still work (they
  // route into the flows a user can complete themselves) and say plainly that no
  // direct channel is published yet. Set at least one before store submission:
  // both Apple and Google require a support URL + support email on a listing.
  SUPPORT_PHONE_E164: z.string().default(''),
  SUPPORT_WHATSAPP_E164: z.string().default(''),
  SUPPORT_EMAIL: z.string().default(''),
  // Free text, e.g. 'Mon-Fri, 8am-6pm GMT'. Sets the expectation for a reply.
  SUPPORT_HOURS: z.string().default(''),

  // Who to call BEFORE Sua when a child is at risk. Comma-separated; a contact
  // with no usable number is simply not published, so setting one of these
  // EMPTY removes that contact immediately — the correction valve if a number
  // turns out to be wrong.
  //
  // Unlike SUPPORT_* these carry defaults, because they are public national
  // services rather than a Sua line: they answer whether or not we have hired
  // anyone. Every surface that said "contact the police first" gave no number
  // at all until these existed.
  //
  // ⚠️ THE DEFAULTS ARE UNVERIFIED. They were supplied for the pilot and have
  // NOT been confirmed against the publishing bodies. Confirm each one before
  // launch; a wrong number on a child-safety path is worse than none.
  EMERGENCY_POLICE_NUMBERS: z.string().default('112'),
  EMERGENCY_DOVVSU_NUMBERS: z.string().default('055 100 0900'),
  EMERGENCY_CHILD_HELPLINE_NUMBERS: z.string().default('0800 800 800,0800 900 900'),
  EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS: z.string().default('0800 111 222'),

  // Phase 8 — retention (Act 843) + observability thresholds.
  RETENTION_SESSION_GEO_DAYS: z.coerce.number().int().positive().default(90),
  STUCK_SESSION_HOURS: z.coerce.number().int().positive().default(6),
  /**
   * How long a refund may sit owed before it is flagged as a family kept waiting.
   * Paying one is a MANUAL mobile-money transfer, so this is an ops-response
   * target, not a system latency: 72h covers a weekend without nagging, and
   * anything longer is a family chasing us rather than the other way round.
   */
  REFUND_ALERT_AFTER_HOURS: z.coerce.number().int().positive().default(72),

  // --- safeguarding SLA (internal ops targets; approved 2026-09) -------------
  //
  // NOT a promise to families. Nothing here is published in docs/legal or shown
  // to a parent or tutor: a stated response time is a contractual commitment and
  // that is a decision for the lawyer review. Breaching one raises an ops alert
  // and does nothing else.
  //
  // `senior_escalation` (a welfare or safety allegation) runs on the tight
  // clocks; `standard` (conduct) on the slower ones. Zero is allowed so a
  // target can be disabled without redeploying — a monitor nobody can quieten
  // is one operators learn to ignore.
  SAFEGUARDING_ACK_HOURS_SAFETY: z.coerce.number().int().nonnegative().default(4),
  SAFEGUARDING_REVIEW_HOURS_SAFETY: z.coerce.number().int().nonnegative().default(24),
  SAFEGUARDING_DECISION_WORKING_DAYS_SAFETY: z.coerce.number().int().nonnegative().default(3),
  SAFEGUARDING_ACK_HOURS_CONDUCT: z.coerce.number().int().nonnegative().default(24),
  SAFEGUARDING_DECISION_WORKING_DAYS_CONDUCT: z.coerce.number().int().nonnegative().default(5),
  WELFARE_REPORT_REVIEW_HOURS: z.coerce.number().int().nonnegative().default(24),

  // Error tracking (optional)
  SENTRY_DSN: z.string().optional().default(''),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
});

export type Env = z.infer<typeof envSchema>;

/** Parse + validate raw env. Throws an aggregated, readable error on failure. */
export function parseEnv(raw: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const meetIssue = googleMeetConfigIssue(result.data);
  if (meetIssue) {
    throw new Error(`Invalid environment configuration:\n  - ${meetIssue}`);
  }
  return result.data;
}

/**
 * With MEETING_ROOM_PROVIDER=google every online arrangement depends on these
 * two values, so a missing or unreadable one refuses to boot rather than
 * starting a service that cannot create a single room. (On Render a refused
 * boot leaves the previous version serving.) Never echoes the key.
 */
export function googleMeetConfigIssue(env: Pick<Env,
  'MEETING_ROOM_PROVIDER' | 'GOOGLE_MEET_SERVICE_ACCOUNT_JSON' | 'GOOGLE_MEET_ORGANIZER'>): string | null {
  if (env.MEETING_ROOM_PROVIDER !== 'google') return null;
  const organizer = env.GOOGLE_MEET_ORGANIZER.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(organizer)) {
    return 'GOOGLE_MEET_ORGANIZER: MEETING_ROOM_PROVIDER=google needs the email of the Workspace user the rooms belong to.';
  }
  let key: { client_email?: unknown; private_key?: unknown };
  try {
    key = JSON.parse(env.GOOGLE_MEET_SERVICE_ACCOUNT_JSON) as typeof key;
  } catch {
    return 'GOOGLE_MEET_SERVICE_ACCOUNT_JSON: MEETING_ROOM_PROVIDER=google needs the service account\'s JSON key, and this is not valid JSON.';
  }
  if (typeof key?.client_email !== 'string' || typeof key?.private_key !== 'string') {
    return 'GOOGLE_MEET_SERVICE_ACCOUNT_JSON: the JSON key has no client_email or private_key.';
  }
  return null;
}
