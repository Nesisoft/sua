import { renderJoinPage, renderJoinScript } from './join-page';

/**
 * The join page's script is emitted from a TypeScript template literal, so every
 * backslash in it is eaten once before the browser sees it. That is not a
 * theoretical hazard: a `/^https?:\/\//i` guard written here arrives as
 * `/^https?:///i`, which the browser reads as a regex followed by a line
 * comment — valid JavaScript that silently accepts every link, including
 * `javascript:`, on a PUBLIC unauthenticated page that writes the value to an
 * anchor's href.
 *
 * So these tests do not read the source; they RUN it, the way a browser would.
 */

type El = {
  className: string;
  textContent: string;
  href: string;
  disabled: boolean;
  addEventListener(event: string, handler: () => void): void;
};

interface RunResult {
  el(id: string): El;
  fetchCalls: Array<{ url: string; body: unknown }>;
}

async function runJoinScript(opts: {
  pathname: string;
  ok?: boolean;
  body?: unknown;
  reject?: boolean;
}): Promise<RunResult> {
  const els = new Map<string, El>();
  let click: (() => void) | undefined;

  const el = (id: string): El => {
    let found = els.get(id);
    if (!found) {
      found = {
        // As the page ships it: the Google Meet note starts hidden.
        className: id === 'meetnote' ? 'hide' : '',
        textContent: '',
        href: '',
        disabled: false,
        addEventListener: (event, handler) => {
          if (id === 'go' && event === 'click') click = handler;
        },
      };
      els.set(id, found);
    }
    return found;
  };

  const fetchCalls: Array<{ url: string; body: unknown }> = [];
  const fetchStub = (url: string, init: { body: string }) => {
    fetchCalls.push({ url, body: JSON.parse(init.body) });
    if (opts.reject) return Promise.reject(new Error('network down'));
    return Promise.resolve({
      ok: opts.ok ?? true,
      json: () => Promise.resolve(opts.body ?? {}),
    });
  };

  const windowStub = { location: { pathname: opts.pathname } };
  const documentStub = { getElementById: (id: string) => el(id) };

  const run = new Function('window', 'document', 'fetch', renderJoinScript());
  run(windowStub, documentStub, fetchStub);

  expect(click).toBeDefined();
  click!();
  // Flush the fetch promise chain.
  await new Promise((resolve) => setTimeout(resolve, 0));

  return { el, fetchCalls };
}

describe('join page script', () => {
  it('is syntactically valid JavaScript', () => {
    expect(() => new Function('window', 'document', 'fetch', renderJoinScript())).not.toThrow();
  });

  it('posts the code taken from the URL, never interpolated into the script', async () => {
    const { fetchCalls } = await runJoinScript({
      pathname: '/join/ABCD-EFGH',
      body: { bothJoined: false },
    });
    expect(fetchCalls).toEqual([
      { url: '/sessions/student-join', body: { code: 'ABCD-EFGH' } },
    ]);
    expect(renderJoinScript()).not.toContain('ABCD-EFGH');
  });

  it('opens an https meeting room', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      body: { bothJoined: true, externalLink: 'https://meet.google.com/abc-defg-hij' },
    });
    expect(el('room').href).toBe('https://meet.google.com/abc-defg-hij');
    expect(el('room').className).toBe('btn');
    expect(el('msg').textContent).toContain('joined too');
  });

  it('tells a child they need no Google account, for a Google Meet room only', async () => {
    const meet = await runJoinScript({
      pathname: '/join/CODE',
      body: { externalLink: 'https://meet.google.com/abc-defg-hij' },
    });
    expect(meet.el('meetnote').className).toBe('');
    const zoom = await runJoinScript({
      pathname: '/join/CODE',
      body: { externalLink: 'https://zoom.us/j/98765432101' },
    });
    expect(zoom.el('meetnote').className).toBe('hide');
  });

  it('accepts the scheme case-insensitively', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      body: { externalLink: 'HTTPS://meet.google.com/abc' },
    });
    expect(el('room').href).toBe('HTTPS://meet.google.com/abc');
  });

  it('REFUSES a javascript: link and says no room was shared', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      body: { externalLink: 'javascript:alert(document.cookie)' },
    });
    expect(el('room').href).toBe('');
    expect(el('room').className).toBe('');
    expect(el('msg').textContent).toContain('lesson link is not ready yet');
  });

  it('refuses a scheme that merely contains http, and a non-string', async () => {
    for (const externalLink of [
      'data:text/html,<script>alert(1)</script>',
      'nothttps://evil.example',
      ' javascript:alert(1)',
      42,
      null,
    ]) {
      const { el } = await runJoinScript({ pathname: '/join/CODE', body: { externalLink } });
      expect(el('room').href).toBe('');
      expect(el('msg').textContent).toContain('lesson link is not ready yet');
    }
  });

  it('shows the server message when the code is spent', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      ok: false,
      body: { message: 'Invalid or expired join code' },
    });
    expect(el('failed').className).toBe('');
    expect(el('err').textContent).toBe('Invalid or expired join code');
  });

  it('keeps the join button after a refusal, so an early tap can be retried', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      ok: false,
      body: { message: 'Check-in opens today at 3:45pm, 15 minutes before the lesson starts.' },
    });
    expect(el('err').textContent).toContain('Check-in opens');
    expect(el('start').className).not.toBe('hide');
    expect(el('go').disabled).toBe(false);
    expect(el('go').textContent).toBe('Try again');
  });

  it('joins the array Nest sends for validation errors', async () => {
    const { el } = await runJoinScript({
      pathname: '/join/CODE',
      ok: false,
      body: { message: ['code must be a string', 'code should not be empty'] },
    });
    expect(el('err').textContent).toBe('code must be a string, code should not be empty');
  });
});

describe('join page markup', () => {
  it('escapes the code into the page and loads the script from its own origin', () => {
    const html = renderJoinPage('<script>alert(1)</script>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    // helmet's CSP is script-src 'self' — an inline <script> is silently blocked.
    expect(html).toContain('/join/app.js');
  });
});
