import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * The production image is built by CI (`docker-image` in `.github/workflows/ci.yml`),
 * which is the real check. These assertions are the fast local one: each pins an
 * invariant that was silently broken for months and that an editor can undo in a
 * single line without any other test noticing.
 */
const ROOT = join(__dirname, '../..');
const dockerfile = readFileSync(join(ROOT, 'api/Dockerfile'), 'utf8');


/**
 * Every directory in the workspace that holds a package.json, expanded from
 * pnpm-workspace.yaml's globs (which are only ever `dir` or `dir/*` here).
 */
function workspaceDirs(): string[] {
  const yaml = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const patterns = yaml
    .split(/\r?\n/)
    .map((line) => /^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/.exec(line)?.[1])
    .filter((p): p is string => Boolean(p));
  const dirs: string[] = [];
  for (const pattern of patterns) {
    if (!pattern.endsWith('/*')) {
      if (existsSync(join(ROOT, pattern, 'package.json'))) dirs.push(pattern);
      continue;
    }
    const parent = pattern.slice(0, -2);
    for (const name of readdirSync(join(ROOT, parent))) {
      const dir = `${parent}/${name}`;
      if (existsSync(join(ROOT, dir, 'package.json'))) dirs.push(dir);
    }
  }
  expect(dirs.length).toBeGreaterThan(1);
  return dirs;
}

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
    // A workspace package that is not listed here fails the image build with
    // ERR_PNPM_OUTDATED_LOCKFILE. The list is READ FROM pnpm-workspace.yaml
    // rather than repeated: a second hand-maintained copy would fall behind the
    // first time someone adds a package, which is exactly how this broke before.
    for (const dir of workspaceDirs()) {
      expect(dockerfile).toContain(`COPY ${dir}/package.json`);
    }
  });
});

describe('api/Dockerfile runtime stage', () => {
  const runtime = dockerfile.slice(dockerfile.indexOf('AS runtime'));

  it('ships the API dependency closure, not the whole workspace install', () => {
    // The build stage's node_modules holds every workspace's dependencies (Expo,
    // React Native, the admin's UI kit): with node-linker=hoisted, --filter does
    // not narrow an install. Copying /repo wholesale made the image 1.51 GB.
    expect(dockerfile).toMatch(/node api\/scripts\/prod-closure\.cjs \/repo \/prod api packages\/shared/);
    expect(runtime).toMatch(/COPY --from=build \/prod \.\//);
    expect(runtime).not.toMatch(/COPY --from=build \/repo\b/);
  });

  it('ships what the API reads from disk at runtime', () => {
    // docs/ holds migration 0001 and the published (and archived) policy texts;
    // api/db holds every later migration.
    for (const path of ['api/dist', 'api/db', 'packages/shared/dist', 'docs']) {
      expect(dockerfile).toContain(path);
    }
    expect(dockerfile).toMatch(/cp -r docs \/prod\/docs/);
  });

  it('ships the database root CA that DATABASE_URL points sslrootcert= at', () => {
    // pg reads the file named by sslrootcert= from disk when it connects. Leave it
    // out of the image and the pre-deploy migration fails with ENOENT — after the
    // operator has already put the path in DATABASE_URL.
    expect(dockerfile).toMatch(/cp -r [^\n]*\bapi\/certs\b[^\n]*\/prod\/api\//);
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
