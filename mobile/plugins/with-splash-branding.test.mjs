import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST, outputs, pngSize, sourceHash } from '../../scripts/gen-splash-branding.mjs';

// "from Nesisoft" on the native splash (see with-splash-branding.js). What can go wrong
// here is invisible until a build is on a phone: a plugin listed in the wrong place, an
// image redrawn from a stale design, an image Android would stretch, or a storyboard edit
// that expo-splash-screen's own output no longer matches.

const require = createRequire(import.meta.url);
const plugin = require('./with-splash-branding.js');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PLUGIN_REF = '../../plugins/with-splash-branding.js';

const pluginName = (p) => (Array.isArray(p) ? p[0] : p);

test('both apps list the plugin before expo-splash-screen, where its changes survive', () => {
  for (const app of ['parent', 'teacher']) {
    const { expo } = JSON.parse(readFileSync(join(ROOT, 'mobile/apps', app, 'app.json'), 'utf8'));
    const names = (expo.plugins ?? []).map(pluginName);
    const ours = names.indexOf(PLUGIN_REF);
    const splash = names.indexOf('expo-splash-screen');
    assert.ok(ours >= 0, `${app}: ${PLUGIN_REF} is not in app.json plugins`);
    assert.ok(splash >= 0, `${app}: expo-splash-screen is not in app.json plugins`);
    assert.ok(ours < splash, `${app}: ${PLUGIN_REF} must come before expo-splash-screen`);
    assert.ok(existsSync(join(ROOT, 'mobile/apps', app, PLUGIN_REF)), `${app}: ${PLUGIN_REF} does not resolve`);
  }
});

test('the committed images were drawn from the current design', () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  assert.equal(
    manifest.source,
    sourceHash(),
    'scripts/gen-splash-branding.mjs (or a font or brand/nesisoft.png) changed since the images were drawn. ' +
      'Run: node scripts/gen-splash-branding.mjs',
  );
  assert.deepEqual(Object.keys(manifest.files).sort(), outputs().map((o) => o.file).sort());
});

test('every image is exactly 5:2 at its scale, because Android stretches it to fill 200x80dp', () => {
  const { width, height } = plugin.BRANDING;
  assert.equal(width / height, 5 / 2);
  for (const { file, scale } of outputs()) {
    const size = pngSize(readFileSync(join(plugin.ASSET_DIR, file)));
    assert.deepEqual(size, { width: width * scale, height: height * scale }, file);
  }
});

test('the splash theme gets the branding image and the pre-Android 12 background', () => {
  const styles = {
    resources: {
      style: [
        { $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' }, item: [] },
        {
          $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' },
          item: [{ $: { name: 'windowSplashScreenAnimatedIcon' }, _: '@drawable/splashscreen_logo' }],
        },
      ],
    },
  };
  // Twice, as a re-run of prebuild would: still one of each.
  plugin.applyBrandingToStyles(plugin.applyBrandingToStyles(styles));
  const items = styles.resources.style[1].item.map((i) => `${i.$.name}=${i._}`);
  assert.deepEqual(items, [
    'windowSplashScreenAnimatedIcon=@drawable/splashscreen_logo',
    `android:windowSplashScreenBrandingImage=@drawable/${plugin.ANDROID_DRAWABLE}`,
    `android:windowBackground=@drawable/${plugin.ANDROID_BACKGROUND}`,
  ]);
  assert.deepEqual(styles.resources.style[0].item, [], 'AppTheme was touched');
});

test('the splash theme change refuses to run before expo-splash-screen has made the style', () => {
  const styles = { resources: { style: [{ $: { name: 'AppTheme' }, item: [] }] } };
  assert.throws(() => plugin.applyBrandingToStyles(styles), /expo-splash-screen/);
});

test('Android 11 and earlier get androidx splash plus the line, in the same box as Android 12', async () => {
  const { XML } = require('expo/config-plugins');
  const bg = await XML.parseXMLAsync(plugin.androidBackgroundXml());
  const [base, line] = bg['layer-list'].item;
  assert.equal(base.$['android:drawable'], `@drawable/${plugin.COMPAT_BACKGROUND}`);
  assert.equal(line.$['android:drawable'], `@drawable/${plugin.ANDROID_DRAWABLE}`);
  assert.equal(line.$['android:width'], '200dp');
  assert.equal(line.$['android:height'], '80dp');
  assert.equal(line.$['android:bottom'], '60dp');
  assert.equal(line.$['android:gravity'], 'bottom|center_horizontal');

  // The exit-fade overlay must keep androidx's icon view exactly, or the logo is lost.
  const overlay = await XML.parseXMLAsync(plugin.androidOverlayLayoutXml());
  const [icon, branding] = overlay.FrameLayout.ImageView;
  assert.equal(icon.$['android:id'], `@+id/${plugin.COMPAT_ICON_ID}`);
  assert.equal(icon.$['android:layout_width'], '?attr/splashScreenIconSize');
  assert.equal(icon.$['android:layout_height'], '?attr/splashScreenIconSize');
  assert.equal(icon.$['android:layout_gravity'], 'center');
  assert.equal(branding.$['android:src'], `@drawable/${plugin.ANDROID_DRAWABLE}`);
  assert.equal(branding.$['android:layout_marginBottom'], '60dp');
  assert.equal(branding.$['android:scaleType'], 'fitXY');
});

/** expo-splash-screen's own storyboard, with its logo applied, as prebuild would make it. */
async function expoStoryboard() {
  const dir = join(dirname(require.resolve('expo-splash-screen/package.json')), 'plugin/build');
  const { getTemplateAsync } = require(join(dir, 'withIosSplashScreenStoryboard.js'));
  const { applyImageToSplashScreenXML } = require(join(dir, 'InterfaceBuilder.js'));
  return applyImageToSplashScreenXML(await getTemplateAsync(), {
    imageName: 'SplashScreenLogo',
    contentMode: 'scaleAspectFit',
    backgroundColor: '#08654b',
    enableFullScreenImage: false,
    imageWidth: 148,
  });
}

test('the iOS launch storyboard gets the line under the logo, 60pt from the bottom', async () => {
  const xml = plugin.applyBrandingToStoryboard(plugin.applyBrandingToStoryboard(await expoStoryboard()));
  const view = xml.document.scenes[0].scene[0].objects[0].viewController[0].view[0];
  const images = view.subviews[0].imageView;
  assert.deepEqual(
    images.map((v) => v.$.image),
    ['SplashScreenLogo', plugin.IOS_IMAGE],
    'the logo must stay and the line must appear once',
  );
  const line = images[1];
  assert.deepEqual(
    line.constraints[0].constraint.map((c) => `${c.$.firstAttribute}=${c.$.constant}`),
    ['width=200', 'height=80'],
  );
  const ours = view.constraints[0].constraint.filter((c) => String(c.$.id).startsWith('SUA-'));
  assert.deepEqual(
    ours.map((c) => [c.$.firstItem, c.$.firstAttribute, c.$.secondItem, c.$.secondAttribute, c.$.constant ?? null]),
    [
      [plugin.IOS_VIEW_ID, 'centerX', 'EXPO-ContainerView', 'centerX', null],
      ['EXPO-ContainerView', 'bottom', plugin.IOS_VIEW_ID, 'bottom', 60],
    ],
  );
  const logoConstraints = view.constraints[0].constraint.filter((c) => c.$.firstItem === 'EXPO-SplashScreen');
  assert.equal(logoConstraints.length, 2, "expo-splash-screen's logo constraints were lost");
  assert.deepEqual(
    xml.document.resources[0].image.map((i) => i.$),
    [
      { name: 'SplashScreenLogo', width: 148, height: 148 },
      { name: plugin.IOS_IMAGE, width: 200, height: 80 },
    ],
  );
});

test('the iOS storyboard change refuses anything that is not the splash storyboard', () => {
  assert.throws(() => plugin.applyBrandingToStoryboard(undefined), /storyboard was not found/);
  assert.throws(() => plugin.applyBrandingToStoryboard({ document: {} }), /storyboard was not found/);
});

test('the iOS image set names exactly the files that are committed', () => {
  const files = plugin.iosContentsJson().images.map((i) => [i.filename, i.scale]);
  assert.deepEqual(files, [
    ['ios.png', '1x'],
    ['ios@2x.png', '2x'],
    ['ios@3x.png', '3x'],
  ]);
  for (const [file] of files) assert.ok(existsSync(join(plugin.ASSET_DIR, file)), file);
});
