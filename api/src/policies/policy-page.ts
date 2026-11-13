import type { PolicyDocumentDto, PolicySummaryDto } from '@sua/shared';
import { escapeHtml, renderMarkdown } from '@sua/shared';

/** A version from the DTO is an ISO date, but it is still escaped and encoded. */
function versionHref(type: string, version?: string): string {
  const base = `/legal/${encodeURIComponent(type)}`;
  return version ? `${base}?version=${encodeURIComponent(version)}` : base;
}

/**
 * The line above the document. A superseded version says so plainly and links
 * to the one in force: someone who follows a link to the text they agreed to
 * must not mistake it for today's terms.
 */
function versionNotice(doc: PolicyDocumentDto): string {
  if (doc.current) return `<p class="version">Version ${escapeHtml(doc.version)}</p>`;
  return `<p class="superseded" role="note"><strong>This is an earlier version (${escapeHtml(doc.version)}).</strong>
It was replaced by version ${escapeHtml(doc.currentVersion)}.
<a href="${versionHref(doc.type)}">Read the current version</a>.</p>`;
}

function earlierVersions(doc: PolicyDocumentDto): string {
  const others = doc.previousVersions.filter((v) => v !== doc.version);
  const links = [
    ...others.map((v) => `<a href="${versionHref(doc.type, v)}">${escapeHtml(v)}</a>`),
    ...(doc.current ? [] : [`<a href="${versionHref(doc.type)}">${escapeHtml(doc.currentVersion)} (current)</a>`]),
  ];
  if (!links.length) return '';
  return `<hr><p class="version">Other versions of this document: ${links.join(' &middot; ')}</p>`;
}

/** Sua brand-aligned, self-contained, readable on a phone, light + dark. */
export function renderPolicyPage(
  doc: PolicyDocumentDto | null,
  all: PolicySummaryDto[],
): string {
  const nav = all
    .map(
      (p) =>
        `<a href="/legal/${p.type}"${doc?.type === p.type ? ' class="on"' : ''}>${escapeHtml(p.title)}</a>`,
    )
    .join('');

  const main = doc
    ? `${versionNotice(doc)}${renderMarkdown(doc.body)}${earlierVersions(doc)}`
    : `<h1>Sua legal</h1><p>Choose a document above.</p>`;

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc?.title ?? 'Sua legal')}</title>
<style>
  :root {
    --ground:#F6F4EE; --surface:#fff; --ink:#131E19; --muted:#5E6E66;
    --rule:#E0DDD3; --brand:#0F6B4F; --code:#EDEAE1;
  }
  @media (prefers-color-scheme: dark) {
    :root { --ground:#101713; --surface:#18211D; --ink:#E7ECE8; --muted:#98A79F;
            --rule:#26312B; --brand:#57B491; --code:#202B25; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--ground); color:var(--ink); line-height:1.65;
         font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
         padding:2rem 1.1rem 5rem; }
  main { max-width:44rem; margin:0 auto; }
  nav { display:flex; gap:1.2rem; flex-wrap:wrap; padding-bottom:1rem;
        border-bottom:2px solid var(--brand); margin-bottom:2rem; }
  nav a { color:var(--muted); text-decoration:none; font-weight:600; font-size:.92rem; }
  nav a.on, nav a:hover { color:var(--brand); }
  h1 { font-size:clamp(1.8rem,5vw,2.4rem); line-height:1.15; margin:0 0 .5rem; letter-spacing:-.02em; }
  h2 { font-size:1.3rem; margin:2.2rem 0 .6rem; letter-spacing:-.01em; }
  h3 { font-size:1.05rem; margin:1.6rem 0 .4rem; }
  p, li { color:var(--ink); }
  .version { color:var(--muted); font-size:.88rem; margin:0 0 2rem; }
  .superseded { background:var(--surface); border-left:4px solid #C2410C; padding:.8rem 1rem;
                margin:0 0 2rem; font-size:.95rem; }
  ul { padding-left:1.2rem; }
  li { margin:.3rem 0; }
  blockquote { border-left:3px solid var(--brand); margin:1.5rem 0; padding:.6rem 0 .6rem 1rem;
               color:var(--muted); background:var(--surface); }
  code { background:var(--code); padding:.1em .35em; border-radius:3px; font-size:.9em; }
  hr { border:0; border-top:1px solid var(--rule); margin:2.5rem 0; }
  .table-wrap { overflow-x:auto; margin:1.2rem 0; }
  table { border-collapse:collapse; width:100%; font-size:.94rem; }
  th, td { text-align:left; padding:.6rem .7rem; border-bottom:1px solid var(--rule); vertical-align:top; }
  th { color:var(--muted); font-size:.82rem; text-transform:uppercase; letter-spacing:.05em; }
</style>
</head><body><main>
<nav>${nav}</nav>
${main}
</main></body></html>`;
}
