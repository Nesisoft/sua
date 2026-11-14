import { SUPABASE_ROOT_CA_IN_IMAGE, databaseUrlWarnings, logDatabaseUrlWarnings } from './database-url-warnings';

const PASSWORD = 'pw-must-never-be-logged';
const supabase = (port: number, query = '') =>
  `postgresql://postgres.abc:${PASSWORD}@aws-0-eu-west-1.pooler.supabase.com:${port}/postgres${query}`;

describe('databaseUrlWarnings', () => {
  it('warns when a database on the internet is reached without TLS', () => {
    const warnings = databaseUrlWarnings(supabase(5432), true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/NOT encrypted/);
    expect(warnings[0]).toContain('aws-0-eu-west-1.pooler.supabase.com:5432');
  });

  it.each([
    ['?sslmode=verify-full&sslrootcert=/certs/ca.crt'],
    ['?uselibpqcompat=true&sslmode=verify-ca&sslrootcert=/certs/ca.crt'],
    ['?sslmode=require'],
    ['?ssl=true'],
    ['?sslrootcert=/certs/ca.crt'],
  ])('is satisfied by %s', (query) => {
    expect(databaseUrlWarnings(supabase(5432, query), true)).toEqual([]);
  });

  it('names the shipped Supabase CA when the server is encrypted but not verified', () => {
    const warnings = databaseUrlWarnings(supabase(5432, '?sslmode=no-verify'), true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/not verified/);
    expect(warnings[0]).toContain(`sslrootcert=${SUPABASE_ROOT_CA_IN_IMAGE}`);
  });

  it('asks another provider for its own CA rather than naming Supabase', () => {
    const [warning] = databaseUrlWarnings('postgres://u:p@db.example.com:5432/sua?sslmode=no-verify', true);
    expect(warning).toMatch(/not verified/);
    expect(warning).not.toContain('supabase');
  });

  it('still warns when TLS is explicitly disabled', () => {
    expect(databaseUrlWarnings(supabase(5432, '?sslmode=disable'), true)[0]).toMatch(/NOT encrypted/);
  });

  it.each([
    ['postgres://u:p@localhost:5432/sua'],
    ['postgres://u:p@127.0.0.1:5432/sua'],
    ['postgres://u:p@[::1]:5432/sua'],
    ['postgres://u:p@dpg-abc123-a/sua'], // Render's private network
    ['postgres://u:p@postgres:5432/sua'], // docker compose
    ['postgres://u:p@10.0.0.5:5432/sua'],
    ['postgres://u:p@172.20.1.1:5432/sua'],
    ['postgres://u:p@192.168.1.10:5432/sua'],
  ])('does not ask for TLS on a private host: %s', (url) => {
    expect(databaseUrlWarnings(url, true)).toEqual([]);
  });

  it('treats a public IP as the internet', () => {
    expect(databaseUrlWarnings('postgres://u:p@172.32.0.1:5432/sua', true)[0]).toMatch(/NOT encrypted/);
  });

  it("warns about Supabase's transaction pooler when the scheduler runs", () => {
    const warnings = databaseUrlWarnings(supabase(6543, '?sslmode=verify-full&sslrootcert=/c.crt'), true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/TRANSACTION pooler/);
    expect(warnings[0]).toMatch(/5432/);
  });

  it('does not raise the pooler warning when this instance runs no scheduler', () => {
    expect(databaseUrlWarnings(supabase(6543, '?sslmode=verify-full&sslrootcert=/c.crt'), false)).toEqual([]);
  });

  it('raises both when both are wrong, and never repeats the password', () => {
    const warnings = databaseUrlWarnings(supabase(6543), true);
    expect(warnings).toHaveLength(2);
    for (const w of warnings) expect(w).not.toContain(PASSWORD);
  });

  it('leaves a malformed URL to the driver', () => {
    expect(databaseUrlWarnings('not a url', true)).toEqual([]);
  });

  it('logs each warning once', () => {
    const seen: string[] = [];
    logDatabaseUrlWarnings(supabase(6543), true, (m) => seen.push(m));
    expect(seen).toHaveLength(2);
  });
});
