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
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { APP_STORE_IDENTITY, MOBILE_APPS, POLICY_FILES, PUBLISHED_POLICIES, parsePolicyFile } =
  require('@sua/shared');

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
  const markdown = walk(HERE).filter((f) => f.endsWith('.md'));
  assert.deepEqual(markdown, [], 'site/ must not contain markdown documents of its own');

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
