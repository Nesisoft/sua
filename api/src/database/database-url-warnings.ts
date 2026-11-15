import { Logger } from '@nestjs/common';

/**
 * Supabase's root CA, committed in api/certs and copied into the image. It is a
 * public certificate (no private key), so it belongs in the repo: it is what lets
 * the API check that the server it is talking to really is Supabase. In the image
 * the working directory is /repo, so this is the path DATABASE_URL names.
 */
export const SUPABASE_ROOT_CA_IN_IMAGE = '/repo/api/certs/supabase-root-2021.crt';

/**
 * Two ways a database URL can look fine, connect fine, and still be wrong —
 * both silent, which is why they are checked at boot rather than discovered in
 * an incident.
 *
 * 1. NO TLS TO A DATABASE ON THE INTERNET. node-postgres only encrypts when the
 *    URL asks it to (`sslmode`, `ssl=true`, or a cert parameter); the API sets no
 *    TLS options of its own. That was harmless on Render's private network, and
 *    is not on a hosted Postgres reached over the public internet (Supabase):
 *    the password and every row cross the wire in clear text, and nothing fails.
 *    Note pg 8.x treats `sslmode=require` as `verify-full`, which needs the
 *    provider's CA; `sslmode=no-verify` encrypts without checking the server.
 *
 * 2. SUPABASE'S TRANSACTION POOLER (port 6543). The in-process scheduler takes a
 *    SESSION-level advisory lock (`pg_try_advisory_lock`). Behind a transaction
 *    pooler the unlock can land on a different backend than the lock, so the
 *    lock leaks and every later job is silently skipped — settlement, payouts,
 *    billing. Port 5432 on the pooler is session mode, where it is safe.
 *
 * Warnings, not refusals: refusing to boot over either would take the platform
 * down to tell someone about a configuration they can fix in a minute, the same
 * reasoning as the proxy-trust and processor-disclosure checks.
 *
 * Never put the URL in a message: it carries the database password.
 */
export function databaseUrlWarnings(url: string, schedulerEnabled: boolean): string[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return []; // the driver reports a malformed URL far more usefully than we can
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const where = parsed.port ? `${host}:${parsed.port}` : host;
  const warnings: string[] = [];

  if (!isPrivateHost(host) && !requestsTls(parsed.searchParams)) {
    warnings.push(
      `The database connection to ${where} is NOT encrypted: DATABASE_URL sets no sslmode, so the password ` +
        `and every query cross the internet in clear text. Add ?sslmode=no-verify (encrypts) or ` +
        `sslmode=verify-full with the provider's CA (encrypts and checks the server).`,
    );
  } else if (!isPrivateHost(host) && parsed.searchParams.get('sslmode') === 'no-verify') {
    // Encrypted, which stops anyone merely listening, but nothing checks who is on
    // the other end — someone in the path could present any certificate at all.
    const fix = isSupabaseHost(host)
      ? `sslmode=verify-full&sslrootcert=${SUPABASE_ROOT_CA_IN_IMAGE}`
      : `sslmode=verify-full with the provider's CA in sslrootcert=`;
    warnings.push(
      `The database connection to ${where} is encrypted but the server is not verified (sslmode=no-verify). ` +
        `Use ${fix} so the API checks it is talking to the real database.`,
    );
  }

  if (schedulerEnabled && host.endsWith('.pooler.supabase.com') && parsed.port === '6543') {
    warnings.push(
      `DATABASE_URL points at Supabase's TRANSACTION pooler (${where}). The scheduler's advisory lock is ` +
        `session-level and leaks behind it, so scheduled jobs (settlement, payouts, billing) will silently ` +
        `stop running. Use the session pooler on port 5432 instead.`,
    );
  }

  return warnings;
}

export function logDatabaseUrlWarnings(url: string, schedulerEnabled: boolean, warn?: (m: string) => void): void {
  const emit = warn ?? ((m: string) => new Logger('Database').warn(m));
  for (const message of databaseUrlWarnings(url, schedulerEnabled)) emit(message);
}

/** TLS is on when the URL asks for it the way pg-connection-string reads it. */
function requestsTls(params: URLSearchParams): boolean {
  const sslmode = params.get('sslmode');
  if (sslmode) return sslmode !== 'disable';
  const ssl = params.get('ssl');
  if (ssl === 'true' || ssl === '1') return true;
  return params.has('sslrootcert') || params.has('sslcert') || params.has('sslkey');
}

function isSupabaseHost(host: string): boolean {
  return host.endsWith('.supabase.com') || host.endsWith('.supabase.co');
}

/**
 * Hosts that are not reached over the public internet: loopback, RFC 1918
 * addresses, and dotless names — which is what a private network hands out
 * (Render's internal `dpg-…-a`, a docker-compose `postgres`).
 */
function isPrivateHost(host: string): boolean {
  if (host === 'localhost' || host === '::1' || !host.includes('.')) return true;
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  const [a, b] = octets;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
