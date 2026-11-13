import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

/**
 * The image ships only what api/scripts/prod-closure.cjs selects, so a package it
 * wrongly leaves out is a runtime "Cannot find module" that no other test sees —
 * CI's tree has everything. These pin each rule against a small hoisted tree.
 *
 * The real check is empirical (CLAUDE.md, "The API image ships only what the API
 * loads"): every module the full image loaded was present in the slim one.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { copyClosure, prodClosure } = require('../scripts/prod-closure.cjs') as {
  prodClosure: (root: string, workspaces: string[]) => string[];
  copyClosure: (root: string, out: string, dirs: string[]) => void;
};

let root: string;

function pkg(dir: string, manifest: Record<string, unknown>): void {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(root, dir, 'index.js'), `module.exports = ${JSON.stringify(dir)};`);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'closure-'));
  // The two workspace packages. api depends on shared through a symlink, as pnpm installs it.
  pkg('api', {
    name: '@x/api',
    dependencies: { a: '1', b: '2', '@x/shared': 'workspace:*' },
    optionalDependencies: { opt: '1', 'not-installed': '1' },
    devDependencies: { dev: '1' },
  });
  pkg('packages/shared', { name: '@x/shared', dependencies: { c: '1' } });
  mkdirSync(join(root, 'api/node_modules/@x'), { recursive: true });
  symlinkSync('../../../packages/shared', join(root, 'api/node_modules/@x/shared'));

  // b@2 is nested under api because the root holds another project's b@1.
  pkg('api/node_modules/b', { name: 'b', version: '2.0.0' });
  pkg('node_modules/b', { name: 'b', version: '1.0.0' });
  // a needs c@2 (nested) and a peer; it also carries a stray nested package.
  pkg('node_modules/a', { name: 'a', dependencies: { c: '2' }, peerDependencies: { p: '1' } });
  pkg('node_modules/a/node_modules/c', { name: 'c', version: '2.0.0' });
  pkg('node_modules/a/node_modules/stray', { name: 'stray' });
  pkg('node_modules/c', { name: 'c', version: '1.0.0' });
  pkg('node_modules/p', { name: 'p' });
  pkg('node_modules/opt', { name: 'opt' });
  // Installed for someone else: a devDependency, and another workspace's runtime dependency.
  pkg('node_modules/dev', { name: 'dev' });
  pkg('node_modules/expo', { name: 'expo' });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('prodClosure', () => {
  it('selects exactly what Node would load for the two workspace packages', () => {
    expect(prodClosure(root, ['api', 'packages/shared'])).toEqual(
      [
        'api',
        'api/node_modules/@x/shared', // the link, even though its target was already listed
        'api/node_modules/b', // the version Node finds from api, not the hoisted b@1
        'node_modules/a',
        'node_modules/a/node_modules/c', // a's own c@2
        'node_modules/c', // shared's c@1
        'node_modules/opt',
        'node_modules/p', // an installed peer
        'packages/shared',
      ].sort(),
    );
  });

  it('leaves out devDependencies, other workspaces and shadowed copies', () => {
    const dirs = prodClosure(root, ['api', 'packages/shared']);
    for (const absent of ['node_modules/dev', 'node_modules/expo', 'node_modules/b', 'node_modules/a/node_modules/stray']) {
      expect(dirs).not.toContain(absent);
    }
  });

  it('fails loudly when a required dependency is not installed', () => {
    // CI's tree resolved it, so an image without it would fail at runtime instead.
    rmSync(join(root, 'node_modules/p'), { recursive: true });
    pkg('node_modules/d-needs-e', { name: 'd-needs-e', dependencies: { e: '1' } });
    writeFileSync(
      join(root, 'packages/shared/package.json'),
      JSON.stringify({ name: '@x/shared', dependencies: { c: '1', 'd-needs-e': '1' } }),
    );
    expect(() => prodClosure(root, ['api', 'packages/shared'])).toThrow('e (required by d-needs-e)');
  });
});

describe('copyClosure', () => {
  it('copies each package at its path, without its nested node_modules wholesale', () => {
    const out = mkdtempSync(join(tmpdir(), 'closure-out-'));
    try {
      const deps = prodClosure(root, ['api', 'packages/shared']).filter((d) => d.includes('node_modules'));
      copyClosure(root, out, deps);
      expect(readFileSync(join(out, 'api/node_modules/b/package.json'), 'utf8')).toContain('2.0.0');
      expect(existsSync(join(out, 'node_modules/a/index.js'))).toBe(true);
      expect(existsSync(join(out, 'node_modules/a/node_modules/c/package.json'))).toBe(true);
      expect(existsSync(join(out, 'node_modules/a/node_modules/stray'))).toBe(false);
      expect(existsSync(join(out, 'node_modules/expo'))).toBe(false);
      // The workspace link is recreated as a link, pointing where it did.
      const link = join(out, 'api/node_modules/@x/shared');
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toBe('../../../packages/shared');
      expect(dirname(link)).toBe(join(out, 'api/node_modules/@x'));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
