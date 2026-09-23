import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The production image is built by CI (`docker-image` in `.github/workflows/ci.yml`),
 * which is the real check. These assertions are the fast local one: each pins an
 * invariant that was silently broken for months and that an editor can undo in a
 * single line without any other test noticing.
 */
const ROOT = join(__dirname, '../..');
const dockerfile = readFileSync(join(ROOT, 'api/Dockerfile'), 'utf8');

describe('api/Dockerfile', () => {
  it('installs from the committed lockfile', () => {
    // Without this the image resolved fresh from the registry and shipped a
    // dependency tree CI had never tested — measured at 149 differing packages.
    expect(dockerfile).toMatch(/COPY[^\n]*\bpnpm-lock\.yaml\b/);
    expect(dockerfile).toMatch(/pnpm install[^\n]*--frozen-lockfile/);
  });

  it('copies .npmrc, so the image uses the same node-linker as everywhere else', () => {
    // .npmrc sets node-linker=hoisted. Without it pnpm falls back to its default
    // isolated linker and production resolves modules differently from CI.
    expect(dockerfile).toMatch(/COPY[^\n]*\.npmrc\b/);
  });

  it('copies every workspace manifest, since --frozen-lockfile validates them all', () => {
    // A new workspace package that is not listed here fails the image build with
    // ERR_PNPM_OUTDATED_LOCKFILE. Keeping this in step with pnpm-workspace.yaml is
    // the price of the guarantee above.
    const manifests = ['admin', 'api', 'packages/shared', 'mobile/packages/mobile-core']
      .concat(['mobile/apps/teacher', 'mobile/apps/parent']);
    for (const m of manifests) {
      expect(dockerfile).toContain(`COPY ${m}/package.json`);
    }
  });
});

describe('.dockerignore', () => {
  // Docker reads .dockerignore from the build CONTEXT root, and render.yaml sets
  // `dockerContext: .`. An api/.dockerignore is never consulted — it existed, and
  // looked like the job was done, while `COPY . .` copied the host's node_modules
  // over the installed tree and would have baked a developer's api/.env into a layer.
  const ignore = readFileSync(join(ROOT, '.dockerignore'), 'utf8');
  const rules = ignore
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  it('keeps node_modules, secrets and git history out of the image', () => {
    expect(rules).toContain('node_modules');
    expect(rules).toContain('**/node_modules');
    expect(rules).toContain('**/.env');
    expect(rules).toContain('.git');
  });

  it('does NOT ignore docs/, which the API reads at runtime', () => {
    // docs/sua_engine_init.sql IS migration 0001, and docs/legal/*.md back the
    // published policy pages the app stores require.
    expect(rules.some((r) => r.replace(/^!/, '').startsWith('docs'))).toBe(false);
  });
});
