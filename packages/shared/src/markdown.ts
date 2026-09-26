/**
 * A deliberately tiny markdown → HTML renderer for the published legal
 * documents, shared by the API (which serves them at /legal/:type) and the
 * public site (which builds the same files into static pages).
 *
 * It lives here because two renderers over one source is exactly the
 * hand-maintained-copy shape this codebase keeps having to fix: the site and the
 * API would publish the same document rendered two different ways, and only one
 * of them would carry the hard-won safety properties below.
 *
 * It renders only the subset the policies actually use — headings, paragraphs,
 * lists, tables, blockquotes, horizontal rules and a little inline formatting —
 * and escapes everything first, so the markdown source can never inject markup.
 *
 * ⚠️ Every branch MUST advance the cursor. These documents are served from a
 * PUBLIC unauthenticated endpoint, so a branch that can fail to consume a line
 * is a denial of service, not a formatting bug. That is not hypothetical: a
 * table-separator check written as `startsWith('|---')` did not match the
 * documents' `| --- | --- |`, the table fell through to the paragraph branch,
 * and the renderer spun for 292 seconds.
 */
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
