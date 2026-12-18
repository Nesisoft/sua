/**
 * The page shell every site page shares.
 *
 * Still self-contained: no framework, no bundler, and — this is the part that
 * matters — **no JavaScript anywhere in the shell**. The store-required Privacy
 * and Support URLs have to render for a reviewer, a crawler and a cheap phone
 * on a bad connection. Every interactive thing on this site is therefore built
 * out of CSS and native HTML: the role switch in the hero is a radio group, the
 * FAQ is <details>, and the sticky bars are `position: sticky`. There is a test
 * that fails if a script ever appears on a legal page.
 *
 * The CSS is inlined rather than linked. It costs a few kilobytes repeated per
 * page, and it buys a first paint with no second round trip — the right trade
 * for the connection this is actually for.
 */
import { createRequire } from 'node:module';
import { OG_CARD } from './og-card.mjs';

// @sua/shared compiles to CommonJS, so it is required rather than imported.
const { POLICY_SLUGS, PUBLISHED_POLICIES } = createRequire(import.meta.url)('@sua/shared');

/**
 * The footer's name for each published document. A Record over every type, so
 * publishing a sixth one throws here (see FOOTER_LEGAL) instead of quietly
 * leaving it out of the footer — which is how the identity and children's-data
 * notices were nearly published with no link on any page but the legal index.
 */
const FOOTER_LABEL = {
  terms: 'Terms of service',
  privacy: 'Privacy policy',
  child_safety: 'Child-safety policy',
  kyc_processing: 'Identity checks',
  child_data: 'Children’s data',
};
const FOOTER_LEGAL = PUBLISHED_POLICIES.map((type) => {
  if (!FOOTER_LABEL[type]) throw new Error(`No footer label for the ${type} document`);
  return [POLICY_SLUGS[type], FOOTER_LABEL[type]];
});

const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * @param up the relative prefix back to the site root, so every page works on
 *   any static host without an absolute base URL. Font and image URLs inside
 *   inlined CSS resolve against the *document*, so the stylesheet has to know
 *   it too.
 */
function styleFor(up) {
  return `
/* ---- the brand faces, served from our own origin (see assets/fonts/README) -- */
@font-face{font-family:'Bricolage Grotesque';src:url(${up}assets/fonts/bricolage-grotesque-latin.woff2) format('woff2');font-weight:200 800;font-style:normal;font-display:swap}
@font-face{font-family:'Hanken Grotesk';src:url(${up}assets/fonts/hanken-grotesk-latin.woff2) format('woff2');font-weight:100 900;font-style:normal;font-display:swap}

:root{
  --ground:#F6F3EA; --surface:#fff; --sand:#EFEADF; --mint:#E9F2ED;
  --ink:#16241D; --muted:#5B6B63; --rule:#E2DCCD;
  --brand:#0F6B4F; --brandInk:#fff; --brandSoft:#E9F2ED;
  --accent:#E0A33B; --accentInk:#3A2C08; --coral:#C85126;
  --nav:#0C1A14; --navInk:#F3F6F3; --navMuted:#9DB3A8; --navPill:#1B2E25;
  --deep:#0A3328; --deepInk:#E7F1EC; --deepMuted:#A6C4B6;
  --shadow:0 2px 4px rgba(12,26,20,.04),0 12px 32px rgba(12,26,20,.07);
  --shadowLg:0 4px 8px rgba(12,26,20,.05),0 28px 60px rgba(12,26,20,.11);
  --display:'Bricolage Grotesque',ui-sans-serif,system-ui,sans-serif;
  --body:'Hanken Grotesk',ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
}
@media (prefers-color-scheme:dark){
  :root{
    --ground:#0C120F; --surface:#141C18; --sand:#18211D; --mint:#13241D;
    --ink:#E9EFEB; --muted:#9AAAA1; --rule:#26322C;
    --brand:#58BC96; --brandInk:#06130E; --brandSoft:#13241D;
    --accent:#E8B45C; --accentInk:#2A1F05; --coral:#E07A52;
    --deep:#071F18; --deepInk:#E7F1EC; --deepMuted:#9DBBAD;
    --shadow:0 2px 4px rgba(0,0,0,.3),0 12px 32px rgba(0,0,0,.4);
    --shadowLg:0 4px 8px rgba(0,0,0,.35),0 28px 60px rgba(0,0,0,.5);
  }
}

*{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}}
body{margin:0;background:var(--ground);color:var(--ink);font-family:var(--body);
     font-size:17px;line-height:1.62;-webkit-font-smoothing:antialiased}
img{max-width:100%;height:auto;display:block}
a{color:var(--brand)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:4px}
.skip{position:absolute;left:-9999px;top:0;background:var(--brand);color:var(--brandInk);
      padding:.8rem 1.2rem;border-radius:0 0 12px 0;z-index:100;text-decoration:none}
.skip:focus{left:0}

/* ---- layout ------------------------------------------------------------- */
.wrap{max-width:76rem;margin:0 auto;padding:0 1.5rem;width:100%}
.wrap.narrow{max-width:48rem}
.band{padding:clamp(3rem,7vw,6rem) 0}
/* Both bars are sticky, so an anchored section has to clear them or the
   heading you just jumped to ends up behind the nav. */
section[id]{scroll-margin-top:126px}
.band.tight{padding:clamp(2rem,4vw,3rem) 0}
.band-cream{background:var(--ground)}
.band-surface{background:var(--surface)}
.band-sand{background:var(--sand)}
.band-mint{background:var(--mint)}
.band-deep{background:var(--deep);color:var(--deepInk)}
.band-deep h2,.band-deep h3{color:var(--deepInk)}
.band-deep p,.band-deep li{color:var(--deepMuted)}
.band-deep a{color:#9FE3C4}

/* ---- type --------------------------------------------------------------- */
h1,h2,h3,.display{font-family:var(--display);font-optical-sizing:auto;margin:0}
h1{font-size:clamp(2.45rem,6vw,4.3rem);line-height:1.03;letter-spacing:-.032em;font-weight:700}
h2{font-size:clamp(1.85rem,3.6vw,2.85rem);line-height:1.1;letter-spacing:-.026em;font-weight:700;margin:0 0 .85rem}
h3{font-size:1.2rem;line-height:1.3;letter-spacing:-.012em;font-weight:600;margin:0 0 .4rem}
p{margin:0 0 1rem}
.lede{font-size:clamp(1.06rem,1.5vw,1.26rem);line-height:1.55;color:var(--muted);max-width:40ch;margin:1.1rem 0 1.6rem}
.lede.wide{max-width:52ch}
.eyebrow{font-family:var(--body);font-weight:700;letter-spacing:.15em;text-transform:uppercase;
         font-size:.72rem;color:var(--brand);margin:0 0 1rem;display:flex;align-items:center;gap:.55rem}
.eyebrow::before{content:"";width:1.6rem;height:2px;background:currentColor;border-radius:2px}
.band-deep .eyebrow{color:var(--accent)}
.sectionhead{max-width:46rem;margin:0 0 clamp(2rem,4vw,3rem)}
.sectionhead p{color:var(--muted);font-size:1.08rem;margin:0}
.band-deep .sectionhead p{color:var(--deepMuted)}

/* ---- buttons ------------------------------------------------------------ */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;
     border-radius:999px;padding:.95rem 1.6rem;font-family:var(--body);font-weight:600;
     font-size:1rem;text-decoration:none;border:1.5px solid transparent;cursor:pointer;
     background:var(--brand);color:var(--brandInk);transition:transform .12s ease,filter .12s ease}
.btn:hover{filter:brightness(1.08);transform:translateY(-1px)}
.btn-dark{background:var(--nav);color:var(--navInk)}
.btn-accent{background:var(--accent);color:var(--accentInk)}
.btn-ghost{background:transparent;color:var(--ink);border-color:var(--rule)}
.btn-ghost:hover{border-color:var(--brand);color:var(--brand)}
.btn-white{background:#fff;color:#16241D}
.btn-sm{padding:.6rem 1.15rem;font-size:.92rem}
.btn[aria-disabled="true"]{background:transparent;color:var(--muted);border:1.5px dashed var(--rule);
                           cursor:default;pointer-events:none;font-weight:500}
.band-deep .btn{color:var(--brandInk)}
.band-deep .btn-white{color:#16241D}
.band-deep .btn-accent{color:var(--accentInk)}
.band-deep .btn-ghost{color:var(--deepInk);border-color:rgba(255,255,255,.28)}
.band-deep .btn-ghost:hover{border-color:#9FE3C4;color:#9FE3C4}
.btns{display:flex;flex-wrap:wrap;gap:.7rem;margin:0}

/* ---- top nav ------------------------------------------------------------ */
.nav{background:var(--nav);position:sticky;top:0;z-index:40}
.nav-in{display:flex;align-items:center;gap:.5rem;height:66px}
.brand{display:flex;align-items:center;gap:.55rem;text-decoration:none;color:var(--navInk);
       font-family:var(--display);font-weight:700;font-size:1.3rem;letter-spacing:-.02em;flex:none}
.brand img{height:26px;width:26px}
.nav-links{display:flex;gap:.2rem;margin-left:1rem;overflow-x:auto;scrollbar-width:none;flex:1;
  /* it scrolls, so fade the cut edge instead of slicing a word in half */
  -webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 2rem),transparent);
  mask-image:linear-gradient(90deg,#000 calc(100% - 2rem),transparent)}
.nav-links::-webkit-scrollbar{display:none}
.nav-links a{color:var(--navMuted);text-decoration:none;font-size:.95rem;font-weight:500;
             padding:.5rem .85rem;border-radius:999px;white-space:nowrap}
.nav-links a:hover{color:var(--navInk);background:var(--navPill)}
.nav-links a[aria-current]{color:var(--navInk);background:var(--navPill)}
.nav-cta{display:flex;gap:.5rem;align-items:center;flex:none;margin-left:auto}
@media (max-width:52rem){.nav-cta .hide-sm{display:none}}

/* ---- section anchor bar ------------------------------------------------- */
.subnav{background:var(--surface);border-bottom:1px solid var(--rule);position:sticky;top:66px;z-index:30}
.subnav-in{display:flex;align-items:center;gap:1.5rem;height:54px;overflow-x:auto;scrollbar-width:none}
.subnav-in::-webkit-scrollbar{display:none}
.subnav .here{font-family:var(--display);font-weight:700;font-size:1.05rem;flex:none;letter-spacing:-.01em}
.subnav nav{display:flex;gap:1.35rem;margin-left:auto}
.subnav nav a{color:var(--muted);text-decoration:none;font-size:.93rem;white-space:nowrap}
.subnav nav a:hover{color:var(--brand)}
@media (max-width:52rem){
  .subnav{position:static}
  .subnav nav{margin-left:1rem}
  section[id]{scroll-margin-top:72px}
}

/* ---- hero --------------------------------------------------------------- */
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.06fr);gap:clamp(2rem,5vw,4.5rem);
      align-items:center;padding:clamp(2.5rem,5vw,4.5rem) 0 clamp(3rem,6vw,5rem)}
@media (max-width:60rem){.hero{grid-template-columns:1fr;gap:2.25rem}}
.pin{display:flex;width:fit-content;align-items:center;gap:.45rem;background:var(--surface);border:1px solid var(--rule);
     border-radius:999px;padding:.4rem .9rem .4rem .7rem;font-size:.88rem;color:var(--muted);margin-bottom:1.5rem}
.pin b{color:var(--ink);font-weight:600}
.hero-art{position:relative}
.hero-art img{border-radius:26px;box-shadow:var(--shadowLg);width:100%}

/* ---- the role switch: a radio group, so it needs no JavaScript ---------- */
.roles input{position:absolute;opacity:0;pointer-events:none;width:0;height:0}
.seg{display:inline-flex;background:var(--sand);border:1px solid var(--rule);border-radius:999px;
     padding:4px;gap:4px;margin-bottom:1.75rem}
.seg label{padding:.55rem 1.3rem;border-radius:999px;font-weight:600;font-size:.95rem;
           cursor:pointer;color:var(--muted);white-space:nowrap;transition:background .14s ease}
.seg label:hover{color:var(--ink)}
#role-family:checked~.hero .seg label[for=role-family],
#role-tutor:checked~.hero .seg label[for=role-tutor]{background:var(--brand);color:var(--brandInk)}
/* The inputs are hidden but still take keyboard focus (Tab, then arrows), so
   the focus ring has to be drawn on the label the input belongs to. */
#role-family:focus-visible~.hero .seg label[for=role-family],
#role-tutor:focus-visible~.hero .seg label[for=role-tutor]{outline:3px solid var(--accent);outline-offset:2px}
.for-tutor{display:none}
#role-tutor:checked~.hero .for-tutor{display:block}
#role-tutor:checked~.hero .for-family{display:none}
#role-tutor:checked~.hero .btns.for-tutor{display:flex}
#role-tutor:checked~.hero .seg.for-tutor{display:inline-flex}

/* ---- cards -------------------------------------------------------------- */
.grid{display:grid;gap:1.25rem}
.g2{grid-template-columns:repeat(auto-fit,minmax(20rem,1fr))}
.g3{grid-template-columns:repeat(auto-fit,minmax(16.5rem,1fr))}
.g4{grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))}
.card{background:var(--surface);border:1px solid var(--rule);border-radius:22px;padding:1.6rem;
      display:flex;flex-direction:column}
.card.flat{border:0;background:var(--sand)}
.card h3{margin-bottom:.35rem}
.card p{color:var(--muted);font-size:.98rem;margin:0 0 1.1rem}
.card .btns{margin-top:auto}
.spot{border-radius:16px;margin:-.4rem -.4rem 1rem;width:calc(100% + .8rem)}
.feature img{border-radius:20px;margin-bottom:1.25rem;box-shadow:var(--shadow)}
.feature p{color:var(--muted);margin-bottom:1.25rem}

/* ---- the numbered how-it-works ------------------------------------------ */
.steps{counter-reset:step;display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.step{position:relative;padding-top:3.4rem}
.step::before{counter-increment:step;content:counter(step);position:absolute;top:0;left:0;
  width:2.6rem;height:2.6rem;border-radius:50%;background:var(--brand);color:var(--brandInk);
  display:grid;place-items:center;font-family:var(--display);font-weight:700;font-size:1.15rem}
.step p{color:var(--muted);font-size:.98rem;margin:0}

/* ---- the escrow panel --------------------------------------------------- */
.panel{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:clamp(1.5rem,3vw,2.5rem);align-items:start}
.panel.center{align-items:center}
.panel.wide-art{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
@media (max-width:60rem){.panel,.panel.wide-art{grid-template-columns:1fr}}
.panel-art{background:var(--surface);border-radius:26px;padding:clamp(1.25rem,3vw,2.25rem);box-shadow:var(--shadow)}
.panel-art img{border-radius:16px}
.benefits{background:var(--surface);border:1px solid var(--rule);border-radius:22px;padding:1.6rem}
.benefit{display:flex;gap:.9rem;padding:.95rem 0;border-bottom:1px solid var(--rule)}
.benefit:last-child{border-bottom:0;padding-bottom:0}
.benefit:first-child{padding-top:0}
.benefit img,.benefit svg{width:34px;height:34px;flex:none}
/* The tick is inline SVG, so unlike the <img> illustrations it CAN follow the
   theme — its hard-coded green sank into the card in dark mode. */
.benefit svg circle{fill:var(--brand)}
.benefit svg path{stroke:var(--brandInk)}
.benefit b{display:block;font-weight:600;margin-bottom:.1rem}
.benefit span{color:var(--muted);font-size:.95rem;line-height:1.5}

/* ---- facts row ---------------------------------------------------------- */
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1.25rem}
.fact b{display:block;font-family:var(--display);font-weight:700;font-size:clamp(1.6rem,2.6vw,2.2rem);
        letter-spacing:-.02em;line-height:1.1;margin-bottom:.3rem}
.fact span{color:var(--muted);font-size:.97rem}
.band-deep .fact span{color:var(--deepMuted)}

/* ---- FAQ, as <details> so it needs no script ---------------------------- */
.faq{border-top:1px solid var(--rule)}
.faq details{border-bottom:1px solid var(--rule)}
.faq summary{list-style:none;cursor:pointer;padding:1.25rem 2.5rem 1.25rem 0;position:relative;
             font-weight:600;font-size:1.06rem;font-family:var(--display);letter-spacing:-.01em}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"";position:absolute;right:.4rem;top:1.65rem;width:11px;height:11px;
  border-right:2.5px solid var(--muted);border-bottom:2.5px solid var(--muted);
  transform:rotate(45deg);transition:transform .18s ease}
.faq details[open] summary::after{transform:rotate(225deg)}
.faq details p{color:var(--muted);margin:0 0 1.25rem;max-width:62ch}

/* ---- notes, tables, long-form prose ------------------------------------- */
.note{background:var(--brandSoft);border-radius:16px;padding:1.1rem 1.25rem;color:var(--muted);margin:1.5rem 0}
.prose{font-size:1.04rem}
.prose h1{font-size:clamp(1.9rem,3.8vw,2.7rem);margin:0 0 .5rem}
.prose h2{font-size:1.5rem;margin:2.4rem 0 .7rem}
.prose h3{font-size:1.14rem;margin:1.8rem 0 .4rem}
.prose h4{font-size:1rem;margin:1.3rem 0 .3rem;font-family:var(--body);font-weight:700}
.prose ul{margin:0 0 1.1rem;padding-left:1.25rem}
.prose li{margin:.3rem 0}
.prose blockquote{margin:1.25rem 0;padding:1rem 1.2rem;background:var(--sand);
                  border-left:3px solid var(--brand);border-radius:0 14px 14px 0;color:var(--muted)}
.prose code{background:var(--sand);padding:.1rem .35rem;border-radius:6px;font-size:.92em}
.prose hr{border:0;border-top:1px solid var(--rule);margin:2.2rem 0}
.table-wrap{overflow-x:auto;margin:0 0 1.4rem;border:1px solid var(--rule);border-radius:14px}
table{border-collapse:collapse;width:100%;font-size:.95rem}
th,td{text-align:left;padding:.7rem .85rem;border-bottom:1px solid var(--rule);vertical-align:top}
tr:last-child td{border-bottom:0}
th{color:var(--muted);font-weight:600;white-space:nowrap;background:var(--sand)}
.meta{color:var(--muted);font-size:.92rem}

/* ---- footer ------------------------------------------------------------- */
.foot{background:var(--nav);color:var(--navMuted);padding:clamp(2.5rem,5vw,4rem) 0 2rem;font-size:.95rem}
.foot-grid{display:grid;grid-template-columns:1.4fr repeat(3,1fr);gap:2rem}
@media (max-width:52rem){.foot-grid{grid-template-columns:1fr 1fr}}
@media (max-width:30rem){.foot-grid{grid-template-columns:1fr}}
.foot h4{font-family:var(--body);font-size:.76rem;letter-spacing:.14em;text-transform:uppercase;
         color:var(--navInk);margin:0 0 .9rem;font-weight:700}
.foot ul{list-style:none;margin:0;padding:0;display:grid;gap:.6rem}
.foot a{color:var(--navMuted);text-decoration:none}
.foot a:hover{color:var(--navInk)}
.foot .brand{margin-bottom:.9rem}
.foot .blurb{max-width:28ch;line-height:1.55}
.foot-base{display:flex;flex-wrap:wrap;gap:.6rem 1.5rem;align-items:center;
           margin-top:2.5rem;padding-top:1.5rem;border-top:1px solid rgba(255,255,255,.1)}
.foot-base .spacer{margin-left:auto}

/* ---- the sticky mobile CTA, like the reference's "See prices" ----------- */
.cta-bar{display:none}
@media (max-width:52rem){
  .cta-bar{display:block;position:sticky;bottom:0;z-index:35;background:var(--nav);
           padding:.75rem 1.25rem calc(.75rem + env(safe-area-inset-bottom))}
  .cta-bar a{display:block;text-align:center}
}

/* ---- small screens ------------------------------------------------------ */
@media (max-width:40rem){
  body{font-size:16px}
  .spot{width:min(240px,100%);margin:0 0 1rem}
  .wrap{padding:0 1rem}
  .card{padding:1.3rem;border-radius:18px}
  .benefit img{width:30px;height:30px}
}
`;
}

/** A full-bleed section. `tone` picks the background band. */
export function band(tone, inner, { wrap = true, narrow = false, tight = false, id = '' } = {}) {
  const cls = `band band-${tone}${tight ? ' tight' : ''}`;
  const body = wrap ? `<div class="wrap${narrow ? ' narrow' : ''}">${inner}</div>` : inner;
  return `<section class="${cls}"${id ? ` id="${id}"` : ''}>${body}</section>`;
}

const NAV = [
  ['', 'Home'],
  ['#how', 'How it works'],
  ['#money', 'Your money'],
  ['#safety', 'Child safety'],
  ['legal/', 'Legal'],
  ['help.html', 'Help'],
];

/* ------------------------------------------------------------------ *
 * Link previews                                                        *
 * ------------------------------------------------------------------ */

/**
 * Where the site is publicly served — `https://host[/path]`, no trailing slash —
 * or null when nothing says.
 *
 * Every other link on this site is relative, and works on any host with no
 * configuration. Link previews are the one thing that cannot be: Meta's
 * WhatsApp spec requires `og:image` to be an ABSOLUTE URL and `og:url` to name
 * the page's canonical address, and a static build has no request to read a
 * host from. So the build is told:
 *
 *   SITE_URL             the site's own address. Set it once a domain exists.
 *   RENDER_EXTERNAL_URL  set by Render for a static site, at build time, to its
 *                        onrender.com address — so a Render deploy gets
 *                        previews with nothing configured at all.
 *
 * With neither, pages still carry a title and description, just no picture.
 * A MALFORMED value fails the build instead of publishing tags that point
 * nowhere; on Render a failed build leaves the last good deploy serving.
 */
export function resolveSiteUrl(env = {}) {
  const name = ['SITE_URL', 'RENDER_EXTERNAL_URL'].find((k) => env[k]?.trim());
  if (!name) return null;
  const raw = env[name].trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a URL: "${raw}"`);
  }
  // The site is only ever served over https, so anything else is a typo — and
  // a preview pointing at http:// would advertise an unencrypted copy of it.
  if (url.protocol !== 'https:') throw new Error(`${name} must be an https:// address (got "${raw}")`);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must be a plain address, with no credentials, query or fragment (got "${raw}")`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * Who provides an online lesson's room, as the site describes it.
 *
 *   SITE_ONLINE_LESSON_ROOMS  `tutor` (default) — the tutor adds a link to their
 *                             own Google Meet, Zoom or Teams room.
 *                             `sua` — Sua sets up a Google Meet room for each
 *                             online arrangement.
 *
 * It must say what the API does, so it changes on the same day as the API's
 * MEETING_ROOM_PROVIDER (see docs/SUA-DEPLOYMENT.md). An unknown value fails
 * the build rather than publishing a guess.
 */
export function resolveOnlineRooms(env = {}) {
  const raw = (env.SITE_ONLINE_LESSON_ROOMS ?? '').trim();
  if (!raw) return 'tutor';
  if (raw === 'tutor' || raw === 'sua') return raw;
  throw new Error(`SITE_ONLINE_LESSON_ROOMS must be "tutor" or "sua" (got "${raw}")`);
}

/** The two FAQ answers that depend on who provides the room. HTML, already escaped. */
export function onlineLessonFaq(rooms) {
  const sua = rooms === 'sua';
  return [
    [
      'How do online lessons work?',
      sua
        ? 'Sua sets up a private Google Meet room for each online arrangement. It appears on every online lesson in the app, for you and the tutor, so nobody has to send a link. Lessons are not recorded, and we close the room when the arrangement ends.'
        : 'The tutor adds a link to their own Google Meet, Zoom or Microsoft Teams room, and it appears on every online lesson in the app, for you and the tutor. Sua accepts links to those three services only, and stops showing a link once the arrangement ends.',
    ],
    [
      'Can my child take the lesson on their own device?',
      sua
        ? 'For an online lesson, yes. You send them a one-time join link: it opens the Google Meet room, and they need no Sua account and no Google account &mdash; just their first name. In-person check-in stays with you, on your phone.'
        : 'For an online lesson, yes. You send them a one-time join link and they need no account and no password. In-person check-in stays with you, on your phone.',
    ],
  ];
}

/**
 * `og:title` without the brand. Meta's WhatsApp spec asks for the title of the
 * content "without any branding": the brand travels as `og:site_name` and in
 * the picture itself. The page's <title> keeps it, for tabs and search results.
 */
export function unbrandedTitle(title) {
  const bare = title.replace(/^Sua\s+—\s+/, '').replace(/\s+—\s+Sua$/, '').trim();
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/**
 * The tags a link preview is built from.
 *
 * @param siteUrl from resolveSiteUrl; null emits only what needs no address.
 * @param path the page's path from the site root ('' for the landing page), or
 *   null for a page with no single address — the 404, which a host serves at
 *   every unknown URL, so a canonical naming one of them would be a lie.
 * @param imageVersion a hash of the image's bytes. Facebook caches preview
 *   images by URL and says a replaced image needs a new one, so the URL changes
 *   exactly when the picture does — and the old URL still resolves.
 *
 * The twitter:* tags are written out rather than left to fall back to og:*.
 * The fallback is long-standing, but X's card documentation has gone from
 * docs.x.com, so nothing current promises it.
 */
export function previewTags({ title, description, siteUrl = null, path = null, imageVersion = null }) {
  const prop = (p, v) => `<meta property="${p}" content="${esc(v)}">`;
  const name = (n, v) => `<meta name="${n}" content="${esc(v)}">`;
  const heading = unbrandedTitle(title);
  const tags = [
    prop('og:site_name', 'Sua'),
    prop('og:type', 'website'),
    prop('og:title', heading),
    prop('og:description', description),
  ];
  const twitter = [name('twitter:title', heading), name('twitter:description', description)];
  if (!siteUrl) return [...tags, name('twitter:card', 'summary'), ...twitter].join('\n');

  if (path !== null) {
    const url = `${siteUrl}/${path}`;
    tags.push(prop('og:url', url), `<link rel="canonical" href="${esc(url)}">`);
  }
  const image = `${siteUrl}/assets/${OG_CARD.file}${imageVersion ? `?v=${imageVersion}` : ''}`;
  tags.push(
    prop('og:image', image),
    prop('og:image:type', OG_CARD.type),
    prop('og:image:width', String(OG_CARD.width)),
    prop('og:image:height', String(OG_CARD.height)),
    prop('og:image:alt', OG_CARD.alt),
  );
  return [
    ...tags,
    name('twitter:card', 'summary_large_image'),
    ...twitter,
    name('twitter:image', image),
    name('twitter:image:alt', OG_CARD.alt),
  ].join('\n');
}

/**
 * @param depth how many directories deep the page sits, so relative links work
 *   on any static host without needing absolute URLs or a configured base.
 * @param home this IS the landing page, so its own section anchors can stay
 *   bare (`#how`): a jump within the document, no reload.
 * @param absolute root-relative links (`/assets/…`) instead. For the 404 page
 *   only: a host serves it for ANY unknown URL, nested ones like `/a/b/c`
 *   included, and from there every relative link resolves under a directory
 *   that does not exist — the page would arrive with no fonts, no logo and a
 *   nav that leads nowhere.
 * @param subnav section anchors for the sticky second bar; landing page only.
 * @param ctaBar the sticky bottom button shown on small screens.
 * @param path / site for the link-preview tags — see previewTags().
 */
export function page({
  title,
  description,
  body,
  depth = 0,
  home = false,
  absolute = false,
  active = '',
  subnav = null,
  ctaBar = null,
  path = null,
  site = { url: null, imageVersion: null },
}) {
  // Where the site root is, seen from this page. Never the empty string: an
  // empty href is a link to the page you are already on, which is how the logo
  // on the help page used to fail to go home.
  const root = absolute ? '/' : depth ? '../'.repeat(depth) : './';
  // A section only exists on the landing page. Anywhere else the link has to
  // go there first, or "How it works" on the help page silently does nothing.
  const section = (id) => (home ? `#${id}` : `${root}#${id}`);
  const to = (href) => (href.startsWith('#') ? section(href.slice(1)) : `${root}${href}`);

  const nav = NAV.map(
    ([href, label]) =>
      `<a href="${to(href)}"${active === label ? ' aria-current="page"' : ''}>${esc(label)}</a>`,
  ).join('');

  const sub = subnav
    ? `<div class="subnav"><div class="wrap subnav-in">
         <span class="here">${esc(subnav.here)}</span>
         <nav>${subnav.links.map(([h, l]) => `<a href="${h}">${esc(l)}</a>`).join('')}</nav>
       </div></div>`
    : '';

  const bar = ctaBar
    ? `<div class="cta-bar"><a class="btn btn-accent" href="${ctaBar.href}">${esc(ctaBar.label)}</a></div>`
    : '';

  const up = root;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0C1A14">
${previewTags({ title, description, siteUrl: site.url, path, imageVersion: site.imageVersion })}
<link rel="icon" href="${up}assets/favicon.png">
<link rel="preload" href="${up}assets/fonts/hanken-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${up}assets/fonts/bricolage-grotesque-latin.woff2" as="font" type="font/woff2" crossorigin>
<style>${styleFor(up)}</style>
</head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav"><div class="wrap nav-in">
  <a class="brand" href="${root}"><img src="${up}assets/sua-mark.png" alt="" width="26" height="26"> Sua</a>
  <nav class="nav-links">${nav}</nav>
  <div class="nav-cta"><a class="btn btn-sm btn-white" href="${section('apps')}">Get the app</a></div>
</div></header>
${sub}
<main id="main">
${body}
</main>
${bar}
<footer class="foot"><div class="wrap">
  <div class="foot-grid">
    <div>
      <span class="brand"><img src="${up}assets/sua-mark.png" alt="" width="26" height="26"> Sua</span>
      <p class="blurb">Verified home tutoring for Ghanaian families. Built in Accra by Nesisoft.</p>
    </div>
    <div><h4>Sua</h4><ul>
      <li><a href="${section('how')}">How it works</a></li>
      <li><a href="${section('money')}">Your money</a></li>
      <li><a href="${section('safety')}">Child safety</a></li>
      <li><a href="${section('apps')}">Get the app</a></li>
    </ul></div>
    <div><h4>Legal</h4><ul>
      ${FOOTER_LEGAL.map(([slug, label]) => `<li><a href="${up}legal/${slug}.html">${esc(label)}</a></li>`).join('\n      ')}
    </ul></div>
    <div><h4>Support</h4><ul>
      <li><a href="${up}help.html">Help and contact</a></li>
      <li><a href="${up}help.html">Report a concern</a></li>
      <li><a href="${up}delete-account.html">Delete your account</a></li>
    </ul></div>
  </div>
  <div class="foot-base">
    <span>&copy; ${new Date().getUTCFullYear()} Nesisoft</span>
    <span class="spacer">Built for Ghana</span>
  </div>
</div></footer>
</body></html>`;
}
