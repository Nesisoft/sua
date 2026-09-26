/**
 * Where the gateway sends a parent's browser after hosted checkout.
 *
 * Until now Sua passed no `callback_url` at all, so the browser simply sat on
 * Paystack's "payment complete" page and the only way back was for the parent to
 * find the app themselves and tap "I've paid — re-check". This page makes the
 * return the normal path and leaves that button as the fallback it was always
 * meant to be.
 *
 * Three constraints shape it:
 *
 * 1. **A callback is a routing hint, not proof of payment.** Anyone can point a
 *    browser here. The page therefore reveals NOTHING — no amount, no status, no
 *    booking, not even whether the id it was handed exists. Settlement is decided
 *    by the signed webhook and by the payer-restricted reconcile the app runs
 *    once it has the parent's own token.
 *
 * 2. **It cannot be a raw `suaparent://` callback URL.** Browsers refuse to
 *    follow an unknown scheme from a server redirect, and it would dead-end for
 *    anyone without the app installed. So the gateway returns to https, and this
 *    page hands off.
 *
 * 3. **It must survive moving to a real domain.** Everything here is
 *    client-side — the payment id is read from the page's own path — so once
 *    `PAYMENT_RETURN_BASE` points at a static site, the same page works there
 *    with no server behind it.
 */

/** The app that pays. Only parents are ever charged, so only one scheme applies. */
export const PAY_RETURN_SCHEME = 'suaparent';

/**
 * Where the gateway should send the browser back to for this payment.
 *
 * Pure, so every branch is testable without a gateway or an HTTP request.
 *
 * The payment id goes in the PATH, never a query parameter: the gateway appends
 * its own `?reference=…&trxref=…` on redirect, and a path segment survives
 * however it chooses to join them.
 *
 * `configured` (PAYMENT_RETURN_BASE) wins so the return can move to a real
 * domain later; otherwise it is built from the origin the request arrived on, so
 * it is right on localhost, on Render and on any future host with nothing set.
 * With neither, returns undefined — better that the gateway falls back to its
 * own completion page than that it is handed a relative URL it cannot use.
 */
export function paymentReturnUrl(
  paymentId: string,
  opts: { configured?: string; origin?: string },
): string | undefined {
  const trim = (s: string) => s.trim().replace(/\/+$/, '');
  const configured = opts.configured ? trim(opts.configured) : '';
  if (configured) return `${configured}/${paymentId}`;
  const origin = opts.origin ? trim(opts.origin) : '';
  if (origin) return `${origin}/pay/${paymentId}`;
  return undefined;
}

/**
 * The page itself, a constant: nothing about the payment is interpolated, so
 * there is no injection surface and no information to leak. The id travels in
 * the URL the script reads.
 */
export function renderPayReturnPage(): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Back to Sua</title>
<style>
  :root {
    --ground:#F6F4EE; --surface:#fff; --ink:#131E19; --muted:#5E6E66;
    --rule:#E0DDD3; --brand:#0F6B4F; --brandInk:#fff;
  }
  @media (prefers-color-scheme: dark) {
    :root { --ground:#101713; --surface:#18211D; --ink:#E7ECE8; --muted:#98A79F;
            --rule:#26312B; --brand:#57B491; --brandInk:#08120D; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--ground); color:var(--ink); min-height:100vh;
         display:flex; align-items:center; justify-content:center;
         font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; padding:1.25rem; }
  main { width:100%; max-width:26rem; background:var(--surface); border:1px solid var(--rule);
         border-radius:20px; padding:1.75rem 1.5rem 1.5rem; }
  .brand { font-weight:700; letter-spacing:.14em; text-transform:uppercase;
           font-size:.72rem; color:var(--brand); margin:0 0 1.1rem; }
  h1 { font-size:1.55rem; line-height:1.2; margin:0 0 .5rem; letter-spacing:-.02em; }
  p { color:var(--muted); margin:0 0 1.25rem; }
  a.btn { display:block; width:100%; text-align:center; border:0; border-radius:14px;
          padding:.95rem 1rem; font:inherit; font-weight:600; cursor:pointer;
          background:var(--brand); color:var(--brandInk); text-decoration:none; }
  .hide { display:none; }
  footer { margin-top:1.4rem; font-size:.85rem; color:var(--muted); }
</style>
</head><body>
<main>
  <p class="brand">Sua</p>
  <h1>Thanks — back to the app</h1>
  <p>We're taking you back to Sua Parent to confirm your payment.</p>

  <a id="open" class="btn hide" href="#">Open the Sua app</a>

  <footer id="fallback" class="hide">
    Nothing happened? Open <strong>Sua Parent</strong> yourself and tap
    &ldquo;I've paid &mdash; re-check&rdquo; on the booking. Your payment is safe either way &mdash;
    we confirm every charge with the payment provider.
  </footer>
</main>
<script src="/pay/app.js"></script>
</body></html>`;
}

/**
 * The hand-off, served as a file rather than inlined: the API runs `helmet()`,
 * whose default CSP is `script-src 'self'`, so an inline <script> is silently
 * blocked and the page would just sit there.
 *
 * NOTE for anyone editing this: there is no regex in here on purpose. A regex
 * written inside a template literal that EMITS code loses a level of escaping
 * before the browser ever sees it — that shipped a broken guard on the student
 * join page once already. Character checks are done with indexOf.
 */
export function renderPayReturnScript(): string {
  return `(function () {
  var SAFE = '0123456789abcdefABCDEF-';
  var parts = window.location.pathname.split('/');
  var id = '';
  for (var i = parts.length - 1; i >= 0; i--) {
    if (parts[i]) { id = parts[i]; break; }
  }

  // The id goes straight into a URL we ask the OS to open, so accept only what a
  // UUID is made of. Anything else means a mangled link, not a payment.
  var ok = id.length > 0 && id.length <= 64;
  for (var j = 0; ok && j < id.length; j++) {
    if (SAFE.indexOf(id.charAt(j)) === -1) ok = false;
  }

  var open = document.getElementById('open');
  var fallback = document.getElementById('fallback');
  if (fallback) fallback.className = '';
  if (!ok || !open) return;

  var deepLink = '${PAY_RETURN_SCHEME}://pay/' + id;
  open.setAttribute('href', deepLink);
  open.className = 'btn';

  // Try automatically, then leave the button. Some browsers only follow an
  // unknown scheme from a real tap, and iOS shows an interstitial either way.
  try { window.location.href = deepLink; } catch (e) { /* button still works */ }
})();`;
}
