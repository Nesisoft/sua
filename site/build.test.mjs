/**
 * What this site must not do is drift from the documents it publishes.
 *
 * The legal pages are the store-required Privacy URL and the text users' consent
 * records point at, so a site rendering a different version — or a stale copy of
 * the text kept in this package — is an Act 843 problem rather than a broken
 * link. These tests build for real and read the output.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { APP_STORE_IDENTITY, MOBILE_APPS, POLICY_FILES, PUBLISHED_POLICIES, parsePolicyFile } =
  require('@sua/shared');
const { ILLUSTRATIONS } = await import(new URL('./illustrations.mjs', import.meta.url).href);

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const DIST = join(HERE, 'dist');

execFileSync(process.execPath, [join(HERE, 'build.mjs')], { stdio: 'pipe' });

const read = (p) => readFileSync(join(DIST, p), 'utf8');
const SLUG = { terms: 'terms', privacy: 'privacy', child_safety: 'child-safety' };

test('publishes every legal document at the version its source declares', () => {
  for (const type of PUBLISHED_POLICIES) {
    const src = parsePolicyFile(readFileSync(join(REPO, 'docs/legal', POLICY_FILES[type]), 'utf8'), type);
    const html = read(`legal/${SLUG[type]}.html`);
    assert.ok(src.declaredVersion, `${type} declares no version in its front matter`);
    assert.match(html, new RegExp(`Version ${src.declaredVersion}`), `${type} page does not name its version`);
    // The front-matter title is what the browser tab and the legal index show;
    // the document's own `# Sua …` heading is the page's single H1.
    // Titles are HTML-escaped in the shell ("Child Safety &amp; Code of Conduct"),
    // so compare against the escaped form rather than the raw front matter.
    const title = src.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    assert.ok(html.includes(`<title>${title} — Sua</title>`), `${type} page title is wrong`);
    assert.equal((html.match(/<h1>/g) ?? []).length, 1, `${type} page has more than one H1`);
  }
});

test('keeps no copy of the legal text — docs/legal is the only source', () => {
  // A second copy is how the site ends up publishing a different privacy policy
  // than the one the API serves and consent records are stamped with.
  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      if (name === 'dist' || name === 'node_modules') return [];
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
  // A blanket "no markdown under site/" was the original guard. Developer
  // documentation lives here too (assets/fonts/README.md explains why the
  // brand faces are self-hosted), so the rule is narrowed to what it actually
  // means rather than deleted: a README is allowed, a *document* is not. The
  // discriminator is front matter, because that is exactly what makes a file
  // loadable by parsePolicyFile — so a policy copy cannot slip through by
  // being renamed README.md.
  const markdown = walk(HERE).filter((f) => f.endsWith('.md'));
  for (const file of markdown) {
    const base = file.slice(file.lastIndexOf('/') + 1);
    assert.equal(base, 'README.md', `site/ must not contain documents of its own (${file})`);
    const head = readFileSync(file, 'utf8').slice(0, 400);
    assert.ok(
      !/^---[\s\S]*?\bversion:/m.test(head),
      `${file} carries policy front matter — the published text lives in docs/legal only`,
    );
  }

  // And the build must read the shared filenames, not its own.
  const build = readFileSync(join(HERE, 'build.mjs'), 'utf8');
  assert.ok(build.includes('POLICY_FILES'), 'build.mjs must read the shared policy file map');
  for (const file of Object.values(POLICY_FILES)) {
    assert.ok(!build.includes(file), `build.mjs hardcodes ${file} instead of using POLICY_FILES`);
  }
});

test('renders the markdown rather than dumping it', () => {
  const html = read('legal/privacy.html');
  assert.ok(html.includes('<h2>'), 'headings were not rendered');
  assert.ok(!html.includes('\n## '), 'raw markdown headings leaked into the page');
});

test('legal pages need no JavaScript', () => {
  // A store reviewer, a crawler and a cheap phone all have to be able to read
  // the privacy policy. These pages carry no script at all.
  for (const type of PUBLISHED_POLICIES) {
    assert.ok(!read(`legal/${SLUG[type]}.html`).includes('<script'), `${type} page pulls in a script`);
  }
});

test('offers no store link until the listing exists', () => {
  // A Play URL is derivable from the package name from day one, so a button
  // rendered before launch sends people to a 404.
  const html = read('index.html');
  for (const app of MOBILE_APPS) {
    const id = APP_STORE_IDENTITY[app];
    const live = id.playListed || id.iosAppId;
    assert.equal(
      html.includes(`play.google.com/store/apps/details?id=${id.androidPackage}`),
      Boolean(id.playListed),
      `Play link for ${app} does not match playListed`,
    );
    if (!live) assert.ok(html.includes('coming soon'), 'unpublished apps must say so');
  }
});

test('the help page never claims Sua publishes no contact when it simply failed to load', () => {
  // The contacts come from the API at view time so that emptying SUPPORT_* there
  // removes a wrong number immediately. That means the page must distinguish
  // "nothing is published" from "we could not ask" — the same bug class that
  // once made the in-app help screen lie.
  const script = read('assets/help.js');
  assert.ok(script.includes('could not load'), 'no failure state');
  assert.ok(script.includes('/help'), 'failure state does not offer a way through');
  assert.ok(!read('help.html').includes('not published a direct line'), 'baked a claim into the page');
  assert.ok(read('help.html').includes('<noscript>'), 'no fallback without JavaScript');
});

test('does not bake the support numbers into the build', () => {
  // Baking them would freeze a number an operator had already pulled.
  const html = read('help.html') + read('assets/help.js');
  assert.ok(!html.includes('tel:+233'), 'a phone number was compiled into the site');
});

test('links every page it promises', () => {
  const pages = ['index.html', 'help.html', 'legal/index.html', '404.html'];
  for (const p of pages) assert.ok(read(p).includes('<!doctype html>'), `${p} is not a page`);
  const landing = read('index.html');
  for (const type of PUBLISHED_POLICIES) {
    assert.ok(landing.includes(`legal/${SLUG[type]}.html`), `landing does not link ${type}`);
  }
});

/* ------------------------------------------------------------------ *
 * The redesign's own invariants                                       *
 * ------------------------------------------------------------------ */

const pageFiles = ['index.html', 'help.html', '404.html', 'legal/index.html'].concat(
  PUBLISHED_POLICIES.map((t) => `legal/${SLUG[t]}.html`),
);

/** Every href and src in a built page, with the page it came from. */
function refsIn(file) {
  const html = read(file);
  const out = [];
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) out.push(m[1]);
  // inlined CSS, so url(...) resolves against the document too
  for (const m of html.matchAll(/url\(([^)]+)\)/g)) out.push(m[1].replace(/^['"]|['"]$/g, ''));
  return out;
}

/**
 * Resolves a ref exactly as a browser would — with the WHATWG URL algorithm,
 * not hand-rolled path joining — against the URL the page is served at.
 * Returns the built file it lands on and the fragment, or null if it leaves
 * the site.
 */
function resolve(ref, servedAt) {
  if (/^(mailto:|tel:|data:)/.test(ref)) return null;
  const url = new URL(ref, `https://site.test/${servedAt}`);
  if (url.origin !== 'https://site.test') return null;
  let path = decodeURIComponent(url.pathname).replace(/^\//, '');
  if (path === '' || path.endsWith('/')) path += 'index.html';
  return { file: path, id: url.hash.slice(1) };
}

const idsCache = new Map();
function idsOf(file) {
  if (!idsCache.has(file)) {
    idsCache.set(file, new Set([...read(file).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])));
  }
  return idsCache.get(file);
}

/** Every broken ref on `file` when it is served at `servedAt`. */
function brokenRefs(file, servedAt = file) {
  const broken = [];
  for (const ref of refsIn(file)) {
    // A fragment on its own always means THIS document, whatever URL it is
    // being served at — so check it against the page, not against the path.
    if (ref.startsWith('#')) {
      if (ref.length > 1 && !idsOf(file).has(ref.slice(1))) broken.push(`${ref} (no such id here)`);
      continue;
    }
    const hit = resolve(ref, servedAt);
    if (!hit) continue;
    if (!existsSync(join(DIST, hit.file))) broken.push(`${ref} (no ${hit.file})`);
    else if (hit.id && hit.file.endsWith('.html') && !idsOf(hit.file).has(hit.id)) {
      broken.push(`${ref} (${hit.file} has no #${hit.id})`);
    }
  }
  return broken;
}

test('every link and asset on every page lands somewhere real', () => {
  // A missing illustration or font is invisible until someone loads the page:
  // the browser just draws nothing. And an anchor to a section that only
  // exists on the landing page — "How it works", clicked on the help page —
  // is a link that silently does nothing. Both are checked here, including
  // anchors that cross pages.
  const all = [];
  for (const file of pageFiles) for (const b of brokenRefs(file)) all.push(`${file}: ${b}`);
  assert.deepEqual(all, [], 'pages reference things that were not built');
});

test('the 404 page still works when served at a nested URL', () => {
  // A host serves 404.html for ANY unknown path. At /a/b/c every relative
  // link would resolve under a directory that does not exist, so the page a
  // lost visitor sees would arrive with no fonts, no logo and a dead nav.
  for (const at of ['nope', 'a/b/c', 'legal/missing.html']) {
    assert.deepEqual(brokenRefs('404.html', at), [], `404 served at /${at} has broken links`);
  }
});

test('no link points at the page it is on by accident', () => {
  // href="" is a link to the current document. The old shell emitted it for
  // the logo and "Home" on every root-level page, so clicking the logo on the
  // help page reloaded the help page instead of going home.
  for (const file of pageFiles) {
    assert.ok(!read(file).includes('href=""'), `${file} has an empty href`);
  }
});

test('talks to nobody but Sua', () => {
  // The brand faces are served from our own origin on purpose: a font loaded
  // from a CDN hands every visitor's IP to a third party that Sua's own privacy
  // policy does not name as a processor — including on the page that IS the
  // privacy policy. The only outbound origin allowed is Sua's API, which the
  // help page calls so that pulling a wrong support number takes effect at once.
  const allowed = [/^https:\/\/sua-api[\w.-]*\.onrender\.com/, /^https:\/\/wa\.me\//];
  const found = new Set();
  for (const file of pageFiles.concat(['assets/help.js'])) {
    for (const m of read(file).matchAll(/https?:\/\/[^"'\s)]+/g)) {
      const url = m[0];
      if (url.startsWith('http://www.w3.org/')) continue; // SVG/XHTML namespaces
      if (!allowed.some((re) => re.test(url))) found.add(`${file}: ${url}`);
    }
  }
  assert.deepEqual([...found], [], 'the site loads something from a third party');
});

test('ships the brand faces, as variable fonts, with their licence', () => {
  for (const f of ['bricolage-grotesque-latin.woff2', 'hanken-grotesk-latin.woff2']) {
    const buf = readFileSync(join(DIST, 'assets/fonts', f));
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${f} is not WOFF2`);
    assert.ok(buf.length > 10_000, `${f} looks truncated`);
  }
  // The OFL requires the licence to travel with the font.
  for (const f of ['bricolage-grotesque-OFL.txt', 'hanken-grotesk-OFL.txt']) {
    assert.match(readFileSync(join(DIST, 'assets/fonts', f), 'utf8'), /SIL Open Font License/);
  }
  // Both files are variable, so one covers every weight — but only if the
  // @font-face declares a RANGE. With a single value the browser ignores the
  // other weights and synthesises a fake bold instead.
  const css = read('index.html');
  assert.match(css, /font-weight:200 800/, 'Bricolage is not declared as a weight range');
  assert.match(css, /font-weight:100 900/, 'Hanken is not declared as a weight range');
});

test('the landing page is interactive without a line of JavaScript', () => {
  // The role switch, the FAQ and the sticky bars are CSS and native HTML. That
  // is not an aesthetic preference: a store reviewer, a crawler and a cheap
  // phone all have to get the whole page.
  const html = read('index.html');
  assert.equal((html.match(/<script/g) ?? []).length, 0, 'the landing page pulled in a script');
  assert.match(html, /<input type="radio" name="role" id="role-family" checked>/, 'no role switch');
  assert.match(html, /<label for="role-tutor">/, 'the role switch has no second option');
  assert.ok(html.includes('<details><summary>'), 'the FAQ is not native disclosure');
  // and both halves of the switch are in the DOM, so neither is hidden from a
  // crawler or a reader with CSS off
  assert.ok(html.includes('hero-family.svg') && html.includes('hero-tutor.svg'), 'a hero is missing');
});

test('draws every illustration it references, and references every one it draws', () => {
  const referenced = new Set();
  for (const file of pageFiles) {
    for (const ref of refsIn(file)) {
      const m = /(?:^|\/)([\w-]+\.svg)$/.exec(ref.split('#')[0]);
      if (m) referenced.add(m[1]);
    }
  }
  const drawn = new Set(Object.keys(ILLUSTRATIONS));
  for (const name of referenced) assert.ok(drawn.has(name), `${name} is referenced but not drawn`);
  // An illustration nobody shows is dead weight in the repo and in dist.
  for (const name of drawn) assert.ok(referenced.has(name), `${name} is drawn but shown nowhere`);
});

test('every illustration carries its own background', () => {
  // They are loaded with <img>, so they cannot see the page's custom properties
  // and cannot react to prefers-color-scheme. One that assumed a cream page
  // would sit as a bright rectangle in dark mode.
  for (const [name, draw] of Object.entries(ILLUSTRATIONS)) {
    const svg = draw();
    assert.ok(!svg.includes('<script'), `${name} contains a script`);
    assert.ok(!svg.includes('<text'), `${name} contains text — it would fall back to a system font`);
    const firstShape = svg.slice(svg.indexOf('>') + 1);
    assert.match(
      firstShape.slice(0, 220),
      /^<rect[^>]*fill="#/,
      `${name} does not open with a background plate`,
    );
  }
});
