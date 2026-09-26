import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

/**
 * The help route is the one thing a user can always reach. These tests pin the
 * two properties that make that true: it needs no account, and it never invents
 * a contact detail that was not configured.
 */
describe('support & help', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves the channels with no token at all', async () => {
    // Every other inbound route sits behind the JWT guard, which put the people
    // most likely to need help — anyone locked out — outside all of them.
    const res = await http.get('/support').expect(200);
    expect(res.body).toHaveProperty('available');
    expect(res.body).toHaveProperty('phoneE164');
    expect(res.body).toHaveProperty('email');
  });

  it('is readable from another origin, so the website can render it', async () => {
    // The public site's help page fetches this. CORS_ORIGINS is restrictive in
    // production and the site is a different origin, so without an explicit
    // allow-all here that page would silently fall back to "we couldn't load our
    // contact details" — on the very URL both app stores list as Support.
    // Nothing here is guarded, cookied or credentialed; the same content is
    // already served as HTML at /help to anyone who asks.
    const res = await http.get('/support').set('Origin', 'https://sua.gh').expect(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('reports nothing as published when nothing is configured', async () => {
    // The e2e env sets no SUPPORT_* vars, which is exactly a fresh deployment.
    const res = await http.get('/support').expect(200);
    expect(res.body.available).toBe(false);
    expect(res.body.phoneE164).toBeNull();
    expect(res.body.whatsappE164).toBeNull();
    expect(res.body.email).toBeNull();
  });

  it('serves a help PAGE — the support URL both app stores require', async () => {
    const res = await http.get('/help').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Get help with Sua');
    // It must still be useful with no channel configured: route people to what
    // they can already do themselves rather than showing an empty page.
    expect(res.text).toContain('Report a concern');
    expect(res.text).toContain('Privacy (Act 843)');
    expect(res.text).toMatch(/police/i);
  });

  it('never renders a placeholder SUA contact when none is set', async () => {
    const res = await http.get('/help').expect(200);
    // A Sua number nobody answers is worse than publishing none, and an example
    // one would be taken as real. `class="channel"` is used only by our own
    // rows — the emergency numbers below are national services and are meant to
    // be there, so a blanket `not.toMatch(/tel:/)` would assert the wrong thing.
    expect(res.text).not.toContain('class="channel"');
    expect(res.text).not.toMatch(/mailto:/);
    expect(res.text).not.toMatch(/wa\.me/);
    expect(res.text).toContain('still setting up');
  });

  it('publishes the emergency numbers even with nothing else configured', async () => {
    // These answer whether or not Sua has hired anyone, so unlike SUPPORT_* they
    // carry a default. Before this, every "contact the police first" notice in
    // the product gave no number at all.
    const res = await http.get('/support').expect(200);
    expect(res.body.available).toBe(false);
    const ids = (res.body.emergency as { id: string }[]).map((c) => c.id);
    expect(ids).toContain('police');
    expect(ids).toContain('dovvsu');
    for (const c of res.body.emergency as { numbers: string[] }[]) {
      expect(c.numbers.length).toBeGreaterThan(0);
    }
  });

  it('gives the help page a dialable emergency number, above our own details', async () => {
    const res = await http.get('/help').expect(200);
    expect(res.text).toMatch(/immediate danger[\s\S]{0,80}police/i);
    expect(res.text).toMatch(/href="tel:[0-9+]{3,}"/);
    // Someone arriving because a child is at risk must not scroll past us.
    expect(res.text.indexOf('tel:')).toBeLessThan(res.text.indexOf('Contact Sua'));
  });

  it('carries no script, so helmet’s CSP cannot silently break it', async () => {
    // The join page shipped a dead button this way: script-src 'self' drops an
    // inline script and pageerror does not catch the violation.
    const res = await http.get('/help').expect(200);
    expect(res.text).not.toMatch(/<script/i);
  });

  it('links both legal documents, which are the other public pages', async () => {
    const res = await http.get('/help').expect(200);
    expect(res.text).toContain('/legal/terms');
    expect(res.text).toContain('/legal/privacy');
  });
});
