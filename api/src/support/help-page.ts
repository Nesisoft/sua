import {
  mailtoUrl,
  telUrl,
  whatsappUrl,
  type EmergencyContactDto,
  type SupportChannelsDto,
} from '@sua/shared';
import { escapeHtml } from '../policies/policy-page';

/**
 * The public help page.
 *
 * This exists because Sua has no website. The only public host it controls is
 * the API itself, which already serves the legal documents and the student-join
 * page — so this is where the support URL both app stores require has to live.
 *
 * Deliberately script-free: helmet's CSP is `script-src 'self'`, and an inline
 * script here would be silently dropped (the join page learned that the hard
 * way). Nothing on this page needs JavaScript.
 */
export function renderHelpPage(channels: SupportChannelsDto): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get help with Sua</title>
<style>
  :root {
    --ground:#F6F4EE; --surface:#fff; --ink:#131E19; --muted:#5E6E66;
    --rule:#E0DDD3; --brand:#0F6B4F; --alert:#A32B1C; --alert-bg:#FCF1EE;
  }
  @media (prefers-color-scheme: dark) {
    :root { --ground:#101713; --surface:#18211D; --ink:#E7ECE8; --muted:#98A79F;
            --rule:#26312B; --brand:#57B491; --alert:#F0897A; --alert-bg:#241614; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--ground); color:var(--ink); line-height:1.65;
         font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
         padding:2rem 1.1rem 5rem; }
  main { max-width:40rem; margin:0 auto; }
  nav { display:flex; gap:1.2rem; flex-wrap:wrap; padding-bottom:1rem;
        border-bottom:2px solid var(--brand); margin-bottom:2rem; }
  nav a { color:var(--muted); text-decoration:none; font-weight:600; font-size:.92rem; }
  nav a:hover { color:var(--brand); }
  h1 { font-size:clamp(1.8rem,5vw,2.4rem); line-height:1.15; margin:0 0 .4rem; letter-spacing:-.02em; }
  h2 { font-size:1.15rem; margin:2.2rem 0 .6rem; letter-spacing:-.01em; }
  .lede { color:var(--muted); margin:0 0 2rem; }
  .channel { display:block; background:var(--surface); border:1px solid var(--rule);
             border-radius:12px; padding:1rem 1.1rem; margin-bottom:.7rem;
             text-decoration:none; color:var(--ink); }
  .channel:hover { border-color:var(--brand); }
  .channel b { display:block; color:var(--brand); font-size:1.02rem; }
  .channel span { color:var(--muted); font-size:.92rem; }
  .hours { color:var(--muted); font-size:.92rem; margin:.2rem 0 1.6rem; }
  .emergency { background:var(--alert-bg); border:1px solid var(--alert);
               border-radius:12px; padding:1rem 1.1rem; margin:0 0 2rem; }
  .emergency b { color:var(--alert); }
  .emergency ul { margin:.8rem 0 0; padding-left:0; list-style:none; }
  .emergency li { margin:.55rem 0; }
  .emergency a { color:var(--alert); font-weight:700; font-size:1.05rem;
                 text-decoration:none; }
  .emergency a:hover { text-decoration:underline; }
  .emergency .who { display:block; color:var(--ink); font-weight:600; font-size:.95rem; }
  .emergency .why { display:block; color:var(--muted); font-size:.88rem; }
  .note { background:var(--surface); border:1px solid var(--rule); border-left:3px solid var(--brand);
          border-radius:8px; padding:.9rem 1.1rem; margin:1.2rem 0; color:var(--muted); }
  ul { padding-left:1.2rem; }
  li { margin:.45rem 0; }
  footer { margin-top:3rem; padding-top:1.2rem; border-top:1px solid var(--rule);
           color:var(--muted); font-size:.88rem; }
</style>
</head><body><main>
<nav><a href="/legal/terms">Terms of Service</a><a href="/legal/privacy">Privacy Policy</a></nav>
<h1>Get help with Sua</h1>
<p class="lede">Sua is a verified home-tutoring service in Ghana, run by Nesisoft.</p>
${renderEmergency(channels.emergency)}
<h2>Contact Sua</h2>
${renderChannels(channels)}
<h2>Things you can do in the app</h2>
<ul>
  <li><b>Report a concern about a tutor or a child's welfare</b> — open the app and use
      &ldquo;Report a concern&rdquo;. Welfare reports are reviewed the same day.</li>
  <li><b>Dispute a lesson you were charged for</b> — open the lesson and choose
      &ldquo;Report a problem&rdquo;. Money stays held until it is settled.</li>
  <li><b>A payment that has not shown up</b> — open the booking and tap
      &ldquo;I've paid — re-check&rdquo;.</li>
  <li><b>See or delete your data</b> — Profile &rarr; Privacy (Act 843).</li>
</ul>
<h2>Your data</h2>
<p>Nesisoft is the data controller for personal data processed through Sua. You can
export or delete your data yourself in the app, withdraw a consent, or raise a
concern about how your data is handled${channels.available ? ' using the contact details above' : ' through the Sua app'}. If we do not put it right, you can
complain to Ghana's Data Protection Commission.</p>
<footer>Sua is operated by Nesisoft. See the
<a href="/legal/terms">Terms of Service</a> and <a href="/legal/privacy">Privacy Policy</a>.</footer>
</main></body></html>`;
}

/**
 * Placed above Sua's own details on purpose. Sua answers in working hours; the
 * police answer now, and someone reading this page because a child is at risk
 * must not have to scroll past a WhatsApp link to find that out.
 */
function renderEmergency(contacts: EmergencyContactDto[]): string {
  const lead =
    '<b>If a child is in immediate danger, contact the police first</b>, then tell Sua. ' +
    'Do not wait for us to reply.';
  if (contacts.length === 0) return `<div class="emergency">${lead}</div>`;
  const rows = contacts
    .map(
      (c) => `<li>
      <span class="who">${escapeHtml(c.name)}</span>
      ${c.numbers.map((n) => `<a href="${escapeHtml(telUrl(n))}">${escapeHtml(n)}</a>`).join(' &middot; ')}
      <span class="why">${escapeHtml(c.detail)}</span>
    </li>`,
    )
    .join('');
  return `<div class="emergency">${lead}<ul>${rows}</ul></div>`;
}

function renderChannels(c: SupportChannelsDto): string {
  if (!c.available) {
    // Honest rather than empty: a page that looks like it lost its contact
    // details reads as broken, and inventing one would be worse than either.
    return `<div class="note">We are still setting up our public contact line. In the
      meantime the quickest route is through the Sua app — the options below reach the
      right team directly.</div>`;
  }
  const rows: string[] = [];
  if (c.whatsappE164) {
    rows.push(
      row(whatsappUrl(c.whatsappE164), 'WhatsApp', `Message us on ${c.whatsappE164}`),
    );
  }
  if (c.phoneE164) {
    rows.push(row(telUrl(c.phoneE164), 'Call us', c.phoneE164));
  }
  if (c.email) {
    rows.push(row(mailtoUrl(c.email), 'Email', c.email));
  }
  const hours = c.hours ? `<p class="hours">${escapeHtml(c.hours)}</p>` : '';
  return rows.join('') + hours;
}

function row(href: string, title: string, detail: string): string {
  return `<a class="channel" href="${escapeHtml(href)}"><b>${escapeHtml(title)}</b><span>${escapeHtml(detail)}</span></a>`;
}
