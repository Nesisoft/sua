import { escapeHtml, renderMarkdown } from './markdown';

/**
 * The renderer is small and hand-written, so the risk isn't wrong formatting —
 * it's a branch that fails to consume a line and spins forever. The legal pages
 * it renders are PUBLIC, so these run with a tight timeout: a hang here is a
 * denial of service, and a test that hangs should FAIL rather than stall CI.
 */
describe('markdown renderer', () => {
  it('renders a table whose separator has spaces', () => {
    // The exact shape the policy docs use. A stricter `startsWith('|---')` check
    // missed it, fell through to the paragraph branch, consumed nothing, and hung
    // for 292 seconds.
    const html = renderMarkdown('| Data | Why |\n| --- | --- |\n| Phone | Sign-in |');
    expect(html).toContain('<th>Data</th>');
    expect(html).toContain('<td>Phone</td>');
  }, 2000);

  it('always makes progress, whatever it is handed', () => {
    const nasty = ['| orphan pipe row', '|', '> ', '   - ', '#', '|---|', ''].join('\n');
    expect(() => renderMarkdown(nasty)).not.toThrow();
  }, 2000);

  it('escapes HTML rather than passing it through', () => {
    const html = renderMarkdown('A <script>alert(1)</script> line');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
  }, 2000);

  it('escapes before applying inline formatting, so markup cannot be injected', () => {
    expect(renderMarkdown('**<img onerror=x>**')).toContain('<strong>&lt;img onerror=x&gt;</strong>');
    expect(escapeHtml(`<&">'`)).toBe('&lt;&amp;&quot;&gt;&#39;');
  }, 2000);

  it('renders the documented subset', () => {
    const html = renderMarkdown('# Title\n\nSome **bold** text.\n\n- one\n- two\n\n> note\n\n---');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<blockquote>note</blockquote>');
    expect(html).toContain('<hr>');
  }, 2000);
});
