/**
 * Builds Sua's public website into `site/dist/` — plain static files, no
 * framework, no bundler, no runtime dependency.
 *
 * It exists because the API was Sua's only public face. Both app stores require
 * a Privacy URL and a Support URL on a listing, and those were pointing at
 * `sua-api.onrender.com` — an API host, doing a website's job. Worse, the
 * privacy policy itself says users can reach Sua "at the contact details
 * published on our website", and there wasn't one.
 *
 * THE LEGAL PAGES ARE BUILT FROM `docs/legal/*.md` — the same files the API
 * serves, parsed and rendered by the same code in `@sua/shared`. There is
 * deliberately no copy of the legal text in this package: a site publishing a
 * different version of the privacy policy than the one users' consent records
 * are stamped with is an Act 843 problem, not a formatting one.
 */
import { createRequire } from 'node:module';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
// @sua/shared compiles to CommonJS, so it is required rather than imported.
// Run `pnpm --filter @sua/shared build` first (the workspace dependency makes
// `pnpm -r build` do that in order).
const {
  APP_STORE_IDENTITY,
  MOBILE_APPS,
  POLICY_FILES,
  PUBLISHED_POLICIES,
  appStoreUrl,
  parsePolicyFile,
  playStoreUrl,
  renderMarkdown,
} = require('@sua/shared');

const { esc, page } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'template.mjs')).href);

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const OUT = join(HERE, 'dist');

/**
 * Where this site's help page reads Sua's contact details from.
 *
 * NOT baked in at build time on purpose: the numbers live in the API's
 * `SUPPORT_*` / `EMERGENCY_*` env, where setting one empty removes that contact
 * on the next request. That valve is what matters when a wrong number is found
 * mid-pilot, and a static bake would take it away — the site would keep
 * publishing a number the operator had already pulled.
 */
const API_URL = (process.env.SITE_API_URL ?? 'https://sua-api-poeu.onrender.com').replace(/\/+$/, '');

/** Filenames are per-type so URLs read like URLs, not like enum values. */
const SLUG = { terms: 'terms', privacy: 'privacy', child_safety: 'child-safety' };

const STORE_NOTE =
  'The apps are not in the stores yet. This page will link straight to them the day they are.';

function storeButtons(app) {
  const play = playStoreUrl(app);
  const ios = appStoreUrl(app);
  const btn = (href, live, soon) =>
    href
      ? `<a class="btn" href="${esc(href)}">${esc(live)}</a>`
      : `<span class="btn" aria-disabled="true">${esc(soon)}</span>`;
  return `<div class="btns">${btn(play, 'Get it on Google Play', 'Google Play \u2014 coming soon')}${btn(ios, 'Download on the App Store', 'App Store \u2014 coming soon')}</div>`;
}

function landing() {
  const apps = MOBILE_APPS.map((app) => {
    const id = APP_STORE_IDENTITY[app];
    const blurb =
      app === 'parent'
        ? 'Find a verified tutor for your child’s class level, agree a weekly timetable, and pay month by month into escrow — released only after a lesson is actually delivered.'
        : 'Get verified once, set the levels you teach and when you are free, and be paid automatically for every lesson you deliver.';
    return `<section class="card">
      <p class="eyebrow">${esc(id.name)}</p>
      <h2 style="margin-top:0">${esc(id.audience[0].toUpperCase() + id.audience.slice(1))}</h2>
      <p>${blurb}</p>
      ${storeButtons(app)}
    </section>`;
  }).join('');

  const anyLive = MOBILE_APPS.some((a) => playStoreUrl(a) || appStoreUrl(a));

  return page({
    title: 'Sua — verified home tutoring in Ghana',
    description:
      'Sua connects Ghanaian families with verified home tutors. Vetted tutors, a timetable you agree up front, and money held in escrow until a lesson is delivered.',
    active: 'Home',
    body: `
<p class="eyebrow">Sua &middot; by Nesisoft</p>
<h1>Verified home tutoring, built for Ghana.</h1>
<p class="lede">
  Every tutor on Sua is identity-checked and referenced before a family ever meets them. You agree the
  subjects, the timetable and the rate up front, and your money is held in escrow &mdash; released to the
  tutor only after a lesson has actually been delivered.
</p>

<div class="grid">${apps}</div>

${anyLive ? '' : `<p class="note">${esc(STORE_NOTE)}</p>`}

<h2>How it works</h2>
<ul>
  <li><strong>Verified tutors.</strong> Ghana Card identity, academic certificates, at least two referees and a signed child-safety declaration &mdash; reviewed by a person, not a form.</li>
  <li><strong>One session, one fee.</strong> A session is booked at your child's class level and can cover up to three subjects, charged once per session at the tutor's hourly rate.</li>
  <li><strong>Escrow, not prepayment to a stranger.</strong> You fund a month at a time. Sua holds it and releases each lesson's share after it is delivered, with a window to raise a problem first.</li>
  <li><strong>Check-in that both sides confirm.</strong> A lesson only opens when the tutor and the family each confirm the other is there, so attendance is agreed rather than claimed.</li>
  <li><strong>Somebody to tell.</strong> Families and tutors can both report a concern in the app, and a child-safety report reaches a person the same day.</li>
</ul>

<h2>Privacy and child safety</h2>
<p>
  Sua handles children's data, so how it is collected and kept is written down rather than assumed. Our
  <a href="legal/privacy.html">privacy policy</a> says exactly what is stored and for how long, the
  <a href="legal/child-safety.html">child-safety policy</a> is the declaration every tutor signs, and the
  <a href="legal/terms.html">terms of service</a> cover money, refunds and disputes.
</p>
<p><a class="btn ghost" href="help.html">Get help or report a concern</a></p>
`,
  });
}

function legalIndex(docs) {
  const rows = docs
    .map(
      (d) =>
        `<li><a href="${SLUG[d.type]}.html">${esc(d.title)}</a> &mdash; <span class="meta" style="display:inline">version ${esc(d.declaredVersion || 'unversioned')}</span></li>`,
    )
    .join('');
  return page({
    title: 'Sua — legal documents',
    description: 'Sua’s terms of service, privacy policy and child-safety policy.',
    depth: 1,
    active: 'Legal',
    body: `<h1>Legal</h1>
<p class="lede">The documents you are asked to agree to, in full. Each one names the version it is, and
that is the version recorded against your consent.</p>
<ul>${rows}</ul>`,
  });
}

function legalPage(doc, all) {
  const others = all
    .filter((d) => d.type !== doc.type)
    .map((d) => `<a href="${SLUG[d.type]}.html">${esc(d.title)}</a>`)
    .join(' &middot; ');
  return page({
    title: `${doc.title} — Sua`,
    description: `Sua's ${doc.title.toLowerCase()}, version ${doc.declaredVersion}.`,
    depth: 1,
    active: 'Legal',
    // No <h1> of our own: every document opens with its own `# Sua …` heading,
    // and the version line sits above it exactly as it does on the API's page.
    // Two H1s on a legal document is worse than the slightly odd ordering.
    body: `<p class="meta">Version ${esc(doc.declaredVersion || 'unversioned')} &middot; also: ${others}</p>
${renderMarkdown(doc.body)}`,
  });
}

/**
 * The help page reads the contact details from the API at view time.
 *
 * Without JavaScript — and if the fetch fails — it still shows a working link to
 * the API's own help page, which is the same data rendered server-side. It must
 * never claim "no contact is published" just because a request did not complete:
 * that is a statement about Sua made from absent data.
 */
function helpPage() {
  return page({
    title: 'Sua — help and support',
    description: 'How to reach Sua, and who to call first if a child is at risk.',
    active: 'Help',
    body: `<h1>Help</h1>
<p class="lede">If a child is in immediate danger, contact the police or DOVVSU first — not Sua.
We answer in working hours; they do not wait for that.</p>

<div id="contacts" class="card">
  <p id="status">Loading Sua's current contact details…</p>
</div>

<noscript>
  <p class="note">Open <a href="${esc(API_URL)}/help">Sua's help page</a> for our current contact
  details and the emergency numbers.</p>
</noscript>

<h2>Things you can do yourself</h2>
<ul>
  <li><strong>Report a concern about a child</strong> — in either Sua app, under Help. A child-safety report reaches a person the same day.</li>
  <li><strong>Report a problem with a lesson</strong> — open the lesson in the app and choose "report a problem". Payment to the tutor pauses while it is looked at.</li>
  <li><strong>Get a copy of your data, or close your account</strong> — in the app, under Profile → Privacy.</li>
</ul>

<h2>Legal</h2>
<p><a href="legal/terms.html">Terms of service</a> &middot;
   <a href="legal/privacy.html">Privacy policy</a> &middot;
   <a href="legal/child-safety.html">Child-safety policy</a></p>

<script src="assets/help.js" data-api="${esc(API_URL)}"></script>`,
  });
}

/**
 * Renders whatever the API publishes right now.
 *
 * No regex in here: this file is emitted as a separate asset rather than
 * inlined, but the habit is the point — a regex written inside a template
 * literal that emits code loses a level of escaping before the browser sees it,
 * which shipped a broken guard on the API's join page once already.
 */
const HELP_SCRIPT = `(function () {
  var el = document.currentScript;
  var api = (el && el.getAttribute('data-api')) || '';
  var box = document.getElementById('contacts');
  var status = document.getElementById('status');
  if (!box || !status) return;

  function esc(s) {
    return String(s)
      .split('&').join('&amp;')
      .split('<').join('&lt;')
      .split('>').join('&gt;')
      .split('"').join('&quot;');
  }
  function digits(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if ('0123456789'.indexOf(c) !== -1) out += c;
      else if (c === '+' && out.length === 0) out += c;
    }
    return out;
  }

  function failed() {
    status.innerHTML =
      'We could not load our contact details just now. ' +
      '<a href="' + esc(api) + '/help">Open the help page directly</a>, or try again in a moment.';
  }

  function render(d) {
    var html = '';
    var em = d.emergency || [];
    if (em.length) {
      html += '<h2 style="margin-top:0">If a child is at risk</h2><ul>';
      for (var i = 0; i < em.length; i++) {
        var c = em[i];
        var nums = [];
        for (var j = 0; j < (c.numbers || []).length; j++) {
          var n = c.numbers[j];
          nums.push('<a href="tel:' + esc(digits(n)) + '">' + esc(n) + '</a>');
        }
        html += '<li><strong>' + esc(c.name) + '</strong> — ' + nums.join(' · ') +
          (c.detail ? '<br><span class="meta" style="display:inline">' + esc(c.detail) + '</span>' : '') +
          '</li>';
      }
      html += '</ul>';
    }

    html += '<h2>Contact Sua</h2>';
    if (d.available) {
      html += '<ul>';
      if (d.whatsappE164) html += '<li>WhatsApp: <a href="https://wa.me/' + esc(digits(d.whatsappE164).replace('+','')) + '">' + esc(d.whatsappE164) + '</a></li>';
      if (d.phoneE164) html += '<li>Phone: <a href="tel:' + esc(digits(d.phoneE164)) + '">' + esc(d.phoneE164) + '</a></li>';
      if (d.email) html += '<li>Email: <a href="mailto:' + esc(d.email) + '">' + esc(d.email) + '</a></li>';
      html += '</ul>';
      if (d.hours) html += '<p class="meta">' + esc(d.hours) + '</p>';
    } else {
      html += '<p>We have not published a direct line yet. Everything below can be done from the app ' +
        'without waiting for us, and a child-safety report always reaches a person the same day.</p>';
    }
    box.innerHTML = html;
  }

  if (!api || !window.fetch) { failed(); return; }
  fetch(api + '/support', { headers: { accept: 'application/json' } })
    .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
    .then(render)
    .catch(failed);
})();`;

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(join(OUT, 'legal'), { recursive: true });
  await mkdir(join(OUT, 'assets'), { recursive: true });

  const docs = [];
  for (const type of PUBLISHED_POLICIES) {
    const raw = await readFile(join(REPO, 'docs/legal', POLICY_FILES[type]), 'utf8');
    docs.push({ type, ...parsePolicyFile(raw, type) });
  }

  await writeFile(join(OUT, 'index.html'), landing());
  await writeFile(join(OUT, 'help.html'), helpPage());
  await writeFile(join(OUT, 'assets/help.js'), HELP_SCRIPT);
  await writeFile(join(OUT, 'legal/index.html'), legalIndex(docs));
  for (const doc of docs) {
    await writeFile(join(OUT, `legal/${SLUG[doc.type]}.html`), legalPage(doc, docs));
  }

  await cp(join(REPO, 'admin/src/assets/sua-mark.png'), join(OUT, 'assets/sua-mark.png'));
  await cp(join(REPO, 'admin/public/favicon.png'), join(OUT, 'assets/favicon.png'));

  // A static host with no server-side rewrites still needs a 404, and Netlify /
  // Cloudflare Pages both serve this file for unknown paths.
  await writeFile(
    join(OUT, '404.html'),
    page({
      title: 'Sua — page not found',
      description: 'That page does not exist.',
      body: '<h1>Not found</h1><p>That page does not exist. <a href="/">Back to Sua</a>.</p>',
    }),
  );

  console.log(
    `site: built ${docs.length} legal page(s) + landing, help and 404 into site/dist (API ${API_URL})`,
  );
}

await main();
