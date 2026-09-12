import type { PolicyDocumentDto, PolicySummaryDto } from '@sua/shared';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Inline formatting, applied AFTER escaping so the markdown source can never
 * inject markup. Only the subset the policies actually use.
 */
function inline(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

/** `| --- | --- |` with any spacing. */
function isTableSeparator(line: string | undefined): boolean {
  return !!line && /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
}

/**
 * A deliberately tiny markdown renderer.
 *
 * The alternative is a dependency, and this exists to render two files we
 * control that use a known subset: headings, paragraphs, lists, tables,
 * blockquotes and horizontal rules. Everything is HTML-escaped first.
 *
 * Every branch MUST advance `i`. This endpoint is public, so a branch that can
 * fail to consume a line is a denial of service, not a formatting bug.
 */
export function renderMarkdown(md: string): string {
  const out: string[] = [];
  const lines = md.split(/\r?\n/);
  let i = 0;
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      closeList();
      i++;
      continue;
    }

    // table: | a | b |  /  | --- | --- |
    if (line.trimStart().startsWith('|') && isTableSeparator(lines[i + 1])) {
      closeList();
      const cells = (row: string) =>
        row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('|')) {
        body.push(cells(lines[i]));
        i++;
      }
      out.push('<div class="table-wrap"><table><thead><tr>');
      out.push(head.map((h) => `<th>${inline(h)}</th>`).join(''));
      out.push('</tr></thead><tbody>');
      for (const row of body) {
        out.push(`<tr>${row.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      }
      out.push('</tbody></table></div>');
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`);
      i++;
      continue;
    }

    if (line.startsWith('>')) {
      closeList();
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeList();
      out.push('<hr>');
      i++;
      continue;
    }

    closeList();
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^([#>|]|\s*[-*]\s)/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    if (para.length === 0) {
      // Nothing matched and nothing was consumed. Without this the cursor never
      // advances and the renderer spins forever — on a PUBLIC endpoint, so it is
      // a denial of service, not just a bug. Always make progress.
      out.push(`<p>${inline(lines[i])}</p>`);
      i++;
      continue;
    }
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  closeList();
  return out.join('\n');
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
    ? `<p class="version">Version ${escapeHtml(doc.version)}</p>${renderMarkdown(doc.body)}`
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
