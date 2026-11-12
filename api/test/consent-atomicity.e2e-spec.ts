import { INestApplication, NotFoundException } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { POLICY_TITLES } from '@sua/shared';
import { Consent, TeacherProfile, User, Ward } from '../src/database/entities';
import { ConsentService } from '../src/compliance/consent.service';
import { PoliciesService } from '../src/policies/policies.service';
import { TokenService } from '../src/identity/token/token.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * A consent commits WITH the record it authorises, or neither does.
 *
 * Before this, `createWard` saved the child and then the consent, and
 * `setGhanaCard` saved the encrypted card and then the consent — two writes, no
 * transaction. A failure in between left a minor's details or a national ID
 * stored with no consent row behind it: the precise state the consent exists to
 * rule out (Act 843). Nothing in the request path can reliably fail between the
 * two, so the tests force it, by making the consent write throw.
 */
describe('consent writes are atomic with what they authorise', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  const user = async (role: 'parent' | 'teacher', phone: string) => {
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role,
        phoneE164: phone,
        fullName: `Atomic ${role}`,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const token = (await app.get(TokenService).issuePair({ id: u.id, role })).accessToken;
    return { id: u.id, token };
  };

  /** Make the next consent write fail, the way a dropped connection would. */
  const failNextConsent = () =>
    jest
      .spyOn(app.get(ConsentService), 'record')
      .mockRejectedValueOnce(new Error('consent write failed'));

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app?.close();
  });

  it('leaves no child behind when the child-data consent fails to save', async () => {
    const parent = await user('parent', '+233296100001');
    failNextConsent();

    await http
      .post('/parents/me/wards')
      .set(auth(parent.token))
      .send({ fullName: 'Esi Atomic', levelId: 1, acceptChildDataConsent: true })
      .expect(500);

    expect(await ds.getRepository(Ward).count({ where: { parentId: parent.id } })).toBe(0);
    expect(await ds.getRepository(Consent).count({ where: { userId: parent.id } })).toBe(0);

    // And the ordinary path still commits both together.
    const ok = await http
      .post('/parents/me/wards')
      .set(auth(parent.token))
      .send({ fullName: 'Esi Atomic', levelId: 1, acceptChildDataConsent: true })
      .expect(201);
    const consent = await ds
      .getRepository(Consent)
      .findOne({ where: { userId: parent.id, consentType: 'child_data' } });
    expect(consent?.onBehalfOfWard).toBe(ok.body.id);
  });

  it('stores no Ghana Card when the KYC consent fails to save', async () => {
    const tutor = await user('teacher', '+233296100002');
    failNextConsent();

    await http
      .put('/teachers/me/ghana-card')
      .set(auth(tutor.token))
      .send({ number: 'GHA-112233445-6' })
      .expect(500);

    const profile = await ds.getRepository(TeacherProfile).findOne({ where: { userId: tutor.id } });
    expect(profile?.ghanaCardNumber ?? null).toBeNull();
    expect(profile?.ghanaCardBlindIndex ?? null).toBeNull();
    expect(await ds.getRepository(Consent).count({ where: { userId: tutor.id } })).toBe(0);

    await http
      .put('/teachers/me/ghana-card')
      .set(auth(tutor.token))
      .send({ number: 'GHA-112233445-6' })
      .expect(200);
    const after = await ds.getRepository(TeacherProfile).findOne({ where: { userId: tutor.id } });
    expect(after?.ghanaCardNumber).toBeTruthy();
    expect(
      await ds.getRepository(Consent).count({ where: { userId: tutor.id, consentType: 'kyc_processing' } }),
    ).toBe(1);
  });
});

/**
 * The re-consent status must not depend on a policy file loading.
 *
 * It used to read each outstanding document's title from the loaded file, so a
 * file that failed to load turned the status call into a 404 — for exactly the
 * users who had something to re-accept, and only them. The app's gate fails
 * OPEN on an error (blocking someone over a network blip is worse), so the
 * population that HAD to re-consent was the one waved through, silently.
 */
describe('re-consent status survives an unreadable policy document', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app?.close();
  });

  it('still reports the user as outstanding, with each document named', async () => {
    const ds = app.get(DataSource);
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'parent',
        phoneE164: '+233296100003',
        fullName: 'Outstanding',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    await ds.getRepository(Consent).save([
      ds.getRepository(Consent).create({ userId: u.id, consentType: 'terms', policyVersion: '2026-01-01', granted: true }),
      ds.getRepository(Consent).create({ userId: u.id, consentType: 'privacy', policyVersion: '2026-01-01', granted: true }),
    ]);
    const token = (await app.get(TokenService).issuePair({ id: u.id, role: 'parent' })).accessToken;

    jest.spyOn(app.get(PoliciesService), 'get').mockImplementation(() => {
      throw new NotFoundException('Policy not found');
    });

    const res = await http.get('/me/consents/status').set(auth(token)).expect(200);
    expect(res.body.upToDate).toBe(false);
    const titles = Object.fromEntries(
      res.body.outdated.map((o: { type: string; title: string }) => [o.type, o.title]),
    );
    expect(titles).toEqual({ terms: POLICY_TITLES.terms, privacy: POLICY_TITLES.privacy });
  });
});
