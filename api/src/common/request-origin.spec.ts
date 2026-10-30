import type { Request } from 'express';
import { requestOrigin } from './request-origin';

/**
 * Six features build an absolute URL out of this — the child's join page, the
 * payment return, KYC and profile photos, booking and escrow checkout, the
 * inbox. Every one of them is a link someone opens in a browser, and a wrong
 * scheme fails silently: `http://` behind Render's proxy is a link a browser
 * refuses to treat as secure, and nothing in the app would ever report it.
 */
const req = (headers: Record<string, string | string[]>, protocol = 'http') =>
    ({ headers, protocol }) as unknown as Request;

describe('requestOrigin', () => {
    it('prefers the proxy headers over the socket, so a link is https behind Render', () => {
        expect(
            requestOrigin(req({ host: 'internal:3000', 'x-forwarded-host': 'sua-api-poeu.onrender.com', 'x-forwarded-proto': 'https' })),
        ).toBe('https://sua-api-poeu.onrender.com');
    });

    it('takes the FIRST hop of a chained x-forwarded-proto', () => {
        // Several proxies append rather than replace. The client-facing hop is the
        // one that decides whether the browser saw TLS, and it comes first.
        expect(requestOrigin(req({ host: 'api.example', 'x-forwarded-proto': 'https, http' })))
            .toBe('https://api.example');
        expect(requestOrigin(req({ host: 'api.example', 'x-forwarded-proto': ['https', 'http'] })))
            .toBe('https://api.example');
    });

    it('falls back to the socket protocol with no proxy, so localhost works unconfigured', () => {
        expect(requestOrigin(req({ host: '127.0.0.1:3000' }))).toBe('http://127.0.0.1:3000');
    });

    it('assumes https when nothing says otherwise rather than emitting an insecure link', () => {
        expect(requestOrigin({ headers: { host: 'api.example' } } as unknown as Request))
            .toBe('https://api.example');
    });

    it('returns undefined with no host at all', () => {
        // Callers must then omit the URL entirely — never invent a host, and never
        // fall back to a relative path a client on another origin cannot resolve.
        expect(requestOrigin(req({}))).toBeUndefined();
    });
});
