// Regenerate the app icons / splash / favicon / notification assets for both apps
// from the brand mark (green #0F6B4F + white serif "s", app-specific accent).
//
//   npm i -D sharp   # one-off (not a repo dependency)
//   node mobile/scripts/gen-icons.mjs
//
// Writes PNGs straight into mobile/apps/<app>/assets/. Committed PNGs are the
// source of truth for EAS builds; this script just lets you regenerate them.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'apps');
const GREEN = '#0F6B4F';
const WHITE = '#FFFFFF';
const SERIF = "Georgia, 'Times New Roman', serif";

/** The brand "s" mark, centred, with an optional accent underline (app differentiator). */
function sMark(size, color = WHITE, accent = null) {
  const cx = size / 2;
  const fs = size * 0.62;
  const baseline = size * 0.55;
  const bar = accent
    ? `<rect x="${cx - size * 0.14}" y="${size * 0.66}" width="${size * 0.28}" height="${size * 0.05}" rx="${size * 0.025}" fill="${accent}"/>`
    : '';
  return `<text x="${cx}" y="${baseline}" font-family="${SERIF}" font-size="${fs}" fill="${color}" text-anchor="middle">s</text>${bar}`;
}

const svg = (size, inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${inner}</svg>`);
const iconSvg = (size, accent) => svg(size, `<rect width="${size}" height="${size}" fill="${GREEN}"/>${sMark(size, WHITE, accent)}`);
const adaptiveSvg = (size, accent) => {
  const inner = Math.round(size * 0.6);
  const off = Math.round((size - inner) / 2);
  return svg(size, `<g transform="translate(${off},${off})">${sMark(inner, WHITE, accent)}</g>`);
};
const markSvg = (size) => svg(size, sMark(size, WHITE));

const APPS = [
  { name: 'teacher', accent: '#E4B24C' }, // gold
  { name: 'parent', accent: '#E07A5F' }, // coral
];

for (const { name, accent } of APPS) {
  const dir = resolve(ROOT, name, 'assets');
  mkdirSync(dir, { recursive: true });
  await sharp(iconSvg(1024, accent)).png().toFile(resolve(dir, 'icon.png'));
  await sharp(adaptiveSvg(1024, accent)).png().toFile(resolve(dir, 'adaptive-icon.png'));
  await sharp(markSvg(1024)).png().toFile(resolve(dir, 'splash-icon.png'));
  await sharp(iconSvg(196, accent)).resize(48, 48).png().toFile(resolve(dir, 'favicon.png'));
  await sharp(markSvg(96)).png().toFile(resolve(dir, 'notification-icon.png'));
  console.log(`generated ${name} assets`);
}
