import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPS, artifactFileName, easProjectId, findArtifactUrl, resolveApp, whoamiName } from './build-preview.mjs';

/**
 * The point of the build script is that each artifact is named after its app, so
 * these cover the two pieces that decide that: pulling the artifact URL out of
 * `eas build:list --json`, and turning it into a filename. The JSON shape is not
 * part of eas-cli's public contract, hence the tolerant scan — and hence a test.
 */

test('finds the application archive in a build:list payload', () => {
  assert.equal(
    findArtifactUrl([
      {
        id: 'a1b2c3d4-5566-7788-99aa-bbccddeeff00',
        status: 'FINISHED',
        artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/abcDEF123.apk', xcodeBuildLogsUrl: null },
      },
    ]),
    'https://expo.dev/artifacts/eas/abcDEF123.apk',
  );
});

test('prefers the application archive over other artifacts', () => {
  assert.equal(
    findArtifactUrl({
      artifacts: {
        buildArtifactsUrl: 'https://expo.dev/artifacts/eas/logs.tar.gz',
        applicationArchiveUrl: 'https://expo.dev/artifacts/eas/app.apk',
      },
    }),
    'https://expo.dev/artifacts/eas/app.apk',
  );
});

test('keeps a signed URL intact', () => {
  assert.equal(findArtifactUrl({ a: { b: 'https://x.dev/y.aab?sig=abc' } }), 'https://x.dev/y.aab?sig=abc');
});

test('returns null rather than guessing when there is no archive', () => {
  assert.equal(findArtifactUrl([{ artifacts: { xcodeBuildLogsUrl: 'https://x.dev/log.txt' } }]), null);
  assert.equal(findArtifactUrl({ u: 'http://x.dev/y.apk' }), null); // not https
});

test('names each artifact after its app, not its workspace', () => {
  const common = { profile: 'preview', version: '1.0.0', url: 'https://x/y.apk' };
  assert.equal(
    artifactFileName({ ...common, file: APPS.parent.file, id: 'a1b2c3d4-5566' }),
    'sua-parent-preview-v1.0.0-a1b2c3d4.apk',
  );
  // The workspace is `teacher`; the app is Sua Tutor. The file must say tutor.
  assert.equal(
    artifactFileName({ ...common, file: APPS.teacher.file, id: 'ff001122-3344' }),
    'sua-tutor-preview-v1.0.0-ff001122.apk',
  );
});

test('carries the real extension and degrades readably without a build id', () => {
  assert.equal(
    artifactFileName({ file: 'sua-parent', profile: 'production', version: '1.2.3', url: 'https://x/y.aab?s=1', id: 'deadbeef' }),
    'sua-parent-production-v1.2.3-deadbeef.aab',
  );
  assert.equal(
    artifactFileName({ file: 'sua-tutor', profile: 'preview', version: '1.0.0', url: 'https://x/y.apk' }),
    'sua-tutor-preview-v1.0.0-latest.apk',
  );
});

test('accepts "tutor" for the teacher workspace', () => {
  assert.equal(resolveApp('tutor'), 'teacher');
  assert.equal(resolveApp('parent'), 'parent');
});

test('spots an app that is not linked to an EAS project yet', () => {
  // The tutor app is deliberately unlinked mid slug-migration; `eas build` would
  // otherwise stop halfway to prompt, so the script runs `eas init` first.
  assert.equal(easProjectId({ expo: { extra: { eas: { projectId: 'abc' } } } }), 'abc');
  assert.equal(easProjectId({ expo: { extra: { eas: {} } } }), null);
  assert.equal(easProjectId({ expo: { extra: {} } }), null);
  assert.equal(easProjectId({ expo: {} }), null);
  assert.equal(easProjectId({}), null);
  assert.equal(easProjectId(undefined), null);
});

test('reads the account name out of eas whoami, warnings and all', () => {
  // eas-cli prints node deprecation warnings alongside the answer; treating one
  // of those as the username (or as "logged out") is how a logged-in user got
  // told to log in.
  assert.equal(whoamiName('francisratty\n'), 'francisratty');
  assert.equal(
    whoamiName('(node:1810) [DEP0040] DeprecationWarning: punycode\n(Use `node --trace-deprecation ...`)\nfrancisratty\n'),
    'francisratty',
  );
  assert.equal(whoamiName('Not logged in'), null);
  assert.equal(whoamiName(''), null);
  assert.equal(whoamiName(undefined), null);
  // Nothing but warnings means we could not read an answer — not a username.
  assert.equal(whoamiName('(node:1) DeprecationWarning: x\n'), null);
});
