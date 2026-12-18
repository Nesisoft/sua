const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * The page a child opens from the one-time link their parent shared.
 *
 * Served by the API itself, like the legal pages: there is no separate web front
 * end, and the link has to lead somewhere real. It used to point at a hardcoded
 * `sua.gh`, which does not resolve.
 *
 * Deliberately does NOT redeem the code on load. The code is single-use, and a
 * link pasted into WhatsApp or opened by a browser's prefetch would otherwise be
 * spent before the child ever taps anything. Joining is an explicit button.
 *
 * No child, parent or tutor name appears here — the URL is shareable, so the page
 * says only what someone holding the link already knows.
 */
export function renderJoinPage(code: string): string {
  const safeCode = escapeHtml(code);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Join your Sua lesson</title>
<style>
  :root {
    --ground:#F6F4EE; --surface:#fff; --ink:#131E19; --muted:#5E6E66;
    --rule:#E0DDD3; --brand:#0F6B4F; --brandInk:#fff; --danger:#B42318; --ok:#0F6B4F;
  }
  @media (prefers-color-scheme: dark) {
    :root { --ground:#101713; --surface:#18211D; --ink:#E7ECE8; --muted:#98A79F;
            --rule:#26312B; --brand:#57B491; --brandInk:#08120D; --danger:#F0806F; --ok:#57B491; }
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
  button, a.btn { display:block; width:100%; text-align:center; border:0; border-radius:14px;
         padding:.95rem 1rem; font:inherit; font-weight:600; cursor:pointer;
         background:var(--brand); color:var(--brandInk); text-decoration:none; }
  button[disabled] { opacity:.6; cursor:default; }
  .code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; letter-spacing:.18em;
          font-size:1.05rem; color:var(--ink); }
  .note { border-radius:12px; padding:.8rem .9rem; margin:0 0 1.1rem; font-size:.93rem; }
  .note.err { background:rgba(180,35,24,.10); color:var(--danger); }
  .note.ok  { background:rgba(15,107,79,.10); color:var(--ok); }
  .hide { display:none; }
  footer { margin-top:1.4rem; font-size:.8rem; color:var(--muted); text-align:center; }
</style>
</head><body>
<main>
  <p class="brand">Sua</p>

  <div id="start">
    <h1>Join your lesson</h1>
    <p>Tap below when you're ready. Your tutor will see that you've joined.</p>
    <button id="go" type="button">Join the lesson</button>
  </div>

  <div id="done" class="hide">
    <div id="msg" class="note ok"></div>
    <a id="room" class="btn hide" target="_blank" rel="noopener noreferrer">Open the lesson</a>
    <p id="meetnote" class="hide">This opens Google Meet. You do not need a Google account: when it asks for a name, type your first name only.</p>
  </div>

  <div id="failed" class="hide">
    <div id="err" class="note err"></div>
    <p>If it says the code has expired, ask whoever shared this link to send you a new one.</p>
  </div>

  <footer>Code <span class="code">${safeCode}</span></footer>
</main>
<script src="/join/app.js"></script>
</body></html>`;
}

/**
 * The join page's behaviour, served as a file rather than inlined.
 *
 * The API runs `helmet()`, whose default CSP is `script-src 'self'` — an inline
 * <script> is silently blocked, so the button did nothing. Serving it here keeps
 * the strict policy intact instead of loosening it for one page.
 *
 * The code is read from the URL rather than interpolated, which also means no
 * user-controlled value is ever written into executable script.
 */
export function renderJoinScript(): string {
  return `(function () {
  var parts = window.location.pathname.split('/').filter(Boolean);
  var code = parts[parts.length - 1] || '';
  var go = document.getElementById('go');
  if (!go) return;

  // Nest returns 'message' as a string or an array of validation errors.
  function pickMessage(body) {
    if (!body) return 'Could not join.';
    if (Array.isArray(body.message)) return body.message.join(', ');
    return body.message || 'Could not join.';
  }

  go.addEventListener('click', function () {
    go.disabled = true;
    go.textContent = 'Joining\u2026';
    fetch('/sessions/student-join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code })
    })
      .then(function (res) {
        return res.json().then(function (body) { return { ok: res.ok, body: body }; });
      })
      .then(function (r) {
        if (!r.ok) throw new Error(pickMessage(r.body));
        document.getElementById('start').className = 'hide';
        document.getElementById('done').className = '';
        // Defence in depth on a PUBLIC, unauthenticated page. This value is
        // assigned to an anchor's href, where HTML escaping is irrelevant and a
        // 'javascript:' URL would be stored XSS. The server validates the
        // protocol on both write paths; this is the second lock, because a
        // single @IsUrl() is a thin thing to stake a public page on.
        //
        // Deliberately NOT a regex: this script is emitted from a TS template
        // literal, where a regex's own backslashes are eaten before the browser
        // ever sees them (/^https?:\\/\\// arrives as /^https?:/// — a regex
        // followed by a line comment, which parses fine and silently matches
        // everything). indexOf has no escapes to lose.
        var raw = r.body && r.body.externalLink;
        var lower = typeof raw === 'string' ? raw.toLowerCase() : '';
        var link = lower.indexOf('https://') === 0 || lower.indexOf('http://') === 0 ? raw : null;
        var msg = r.body && r.body.bothJoined
          ? "You're in. Your tutor has joined too."
          : "You're in. Waiting for your tutor to join.";
        if (link) {
          var room = document.getElementById('room');
          room.href = link;
          room.className = 'btn';
          // Sua's own rooms are Google Meet. A child without a Google account
          // can still join as a guest; the name they type is shown to everyone
          // in the call, so a first name is enough.
          if (lower.indexOf('https://meet.google.com/') === 0) {
            document.getElementById('meetnote').className = '';
          }
        } else {
          msg += ' The lesson link is not ready yet \u2014 keep this page open and try again in a minute.';
        }
        document.getElementById('msg').textContent = msg;
      })
      .catch(function (e) {
        // The button stays: a tap before check-in opens is refused WITHOUT
        // spending the code, so the same link works once the window opens.
        document.getElementById('failed').className = '';
        document.getElementById('err').textContent = e.message || 'Could not join.';
        go.disabled = false;
        go.textContent = 'Try again';
      });
  });
})();`;
}
