import {
    PAY_RETURN_SCHEME,
    paymentReturnUrl,
    renderPayReturnPage,
    renderPayReturnScript,
} from './pay-return-page';

/**
 * The hand-off script is emitted from a TypeScript template literal, so every
 * backslash in it is eaten once before a browser ever sees it. That is not a
 * theoretical hazard — a regex guard written that way shipped broken on the
 * student join page, and a *parse* check could not have caught it because the
 * mangled result was still valid JavaScript.
 *
 * So these tests do not read the source; they RUN it, the way a browser would.
 */

interface El {
    className: string;
    href: string;
    setAttribute(name: string, value: string): void;
}

interface RunResult {
    /** Where the script tried to send the browser, or '' if it did not. */
    navigatedTo: string;
    open: El;
    fallback: El;
}

function runReturnScript(pathname: string, opts: { navigationThrows?: boolean } = {}): RunResult {
    // Both start hidden in the markup — asserted below, so this fake cannot drift
    // from the page it stands in for.
    const make = (): El => {
        const el: El = {
            className: 'hide',
            href: '',
            setAttribute(name, value) {
                if (name === 'href') el.href = value;
            },
        };
        return el;
    };
    const els: Record<string, El> = { open: make(), fallback: make() };

    let navigatedTo = '';
    const location: { pathname: string; href: string } = { pathname, href: '' };
    const windowStub = {
        location: new Proxy(location, {
            set(target, prop, value: string) {
                if (prop === 'href') {
                    if (opts.navigationThrows) throw new Error('blocked');
                    navigatedTo = value;
                    return true;
                }
                return Reflect.set(target, prop, value);
            },
        }),
    };
    const documentStub = { getElementById: (id: string) => els[id] ?? null };

    const run = new Function('window', 'document', renderPayReturnScript());
    run(windowStub, documentStub);
    return { navigatedTo, open: els.open, fallback: els.fallback };
}

const UUID = '3f1a5b2c-9d4e-4f6a-8b7c-1d2e3f4a5b6c';

describe('payment return page', () => {
    it('hands a well-formed payment id off to the parent app', () => {
        const r = runReturnScript(`/pay/${UUID}`);
        expect(r.navigatedTo).toBe(`${PAY_RETURN_SCHEME}://pay/${UUID}`);
        expect(r.open.href).toBe(`${PAY_RETURN_SCHEME}://pay/${UUID}`);
        expect(r.open.className).toBe('btn');
    });

    it('still offers the manual button when the browser blocks the automatic hop', () => {
        // Some browsers only follow an unknown scheme from a real tap. The button is
        // the whole recovery, so a thrown navigation must not take it down with it.
        const r = runReturnScript(`/pay/${UUID}`, { navigationThrows: true });
        expect(r.open.href).toBe(`${PAY_RETURN_SCHEME}://pay/${UUID}`);
        expect(r.open.className).toBe('btn');
    });

    it('always shows the "nothing happened" fallback text', () => {
        // Whether or not the hop works, the parent must be able to see how to finish
        // by hand — the page cannot tell whether the app actually opened.
        expect(runReturnScript(`/pay/${UUID}`).fallback.className).toBe('');
        expect(runReturnScript('/pay/').fallback.className).toBe('');
        // …and it is hidden until the script runs, so a browser with JavaScript off
        // does not lead with "nothing happened?".
        expect(renderPayReturnPage()).toContain('id="fallback" class="hide"');
    });

    it('tolerates a trailing slash', () => {
        expect(runReturnScript(`/pay/${UUID}/`).navigatedTo).toBe(`${PAY_RETURN_SCHEME}://pay/${UUID}`);
    });

    it.each([
        ['javascript:alert(1)', 'a scheme'],
        ['../../evil', 'a traversal'],
        ['id with spaces', 'whitespace'],
        ['abc?x=1', 'a query'],
        ['<script>', 'markup'],
    ])('refuses to open %s (%s) as a payment id', (bad) => {
        const r = runReturnScript(`/pay/${bad}`);
        expect(r.navigatedTo).toBe('');
        expect(r.open.className).toBe('hide');
    });

    it('refuses an absurdly long id rather than building a giant URL', () => {
        const r = runReturnScript(`/pay/${'a'.repeat(200)}`);
        expect(r.navigatedTo).toBe('');
        expect(r.open.className).toBe('hide');
    });

    it('says nothing about the payment — no amount, no status, no booking', () => {
        // The page is reached by an unauthenticated browser that anyone can point
        // here. Whether the charge succeeded is decided by the signed webhook and by
        // the payer-restricted reconcile, never announced in public HTML.
        const html = renderPayReturnPage();
        for (const leak of ['GH₵', 'amount', 'succeeded', 'failed', 'booking fee', 'escrow']) {
            expect(html.toLowerCase()).not.toContain(leak.toLowerCase());
        }
    });

    it('interpolates nothing into the HTML, so there is no injection surface', () => {
        // renderPayReturnPage takes no arguments by design: the id travels in the
        // URL the script reads, never into the markup.
        expect(renderPayReturnPage()).toBe(renderPayReturnPage());
        expect(renderPayReturnPage).toHaveLength(0);
    });

    it('loads its behaviour from a same-origin file, not an inline script', () => {
        // helmet's default CSP is `script-src 'self'` — an inline <script> is
        // silently blocked and the page would just sit there.
        const html = renderPayReturnPage();
        expect(html).toContain('<script src="/pay/app.js"></script>');
        expect(html).toContain('id="open" class="btn hide"');
        expect(html).not.toMatch(/<script>[^<]/);
    });
});

describe('paymentReturnUrl', () => {
    it('builds from the request origin when nothing is configured', () => {
        expect(paymentReturnUrl(UUID, { origin: 'https://sua-api-poeu.onrender.com' })).toBe(
            `https://sua-api-poeu.onrender.com/pay/${UUID}`,
        );
    });

    it('prefers the configured base, so the return can move to a real domain', () => {
        expect(
            paymentReturnUrl(UUID, { configured: 'https://sua.gh/pay', origin: 'https://sua-api-poeu.onrender.com' }),
        ).toBe(`https://sua.gh/pay/${UUID}`);
    });

    it('puts the id in the path, never a query parameter', () => {
        // The gateway appends its own ?reference=…&trxref=… on redirect; a path
        // segment survives however it chooses to join them.
        const url = paymentReturnUrl(UUID, { origin: 'https://example.test' }) as string;
        expect(url).not.toContain('?');
        expect(url.endsWith(`/${UUID}`)).toBe(true);
    });

    it('tolerates trailing slashes and stray whitespace on either source', () => {
        expect(paymentReturnUrl(UUID, { configured: '  https://sua.gh/pay//  ' })).toBe(
            `https://sua.gh/pay/${UUID}`,
        );
        expect(paymentReturnUrl(UUID, { origin: 'https://example.test/' })).toBe(
            `https://example.test/pay/${UUID}`,
        );
    });

    it('returns undefined rather than a relative URL when it has neither', () => {
        // A relative callback is not something the gateway can redirect to; better
        // it falls back to its own completion page, which is the old behaviour.
        expect(paymentReturnUrl(UUID, {})).toBeUndefined();
        expect(paymentReturnUrl(UUID, { configured: '   ', origin: '' })).toBeUndefined();
    });
});
