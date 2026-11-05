/**
 * Renders assets/og-card.png — the link-preview image — from og-card.mjs.
 *
 *   pnpm --filter @sua/site og-card
 *
 * A one-off tool, in the same arrangement as scripts/gen-brand-assets.mjs:
 * Playwright is NOT a dependency of this repo, because nothing in a build or a
 * deploy needs a browser — the committed PNG is what ships. Run this wherever
 * Playwright is installed (it is looked up locally, then globally:
 * `npm i -g playwright && npx playwright install chromium`).
 *
 * It refuses to write a card set in a fallback face: a preview image with the
 * wrong font is exactly the kind of thing nobody notices until it is everywhere.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import {
  OG_CARD,
  SOURCE_KEYWORD,
  ogCardHtml,
  ogCardSourceHash,
  pngChunks,
  pngDimensions,
  pngText,
} from './og-card.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'assets', OG_CARD.file);

/** The same PNG with a tEXt chunk added straight after IHDR. */
function withPngText(buf, keyword, value) {
  const [ihdr] = pngChunks(buf);
  const data = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(value, 'latin1')]);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write('tEXt', 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([buf.subarray(0, ihdr.end), head, data, crc, buf.subarray(ihdr.end)]);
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
    'render-og-card: Playwright is not installed here.\n' +
      '  npm i -g playwright && npx playwright install chromium',
  );
  process.exit(1);
}

const { chromium } = loadPlaywright();
const html = ogCardHtml();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: OG_CARD.width, height: OG_CARD.height },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: 'load' });

  // Force every face to load, then insist they did. `document.fonts.check()`
  // is no use here: it answers true for a family that does not exist at all.
  const faces = await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((f) => f.load().catch(() => {})));
    await document.fonts.ready;
    return [...document.fonts].map((f) => `${f.family}:${f.status}`);
  });
  const bad = faces.filter((f) => !f.endsWith(':loaded'));
  if (faces.length < 2 || bad.length) {
    throw new Error(`brand fonts did not load (${faces.join(', ') || 'none'}) — not rendering a fallback face`);
  }

  const shot = await page.screenshot({
    type: 'png',
    clip: { x: 0, y: 0, width: OG_CARD.width, height: OG_CARD.height },
  });
  const png = withPngText(shot, SOURCE_KEYWORD, ogCardSourceHash(html));

  const { width, height } = pngDimensions(png);
  if (width !== OG_CARD.width || height !== OG_CARD.height) {
    throw new Error(`rendered ${width}×${height}, expected ${OG_CARD.width}×${OG_CARD.height}`);
  }
  if (png.length > OG_CARD.maxBytes) {
    throw new Error(
      `card is ${(png.length / 1024).toFixed(0)} KB — over the ${OG_CARD.maxBytes / 1024} KB budget ` +
        'WhatsApp is reported to drop previews above',
    );
  }
  if (pngText(png, SOURCE_KEYWORD) !== ogCardSourceHash(html)) throw new Error('source hash did not round-trip');

  writeFileSync(OUT, png);
  console.log(`og-card: wrote ${OUT} (${width}×${height}, ${(png.length / 1024).toFixed(0)} KB)`);
} finally {
  await browser.close();
}
