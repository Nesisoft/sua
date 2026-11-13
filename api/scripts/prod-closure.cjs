#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS on purpose: run by plain node in the image build, before anything is compiled. */
/**
 * Copies the API's production dependency tree out of a full workspace install.
 *
 * Why this exists: `.npmrc` sets `node-linker=hoisted`, and with that linker
 * pnpm's `--filter` does not narrow an install, so the image's node_modules held
 * every workspace's dependencies — Expo, React Native, the admin's UI kit —
 * roughly 900 MB the API never loads. The two obvious fixes are both worse:
 *
 *   * `pnpm deploy --legacy` re-resolves instead of following the lockfile. Measured:
 *     71 of 316 packages came out at different versions, including
 *     @aws-sdk/client-s3 3.1069.0 -> 3.1168.0 (the client that signs KYC upload
 *     URLs). That is the drift the frozen-lockfile Dockerfile was written to stop.
 *   * A frozen install of a workspace that lists only api + shared still installs
 *     every importer named in the lockfile, Expo included.
 *
 * So the build stage keeps the full, lockfile-exact, hoisted install that CI tests,
 * and this script copies out only what the API can load: the transitive closure of
 * `dependencies`, `optionalDependencies` and installed peers, starting from the two
 * workspace packages, resolved with Node's own lookup (the requiring package's
 * node_modules, then each parent's). Nothing is re-resolved or re-downloaded — every
 * file in the image is a file from the tree CI ran against, at the same path.
 *
 * Usage: node api/scripts/prod-closure.cjs <repo root> <output dir> <workspace dir>...
 */
const { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync } =
  require('node:fs');
const { dirname, join, relative, resolve, sep } = require('node:path');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/**
 * Where Node would find `name` when `fromDir` requires it: `fromDir/node_modules`,
 * then every parent's, stopping at the repository root. Returns the package
 * directory as installed (a workspace package is reached through its symlink),
 * or null when nothing provides it.
 */
function locate(name, fromDir, root) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dir === root || !dir.startsWith(root + sep)) return null;
  }
}

/**
 * Every package directory the given workspace packages can load in production,
 * relative to `root`. Workspace packages themselves are included.
 *
 * A required dependency that cannot be found is an error: CI's tree resolved it,
 * so an image missing it would fail at runtime in a way no test saw. A missing
 * OPTIONAL dependency or peer is expected (that is what optional means).
 */
function prodClosure(root, workspaceDirs) {
  root = resolve(root);
  const visited = new Set(); // realpaths already expanded
  const result = new Set(); // paths as installed, relative to root
  const missing = [];
  const queue = workspaceDirs.map((d) => resolve(root, d));

  while (queue.length) {
    const installed = queue.shift();
    // A workspace package is reached through a symlink (api/node_modules/@sua/shared
    // -> packages/shared). The link itself has to ship even though its target was
    // already expanded, or the API cannot find @sua/shared.
    const isLink = lstatSync(installed).isSymbolicLink();
    if (isLink) result.add(relative(root, installed));
    const real = realpathSync(installed);
    if (visited.has(real)) continue;
    visited.add(real);
    if (!isLink) result.add(relative(root, installed));

    const pkg = readJson(join(real, 'package.json'));
    const wanted = [
      ...Object.keys(pkg.dependencies ?? {}).map((n) => [n, false]),
      ...Object.keys(pkg.optionalDependencies ?? {}).map((n) => [n, true]),
      // autoInstallPeers is on, so a peer is installed and Node will find it.
      ...Object.keys(pkg.peerDependencies ?? {}).map((n) => [n, true]),
    ];
    for (const [name, optional] of wanted) {
      // Node resolves a symlinked package's requires from its realpath.
      const found = locate(name, real, root);
      if (found) queue.push(found);
      else if (!optional) missing.push(`${name} (required by ${pkg.name})`);
    }
  }
  if (missing.length) {
    throw new Error(`Production dependencies not installed:\n  ${missing.join('\n  ')}`);
  }
  return [...result].sort();
}

/**
 * Copy each package directory into `out`, keeping its path. A package's own
 * nested node_modules is NOT copied wholesale — anything it needs from there is
 * in the closure as an entry of its own, and the rest is what this exists to
 * leave behind. Symlinks (workspace packages) are recreated as they were.
 */
function copyClosure(root, out, dirs) {
  root = resolve(root);
  out = resolve(out);
  for (const rel of dirs) {
    const src = join(root, rel);
    const dest = join(out, rel);
    mkdirSync(dirname(dest), { recursive: true });
    if (lstatSync(src).isSymbolicLink()) {
      if (!existsSync(dest)) symlinkSync(readlinkSync(src), dest);
      continue;
    }
    cpSync(src, dest, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (path) => !(dirname(path) === src && path.endsWith(`${sep}node_modules`)),
    });
  }
}

module.exports = { copyClosure, locate, prodClosure };

if (require.main === module) {
  const [root, out, ...workspaces] = process.argv.slice(2);
  if (!root || !out || workspaces.length === 0) {
    console.error('usage: prod-closure.cjs <repo root> <output dir> <workspace dir>...');
    process.exit(2);
  }
  // Workspace packages are copied by the Dockerfile itself (only their build
  // output and the files the API reads), so only the dependencies are copied here.
  const dirs = prodClosure(root, workspaces);
  const deps = dirs.filter((d) => d.split(sep).includes('node_modules'));
  copyClosure(root, out, deps);
  console.log(`copied ${deps.length} production packages for ${workspaces.join(', ')}`);
}
