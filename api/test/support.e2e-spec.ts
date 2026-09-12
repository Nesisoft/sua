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

  it('never renders a placeholder contact when none is set', async () => {
    const res = await http.get('/help').expect(200);
    // No tel:, mailto: or wa.me link may appear — a number nobody answers is
    // worse than publishing none, and an example one would be taken as real.
    expect(res.text).not.toMatch(/tel:/);
    expect(res.text).not.toMatch(/mailto:/);
    expect(res.text).not.toMatch(/wa\.me/);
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
