import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The database and Redis are hosted outside Render (Supabase, Upstash), and the
 * Blueprint must not manage them. Two Render sync rules make that load-bearing:
 *
 *  - a sync OVERWRITES dashboard values that conflict with the file, so a
 *    `fromDatabase`/`fromService` wiring replaced the real connection strings on
 *    every push to main — which is how production lost its database;
 *  - a sync RECREATES any declared resource that was deleted, so the Render
 *    Postgres and Key Value kept coming back, empty and billed.
 *
 * A `sync: false` variable is ignored by every sync after the first. Text-based
 * on purpose (comments stripped), in the style of dockerfile.spec: no YAML
 * parser is a declared dependency, and these are line-shaped facts.
 */
const blueprint = readFileSync(join(__dirname, '../../render.yaml'), 'utf8');
const code = blueprint
  .split(/\r?\n/)
  .map((line) => line.replace(/\s+#.*$/, '').replace(/^\s*#.*$/, ''))
  .join('\n');

describe('render.yaml', () => {
  it('declares no Render database', () => {
    expect(code).not.toMatch(/^databases:/m);
    expect(code).not.toMatch(/fromDatabase:/);
  });

  it('declares no Render Key Value (Redis)', () => {
    expect(code).not.toMatch(/type:\s*keyvalue/);
    expect(code).not.toMatch(/fromService:/);
  });

  it.each(['DATABASE_URL', 'REDIS_URL'])('leaves %s to the dashboard (sync: false)', (key) => {
    const entry = new RegExp(`- key: ${key}\\n\\s+sync: false\\b`);
    expect(code).toMatch(entry);
  });

  /**
   * Browser security headers on the two static sites. The admin console keeps
   * its sign-in token in localStorage, so one injected script would hand over a
   * session that can mark payouts paid and erase accounts; the CSP is what
   * stops a script from anywhere else running at all.
   */
  describe.each(['sua-admin', 'sua-site'])('%s security headers', (service) => {
    const block = serviceBlock(service);
    const header = (name: string): string | null => {
      const m = new RegExp(`name: ${name}\\n\\s+value: "?([^"\\n]+)"?`).exec(block);
      return m ? m[1].trim() : null;
    };
    const csp = (): Map<string, string[]> => {
      const value = header('Content-Security-Policy');
      if (!value) throw new Error(`${service} declares no Content-Security-Policy`);
      return new Map(
        value
          .split(';')
          .map((d) => d.trim().split(/\s+/))
          .filter((d) => d[0])
          .map(([k, ...v]) => [k, v] as const),
      );
    };

    it('runs scripts from its own origin only — nothing inline, nothing evaluated', () => {
      expect(csp().get('script-src')).toEqual(["'self'"]);
    });

    it('cannot be framed, and loads no plugins', () => {
      expect(csp().get('frame-ancestors')).toEqual(["'none'"]);
      expect(csp().get('object-src')).toEqual(["'none'"]);
      expect(header('X-Frame-Options')).toBe('DENY');
      expect(header('X-Content-Type-Options')).toBe('nosniff');
    });

    it('lets the page reach the API the apps use — a drifted origin would refuse every call', () => {
      // The production API origin is pinned in the apps' eas.json (and by
      // store-config.test). If the API moves, this fails until the CSP moves too.
      const eas = JSON.parse(
        readFileSync(join(__dirname, '../../mobile/apps/parent/eas.json'), 'utf8'),
      ) as { build: { production: { env: { EXPO_PUBLIC_API_URL: string } } } };
      const api = new URL(eas.build.production.env.EXPO_PUBLIC_API_URL).origin;
      expect(csp().get('connect-src')).toContain(api);
    });
  });
});

/** One service's lines in render.yaml (comments stripped), found by its name. */
function serviceBlock(name: string): string {
  const starts = [...code.matchAll(/^ {2}- type: /gm)].map((m) => m.index as number);
  for (let i = 0; i < starts.length; i++) {
    const block = code.slice(starts[i], starts[i + 1] ?? code.length);
    if (new RegExp(`^\\s+name: ${name}$`, 'm').test(block)) return block;
  }
  throw new Error(`render.yaml has no service named ${name}`);
}
