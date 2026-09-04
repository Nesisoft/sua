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
 * Note the tutor app's Expo **slug is `sua-teacher`** (it is tied to its EAS
 * project), so expo.dev still lists it under that name. The FILE is named
 * `sua-tutor` to match the app's actual store name.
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
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

function eas(args, cwd, { capture = false } = {}) {
  return spawnSync('npx', ['eas-cli@latest', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });
}

/**
 * Fail before starting a 15-minute build rather than halfway through it. EAS
 * needs an account to build in the cloud; there is nothing this script can do
 * about that, so say so plainly.
 */
function requireLogin() {
  const r = spawnSync('npx', ['eas-cli@latest', 'whoami'], { encoding: 'utf8' });
  const who = (r.stdout ?? '').trim();
  if (r.status !== 0 || !who || /not logged in/i.test(who)) {
    console.error('Not logged in to Expo. Run one of these first:\n');
    console.error('  npx eas-cli login              # interactive');
    console.error('  export EXPO_TOKEN=<token>      # CI (expo.dev → Account → Access tokens)\n');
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

/** `sua-tutor-preview-v1.0.0-a1b2c3d4.apk` — app, channel, version, build, all readable. */
export function artifactFileName({ file, profile, version, url, id }) {
  const shortId = String(id ?? '').slice(0, 8) || 'latest';
  const ext = (url.match(/\.(apk|aab|ipa|tar\.gz)(?=\?|$)/i)?.[1] ?? 'apk').toLowerCase();
  return `${file}-${profile}-v${version}-${shortId}.${ext}`;
}

// Importable for checks without kicking off a build.
if (process.argv[1] && import.meta.url !== new URL(`file://${process.argv[1]}`).href) {
  // imported as a module — expose helpers only
} else {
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
  const version = JSON.parse(readFileSync(join(cwd, 'app.json'), 'utf8')).expo?.version ?? '0.0.0';

  console.log(`\n=== ${key} → ${app.file} · ${platform} · ${profile} · v${version} ===`);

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

  const dl = spawnSync('curl', ['-fL', '--retry', '3', '-o', target, url], { stdio: 'inherit' });
  if (dl.status !== 0) {
    console.error(`✗ ${key}: download failed. URL:\n${url}`);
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
