#!/usr/bin/env node
/**
 * Build the Sua apps on EAS and save each artifact under a name that says which
 * app it is — `sua-parent-preview-v1.0.0-a1b2c3d4.apk`, not the opaque name EAS
 * hands back.
 *
 * Why a script: `eas build --output` only applies to LOCAL builds, and
 * `eas build:download` names the file itself. So for a cloud build the only way
 * to control the filename is to fetch the artifact URL afterwards and download
 * it ourselves — which is exactly what this does.
 *
 * The file names are `sua-parent` / `sua-tutor` — matching each app's store name,
 * not the workspace directory (which stays `teacher`, so pnpm filters and CI
 * paths keep working).
 *
 * Usage (from anywhere in the repo):
 *   node mobile/scripts/build-preview.mjs                    # both apps, android, preview
 *   node mobile/scripts/build-preview.mjs --app parent
 *   node mobile/scripts/build-preview.mjs --profile production
 *   node mobile/scripts/build-preview.mjs --platform ios
 *   node mobile/scripts/build-preview.mjs --skip-build       # just re-download the latest
 *   node mobile/scripts/build-preview.mjs --out ~/Downloads
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE = resolve(HERE, '..');

/**
 * `dir` is the workspace directory (unchanged — renaming it would churn every
 * pnpm filter and CI script); `file` is what the artifact is called.
 */
export const APPS = {
  parent: { dir: 'parent', file: 'sua-parent' },
  teacher: { dir: 'teacher', file: 'sua-tutor' },
};

/** `tutor` is what the app is called now, so accept it for the `teacher` workspace. */
export const APP_ALIAS = { tutor: 'teacher', tutors: 'teacher', parents: 'parent' };
export const resolveApp = (name) => APP_ALIAS[name] ?? name;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : fallback;
}
const has = (name) => process.argv.includes(`--${name}`);

const profile = arg('profile', 'preview');
const platform = arg('platform', 'android');
const which = arg('app', 'all');
const outDir = resolve(arg('out', join(MOBILE, 'dist')));
const skipBuild = has('skip-build');

const selected = which === 'all' ? Object.keys(APPS) : [resolveApp(which)];
for (const key of selected) {
  if (!APPS[key]) {
    const names = [...Object.keys(APPS), ...Object.keys(APP_ALIAS)].join(', ');
    console.error(`Unknown app "${which}". Use one of: ${names}, all.`);
    process.exit(1);
  }
}

/**
 * On Windows `npx` is `npx.cmd`, and since the CVE-2024-27980 fix Node refuses to
 * spawn a `.cmd`/`.bat` without `shell: true` — it fails before the command runs
 * and returns status `null`. Every eas call in this script went through it, so
 * without this the script is simply broken on Windows.
 *
 * Safe with `shell: true` because no argument here ever contains a space: they
 * are eas subcommands, flags and profile/platform names. Anything user-supplied
 * that could (like --out) never reaches this function.
 */
const NEEDS_SHELL = process.platform === 'win32';

function eas(args, cwd, { capture = false } = {}) {
  return spawnSync('npx', ['eas-cli@latest', ...args], {
    cwd,
    encoding: 'utf8',
    shell: NEEDS_SHELL,
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });
}

/**
 * Fail before starting a 15-minute build rather than halfway through it. EAS
 * needs an account to build in the cloud; there is nothing this script can do
 * about that, so say so plainly.
 */
function requireLogin() {
  const r = spawnSync('npx', ['eas-cli@latest', 'whoami'], {
    encoding: 'utf8',
    shell: NEEDS_SHELL,
  });

  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;

  // "logged out" is ONLY what eas itself says. Anything else that goes wrong is a
  // different problem with a different fix — reporting a broken spawn as "not
  // logged in" (which is what happened on Windows) sends you off to log in again
  // and again while nothing changes.
  if (/not logged in/i.test(out)) {
    console.error('Not logged in to Expo. Run one of these first:\n');
    console.error('  npx eas-cli login              # interactive');
    console.error('  set EXPO_TOKEN=<token>         # CI — expo.dev → Account → Access tokens\n');
    process.exit(1);
  }

  const who = whoamiName(r.stdout);
  if (r.error || r.status !== 0 || !who) {
    console.error(`Could not run eas-cli (${r.error?.message ?? `exit ${r.status}`}).\n`);
    console.error('Check that this works in the same shell:\n\n  npx eas-cli whoami\n');
    if (out.trim()) console.error(`It printed:\n${out.trim()}\n`);
    process.exit(1);
  }
  console.log(`Building as ${who}\n`);
}

/**
 * Pull the artifact URL out of `eas build:list --json`. The exact JSON shape is
 * not part of eas-cli's public contract, so rather than hard-coding a path we
 * scan for the first https URL that looks like an app archive — and if none is
 * found we print the payload instead of silently producing nothing.
 */
export function findArtifactUrl(node) {
  if (typeof node === 'string') {
    return /^https:\/\/.*\.(apk|aab|ipa|tar\.gz)(\?|$)/i.test(node) ? node : null;
  }
  if (Array.isArray(node)) {
    for (const v of node) {
      const hit = findArtifactUrl(v);
      if (hit) return hit;
    }
    return null;
  }
  if (node && typeof node === 'object') {
    // Prefer the application archive over build logs / other artifacts.
    for (const key of ['applicationArchiveUrl', 'buildUrl', 'applicationArchive']) {
      if (key in node) {
        const hit = findArtifactUrl(node[key]);
        if (hit) return hit;
      }
    }
    for (const v of Object.values(node)) {
      const hit = findArtifactUrl(v);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * The account name out of `eas whoami`, ignoring the node deprecation warnings
 * eas-cli prints alongside it.
 */
export function whoamiName(stdout) {
  const line = (stdout ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^\(node:|DeprecationWarning|Use `node|^\^$/.test(l))
    .pop();
  return line && !/not logged in/i.test(line) ? line : null;
}

/** Stream a URL to a file. Throws on a non-2xx so a 404 page never lands as an .apk. */
export async function download(url, target) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(target));
}

/**
 * Is this app linked to an EAS project yet?
 *
 * An app.json with no `extra.eas.projectId` is deliberate mid-migration state
 * (the tutor app was unlinked to move its slug to `sua-tutor`), and `eas build`
 * would stop halfway through to prompt for it. Detecting it up front lets us run
 * `eas init` first, so one command still does the whole job.
 */
export function easProjectId(appJson) {
  return appJson?.expo?.extra?.eas?.projectId ?? null;
}

/** `sua-tutor-preview-v1.0.0-a1b2c3d4.apk` — app, channel, version, build, all readable. */
export function artifactFileName({ file, profile, version, url, id }) {
  const shortId = String(id ?? '').slice(0, 8) || 'latest';
  const ext = (url.match(/\.(apk|aab|ipa|tar\.gz)(?=\?|$)/i)?.[1] ?? 'apk').toLowerCase();
  return `${file}-${profile}-v${version}-${shortId}.${ext}`;
}

// Run only when this file IS the entry point; importing it just exposes the
// helpers. Note the absence of argv[1] (e.g. `node -e`) means "not a script
// invocation" — treating it as one would fire a build from a bare import.
const invokedDirectly =
  !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  await main();
}

async function main() {
let failed = 0;
requireLogin();
mkdirSync(outDir, { recursive: true });

for (const key of selected) {
  const app = APPS[key];
  const cwd = join(MOBILE, 'apps', app.dir);
  if (!existsSync(join(cwd, 'app.json'))) {
    console.error(`✗ ${key}: no app.json at ${cwd}`);
    failed++;
    continue;
  }
  const appJson = JSON.parse(readFileSync(join(cwd, 'app.json'), 'utf8'));
  const version = appJson.expo?.version ?? '0.0.0';

  console.log(`\n=== ${key} → ${app.file} · ${platform} · ${profile} · v${version} ===`);

  if (!skipBuild && !easProjectId(appJson)) {
    // Creates @<owner>/<slug> from app.json's slug and writes the id back.
    console.log('Not linked to an EAS project yet — running `eas init` first.');
    const init = eas(['init'], cwd);
    if (init.status !== 0) {
      console.error(`✗ ${key}: eas init exited ${init.status}`);
      failed++;
      continue;
    }
  }

  if (!skipBuild) {
    // Interactive on purpose (no --json): a first-ever build has to prompt to
    // generate the Android keystore, and --json forces --non-interactive, which
    // would just fail. --wait blocks until the artifact exists.
    const built = eas(['build', '--platform', platform, '--profile', profile, '--wait'], cwd);
    if (built.status !== 0) {
      console.error(`✗ ${key}: eas build exited ${built.status}`);
      failed++;
      continue;
    }
  }

  const listed = eas(
    ['build:list', '--platform', platform, '--build-profile', profile, '--status', 'finished', '--limit', '1', '--json'],
    cwd,
    { capture: true },
  );
  if (listed.status !== 0) {
    console.error(`✗ ${key}: could not list builds`);
    failed++;
    continue;
  }

  let payload;
  try {
    payload = JSON.parse(listed.stdout);
  } catch {
    console.error(`✗ ${key}: build:list did not return JSON:\n${listed.stdout}`);
    failed++;
    continue;
  }

  const url = findArtifactUrl(payload);
  const build = Array.isArray(payload) ? payload[0] : payload;
  if (!url) {
    console.error(`✗ ${key}: no artifact URL in build:list output. Raw payload:`);
    console.error(JSON.stringify(payload, null, 2).slice(0, 2000));
    failed++;
    continue;
  }

  const target = join(outDir, artifactFileName({ file: app.file, profile, version, url, id: build?.id }));

  // Node's own fetch rather than shelling out to curl: curl is not guaranteed on
  // Windows, and a path like C:\Users\Home PC\... would need quoting under the
  // shell. Streamed, so a 100 MB APK never sits in memory.
  try {
    await download(url, target);
  } catch (err) {
    rmSync(target, { force: true }); // no truncated file left looking like a build
    console.error(`✗ ${key}: download failed (${err instanceof Error ? err.message : err}). URL:\n${url}`);
    failed++;
    continue;
  }
  console.log(`✓ ${target}`);
}

console.log(
  failed === 0
    ? `\nDone. Artifacts in ${outDir}`
    : `\n${failed} of ${selected.length} app(s) failed — see above.`,
);
process.exit(failed === 0 ? 0 : 1);
}
