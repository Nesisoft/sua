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
});
