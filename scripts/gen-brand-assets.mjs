// Regenerate every derived brand asset from the source artwork in brand/.
//
//   npm i -D sharp   # one-off (not a repo dependency)
//   node scripts/gen-brand-assets.mjs
//
// Writes into mobile/apps/<app>/assets/ (icons, splash, favicon, notification),
// mobile/packages/mobile-core/assets/ (the in-app <Logo> mark) and admin/src/assets/
// + admin/public/ (console mark, wordmark, favicon). The committed PNGs are the
// source of truth for builds; this script just regenerates them.
//
// Why the artwork can't be dropped in as-is:
//   * iOS app icons must have NO alpha channel, and both platforms apply their own
//     corner mask — so icon.png is flattened onto opaque green, full-bleed (a
//     pre-rounded transparent icon would get double-rounded / rejected).
//   * Android adaptive icons are masked (circle/squircle) and crop ~25% per side,
//     so the foreground is scaled into the ~66% safe zone.
//   * Android notification icons are drawn as a WHITE SILHOUETTE from the alpha
//     channel only — a colour logo becomes a white blob, so we key the plate out
//     and emit a white-on-transparent mark.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MOBILE = resolve(ROOT, 'mobile');
const BRAND = resolve(ROOT, 'brand');

/** The deep green of the artwork plate (a touch deeper than the theme's #0F6B4F). */
const PLATE = { r: 8, g: 101, b: 75 };
const PLATE_HEX = '#08654b';
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

const APPS = [
  { name: 'teacher', src: 'sua-teacher.png' }, // book mark
  { name: 'parent', src: 'sua-parent.png' }, // "Sua" wordmark
];

/**
 * The artwork is exported with a hairline near-black rim just outside the plate.
 * Over-scale slightly and centre-crop so that rim falls off-canvas — otherwise it
 * shows as a dark outline on every derived asset.
 */
const OVERSCAN = 1.03;
async function trimRim(src, size) {
  const big = Math.round(size * OVERSCAN);
  const off = Math.round((big - size) / 2);
  return sharp(src)
    .resize(big, big, { fit: 'contain', background: TRANSPARENT })
    .extract({ left: off, top: off, width: size, height: size })
    .png()
    .toBuffer();
}

/** Composite `src` (centred, scaled by `scale`) onto a `size` canvas. */
async function onCanvas(src, size, scale, background) {
  const inner = Math.round(size * scale);
  const art = await trimRim(src, inner);
  const off = Math.round((size - inner) / 2);
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: art, top: off, left: off }])
    .png()
    .toBuffer();
}

/**
 * Key the green plate out, leaving the mark on transparency. `white` forces kept
 * pixels to white (for the Android notification silhouette). Uses a soft alpha
 * ramp so anti-aliased edges don't leave a green fringe.
 */
async function keyPlate(src, size, { white = false } = {}) {
  // Flatten onto the plate FIRST: the artwork's rounded corners are anti-aliased
  // into transparency, and those semi-transparent pixels would otherwise survive
  // the key as stray specks along the edge.
  const { data, info } = await sharp(src)
    .resize(size, size, { fit: 'contain', background: PLATE_HEX })
    .flatten({ background: PLATE_HEX })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(data.length);
  const NEAR = 60; // fully transparent within this distance of the plate colour
  const FAR = 110; // fully opaque beyond it
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    const dist = Math.hypot(r - PLATE.r, g - PLATE.g, b - PLATE.b);
    let ramp = Math.min(1, Math.max(0, (dist - NEAR) / (FAR - NEAR)));
    // The artwork carries a near-black edge outside the plate; the brand palette
    // has nothing that dark (gold ≈181, coral ≈142, white 255 luminance), so drop
    // very dark pixels rather than letting them survive as specks.
    if (0.299 * r + 0.587 * g + 0.114 * b < 45) ramp = 0;
    out[i] = white ? 255 : r;
    out[i + 1] = white ? 255 : g;
    out[i + 2] = white ? 255 : b;
    out[i + 3] = Math.round((a / 255) * ramp * 255);
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}

const write = async (buf, path) => {
  await sharp(buf).toFile(path);
  console.log('  ' + path.split(/[\\/]/).slice(-3).join('/'));
};

for (const { name, src } of APPS) {
  const source = resolve(BRAND, src);
  const dir = resolve(MOBILE, 'apps', name, 'assets');
  mkdirSync(dir, { recursive: true });
  console.log(`${name}:`);

  // App icon — full-bleed and OPAQUE (iOS forbids alpha; the OS rounds it).
  const iconCanvas = await onCanvas(source, 1024, 1, { ...PLATE, alpha: 1 });
  await write(await sharp(iconCanvas).flatten({ background: PLATE_HEX }).toBuffer(), resolve(dir, 'icon.png'));

  // Android adaptive foreground — inside the ~66% safe zone, on transparency.
  await write(await onCanvas(source, 1024, 0.66, TRANSPARENT), resolve(dir, 'adaptive-icon.png'));

  // Splash — the plate is keyed out so the native splash (imageWidth-scaled on the
  // green background) and the JS branded splash show the identical artwork.
  await write(await keyPlate(source, 512), resolve(dir, 'splash-icon.png'));

  // Web favicon.
  await write(
    await sharp(await trimRim(source, 64)).flatten({ background: PLATE_HEX }).toBuffer(),
    resolve(dir, 'favicon.png'),
  );

  // Android notification icon — white silhouette of the shared book mark.
  await write(await keyPlate(resolve(BRAND, 'sua-teacher.png'), 96, { white: true }), resolve(dir, 'notification-icon.png'));
}

// Shared in-app mark: the book with the plate keyed out, so it reads on light AND
// dark surfaces (the <Logo> component renders this).
const coreAssets = resolve(MOBILE, 'packages', 'mobile-core', 'assets');
mkdirSync(coreAssets, { recursive: true });
console.log('mobile-core:');
await write(await keyPlate(resolve(BRAND, 'sua-teacher.png'), 512), resolve(coreAssets, 'logo-mark.png'));
// Nesisoft attribution mark for the branded splash ("from Nesisoft"). Already
// exported on transparency, so it only needs resizing.
await write(
  await sharp(resolve(BRAND, 'nesisoft.png')).resize(256, 256, { fit: 'contain', background: TRANSPARENT }).png().toBuffer(),
  resolve(coreAssets, 'nesisoft-mark.png'),
);

// --- admin console -----------------------------------------------------------
// The mark (transparent) reads on both the light and dark admin themes; the
// platform wordmark is trimmed of its transparent padding for the login hero.
const adminAssets = resolve(ROOT, 'admin', 'src', 'assets');
const adminPublic = resolve(ROOT, 'admin', 'public');
mkdirSync(adminAssets, { recursive: true });
mkdirSync(adminPublic, { recursive: true });
console.log('admin:');
await write(await keyPlate(resolve(BRAND, 'sua-teacher.png'), 256), resolve(adminAssets, 'sua-mark.png'));
await write(
  await sharp(resolve(BRAND, 'sua-platform.png')).trim().resize({ height: 160, withoutEnlargement: true }).png().toBuffer(),
  resolve(adminAssets, 'sua-wordmark.png'),
);
await write(await sharp(await trimRim(resolve(BRAND, 'sua-teacher.png'), 64)).flatten({ background: PLATE_HEX }).toBuffer(), resolve(adminPublic, 'favicon.png'));
