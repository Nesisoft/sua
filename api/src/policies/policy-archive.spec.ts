import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import {
  POLICY_FILES,
  POLICY_SLUGS,
  POLICY_TYPES,
  POLICY_VERSION_ENV,
  POLICY_VERSION_HISTORY,
  archivedPolicyFile,
  isPolicyVersion,
  latestPolicyVersion,
  parsePolicyFile,
  supersededPolicyVersions,
} from '@sua/shared';

/**
 * A consent row records the VERSION someone agreed to. That is only worth
 * anything if the text of that version can still be read after it is replaced.
 *
 * Before the archive existed, revising a document overwrote the only copy of the
 * text people had agreed to: every privacy consent stamped 2026-01-01 pointed at
 * wording that no longer existed anywhere but git history. These checks make a
 * revision that forgets to archive the outgoing text fail the build, rather than
 * fail the first person who asks what they agreed to.
 *
 * To bump a document: copy its current text to `docs/legal/archive/<slug>/<old
 * version>.md`, add the new version to `POLICY_VERSION_HISTORY`, then edit the
 * document. Each check below names the step that was missed.
 */
const LEGAL = resolve(__dirname, '../../../docs/legal');
const REPO = resolve(LEGAL, '../..');

const read = (file: string) => readFileSync(join(LEGAL, file), 'utf8');
const bodyVersion = (body: string) => /^\s*\*\*Version\s+(.+?)\*\*/m.exec(body)?.[1];

describe('policy version history', () => {
  it.each(POLICY_TYPES)('%s: the published document is the latest version in the history', (type) => {
    const doc = parsePolicyFile(read(POLICY_FILES[type]), type);
    // Fails when a document is bumped without adding the new version to
    // POLICY_VERSION_HISTORY — the step that forces the old text to be archived.
    expect(doc.declaredVersion).toBe(latestPolicyVersion(type));
    expect(bodyVersion(doc.body)).toBe(doc.declaredVersion);
  });

  it.each(POLICY_TYPES)('%s: every replaced version is archived, as itself', (type) => {
    const current = parsePolicyFile(read(POLICY_FILES[type]), type);
    for (const version of supersededPolicyVersions(type)) {
      const file = archivedPolicyFile(type, version);
      expect({ file, exists: existsSync(join(LEGAL, file)) }).toEqual({ file, exists: true });
      const old = parsePolicyFile(read(file), type);
      expect(old.declaredVersion).toBe(version);
      expect(bodyVersion(old.body)).toBe(version);
      // The likeliest mistake: archiving after editing, i.e. the NEW text saved
      // under the old version's name.
      expect(old.body).not.toBe(current.body);
    }
  });

  it('has no archived file that the history does not name', () => {
    const archive = join(LEGAL, 'archive');
    const known = new Set(
      POLICY_TYPES.flatMap((type) => supersededPolicyVersions(type).map((v) => archivedPolicyFile(type, v))),
    );
    const found = existsSync(archive)
      ? readdirSync(archive).flatMap((dir) =>
          readdirSync(join(archive, dir)).map((f) => `archive/${dir}/${f}`),
        )
      : [];
    expect(found.filter((f) => !known.has(f))).toEqual([]);
  });

  it.each(POLICY_TYPES)('%s: the history is real dates, oldest first, no repeats', (type) => {
    const history = POLICY_VERSION_HISTORY[type];
    expect(history.length).toBeGreaterThan(0);
    expect(history.every(isPolicyVersion)).toBe(true);
    expect([...history].sort()).toEqual([...history]);
    expect(new Set(history).size).toBe(history.length);
  });

  it('gives every document a distinct page name', () => {
    expect(new Set(Object.values(POLICY_SLUGS)).size).toBe(POLICY_TYPES.length);
  });

  it.each(['.env.example', '.env.production.example'])(
    '%s names the version each document is published at',
    (file) => {
      // The templates are what someone copies onto a new host. A stale one sets
      // a version whose text the API serves under a different date, which the
      // boot-time drift check then reports on every start.
      const env = readFileSync(join(REPO, file), 'utf8');
      for (const type of POLICY_TYPES) {
        const line = new RegExp(`^${POLICY_VERSION_ENV[type]}=(.*)$`, 'm').exec(env);
        expect({ type, value: line?.[1].trim() }).toEqual({ type, value: latestPolicyVersion(type) });
      }
    },
  );
});

describe('reading a version from a request', () => {
  it('accepts only an ISO date, because the version becomes part of a path', () => {
    expect(isPolicyVersion('2026-01-01')).toBe(true);
    for (const bad of ['../../api/.env', '2026-01-01/../x', '2026-1-1', '', ' 2026-01-01', null, 20260101]) {
      expect(isPolicyVersion(bad)).toBe(false);
    }
    expect(() => archivedPolicyFile('privacy', '../../api/.env')).toThrow('Not a policy version');
  });
});
