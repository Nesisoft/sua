/**
 * The link-preview card — the picture WhatsApp, Facebook, X, LinkedIn, iMessage,
 * Slack and Telegram show when someone shares a Sua link.
 *
 * WHY A COMMITTED PNG, RENDERED FROM CODE
 * Every illustration on the site is an SVG, and none of them can be this: the
 * platforms that draw link previews do not render SVG. So the card is composed
 * here — the brand faces, the mark and the hero illustration, all inlined, so
 * the composition is fully self-contained — and rendered ONCE, by
 * `render-og-card.mjs`, into `assets/og-card.png`. That PNG is what ships.
 *
 * The renderer needs a real browser (the text is set in the brand's variable
 * fonts, which an SVG rasteriser cannot load), and a browser is not something
 * the site's build should depend on. So the arrangement mirrors
 * `scripts/gen-brand-assets.mjs`: a one-off tool, a committed artefact.
 *
 * WHAT STOPS THE PNG GOING STALE
 * The renderer writes a hash of the exact HTML it rendered into the PNG itself
 * (a tEXt chunk — every image consumer ignores it). The site's tests recompute
 * that hash from this file and fail when they differ, so editing the headline,
 * the palette, a font or the hero drawing without re-rendering is caught in CI
 * rather than noticed months later in a WhatsApp chat.
 *
 * THE NUMBERS ARE NOT TASTE
 * - 1200 × 630 (1.91:1) is Facebook's recommended size and the shape every
 *   large-preview layout uses; Facebook crops anything far from 1.91:1.
 * - Meta's WhatsApp spec caps the image at 600 KB, but WhatsApp is widely
 *   reported to drop previews from about 300 KB, and WhatsApp is how Sua links
 *   travel in Ghana. The budget here is 300 KB.
 * - Nothing that matters sits within 56px of an edge: X crops large images to
 *   2:1, which trims about 15px from the top and bottom.
 * - At the size a phone actually draws a preview (~360px wide) everything here
 *   is a third of its pixel size, so there is no small print: a 24px caption
 *   would land at 8px.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ILLUSTRATIONS, PALETTE as C } from './illustrations.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

/**
 * The headline is the family side of the landing page's hero. It is not the
 * page title on purpose: every platform prints `og:title` beside the image, so
 * repeating it in the picture would spend the picture on words already there.
 * The one word in gold is the promise the whole product is built around.
 */
const HEADLINE = 'A tutor for your child, checked before you ever meet.';
const ACCENT = 'checked';

export const OG_CARD = {
  file: 'og-card.png',
  type: 'image/png',
  width: 1200,
  height: 630,
  /** What WhatsApp is reported to drop above; Meta's own ceiling is 600 KB. */
  maxBytes: 300 * 1024,
  // The words in the picture belong in its description too — they are text a
  // screen reader would otherwise never reach.
  alt: `Sua: “${HEADLINE}” A tutor and a child working through an exercise book at the family’s own table.`,
};

/** The PNG text-chunk keyword the source hash is stored under. */
export const SOURCE_KEYWORD = 'Sua-Card-Source';

/** The landing page's deep band, which is also what the image sits on. */
const DEEP = '#0A3328';

const dataUrl = (type, file) => `data:${type};base64,${readFileSync(file).toString('base64')}`;

/**
 * The card as one self-contained HTML document. Fonts, mark and drawing are
 * all inlined, so the same string renders the same picture anywhere — which is
 * what makes its hash a fair fingerprint of what the PNG should show.
 */
export function ogCardHtml() {
  const fonts = join(HERE, 'assets/fonts');
  const bricolage = dataUrl('font/woff2', join(fonts, 'bricolage-grotesque-latin.woff2'));
  const hanken = dataUrl('font/woff2', join(fonts, 'hanken-grotesk-latin.woff2'));
  // The same mark the site's nav uses, from the same source file.
  const mark = dataUrl('image/png', join(REPO, 'admin/src/assets/sua-mark.png'));
  const art = ILLUSTRATIONS['hero-family.svg']();

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
@font-face{font-family:Bricolage;src:url(${bricolage}) format('woff2');font-weight:200 800;font-display:block}
@font-face{font-family:Hanken;src:url(${hanken}) format('woff2');font-weight:100 900;font-display:block}
html,body{margin:0;padding:0}
.card{position:relative;width:${OG_CARD.width}px;height:${OG_CARD.height}px;overflow:hidden;
  background:${DEEP};color:#fff;font-family:Hanken,sans-serif}
.brand{position:absolute;left:64px;top:56px;display:flex;align-items:center;gap:14px;
  font-family:Bricolage,sans-serif;font-weight:800;font-size:44px;letter-spacing:-.01em}
.brand img{width:56px;height:56px}
h1{position:absolute;left:64px;top:180px;width:500px;margin:0;font-family:Bricolage,sans-serif;
  font-weight:800;font-size:58px;line-height:1.04;letter-spacing:-.015em;color:#fff}
h1 em{font-style:normal;color:${C.gold}}
.pill{position:absolute;left:64px;bottom:56px;display:flex;align-items:center;gap:12px;
  padding:12px 22px 12px 18px;border-radius:999px;background:rgba(255,255,255,.1);
  font-weight:600;font-size:26px;color:#E7F1EC}
.pill i{width:14px;height:14px;border-radius:50%;background:${C.gold}}
.art{position:absolute;right:56px;top:56px;width:532px;height:518px;border-radius:28px;
  overflow:hidden;background:${C.wall}}
/* The drawing is wider than the panel, so the plant is the part that goes:
   scaled to 80% and slid left, the check mark, the tutor, the child and the
   window all keep a margin. It sits on the panel's floor; the strip above it
   is the wall colour the drawing's own top already is, so the join is seamless. */
.art svg{position:absolute;left:-118px;bottom:0;display:block;width:704px;height:496px}
</style></head><body><div class="card">
<div class="brand"><img src="${mark}" alt=""> Sua</div>
<h1>${HEADLINE.replace(ACCENT, `<em>${ACCENT}</em>`)}</h1>
<div class="pill"><i></i>Available in Ghana</div>
<div class="art">${art}</div>
</div></body></html>`;
}

/** The fingerprint of a composition: what the PNG's text chunk must match. */
export function ogCardSourceHash(html = ogCardHtml()) {
  return createHash('sha256').update(html).digest('hex');
}

/**
 * The short hash a page puts on the image URL. Facebook caches link-preview
 * images by URL, and its own docs say a replaced image needs a new URL — so
 * the URL changes exactly when the bytes do, and the old URL keeps resolving
 * (to the new picture) for posts that already reference it.
 */
export function ogImageVersion(png) {
  return createHash('sha256').update(png).digest('hex').slice(0, 12);
}

/* ------------------------------------------------------------------ *
 * Just enough PNG to read the size and the text chunk. (Writing one    *
 * lives in the renderer: it needs zlib.crc32, which only exists from   *
 * Node 20.15 / 22.2, and the site build imports this module.)          *
 * ------------------------------------------------------------------ */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Every chunk in a PNG, in order. Throws on anything that is not one. */
export function pngChunks(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  const chunks = [];
  let at = 8;
  while (at + 12 <= buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.subarray(at + 4, at + 8).toString('latin1');
    const end = at + 12 + length;
    if (end > buf.length) throw new Error(`truncated ${type} chunk`);
    chunks.push({ type, data: buf.subarray(at + 8, at + 8 + length), start: at, end });
    at = end;
    if (type === 'IEND') break;
  }
  if (chunks[0]?.type !== 'IHDR') throw new Error('PNG does not start with IHDR');
  if (chunks.at(-1)?.type !== 'IEND') throw new Error('PNG has no IEND');
  return chunks;
}

export function pngDimensions(buf) {
  const ihdr = pngChunks(buf)[0].data;
  return { width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4) };
}

/** The value of a tEXt chunk, or null. */
export function pngText(buf, keyword) {
  for (const { type, data } of pngChunks(buf)) {
    if (type !== 'tEXt') continue;
    const nul = data.indexOf(0);
    if (nul > 0 && data.subarray(0, nul).toString('latin1') === keyword) {
      return data.subarray(nul + 1).toString('latin1');
    }
  }
  return null;
}
