import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// These pin the app configuration a store build depends on. Each one is a value
// that is correct today, invisible when wrong, and only discovered after a build
// has been uploaded — or, worse, installed on a tester's phone.
//
// They also keep docs/SUA-STORE-SUBMISSION.md honest: that runbook's job is to say
// what is left to do, and it spent months telling a reader to issue a second Maps
// key and to replace an API URL that was already correct. Following it meant undoing
// finished work.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const APPS = ['parent', 'teacher'];
const read = (app, file) => JSON.parse(readFileSync(join(ROOT, 'mobile/apps', app, file), 'utf8'));

/** Options of an Expo config plugin, or null when the plugin is not used. */
function pluginOptions(expo, name) {
  for (const p of expo.plugins ?? []) {
    if (p === name) return {};
    if (Array.isArray(p) && p[0] === name) return p[1] ?? {};
  }
  return null;
}

/**
 * An Info.plist usage string as Expo actually resolves it: set directly under
 * `ios.infoPlist`, or produced at prebuild from a config plugin option.
 */
function usageString(expo, key, plugin, option) {
  return expo.ios?.infoPlist?.[key] ?? pluginOptions(expo, plugin)?.[option] ?? null;
}


for (const app of APPS) {
  const expo = read(app, 'app.json').expo;
  const eas = read(app, 'eas.json');

  test(`${app}: builds point at a real API host`, () => {
    for (const profile of ['preview', 'production']) {
      const url = eas.build?.[profile]?.env?.EXPO_PUBLIC_API_URL;
      assert.ok(url, `${app} eas.json ${profile} has no EXPO_PUBLIC_API_URL`);
      // Without a real host the app falls back to http://localhost:3000, which on a
      // phone reaches nothing — and the build looks perfectly fine until someone taps.
      assert.match(url, /^https:\/\//, `${app} ${profile} API URL must be https`);
      assert.doesNotMatch(
        url,
        /yourdomain|example\.com|localhost|127\.0\.0\.1|REPLACE/i,
        `${app} ${profile} API URL is still a placeholder: ${url}`,
      );
    }
  });

  test(`${app}: carries the identifiers a store submission needs`, () => {
    // A bundle identifier is permanent once a listing reserves it, and EAS cannot
    // rename a project slug — both are expensive to get wrong.
    assert.match(expo.ios?.bundleIdentifier ?? '', /^com\.nesisoftinc\./);
    assert.match(expo.android?.package ?? '', /^com\.nesisoftinc\./);
    assert.ok(expo.extra?.eas?.projectId, `${app} is not linked to an EAS project`);
    // Play rejects an update whose version did not move; 0.0.0 is the Expo default.
    assert.match(expo.version ?? '', /^\d+\.\d+\.\d+$/);
    assert.notEqual(expo.version, '0.0.0');
  });

  test(`${app}: declares a usage string for every permission it asks for`, () => {
    // iOS terminates the app the first time it uses a permission with no usage
    // string, and App Review rejects the build outright.
    //
    // A string can arrive from EITHER `ios.infoPlist` OR an Expo config plugin
    // option, which prebuild merges into Info.plist. Asserting only on infoPlist
    // reports a false positive: the Teacher app supplies its location string through
    // the `expo-location` plugin, and `npx expo config --type introspect` shows
    // NSLocationWhenInUseUsageDescription resolving correctly. Check both sources,
    // the way Expo resolves them.
    assert.ok(usageString(expo, 'NSCameraUsageDescription', 'expo-camera', 'cameraPermission'));
    assert.ok(usageString(expo, 'NSPhotoLibraryUsageDescription', 'expo-image-picker', 'photosPermission'));

    if (pluginOptions(expo, 'expo-location')) {
      assert.ok(
        usageString(expo, 'NSLocationWhenInUseUsageDescription', 'expo-location', 'locationWhenInUsePermission'),
        `${app} uses expo-location with no when-in-use usage string`,
      );
      // Background location needs a written justification to both stores. The lesson
      // pin and the service-area picker are foreground-only; if that ever changes it
      // must be a deliberate decision, not a default that slipped in.
      assert.ok(
        !usageString(expo, 'NSLocationAlwaysAndWhenInUseUsageDescription', 'expo-location', 'locationAlwaysAndWhenInUsePermission'),
        `${app} asks for background location`,
      );
      assert.notEqual(pluginOptions(expo, 'expo-location').isAndroidBackgroundLocationEnabled, true);

      // An app that USES location must not also block it. `blockedPermissions`
      // emits `tools:node="remove"` into the merged AndroidManifest, so the
      // permission is stripped and every `getCurrentFix()` call is denied on
      // Android — silently, and invisibly to a web-bundle check, because
      // manifest rules do not apply there.
      //
      // This is not hypothetical. The Teacher app blocked both location
      // permissions (correct when it had no location feature) and kept blocking
      // them after the service-area picker gave it one, so "Use my current
      // location" was dead on Android for two releases while typecheck, lint
      // and a browser pass all stayed green.
      const blocked = expo.android?.blockedPermissions ?? [];
      for (const perm of ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION']) {
        assert.ok(
          !blocked.includes(perm),
          `${app} uses expo-location but blocks ${perm} — location is dead on Android`,
        );
      }
    }
  });
}

test('every app has a Firebase client for the package it actually ships', () => {
  // google-services.json registers Android apps BY PACKAGE NAME, and the Google
  // Services Gradle plugin hard-fails the build with "No matching client found
  // for package name" when they disagree. So renaming `android.package` is never
  // just an app.json edit — a new Android app has to be registered in the
  // Firebase project and a fresh google-services.json dropped in, or every EAS
  // build for that app stops dead.
  //
  // That file downloads with EVERY Android app in the project, so one copy works
  // for both apps once each package is registered.
  for (const app of APPS) {
    const expo = read(app, 'app.json').expo;
    const path = expo.android?.googleServicesFile;
    if (!path) continue; // no FCM wired for this app yet
    const services = JSON.parse(readFileSync(join(ROOT, 'mobile/apps', app, path), 'utf8'));
    const packages = (services.client ?? []).map((c) => c.client_info?.android_client_info?.package_name);
    assert.ok(
      packages.includes(expo.android.package),
      `${app}: google-services.json has no client for ${expo.android.package} (it has ${packages.join(', ') || 'none'}) — ` +
        'register the app in the Firebase console and replace the file, or the Android build fails',
    );
  }
});

test('both apps carry a real Android Maps key', () => {
  // Both have a lesson-location picker now, and a missing key is SILENT: the
  // picker still works on GPS and the map is hidden rather than shown as a grey
  // box, so nothing surfaces the gap until someone asks why there is no map.
  for (const app of APPS) {
    const key = read(app, 'app.json').expo.android?.config?.googleMaps?.apiKey;
    assert.ok(key, `${app} app.json has no android.config.googleMaps.apiKey`);
    assert.doesNotMatch(key, /REPLACE|YOUR_|xxx/i, `${app} Maps key is a placeholder`);
  }
});

test('the Android map is never switched on without a key behind it', () => {
  // `extra.androidMapsEnabled` asserts that billing AND the key's package/SHA
  // restrictions were checked for that app — things the app cannot see at
  // runtime, and which Google needs before it will render anything. This pins
  // only the direction that can hurt: enabled with no key is a guaranteed grey
  // box. The flag's VALUE is deliberately not asserted, so turning the map on
  // stays a one-line change once billing is sorted.
  for (const app of APPS) {
    const expo = read(app, 'app.json').expo;
    if (expo.extra?.androidMapsEnabled === true) {
      assert.ok(
        expo.android?.config?.googleMaps?.apiKey,
        `${app} sets extra.androidMapsEnabled but has no Maps key — the map would render grey`,
      );
    }
  }
});

test('each app installs the native modules the shared core loads', () => {
  // Expo links a native module into a build only when the APP lists it. A peer
  // dependency of @sua/mobile-core that an app leaves out still resolves its
  // JavaScript (the workspace hoists it), so typecheck, lint and the web bundle
  // all pass — and the native half is simply missing from the phone build. That
  // is how the tutor app shipped its lesson-location picker without expo-maps:
  // on an iPhone the map would have been an empty box.
  //
  // An app may leave a peer out only when it never reaches the code that loads
  // it, and the reason is recorded here.
  const NOT_NEEDED = {
    parent: {
      // Only the profile-photo uploader loads it, and only tutors have a photo.
      'expo-image-manipulator': 'only tutors upload a profile photo',
    },
    teacher: {},
  };
  const core = JSON.parse(
    readFileSync(join(ROOT, 'mobile/packages/mobile-core/package.json'), 'utf8'),
  ).peerDependencies;
  for (const app of APPS) {
    const deps = read(app, 'package.json').dependencies ?? {};
    for (const name of Object.keys(core)) {
      if (NOT_NEEDED[app][name]) {
        assert.ok(!deps[name], `${app} now installs ${name}: drop it from NOT_NEEDED`);
        continue;
      }
      assert.ok(deps[name], `${app} does not install ${name}, which @sua/mobile-core loads`);
    }
  }
});
