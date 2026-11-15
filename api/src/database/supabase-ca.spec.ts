import { X509Certificate } from 'crypto';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { SUPABASE_ROOT_CA_IN_IMAGE } from './database-url-warnings';

/**
 * The Supabase root CA that DATABASE_URL names with sslrootcert=, so the API checks
 * the database server rather than merely encrypting to whoever answers.
 *
 * This sandbox cannot reach Supabase's port 5432, so the handshake against the real
 * pooler is verified on the first deploy that uses it, not here. What CAN be pinned
 * here is everything that decides whether that handshake has a chance: the file is
 * the certificate it claims to be, it is still valid, and the installed pg turns the
 * documented URLs into a check of the chain (and, for verify-full, the hostname).
 */
const REPO_PATH = join(__dirname, '../../certs/supabase-root-2021.crt');

// Resolve pg-connection-string the way pg itself does, so the test exercises the
// exact copy that parses DATABASE_URL in production.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { parse } = require(require.resolve('pg-connection-string', {
  paths: [dirname(require.resolve('pg'))],
})) as { parse: (url: string) => { ssl?: Record<string, unknown> | boolean } };

describe('Supabase root CA (api/certs)', () => {
  const pem = readFileSync(REPO_PATH, 'utf8');
  const cert = new X509Certificate(pem);

  it('is the Supabase Root 2021 CA the dashboard serves', () => {
    expect(cert.subject).toContain('CN=Supabase Root 2021 CA');
    expect(cert.ca).toBe(true);
    // Pinned so a swapped or corrupted file cannot pass unnoticed. A legitimate
    // rotation changes this line on purpose, alongside the file.
    expect(cert.fingerprint256).toBe(
      '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
    );
  });

  it('has at least 90 days left, so CI says so before connections start failing', () => {
    const daysLeft = (new Date(cert.validTo).getTime() - Date.now()) / 86_400_000;
    expect(daysLeft).toBeGreaterThan(90);
  });

  it('is named by the path the image puts it at', () => {
    // The Dockerfile copies api/certs into /prod/api, and the runtime WORKDIR is /repo.
    expect(SUPABASE_ROOT_CA_IN_IMAGE).toBe('/repo/api/certs/supabase-root-2021.crt');
  });

  it('verify-full checks the chain against this CA and the hostname', () => {
    const ssl = parse(
      `postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=${REPO_PATH}`,
    ).ssl as Record<string, unknown>;
    expect(ssl.ca).toBe(pem);
    // Node's defaults are what verify: rejectUnauthorized true, hostname checked.
    expect(ssl.rejectUnauthorized).not.toBe(false);
    expect(ssl.checkServerIdentity).toBeUndefined();
  });

  it('the verify-ca fallback still checks the chain, and only skips the hostname', () => {
    const ssl = parse(
      `postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?uselibpqcompat=true&sslmode=verify-ca&sslrootcert=${REPO_PATH}`,
    ).ssl as Record<string, unknown>;
    expect(ssl.ca).toBe(pem);
    expect(ssl.rejectUnauthorized).not.toBe(false);
    expect(typeof ssl.checkServerIdentity).toBe('function');
  });

  it('no-verify encrypts without checking anything — the state the boot warning names', () => {
    const ssl = parse('postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=no-verify')
      .ssl as Record<string, unknown>;
    expect(ssl.rejectUnauthorized).toBe(false);
  });
});
