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
 *
 * WHAT THE COPY MAY AND MAY NOT SAY
 * Marketing pages are where a product starts claiming things it does not do.
 * Two rules held while writing this one, and should hold for anything added:
 *   * **No prices.** Tutors set their own rate per class level inside a band
 *     the admin console publishes, and the booking fee comes from `fee_rules`.
 *     Printing a number here would be a money claim that drifts the first time
 *     an operator edits a fee rule, so the page describes the shape and the app
 *     shows the figure.
 *   * **Nothing we do not ship.** The reference layout has a business-solutions
 *     band; Sua has no B2B offering, so that slot is the child-safety section
 *     instead — which is the thing Sua actually leads on.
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
  POLICY_SLUGS,
  PUBLISHED_POLICIES,
  appStoreUrl,
  archivedPolicyFile,
  parsePolicyFile,
  playStoreUrl,
  renderMarkdown,
  supersededPolicyVersions,
} = require('@sua/shared');

const HERE = dirname(fileURLToPath(import.meta.url));
const local = (f) => pathToFileURL(join(HERE, f)).href;
const { band, esc, onlineLessonFaq, page, resolveOnlineRooms, resolveSiteUrl } = await import(local('template.mjs'));
const { ILLUSTRATIONS } = await import(local('illustrations.mjs'));
const { OG_CARD, ogImageVersion } = await import(local('og-card.mjs'));

const REPO = join(HERE, '..');
const OUT = join(HERE, 'dist');

/**
 * What link previews need to know: the site's public address (SITE_URL, or
 * the onrender.com one Render sets at build time) and the preview image, a
 * committed PNG rendered by render-og-card.mjs. See resolveSiteUrl() for why
 * this is the one thing on the site that is not relative.
 */
const OG_PNG = await readFile(join(HERE, 'assets', OG_CARD.file));
const SITE = { url: resolveSiteUrl(process.env), imageVersion: ogImageVersion(OG_PNG) };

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

/**
 * Filenames are per-type so URLs read like URLs, not like enum values. The map
 * is the shared one: a local copy here once knew three documents while the API
 * published five, and the build wrote `legal/undefined.html`.
 */
const SLUG = POLICY_SLUGS;

/**
 * A replaced version's page, beside the current one: `legal/privacy-2026-01-01.html`.
 * A consent row records the version someone accepted, so the text of that
 * version stays readable after it is replaced.
 */
const versionFile = (type, version) => `${SLUG[type]}-${version}.html`;

/** One drawn tick, reused down the benefits list. Inline, because it is 180 bytes. */
const TICK = `<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true" focusable="false"><circle cx="17" cy="17" r="17" fill="#0F6B4F"/><path d="M10 17.4l4.6 4.6L24 12.6" fill="none" stroke="#fff" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const STORE_NOTE =
  'Neither app is in the stores yet. This page links straight to them the day they are.';

function storeButtons(app, { tone = 'btn' } = {}) {
  const play = playStoreUrl(app);
  const ios = appStoreUrl(app);
  const btn = (href, live, soon) =>
    href
      ? `<a class="btn ${tone}" href="${esc(href)}">${esc(live)}</a>`
      : `<span class="btn" aria-disabled="true">${esc(soon)}</span>`;
  return `<div class="btns">${btn(play, 'Get it on Google Play', 'Google Play — coming soon')}${btn(ios, 'Download on the App Store', 'App Store — coming soon')}</div>`;
}

/* ------------------------------------------------------------------ *
 * The landing page                                                    *
 * ------------------------------------------------------------------ */

/** The hero, with a role switch that is a radio group rather than a script. */
function hero() {
  return `<div class="wrap roles">
  <input type="radio" name="role" id="role-family" checked>
  <input type="radio" name="role" id="role-tutor">
  <div class="hero">
    <div>
      <span class="pin">&#9679;&nbsp; Available in <b>Ghana</b></span>
      <div class="seg" role="group" aria-label="Who are you?">
        <label for="role-family">For families</label>
        <label for="role-tutor">For tutors</label>
      </div>
      <h1 class="for-family">A tutor for your child, checked before you ever meet.</h1>
      <h1 class="for-tutor">Teach near home. Be paid for every lesson you deliver.</h1>
      <p class="lede for-family">
        Identity-checked, referenced, and signed to a child-safety declaration before you can book
        them. Your money sits in escrow until a lesson has actually been delivered.
      </p>
      <p class="lede for-tutor">
        Get verified once. Set the levels you teach, your rate and your hours &mdash; then take
        bookings from families near you and be paid after every lesson, to mobile money.
      </p>
      <div class="btns for-family">
        <a class="btn" href="#apps">Get Sua Parent</a>
        <a class="btn btn-ghost" href="#how">See how it works</a>
      </div>
      <div class="btns for-tutor">
        <a class="btn" href="#apps">Get Sua Tutor</a>
        <a class="btn btn-ghost" href="#how">What verification involves</a>
      </div>
    </div>
    <div class="hero-art">
      <img class="for-family" src="assets/hero-family.svg" width="880" height="620" alt="A tutor and a child working through an exercise book at the family's own table.">
      <img class="for-tutor" src="assets/hero-tutor.svg" width="880" height="620" alt="A tutor at the same table, checking what this month's lessons have paid.">
    </div>
  </div>
</div>`;
}

const SPOTS = [
  [
    'spot-find.svg',
    'Find a tutor',
    'Search by your child&rsquo;s class level and see who teaches it near you &mdash; with their rate, their rating and how far away they are.',
    '#how',
    'A shortlist of tutors, with one chosen.',
  ],
  [
    'spot-verified.svg',
    'Know who is at the door',
    'Ghana Card identity, academic certificates, at least two referees and a signed child-safety declaration. An admin reads every one.',
    '#trust',
    'A verified identity card with a green tick.',
  ],
  [
    'spot-escrow.svg',
    'Pay into escrow',
    'Fund a month at a time. Sua holds it, and releases each lesson&rsquo;s share only once that lesson has been delivered.',
    '#money',
    'A locked shield holding coins.',
  ],
  [
    'spot-checkin.svg',
    'Check in together',
    'A lesson only opens when the tutor and the family each confirm the other is there. Attendance is agreed, not claimed.',
    '#how',
    'Two phones, one showing a code and one scanning it.',
  ],
];

const STEPS = [
  ['Add your child', 'Their name and class level. Sua only shows you tutors who actually teach that level.'],
  ['Pick a tutor and a timetable', 'Choose the days, the time and the subjects. One session covers up to three of them.'],
  ['Fund the first month', 'Mobile money or card. Sua holds it &mdash; the tutor is not paid anything yet.'],
  ['Both of you check in', 'The lesson opens when you each confirm the other is there, and the tutor is paid after it.'],
];

const BENEFITS = [
  ['You never prepay a stranger', 'Sua holds the month. The tutor can see that it is funded, and that is all they can see.'],
  ['A lesson has to happen first', 'Each lesson&rsquo;s share is released only after it has been delivered, and after the window to raise a problem has passed.'],
  ['If it did not happen, you do not pay for it', 'A lesson nobody opened is cancelled and the money stays yours. A wasted trip pays the tutor a part share, not the whole fee.'],
  ['Every movement is a ledger entry', 'Sua&rsquo;s books are double-entry and reconcile to zero. No money moves without a matching record on both sides.'],
];

const FEATURES = [
  [
    'feat-verified.svg',
    'Checked by a person, not a form',
    'Identity, certificates, referees and a signed child-safety declaration &mdash; reviewed one at a time by an admin who can say no. Rejected tutors cannot simply re-apply the next morning.',
    'An admin reviewing a tutor&rsquo;s documents one by one.',
  ],
  [
    'feat-session.svg',
    'One session, up to three subjects, one fee',
    'A session is booked at your child&rsquo;s class level, not per subject. It can cover up to three of them and is charged once, at the tutor&rsquo;s rate for that level.',
    'One session covering three subjects, charged once.',
  ],
  [
    'feat-progress.svg',
    'A written report every month',
    'Topics covered, homework set and how engaged your child was &mdash; rolled up automatically from the tutor&rsquo;s own lesson notes, and sent to both of you.',
    'A monthly progress report with a chart of sessions.',
  ],
];

const FAQ = [
  [
    'Where in Ghana does Sua work?',
    'Anywhere a verified tutor covers. Tutors set the area they will travel to, and you see how far away each one is before you book. An online lesson has no distance at all.',
  ],
  [
    'What does it cost?',
    'Tutors set their own hourly rate for each class level, within a band Sua publishes. Before you pay anything you see the exact figures for your plan &mdash; the rate per session, what the first month comes to, and the one-off booking fee.',
  ],
  [
    'What if the tutor does not turn up?',
    'The lesson never opens, so nothing is released and your money stays in escrow. The missed session is recorded against the tutor, and repeated no-shows end the arrangement.',
  ],
  [
    'What if nobody is home when the tutor arrives?',
    'The tutor can mark it, and a part share of the fee is released to cover the wasted trip &mdash; not the whole lesson. If you were in fact there, you can contest it and a person at Sua rules on it.',
  ],
  // Online lessons: worded for whoever provides the room (SITE_ONLINE_LESSON_ROOMS).
  ...onlineLessonFaq(resolveOnlineRooms(process.env)),
  [
    'How do I get a copy of my data, or close my account?',
    'In either app, under Profile &rarr; Privacy. The export is everything Sua holds about you. Closing the account scrubs your personal details and keeps only the accounting records the law requires us to keep.',
  ],
  [
    'How do I become a tutor on Sua?',
    'Download Sua Tutor and start verification. You will need your Ghana Card, an academic certificate, and two referees we can actually reach by phone.',
  ],
];

function landing() {
  const anyLive = MOBILE_APPS.some((a) => playStoreUrl(a) || appStoreUrl(a));

  const spots = SPOTS.map(
    ([art, title, body, href, alt]) => `<article class="card flat">
      <img class="spot" src="assets/${art}" width="240" height="180" alt="${alt}" loading="lazy">
      <h3>${title}</h3><p>${body}</p>
      <div class="btns"><a class="btn btn-ghost btn-sm" href="${href}">Details</a></div>
    </article>`,
  ).join('');

  const steps = STEPS.map(([t, d]) => `<div class="step"><h3>${t}</h3><p>${d}</p></div>`).join('');

  const benefits = BENEFITS.map(
    ([t, d]) => `<div class="benefit">${TICK}<div><b>${t}</b><span>${d}</span></div></div>`,
  ).join('');

  const features = FEATURES.map(
    ([art, title, body, alt]) => `<article class="feature">
      <img src="assets/${art}" width="560" height="380" alt="${alt}" loading="lazy">
      <h3>${title}</h3><p>${body}</p>
    </article>`,
  ).join('');

  const faq = FAQ.map(
    ([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`,
  ).join('');

  const appCards = MOBILE_APPS.map((app) => {
    const id = APP_STORE_IDENTITY[app];
    const blurb =
      app === 'parent'
        ? 'Find and book a verified tutor, fund the month, check your child in and read the monthly report.'
        : 'Get verified, set your levels and your hours, run your lessons and watch what this month has paid.';
    return `<article class="card">
      <h3>${esc(id.name)}</h3>
      <p>${blurb}</p>
      ${storeButtons(app)}
    </article>`;
  }).join('');

  return page({
    title: 'Sua — verified home tutoring in Ghana',
    home: true,
    site: SITE,
    path: '',
    description:
      'Sua connects Ghanaian families with identity-checked home tutors. You agree the subjects, the timetable and the rate up front, and your money is held in escrow until a lesson has actually been delivered.',
    active: 'Home',
    subnav: {
      here: 'Home tutoring',
      links: [
        ['#how', 'How it works'],
        ['#money', 'Your money'],
        ['#trust', 'Verification'],
        ['#safety', 'Child safety'],
        ['#questions', 'Questions'],
        ['#apps', 'Get the app'],
      ],
    },
    ctaBar: { href: '#apps', label: 'Get the Sua app' },
    body: [
      `<section class="band band-cream" style="padding-top:0">${hero()}</section>`,

      band(
        'surface',
        `<div class="sectionhead">
           <h2>Everything Sua does, and why</h2>
           <p>Four things make a Sua booking different from a number passed around a WhatsApp group.</p>
         </div>
         <div class="grid g4">${spots}</div>`,
      ),

      band(
        'cream',
        `<div class="sectionhead">
           <p class="eyebrow">How it works</p>
           <h2>Four steps, and nobody is paid until the fourth</h2>
           <p>This is the family&rsquo;s side. A tutor&rsquo;s first step is verification &mdash; everything after that is the same lesson, from the other chair.</p>
         </div>
         <div class="steps">${steps}</div>`,
        { id: 'how' },
      ),

      band(
        'mint',
        `<div class="sectionhead">
           <p class="eyebrow">Your money</p>
           <h2>Held by Sua, not handed to a stranger</h2>
           <p>You fund a month at a time. Sua holds it and releases each lesson&rsquo;s share as that lesson is delivered &mdash; which is the whole reason a marketplace like this can be trusted with a term&rsquo;s fees.</p>
         </div>
         <div class="panel">
           <div class="panel-art">
             <img src="assets/escrow-flow.svg" width="620" height="520" alt="A family funds a month, Sua holds it, and the tutor is paid only after the lesson has been delivered." loading="lazy">
           </div>
           <div class="benefits">${benefits}</div>
         </div>`,
        { id: 'money' },
      ),

      band(
        'surface',
        `<div class="sectionhead">
           <p class="eyebrow">Verification</p>
           <h2>The parts you would otherwise have to take on trust</h2>
         </div>
         <div class="grid g3">${features}</div>`,
        { id: 'trust' },
      ),

      band(
        'deep',
        `<div class="panel center">
           <div>
             <p class="eyebrow">Child safety</p>
             <h2>Child safety is not a settings page</h2>
             <p>Sua handles children&rsquo;s data and sends adults into family homes. Both of those are written down and enforced in the product rather than promised on a page.</p>
             <ul style="padding-left:1.1rem;margin:1.25rem 0 1.75rem">
               <li>Every tutor signs a child-safety declaration, by version, before a family can book them.</li>
               <li>Either side can raise a concern from inside the app, and a child-welfare report reaches a person the same day.</li>
               <li>A welfare or safety report suspends a tutor immediately while it is reviewed; three conduct complaints in thirty days does it automatically.</li>
               <li>Ghana&rsquo;s Data Protection Act (Act 843) governs what is kept. A child&rsquo;s record is the minimum the service needs, and you can export or erase it.</li>
             </ul>
             <p><strong>If a child is in immediate danger, contact the police or DOVVSU first &mdash; not Sua.</strong> Their numbers are on our help page.</p>
             <div class="btns">
               <a class="btn btn-white" href="legal/child-safety.html">Read the policy</a>
               <a class="btn btn-ghost" href="help.html">Report a concern</a>
             </div>
           </div>
           <div><img src="assets/safety.svg" width="540" height="420" alt="A child inside a shield, with an adult on either side and a line of contact to each." loading="lazy" style="border-radius:24px"></div>
         </div>`,
        { id: 'safety' },
      ),

      band(
        'cream',
        `<div class="sectionhead"><h2>Questions families actually ask</h2></div>
         <div class="faq">${faq}</div>`,
        { id: 'questions', narrow: false },
      ),

      band(
        'sand',
        `<div class="panel center wide-art">
           <div>
             <p class="eyebrow">Two apps, one platform</p>
             <h2>Get the app</h2>
             <p class="lede wide">Families use <b>Sua Parent</b>. Tutors use <b>Sua Tutor</b>. They are separate apps because they are separate jobs &mdash; and an account only signs in to its own one.</p>
             <div class="grid g2" style="margin-top:1.5rem">${appCards}</div>
             ${anyLive ? '' : `<p class="note">${esc(STORE_NOTE)}</p>`}
           </div>
           <div><img src="assets/apps.svg" width="520" height="420" alt="The Sua Parent and Sua Tutor apps side by side." loading="lazy" style="border-radius:22px"></div>
         </div>`,
        { id: 'apps' },
      ),
    ].join('\n'),
  });
}

/* ------------------------------------------------------------------ *
 * The published documents                                             *
 * ------------------------------------------------------------------ */

function legalIndex(docs) {
  const rows = docs
    .map((d) => {
      const earlier = d.earlier.length
        ? `<p class="meta">Earlier: ${d.earlier
            .map((e) => `<a href="${versionFile(d.type, e.declaredVersion)}">${esc(e.declaredVersion)}</a>`)
            .join(', ')}</p>`
        : '';
      return `<article class="card">
        <h3>${esc(d.title)}</h3>
        <p class="meta">Version ${esc(d.declaredVersion || 'unversioned')}</p>
        ${earlier}
        <div class="btns"><a class="btn btn-ghost btn-sm" href="${SLUG[d.type]}.html">Read it</a></div>
      </article>`;
    })
    .join('');
  return page({
    title: 'Sua — legal documents',
    description:
      'Sua’s terms of service, privacy policy, child-safety policy and the notices behind identity checks and children’s data, in full.',
    depth: 1,
    site: SITE,
    path: 'legal/',
    active: 'Legal',
    body: band(
      'cream',
      `<p class="eyebrow">Legal</p>
       <h1 style="font-size:clamp(2rem,4.6vw,3.2rem)">The documents you are asked to agree to</h1>
       <p class="lede wide">In full, and nowhere else. Each one names the version it is, and that is the
       version recorded against your consent &mdash; so you can always check what you actually agreed to.
       When a document is revised, the version it replaced stays here too.</p>
       <div class="grid g3">${rows}</div>`,
    ),
  });
}

function legalPage(doc, all) {
  const others = all
    .filter((d) => d.type !== doc.type)
    .map((d) => `<a href="${SLUG[d.type]}.html">${esc(d.title)}</a>`)
    .join(' &middot; ');
  const earlier = doc.earlier.length
    ? `<p class="meta">Earlier versions: ${doc.earlier
        .map((e) => `<a href="${versionFile(doc.type, e.declaredVersion)}">${esc(e.declaredVersion)}</a>`)
        .join(', ')}</p>`
    : '';
  return page({
    title: `${doc.title} — Sua`,
    description: `Sua's ${doc.title.toLowerCase()}, version ${doc.declaredVersion}.`,
    depth: 1,
    site: SITE,
    path: `legal/${SLUG[doc.type]}.html`,
    active: 'Legal',
    // No <h1> of our own: every document opens with its own `# Sua …` heading,
    // and the version line sits above it exactly as it does on the API's page.
    // Two H1s on a legal document is worse than the slightly odd ordering.
    body: band(
      'cream',
      `<div class="prose">
         <p class="meta">Version ${esc(doc.declaredVersion || 'unversioned')} &middot; also: ${others}</p>
         ${earlier}
         ${renderMarkdown(doc.body)}
       </div>`,
      { narrow: true },
    ),
  });
}

/**
 * A version that has been replaced. It says so before anything else, because
 * someone who lands here from an old link must not read superseded text as the
 * terms in force today.
 */
function archivedPage(old, current) {
  const path = `legal/${versionFile(current.type, old.declaredVersion)}`;
  return page({
    title: `${old.title} (version ${old.declaredVersion}) — Sua`,
    description: `An earlier version of Sua's ${old.title.toLowerCase()}, replaced by version ${current.declaredVersion}.`,
    depth: 1,
    site: SITE,
    path,
    active: 'Legal',
    body: band(
      'cream',
      `<div class="prose">
         <p class="note"><strong>This is an earlier version (${esc(old.declaredVersion)}).</strong>
         It was replaced by version ${esc(current.declaredVersion)}.
         <a href="${SLUG[current.type]}.html">Read the current version</a></p>
         ${renderMarkdown(old.body)}
       </div>`,
      { narrow: true },
    ),
  });
}

/* ------------------------------------------------------------------ *
 * Help                                                                *
 * ------------------------------------------------------------------ */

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
    site: SITE,
    path: 'help.html',
    active: 'Help',
    body: [
      band(
        'cream',
        `<p class="eyebrow">Help</p>
         <h1 style="font-size:clamp(2rem,4.6vw,3.2rem)">Getting hold of a person</h1>
         <p class="lede wide">If a child is in immediate danger, contact the police or DOVVSU first &mdash;
         not Sua. We answer in working hours; they do not wait for that.</p>
         <div id="contacts" class="card" style="margin-top:1.5rem">
           <p id="status" class="meta" style="margin:0">Loading Sua&rsquo;s current contact details&hellip;</p>
         </div>
         <noscript>
           <p class="note">Open <a href="${esc(API_URL)}/help">Sua&rsquo;s help page</a> for our current
           contact details and the emergency numbers.</p>
         </noscript>`,
        { narrow: true },
      ),
      band(
        'surface',
        `<h2>Things you can do without waiting for us</h2>
         <div class="grid g2" style="margin-top:1.5rem">
             <article class="card flat"><h3>Report a concern about a child</h3>
               <p>In either app, under Help. A child-welfare report reaches a person at Sua the same day.</p></article>
             <article class="card flat"><h3>Report a problem with a lesson</h3>
               <p>Open the lesson in the app and choose &ldquo;report a problem&rdquo;. Payment to the tutor pauses while it is looked at.</p></article>
             <article class="card flat"><h3>Get a copy of your data</h3>
               <p>Profile &rarr; Privacy, in either app. The export is everything Sua holds about you.</p></article>
           <article class="card flat"><h3>Close your account</h3>
             <p>Also under Profile &rarr; Privacy. Your personal details are scrubbed; the accounting records the law requires are kept.
             No longer have the app? <a href="delete-account.html">Ask us to delete it</a>.</p></article>
         </div>`,
        { narrow: true },
      ),
      band(
        'cream',
        `<h2>Legal</h2>
         <p><a href="legal/terms.html">Terms of service</a> &middot;
            <a href="legal/privacy.html">Privacy policy</a> &middot;
            <a href="legal/child-safety.html">Child-safety policy</a></p>`,
        { narrow: true, tight: true },
      ),
      `<script src="assets/help.js" data-api="${esc(API_URL)}"></script>`,
    ].join('\n'),
  });
}

/**
 * Account deletion without the app. Google Play requires a web page, linked
 * from the Data safety form, where someone can ask for their account to be
 * deleted WITHOUT being sent back to the app or having to reinstall it; it has
 * to name the app or developer, show the steps, and say what is deleted and
 * what is kept. In-app deletion alone does not satisfy it.
 *
 * What it says is deleted and kept mirrors DataRightsService.eraseUser — keep
 * the two in step. The contacts load from the API at view time, exactly as on
 * the help page, so emptying a SUPPORT_* variable withdraws a wrong number here
 * too.
 */
function deleteAccountPage() {
  return page({
    title: 'Sua — delete your account',
    description: 'How to delete your Sua Parent or Sua Tutor account, with or without the app, and what is kept.',
    site: SITE,
    path: 'delete-account.html',
    body: [
      band(
        'cream',
        `<p class="eyebrow">Your data</p>
         <h1 style="font-size:clamp(2rem,4.6vw,3.2rem)">Delete your Sua account</h1>
         <p class="lede wide">For <strong>Sua Parent</strong> and <strong>Sua Tutor</strong>, by Nesisoft.
         Do it yourself in the app, or ask us to do it &mdash; you do not need the app installed.</p>`,
        { narrow: true },
      ),
      band(
        'surface',
        `<div class="grid g2">
           <article class="card flat"><h2 style="font-size:1.35rem;margin-top:0">In the app</h2>
             <p>Open Sua Parent or Sua Tutor, then <strong>Profile &rarr; Privacy &rarr; Delete my account</strong>.
             It happens at once, and you are signed out on every phone.</p>
             <p>If something has to be settled first &mdash; money still due to you, a lesson arrangement still
             running, a withdrawal on its way or an open dispute &mdash; the app tells you what it is and how to clear it.</p></article>
           <article class="card flat"><h2 style="font-size:1.35rem;margin-top:0">Without the app</h2>
             <p>Send us a message saying <strong>&ldquo;Please delete my Sua account&rdquo;</strong>, with:</p>
             <ul style="padding-left:1.1rem">
               <li>the name on the account,</li>
               <li>which app it is: Sua Parent or Sua Tutor, and</li>
               <li>the mobile number you sign in with.</li>
             </ul>
             <div id="contacts" class="card" style="margin:1rem 0">
               <p id="status" class="meta" style="margin:0">Loading Sua&rsquo;s current contact details&hellip;</p>
             </div>
             <noscript>
               <p class="note">Open <a href="${esc(API_URL)}/help">Sua&rsquo;s help page</a> for our current contact details.</p>
             </noscript>
             <p>So that nobody can close someone else&rsquo;s account, we confirm the request with the account&rsquo;s
             mobile number before deleting anything. If money is still due to you or lessons are still booked, we settle
             that with you first: we pay out what you have earned, end the arrangement and refund any unused lesson money.
             We finish within 30 days and tell you by SMS when it is done.</p></article>
         </div>`,
        { narrow: true },
      ),
      band(
        'cream',
        `<h2>What is deleted</h2>
         <ul>
           <li>Your name and mobile number.</li>
           <li>Your address, your area and any lesson location you pinned.</li>
           <li>For parents: your children&rsquo;s names, ages, classes and schools.</li>
           <li>For tutors: your Ghana Card number, identity documents, profile photo, referees&rsquo; details and saved
           mobile money number. The document and photo files are deleted outright.</li>
           <li>The phones registered to receive your notifications.</li>
         </ul>
         <h2>What is kept, without your name</h2>
         <ul>
           <li>Payment, refund and payout records, including the mobile money number a payout was sent to. These are
           kept for as long as accounting law requires.</li>
           <li>Lesson records: dates, attendance, and the lesson notes a tutor wrote, which can mention a child&rsquo;s
           first name.</li>
           <li>Messages exchanged in the app. Phone numbers and email addresses were already removed from them when
           they were sent.</li>
           <li>Reviews, which never showed a name.</li>
           <li>Records of disputes and of safeguarding concerns, which can be needed to settle money or to protect a child.</li>
         </ul>
         <p class="meta">A lesson&rsquo;s check-in location is deleted automatically 90 days after the lesson, whether
         or not you delete your account. More in the <a href="legal/privacy.html">Privacy Policy</a>.</p>`,
        { narrow: true },
      ),
      `<script src="assets/help.js" data-api="${esc(API_URL)}" data-mode="delete"></script>`,
    ].join('\n'),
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
  // On the account-deletion page the emergency numbers are out of place, and
  // "everything can be done from the app" would send someone back to the app,
  // which that page exists not to do.
  var deleteMode = !!el && el.getAttribute('data-mode') === 'delete';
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
    var em = deleteMode ? [] : d.emergency || [];
    if (em.length) {
      html += '<h3 style="margin-top:0">If a child is at risk</h3><ul style="padding-left:1.1rem;margin:0 0 1.25rem">';
      for (var i = 0; i < em.length; i++) {
        var c = em[i];
        var nums = [];
        for (var j = 0; j < (c.numbers || []).length; j++) {
          var n = c.numbers[j];
          nums.push('<a href="tel:' + esc(digits(n)) + '">' + esc(n) + '</a>');
        }
        html += '<li><strong>' + esc(c.name) + '</strong> &mdash; ' + nums.join(' &middot; ') +
          (c.detail ? '<br><span class="meta">' + esc(c.detail) + '</span>' : '') +
          '</li>';
      }
      html += '</ul>';
    }

    html += deleteMode ? '<h3 style="margin-top:0">Contact Sua</h3>' : '<h3>Contact Sua</h3>';
    if (d.available) {
      html += '<ul style="padding-left:1.1rem;margin:0">';
      if (d.whatsappE164) html += '<li>WhatsApp: <a href="https://wa.me/' + esc(digits(d.whatsappE164).replace('+','')) + '">' + esc(d.whatsappE164) + '</a></li>';
      if (d.phoneE164) html += '<li>Phone: <a href="tel:' + esc(digits(d.phoneE164)) + '">' + esc(d.phoneE164) + '</a></li>';
      if (d.email) html += '<li>Email: <a href="mailto:' + esc(d.email) + '">' + esc(d.email) + '</a></li>';
      html += '</ul>';
      if (d.hours) html += '<p class="meta" style="margin:.9rem 0 0">' + esc(d.hours) + '</p>';
    } else if (deleteMode) {
      html += '<p>We have not published a direct line yet. Until we do, deleting your account in the app ' +
        'is the only route: Profile, then Privacy, then Delete my account.</p>';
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

/* ------------------------------------------------------------------ */

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(join(OUT, 'legal'), { recursive: true });
  await mkdir(join(OUT, 'assets'), { recursive: true });

  const docs = [];
  for (const type of PUBLISHED_POLICIES) {
    const raw = await readFile(join(REPO, 'docs/legal', POLICY_FILES[type]), 'utf8');
    // The same history the API serves from: every replaced version, oldest first.
    const earlier = [];
    for (const version of supersededPolicyVersions(type)) {
      const old = parsePolicyFile(
        await readFile(join(REPO, 'docs/legal', archivedPolicyFile(type, version)), 'utf8'),
        type,
      );
      // Publishing the wrong text under an old version's name is worse than not
      // publishing it, so a mismatch stops the build rather than ships.
      if (old.declaredVersion !== version) {
        throw new Error(`${archivedPolicyFile(type, version)} declares ${old.declaredVersion || 'no version'}`);
      }
      earlier.push(old);
    }
    docs.push({ type, ...parsePolicyFile(raw, type), earlier });
  }

  await writeFile(join(OUT, 'index.html'), landing());
  await writeFile(join(OUT, 'help.html'), helpPage());
  await writeFile(join(OUT, 'delete-account.html'), deleteAccountPage());
  await writeFile(join(OUT, 'assets/help.js'), HELP_SCRIPT);
  await writeFile(join(OUT, 'legal/index.html'), legalIndex(docs));
  for (const doc of docs) {
    await writeFile(join(OUT, `legal/${SLUG[doc.type]}.html`), legalPage(doc, docs));
    for (const old of doc.earlier) {
      await writeFile(join(OUT, 'legal', versionFile(doc.type, old.declaredVersion)), archivedPage(old, doc));
    }
  }

  // The illustrations are code (site/illustrations.mjs) and become cached
  // assets here, rather than being inlined into every page that shows one.
  for (const [name, draw] of Object.entries(ILLUSTRATIONS)) {
    await writeFile(join(OUT, 'assets', name), draw());
  }

  await cp(join(HERE, 'assets/fonts'), join(OUT, 'assets/fonts'), { recursive: true });
  await cp(join(REPO, 'admin/src/assets/sua-mark.png'), join(OUT, 'assets/sua-mark.png'));
  await writeFile(join(OUT, 'assets', OG_CARD.file), OG_PNG);
  await cp(join(REPO, 'admin/public/favicon.png'), join(OUT, 'assets/favicon.png'));

  // A static host with no server-side rewrites still needs a 404, and Netlify /
  // Cloudflare Pages both serve this file for unknown paths.
  await writeFile(
    join(OUT, '404.html'),
    page({
      title: 'Sua — page not found',
      absolute: true,
      // No path: a host serves this at every unknown URL, so it has no
      // canonical address to name. It still carries the picture.
      site: SITE,
      description: 'That page does not exist.',
      body: band(
        'cream',
        `<p class="eyebrow">404</p>
         <h1 style="font-size:clamp(2rem,4.6vw,3.2rem)">That page does not exist</h1>
         <p class="lede wide">It may have moved, or the link may be wrong. The documents and the help
         page are both one click away.</p>
         <div class="btns">
           <a class="btn" href="/">Back to Sua</a>
           <a class="btn btn-ghost" href="/help.html">Get help</a>
         </div>`,
        { narrow: true },
      ),
    }),
  );

  console.log(
    `site: built ${docs.length} legal page(s) + landing, help, account deletion and 404, with ` +
      `${Object.keys(ILLUSTRATIONS).length} illustrations, into site/dist (API ${API_URL})`,
  );
  if (SITE.url) {
    console.log(`site: link previews point at ${SITE.url}`);
  } else {
    // Not fatal — a local or CI build has no public address to give — but on
    // a real deploy it means a shared link arrives with no picture.
    console.warn(
      'site: no SITE_URL (or Render RENDER_EXTERNAL_URL) — shared links will preview without the image. ' +
        "Set SITE_URL to the site's public https address.",
    );
  }
}

await main();
