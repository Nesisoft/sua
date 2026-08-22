import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Consent } from '../src/database/entities';
import { PoliciesService } from '../src/policies/policies.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

/**
 * Publishing the documents users are asked to agree to.
 *
 * Before this, POLICY_VERSION_TERMS/PRIVACY were stamped onto every consent
 * record while the documents they name existed nowhere — consent to an
 * unreadable document, which is not informed consent under Act 843, and an
 * automatic rejection from both app stores.
 */
describe('legal policies', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let otp: RecordingOtpSender;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    otp = ctx.otpSender;
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves both documents without a login', async () => {
    // A person deciding whether to sign up must be able to read the terms first.
    const list = await http.get('/policies').expect(200);
    expect(list.body.map((p: { type: string }) => p.type).sort()).toEqual(['privacy', 'terms']);

    const terms = await http.get('/policies/terms').expect(200);
    expect(terms.body.title).toBe('Terms of Service');
    expect(terms.body.body.length).toBeGreaterThan(2000); // real content, not a stub
    expect(terms.body.version).toBeTruthy();

    const privacy = await http.get('/policies/privacy').expect(200);
    expect(privacy.body.body).toMatch(/Act 843/);
  });

  it('404s an unknown document', async () => {
    await http.get('/policies/cookies').expect(404);
  });

  it('serves a public web page for the app-store listing', async () => {
    const page = await http.get('/legal/privacy').expect(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.text).toMatch(/<title>Privacy Policy<\/title>/);
    expect(page.text).toMatch(/Sua Privacy Policy/);
    // The markdown renderer must escape, not inject.
    expect(page.text).not.toMatch(/<script/i);
    await http.get('/legal').expect(200);
  });

  it('stamps consent with the SAME version the document reports', async () => {
    // The whole point: the version recorded against a user must identify text
    // they could actually have read.
    const phone = '+233293000001';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    await http
      .post('/auth/otp/verify')
      .send({
        phoneE164: phone,
        code: otp.lastCodeFor(phone) as string,
        role: 'parent',
        fullName: 'Reader',
        acceptTerms: true,
        acceptPrivacy: true,
      })
      .expect(200);

    const published = await http.get('/policies').expect(200);
    const versions = Object.fromEntries(
      published.body.map((p: { type: string; version: string }) => [p.type, p.version]),
    );

    const consents = await ds.getRepository(Consent).find();
    const terms = consents.find((c) => c.consentType === 'terms');
    const privacy = consents.find((c) => c.consentType === 'privacy');
    expect(terms?.policyVersion).toBe(versions.terms);
    expect(privacy?.policyVersion).toBe(versions.privacy);
  });

  it('the published text declares the same version it is served under', () => {
    // Guards the real Act 843 risk: someone edits the wording without bumping
    // the version, so existing consents silently point at different text.
    const service = app.get(PoliciesService);
    for (const summary of service.list()) {
      const doc = service.get(summary.type);
      const declared = /^\s*\*\*Version\s+(.+?)\*\*/m.exec(doc.body)?.[1];
      expect(declared).toBe(doc.version);
    }
  });
});
