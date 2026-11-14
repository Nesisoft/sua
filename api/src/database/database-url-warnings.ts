import { Logger } from '@nestjs/common';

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
