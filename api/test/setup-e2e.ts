import { readFileSync } from 'fs';
import { resolve } from 'path';
import { POLICY_FILES, POLICY_TYPES, POLICY_VERSION_ENV } from '@sua/shared';

/**
 * Test environment defaults. Only sets a variable if it is not already provided,
 * so CI (service containers) and local dev can both override via real env vars.
 */
function setDefault(key: string, value: string): void {
  if (!process.env[key]) {
    process.env[key] = value;
  }
}

/** The version a published legal document declares in its front matter. */
function declaredPolicyVersion(file: string): string {
  const raw = readFileSync(resolve(__dirname, '../../docs/legal', file), 'utf8');
  const version = /^version:\s*(.+)$/m.exec(raw)?.[1].trim();
  if (!version) {
    throw new Error(`docs/legal/${file} has no "version:" in its front matter`);
  }
  return version;
}

setDefault('NODE_ENV', 'test');
setDefault('LOG_LEVEL', 'silent');
setDefault('DATABASE_URL', 'postgresql://postgres@127.0.0.1:5432/sua_test');
// Use a dedicated Redis logical DB for tests so we can flush it safely.
setDefault('REDIS_URL', 'redis://127.0.0.1:6379/1');

setDefault('JWT_ACCESS_SECRET', 'test-access-secret-aaaaaaaaaaaaaaaaaaaaaaaa');
setDefault('JWT_REFRESH_SECRET', 'test-refresh-secret-bbbbbbbbbbbbbbbbbbbbbbb');
setDefault('JWT_ACCESS_TTL', '15m');
setDefault('JWT_REFRESH_TTL', '30d');

setDefault('OTP_LENGTH', '6');
setDefault('OTP_TTL_SECONDS', '300');
setDefault('OTP_MAX_ATTEMPTS', '5');
setDefault('OTP_REQUEST_COOLDOWN_SECONDS', '0');
setDefault('OTP_MAX_REQUESTS_PER_DAY', '100');
setDefault('OTP_SENDER', 'log');

// 32-byte keys, base64-encoded (test only).
setDefault('FIELD_ENCRYPTION_KEY', Buffer.from('a'.repeat(32)).toString('base64'));
setDefault('BLIND_INDEX_KEY', Buffer.from('b'.repeat(32)).toString('base64'));

setDefault('STORAGE_ENDPOINT', 'http://127.0.0.1:9100');
setDefault('STORAGE_REGION', 'us-east-1');
setDefault('STORAGE_BUCKET', 'sua-kyc-test');
setDefault('STORAGE_ACCESS_KEY', 'fake-s3-access-key');
setDefault('STORAGE_SECRET_KEY', 'fake-s3-secret-key');
setDefault('STORAGE_FORCE_PATH_STYLE', 'true');
setDefault('STORAGE_SIGNED_URL_TTL_SECONDS', '300');

// Derived from the documents themselves, never hardcoded. The version is what
// consents are stamped with AND what docs/legal/*.md declares in its front
// matter; pinning a date here (or in CI) is a third copy that silently drifts
// the moment a document is revised — which is exactly what happened when the
// 2026-09-10 revision landed and CI was still serving 2026-01-01.
for (const type of POLICY_TYPES) {
  setDefault(POLICY_VERSION_ENV[type], declaredPolicyVersion(POLICY_FILES[type]));
}

// The support suite asserts that an UNCONFIGURED deployment publishes no contact
// and never fakes one. Force them empty rather than inheriting the developer's
// shell: a machine with SUPPORT_EMAIL exported would flip those assertions and
// the safety property would go untested without anyone noticing.
process.env.SUPPORT_PHONE_E164 = '';
process.env.SUPPORT_WHATSAPP_E164 = '';
process.env.SUPPORT_EMAIL = '';
process.env.SUPPORT_HOURS = '';

// Store-review sign-in is OFF unless a suite turns it on (review-accounts does,
// on its own app). Inherited from a shell, it would hand every demo account the
// fixed code in suites that expect a real SMS.
process.env.APP_REVIEW_CODE = '';

// The opposite property for the emergency numbers: they are national services
// and SHIP with a default, so an unconfigured deployment still tells someone
// who to call. Delete rather than assign, so the suite exercises the real
// schema default instead of a value copied here (and so a developer's shell
// cannot quietly change what is asserted).
delete process.env.EMERGENCY_POLICE_NUMBERS;
delete process.env.EMERGENCY_DOVVSU_NUMBERS;
delete process.env.EMERGENCY_CHILD_HELPLINE_NUMBERS;
delete process.env.EMERGENCY_DOMESTIC_VIOLENCE_NUMBERS;

// Paystack test-mode key (HTTP is mocked in tests; this just satisfies config).
setDefault('PAYSTACK_SECRET_KEY', 'sk_test_dummy');
setDefault('PAYSTACK_BASE_URL', 'https://api.paystack.co');

setDefault('CHECKIN_TOKEN_SECRET', 'test-checkin-secret-cccccccccccccccccccc');
setDefault('SESSION_NO_SHOW_MINUTES', '20');
// Keep the scheduled jobs off in tests; services are invoked directly.
setDefault('SCHEDULER_ENABLED', 'false');
// One proxy hop, so the e2e resolves `req.ip` the way production does and can
// prove the rate limiter buckets per caller. Requests that send no
// X-Forwarded-For still fall back to the socket address, as before.
setDefault('TRUST_PROXY_HOPS', '1');
// Low payout attempt cap so the fallback-queue path is quick to exercise.
setDefault('PAYOUT_MAX_ATTEMPTS', '2');

setDefault('SENTRY_DSN', '');
