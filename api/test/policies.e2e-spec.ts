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

  it('serves every document without a login', async () => {
    // A person deciding whether to sign up must be able to read the terms first.
    const list = await http.get('/policies').expect(200);
    expect(list.body.map((p: { type: string }) => p.type).sort()).toEqual([
      'child_data',
      'child_safety',
      'kyc_processing',
      'privacy',
      'terms',
    ]);

    const terms = await http.get('/policies/terms').expect(200);
    expect(terms.body.title).toBe('Terms of Service');
    expect(terms.body.body.length).toBeGreaterThan(2000); // real content, not a stub
    expect(terms.body.version).toBeTruthy();

    const privacy = await http.get('/policies/privacy').expect(200);
    expect(privacy.body.body).toMatch(/Act 843/);
  });

  it('publishes the child-safety declaration and the version to sign', async () => {
    // The teacher app used to carry this text AND its version compiled into the
    // bundle. Bumping POLICY_VERSION_CHILD_SAFETY then 400'd every installed
    // build on "the current version is X" — nobody could re-sign and gate-2
    // submission was blocked for the whole tutor base until a store release.
    const doc = await http.get('/policies/child_safety').expect(200);
    expect(doc.body.title).toBe('Child Safety & Code of Conduct');
    expect(doc.body.version).toBe(process.env.POLICY_VERSION_CHILD_SAFETY ?? '2026-01-01');
    // The substance a tutor signs, not a stub.
    expect(doc.body.body).toMatch(/report it to Sua immediately through the app/);
    expect(doc.body.body).toMatch(/Act 843/);
  });

  it('keeps the child-safety document OUT of the re-consent gate', async () => {
    // Publishing it must not drag it in front of every parent: it is signed once
    // per version through the tutor verification flow, not ticked at
    // registration, and it is not a `consents` row at all.
    const phone = '+233255000111';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const signUp = await http
      .post('/auth/otp/verify')
      .send({
        phoneE164: phone,
        code: otp.lastCodeFor(phone) as string,
        role: 'parent',
        fullName: 'Parent',
        acceptTerms: true,
        acceptPrivacy: true,
      })
      .expect(200);
    const token = signUp.body.accessToken as string;

    const status = await http
      .get('/me/consents/status')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(status.body.outdated.map((o: { type: string }) => o.type)).not.toContain('child_safety');

    await http
      .post('/me/consents/reaccept')
      .set({ Authorization: `Bearer ${token}` })
      .send({ types: ['child_safety'] })
      .expect(400);
  });

  /** A fresh account of the given role, signed up through the real OTP flow. */
  const signUp = async (role: 'parent' | 'teacher', phone: string) => {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const res = await http
      .post('/auth/otp/verify')
      .send({
        phoneE164: phone,
        code: otp.lastCodeFor(phone) as string,
        role,
        fullName: role === 'parent' ? 'Ama Parent' : 'Kofi Tutor',
        acceptTerms: true,
        acceptPrivacy: true,
      })
      .expect(200);
    return { id: res.body.user.id as string, auth: { Authorization: `Bearer ${res.body.accessToken}` } };
  };

  it('publishes the text behind the Ghana Card consent, at the version it is stamped with', async () => {
    // A tutor saving their card consents to "kyc_processing" at some version.
    // Until this notice existed that version named no text at all.
    const notice = await http.get('/policies/kyc_processing').expect(200);
    expect(notice.body.title).toBe('Identity Verification Notice');
    expect(notice.body.body).toMatch(/Ghana Card/);
    expect(notice.body.body).toMatch(/encrypted/);

    const tutor = await signUp('teacher', '+233255000201');
    await http
      .put('/teachers/me/ghana-card')
      .set(tutor.auth)
      .send({ number: 'GHA-200300400-5' })
      .expect(200);
    const consent = await ds
      .getRepository(Consent)
      .findOne({ where: { userId: tutor.id, consentType: 'kyc_processing' } });
    expect(consent?.policyVersion).toBe(notice.body.version);
  });

  it('publishes the text behind a parent\'s consent for their child, at the version it is stamped with', async () => {
    const notice = await http.get('/policies/child_data').expect(200);
    expect(notice.body.title).toBe("Children's Data Notice");
    expect(notice.body.body).toMatch(/first name/);

    const parent = await signUp('parent', '+233255000202');
    const ward = await http
      .post('/parents/me/wards')
      .set(parent.auth)
      .send({ fullName: 'Esi Mensah', levelId: 1, acceptChildDataConsent: true })
      .expect(201);
    const consent = await ds
      .getRepository(Consent)
      .findOne({ where: { userId: parent.id, consentType: 'child_data' } });
    expect(consent?.onBehalfOfWard).toBe(ward.body.id);
    expect(consent?.policyVersion).toBe(notice.body.version);
  });

  it('keeps the identity notice out of the re-consent gate, and asks about children only where there are some', async () => {
    // The identity notice, like child_safety, is agreed to in its own place.
    const parent = await signUp('parent', '+233255000203');
    await http
      .post('/me/consents/reaccept')
      .set(parent.auth)
      .send({ types: ['kyc_processing'] })
      .expect(400);

    // child_data IS in the gate since decision 3B, but only for a parent with
    // children. This one has none, so nothing is outstanding and accepting it
    // is the gate's idempotent no-op: nothing is recorded.
    const status = await http.get('/me/consents/status').set(parent.auth).expect(200);
    expect(status.body.outdated.map((o: { type: string }) => o.type)).not.toContain('child_data');
    await http
      .post('/me/consents/reaccept')
      .set(parent.auth)
      .send({ types: ['child_data'] })
      .expect(200);
    expect(
      await ds.getRepository(Consent).count({ where: { userId: parent.id, consentType: 'child_data' } }),
    ).toBe(0);
  });

  describe('a version that has been replaced', () => {
    it('can still be read, and says it has been replaced', async () => {
      // Privacy consents stamped 2026-01-01 are real rows. The text they name
      // must stay readable after the 2026-09-10 revision replaced it.
      const current = await http.get('/policies/privacy').expect(200);
      expect(current.body.current).toBe(true);
      expect(current.body.previousVersions).toEqual(['2026-01-01']);

      const old = await http.get('/policies/privacy').query({ version: '2026-01-01' }).expect(200);
      expect(old.body).toMatchObject({
        type: 'privacy',
        version: '2026-01-01',
        current: false,
        currentVersion: current.body.version,
      });
      // The old text, not today's under an old label: 2026-01-01 promised the
      // opposite of the lesson-location rule the 2026-09-10 revision added.
      expect(old.body.body).toMatch(/precise coordinates/);
      expect(old.body.body).not.toBe(current.body.body);
    });

    it('lists the earlier versions of every document', async () => {
      const list = await http.get('/policies').expect(200);
      const previous = Object.fromEntries(
        list.body.map((p: { type: string; previousVersions: string[] }) => [p.type, p.previousVersions]),
      );
      expect(previous).toEqual({
        terms: ['2026-01-01'],
        privacy: ['2026-01-01'],
        child_safety: [],
        kyc_processing: [],
        child_data: [],
      });
    });

    it('serves the current text when asked for the current version by name', async () => {
      const current = await http.get('/policies/terms').expect(200);
      const named = await http.get('/policies/terms').query({ version: current.body.version }).expect(200);
      expect(named.body).toEqual(current.body);
    });

    it('404s a version that never existed, and anything that is not a date', async () => {
      await http.get('/policies/privacy').query({ version: '1999-01-01' }).expect(404);
      await http.get('/policies/child_data').query({ version: '2026-01-02' }).expect(404);
      // The version becomes part of a file path; it must never get that far.
      for (const version of ['../../api/.env', '..%2F..%2Fapi%2F.env', 'terms-of-service', '2026-01-01/..']) {
        await http.get('/policies/privacy').query({ version }).expect(404);
        await http.get('/legal/privacy').query({ version }).expect(404);
      }
    });

    it('is a web page that says it was replaced and links to the current one', async () => {
      const old = await http.get('/legal/privacy').query({ version: '2026-01-01' }).expect(200);
      expect(old.text).toMatch(/This is an earlier version \(2026-01-01\)/);
      expect(old.text).toContain('href="/legal/privacy"');

      const current = await http.get('/legal/privacy').expect(200);
      expect(current.text).toContain('href="/legal/privacy?version=2026-01-01"');
      expect(current.text).not.toMatch(/This is an earlier version/);
    });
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
