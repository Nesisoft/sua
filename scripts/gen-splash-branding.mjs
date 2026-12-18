/**
 * Draws the "from Nesisoft" line that both apps show at the bottom of the native
 * splash screen, and writes it into mobile/plugins/splash-branding/:
 *
 *   node scripts/gen-splash-branding.mjs
 *
 * mobile/plugins/with-splash-branding.js copies these files into the native projects at
 * prebuild. They are images rather than text because a native splash is drawn before any
 * of the app's code runs, so it cannot lay out text in the brand fonts.
 *
 * The design is the one the first, JavaScript-drawn version had (#86–#87): "from" in soft
 * white Hanken above the Nesisoft mark and "Nesisoft" in white Bricolage. It sits at the
 * bottom of the 200x80 box Android 12+ gives a branding image (see the plugin).
 *
 * A one-off tool, in the same arrangement as site/render-og-card.mjs: Playwright is NOT a
 * dependency of this repo, because no build needs a browser. The committed PNGs are what
 * ships. It refuses to render in a fallback face. manifest.json records a hash of what
 * was drawn, and mobile/plugins/with-splash-branding.test.mjs fails when the design here
 * changes without the images being drawn again.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const require = createRequire(import.meta.url);
const plugin = require('../mobile/plugins/with-splash-branding.js');

export const { BRANDING } = plugin;
export const MANIFEST = join(plugin.ASSET_DIR, 'manifest.json');

/** Every file this script writes, with its scale factor. */
export function outputs() {
  return [
    ...Object.entries(plugin.ANDROID_DENSITIES).map(([density, scale]) => ({
      file: plugin.androidAsset(density),
      scale,
    })),
    ...plugin.IOS_SCALES.map((scale) => ({ file: plugin.iosAsset(scale), scale })),
  ];
}

const dataUrl = (path, type) => `data:${type};base64,${readFileSync(path).toString('base64')}`;

/** The line, as a 200x80 page with a transparent background. */
export function splashBrandingHtml() {
  const bricolage = dataUrl(join(ROOT, 'site/assets/fonts/bricolage-grotesque-latin.woff2'), 'font/woff2');
  const hanken = dataUrl(join(ROOT, 'site/assets/fonts/hanken-grotesk-latin.woff2'), 'font/woff2');
  const mark = dataUrl(join(ROOT, 'brand/nesisoft.png'), 'image/png');
  const { width, height } = BRANDING;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Bricolage;src:url(${bricolage}) format('woff2');font-weight:200 800;font-display:block}
@font-face{font-family:Hanken;src:url(${hanken}) format('woff2');font-weight:100 900;font-display:block}
html,body{margin:0;padding:0;background:transparent}
.box{box-sizing:border-box;width:${width}px;height:${height}px;padding-bottom:4px;
  display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px}
.from{font:400 13px/16px Hanken,sans-serif;color:rgba(255,255,255,.55)}
.row{display:flex;align-items:center;gap:8px}
.row img{display:block;width:22px;height:22px}
.name{font:600 19px/24px Bricolage,sans-serif;color:#fff}
</style></head><body><div class="box">
<div class="from">from</div>
<div class="row"><img src="${mark}" alt=""><span class="name">Nesisoft</span></div>
</div></body></html>`;
}

export function sourceHash(html = splashBrandingHtml()) {
  return createHash('sha256').update(html).digest('hex');
}

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(buf) {
  if (buf.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function loadPlaywright() {
  const from = [fileURLToPath(import.meta.url)];
  try {
    // `npm` is `npm.cmd` on Windows, which Node only spawns through a shell.
    const root = execFileSync('npm', ['root', '-g'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    }).trim();
    if (root) from.push(`${root}/`);
  } catch {
    // no npm on PATH — the local lookup is all there is
  }
  for (const base of from) {
    try {
      return createRequire(base)('playwright');
    } catch {
      // try the next place
    }
  }
  console.error(
    'gen-splash-branding: Playwright is not installed here.\n' +
      '  npm i -g playwright && npx playwright install chromium',
  );
  process.exit(1);
}

async function main() {
  const { chromium } = loadPlaywright();
  const html = splashBrandingHtml();
  const { width, height } = BRANDING;
  const files = {};
  const browser = await chromium.launch();
  try {
    for (const { file, scale } of outputs()) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
      await page.setContent(html, { waitUntil: 'load' });
      // Force every face to load, then insist they did: document.fonts.check() answers
      // true even for a family that does not exist.
      const faces = await page.evaluate(async () => {
        await Promise.all([...document.fonts].map((f) => f.load().catch(() => {})));
        await document.fonts.ready;
        return [...document.fonts].map((f) => `${f.family}:${f.status}`);
      });
      const bad = faces.filter((f) => !f.endsWith(':loaded'));
      if (faces.length < 2 || bad.length) {
        throw new Error(`brand fonts did not load (${faces.join(', ') || 'none'}), not rendering a fallback face`);
      }
      const png = await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width, height } });
      const size = pngSize(png);
      const want = { width: Math.round(width * scale), height: Math.round(height * scale) };
      if (size.width !== want.width || size.height !== want.height) {
        throw new Error(`${file}: rendered ${size.width}x${size.height}, expected ${want.width}x${want.height}`);
      }
      writeFileSync(join(plugin.ASSET_DIR, file), png);
      files[file] = [size.width, size.height];
      console.log(`  ${file} ${size.width}x${size.height}`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  writeFileSync(MANIFEST, `${JSON.stringify({ source: sourceHash(html), files }, null, 2)}\n`);
  console.log(`gen-splash-branding: wrote ${Object.keys(files).length} images and manifest.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
