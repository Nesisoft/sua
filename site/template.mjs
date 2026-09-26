/**
 * The page shell every site page shares.
 *
 * Self-contained: the CSS is inlined and there is no framework, no bundler and
 * no runtime dependency. That is deliberate for what this site is for — the
 * store-required Privacy and Support URLs have to render for a reviewer, a
 * crawler and a cheap phone on a bad connection, with or without JavaScript.
 *
 * Colours are the brand tokens used across the apps and the API's own public
 * pages (green #0F6B4F, warm cream ground), with a dark scheme to match.
 */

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

const STYLE = `
:root {
  --ground:#F6F4EE; --surface:#fff; --ink:#131E19; --muted:#5E6E66; --rule:#E0DDD3;
  --brand:#0F6B4F; --brandInk:#fff; --accent:#E0A33B; --soft:#EEF3F0;
}
@media (prefers-color-scheme: dark) {
  :root { --ground:#101713; --surface:#18211D; --ink:#E7ECE8; --muted:#98A79F; --rule:#26312B;
          --brand:#57B491; --brandInk:#08120D; --accent:#E0A33B; --soft:#16211C; }
}
* { box-sizing:border-box; }
html { scroll-behavior:smooth; }
body { margin:0; background:var(--ground); color:var(--ink);
       font:17px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
a { color:var(--brand); }
.wrap { max-width:60rem; margin:0 auto; padding:0 1.25rem; }
header.site { border-bottom:1px solid var(--rule); background:var(--surface); }
header.site .wrap { display:flex; align-items:center; gap:1rem; padding-top:.9rem; padding-bottom:.9rem; flex-wrap:wrap; }
.logo { display:flex; align-items:center; gap:.6rem; text-decoration:none; color:var(--ink); font-weight:700; }
.logo img { height:28px; width:auto; display:block; }
header.site nav { margin-left:auto; display:flex; gap:1.1rem; font-size:.95rem; }
header.site nav a { color:var(--muted); text-decoration:none; }
header.site nav a:hover { color:var(--brand); }
main { padding:2.5rem 0 3.5rem; }
h1 { font-size:2.3rem; line-height:1.15; letter-spacing:-.025em; margin:0 0 .75rem; }
h2 { font-size:1.4rem; line-height:1.25; letter-spacing:-.015em; margin:2.25rem 0 .6rem; }
h3 { font-size:1.1rem; margin:1.6rem 0 .4rem; }
h4 { font-size:1rem; margin:1.2rem 0 .3rem; }
p { margin:0 0 1rem; }
ul { margin:0 0 1rem; padding-left:1.2rem; }
li { margin:.25rem 0; }
blockquote { margin:1rem 0; padding:.85rem 1rem; background:var(--soft);
             border-left:3px solid var(--brand); border-radius:0 12px 12px 0; color:var(--muted); }
hr { border:0; border-top:1px solid var(--rule); margin:2rem 0; }
code { background:var(--soft); padding:.1rem .35rem; border-radius:6px; font-size:.92em; }
.table-wrap { overflow-x:auto; margin:0 0 1.25rem; }
table { border-collapse:collapse; width:100%; font-size:.95rem; }
th, td { text-align:left; padding:.6rem .7rem; border-bottom:1px solid var(--rule); vertical-align:top; }
th { color:var(--muted); font-weight:600; white-space:nowrap; }
.lede { font-size:1.15rem; color:var(--muted); margin:0 0 1.75rem; max-width:44rem; }
.card { background:var(--surface); border:1px solid var(--rule); border-radius:18px; padding:1.4rem 1.3rem; }
.grid { display:grid; gap:1rem; grid-template-columns:repeat(auto-fit,minmax(16rem,1fr)); margin:1.25rem 0 0; }
.btn { display:inline-flex; align-items:center; gap:.5rem; border-radius:14px; padding:.8rem 1.15rem;
       font-weight:600; text-decoration:none; background:var(--brand); color:var(--brandInk); border:0; }
.btn.ghost { background:transparent; color:var(--brand); border:1px solid var(--rule); }
.btn[aria-disabled="true"] { background:var(--soft); color:var(--muted); cursor:default; }
.btns { display:flex; flex-wrap:wrap; gap:.7rem; margin:.4rem 0 0; }
.eyebrow { font-weight:700; letter-spacing:.14em; text-transform:uppercase;
           font-size:.72rem; color:var(--brand); margin:0 0 .6rem; }
.meta { color:var(--muted); font-size:.9rem; margin:0 0 1.5rem; }
.note { background:var(--soft); border-radius:14px; padding:1rem 1.1rem; margin:1.25rem 0; color:var(--muted); }
footer.site { border-top:1px solid var(--rule); background:var(--surface); padding:1.75rem 0; color:var(--muted); font-size:.92rem; }
footer.site .wrap { display:flex; flex-wrap:wrap; gap:1rem 1.6rem; align-items:center; }
footer.site a { color:var(--muted); text-decoration:none; }
footer.site a:hover { color:var(--brand); }
footer.site .spacer { margin-left:auto; }
@media (max-width:40rem) { h1 { font-size:1.85rem; } main { padding:1.75rem 0 2.5rem; } }
`;

/**
 * @param depth how many directories deep the page sits, so relative links work
 *   on any static host without needing absolute URLs or a configured base.
 */
export function page({ title, description, body, depth = 0, active = '' }) {
  const up = '../'.repeat(depth);
  const nav = [
    ['', 'Home'],
    ['legal/', 'Legal'],
    ['help.html', 'Help'],
  ]
    .map(
      ([href, label]) =>
        `<a href="${up}${href}"${active === label ? ' aria-current="page"' : ''}>${label}</a>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="icon" href="${up}assets/favicon.png">
<style>${STYLE}</style>
</head><body>
<header class="site"><div class="wrap">
  <a class="logo" href="${up}"><img src="${up}assets/sua-mark.png" alt=""> Sua</a>
  <nav>${nav}</nav>
</div></header>
<main><div class="wrap">
${body}
</div></main>
<footer class="site"><div class="wrap">
  <span>&copy; Nesisoft &middot; Sua</span>
  <a href="${up}legal/terms.html">Terms</a>
  <a href="${up}legal/privacy.html">Privacy</a>
  <a href="${up}legal/child-safety.html">Child safety</a>
  <a href="${up}help.html">Help</a>
  <span class="spacer">Built for Ghana</span>
</div></footer>
</body></html>`;
}
