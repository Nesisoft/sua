import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Consent,
  Contract,
  ContractSubject,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { AppConfigService } from '../src/config/app-config.service';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

// Accra. A swapped pair would land in the Indian Ocean, so a wrong hemisphere
// is obvious if an assertion ever loosens.
const LAT = 5.6037;
const LNG = -0.187;

/**
 * The meeting point — where an in-person lesson happens, and the two parties'
 * phone numbers.
 *
 * This is the one place Sua deliberately discloses personal contact detail, and
 * it reverses a previously locked privacy rule, so the tests here are about the
 * GATE rather than the happy path: who sees it, from when, and until when.
 */
describe('meeting point: lesson location + contact disclosure', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let parentToken: string;
  let teacherToken: string;
  let strangerToken: string;
  let contractId: string;
  let teacherId: string;
  let parentId: string;
  let adminId: string;
  let adminToken: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233295000001',
        fullName: 'Kofi Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    teacherId = teacher.id;
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacherId,
        capability: 'in_person',
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
        serviceRadiusKm: 10,
        languages: ['English'],
      }),
    );
    const parent = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'parent',
        phoneE164: '+233295000002',
        fullName: 'Ama Parent',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    const stranger = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233295000003',
        fullName: 'Other Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Child One', levelId: 3 }));
    const admin = await app.get(UsersService).provisionStaff('+233295000099', 'admin', 'Admin');
    adminId = admin.user.id;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;

    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    strangerToken = (await tokens.issuePair({ id: stranger.id, role: 'teacher' })).accessToken;

    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 0,
      }),
    );
    // Deliberately NOT confirmed yet — the first test asserts that an
    // unconfirmed contract discloses nothing.
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        status: 'pending',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: null,
      }),
    );
    contractId = contract.id;
    await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId,
        wardId: ward.id,
        levelId: 3,
        subjectId: subject.id,
        mode: 'in_person',
        hourlyRateMinor: 9000,
        hoursPerSession: 2,
        sessionsPerWeek: 2,
      }),
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  const confirm = () => ds.getRepository(Contract).update({ id: contractId }, { confirmedBy: adminId, status: 'trial' });

  it('discloses nothing before the booking is confirmed', async () => {
    // The gate is `confirmed_by`, not "a contract row exists". An unconfirmed
    // booking is a scaffold the parent can still abandon — nobody has agreed to
    // meet, so neither side gets the other's number.
    const res = await http.get(`/contracts/${contractId}/meeting-point`).set(auth(teacherToken)).expect(200);
    expect(res.body.disclosed).toBe(false);
    expect(res.body.contact).toBeNull();
    expect(res.body.location).toBeNull();
    // It still says a location will be needed, so the parent app can prompt early.
    expect(res.body.needsLocation).toBe(true);
  });

  it('refuses a tutor who is not a party to the contract', async () => {
    await http.get(`/contracts/${contractId}/meeting-point`).set(auth(strangerToken)).expect(403);
  });

  it('lets only the parent set the pin', async () => {
    await http
      .put(`/contracts/${contractId}/location`)
      .set(auth(teacherToken))
      .send({ latitude: LAT, longitude: LNG })
      // 404 rather than 403: a non-owner must not learn the contract exists,
      // and a tutor must never be able to write the place they are sent to.
      .expect(404);

    await http
      .put(`/contracts/${contractId}/location`)
      .set(auth(parentToken))
      .send({ latitude: LAT, longitude: LNG, label: 'Blue gate, opposite the Shell station' })
      .expect(200);
  });

  it('rejects an implausible pin', async () => {
    // 0,0 is ~380km off the coast — close enough to look real on a map of Ghana.
    await http
      .put(`/contracts/${contractId}/location`)
      .set(auth(parentToken))
      .send({ latitude: 0, longitude: 0 })
      .expect(400);
  });

  it('gives the tutor the pin and the parent’s number once confirmed', async () => {
    await confirm();
    const res = await http.get(`/contracts/${contractId}/meeting-point`).set(auth(teacherToken)).expect(200);

    expect(res.body.disclosed).toBe(true);
    expect(res.body.location).toMatchObject({
      latitude: LAT,
      longitude: LNG,
      label: 'Blue gate, opposite the Shell station',
    });
    expect(res.body.contact).toMatchObject({
      role: 'parent',
      fullName: 'Ama Parent',
      phoneE164: '+233295000002',
    });
  });

  it('gives the parent the tutor’s number too', async () => {
    // Symmetric on purpose: a parent needs to reach a tutor standing at a
    // locked gate as much as the tutor needs directions.
    const res = await http.get(`/contracts/${contractId}/meeting-point`).set(auth(parentToken)).expect(200);
    expect(res.body.contact).toMatchObject({
      role: 'teacher',
      fullName: 'Kofi Tutor',
      phoneE164: '+233295000001',
    });
  });

  it('audits the tutor’s reads but not the parent’s', async () => {
    const reads = await ds
      .getRepository(AuditLog)
      .find({ where: { action: 'contract.meeting_point_read', entityId: contractId } });
    expect(reads.length).toBeGreaterThan(0);
    // Every recorded read is the tutor's. The parent looking at their own home
    // and their tutor's number is not a disclosure worth recording.
    expect(reads.every((r) => r.actorId === teacherId)).toBe(true);
    // And the audit trail must not become a second copy of the coordinates.
    const setRows = await ds
      .getRepository(AuditLog)
      .find({ where: { action: 'contract.location_set', entityId: contractId } });
    expect(setRows).toHaveLength(1);
    expect(JSON.stringify(setRows[0].changes)).not.toContain('5.6037');
  });

  it('gives an operator the disclosure trail — and nothing personal', async () => {
    const res = await http
      .get(`/admin/contracts/${contractId}/meeting-point-access`)
      .set(auth(adminToken))
      .expect(200);

    expect(res.body.needsLocation).toBe(true);
    expect(res.body.hasLocation).toBe(true);
    expect(res.body.disclosed).toBe(true);
    // "We can say exactly who had your details and from when" (Privacy §3a).
    expect(res.body.reads.length).toBeGreaterThan(0);
    expect(res.body.reads.every((r: { actorId: string }) => r.actorId === teacherId)).toBe(true);
    expect(res.body.reads[0].actorName).toBe('Kofi Tutor');

    // The whole point of the endpoint's shape: the console must not become a
    // second disclosure surface. The policy says the location goes to the
    // matched tutor ALONE, so no coordinate and no number may appear here.
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('5.6037');
    expect(body).not.toContain('-0.187');
    expect(body).not.toContain('+233295000002');
    expect(res.body.location).toBeUndefined();
    expect(res.body.contact).toBeUndefined();
  });

  it('keeps the operator route away from the two parties', async () => {
    await http.get(`/admin/contracts/${contractId}/meeting-point-access`).set(auth(parentToken)).expect(403);
    await http.get(`/admin/contracts/${contractId}/meeting-point-access`).set(auth(teacherToken)).expect(403);
  });

  it('revokes access when the contract is cancelled', async () => {
    await ds.getRepository(Contract).update({ id: contractId }, { status: 'cancelled' });
    const res = await http.get(`/contracts/${contractId}/meeting-point`).set(auth(teacherToken)).expect(200);
    expect(res.body.disclosed).toBe(false);
    expect(res.body.location).toBeNull();
    expect(res.body.contact).toBeNull();

    // …and the parent can no longer move a pin on a dead arrangement.
    await http
      .put(`/contracts/${contractId}/location`)
      .set(auth(parentToken))
      .send({ latitude: LAT, longitude: LNG })
      .expect(400);
  });

  it('revokes access the moment safeguarding suspends the contract', async () => {
    // The sharpest case: a tutor under review must stop seeing where the child
    // lives immediately, without waiting for an outcome.
    await ds.getRepository(Contract).update({ id: contractId }, { status: 'suspended' });
    const res = await http.get(`/contracts/${contractId}/meeting-point`).set(auth(teacherToken)).expect(200);
    expect(res.body.disclosed).toBe(false);
  });

  it('keeps the disclosure trail after access has ended', async () => {
    // A concern is raised AFTER an arrangement goes wrong, so a trail that
    // disappeared with the contract would be worthless exactly when it matters.
    const res = await http
      .get(`/admin/contracts/${contractId}/meeting-point-access`)
      .set(auth(adminToken))
      .expect(200);
    expect(res.body.disclosed).toBe(false);
    expect(res.body.hasLocation).toBe(true);
    expect(res.body.reads.length).toBeGreaterThan(0);
  });
});

/**
 * Re-consent. The 2026-09-10 revision changed what Sua does with location and
 * phone numbers, so a consent row stamped with the old version no longer
 * describes what happens to that person's data.
 */
describe('re-consent after a material policy change', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    const user = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'parent',
        phoneE164: '+233296000001',
        fullName: 'Old Consenter',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    userId = user.id;
    token = (await app.get(TokenService).issuePair({ id: userId, role: 'parent' })).accessToken;

    // Consented to the PREVIOUS version — i.e. to text that said Sua does not
    // store a home location.
    await ds.getRepository(Consent).save([
      ds.getRepository(Consent).create({ userId, consentType: 'terms', policyVersion: '2026-01-01', granted: true }),
      ds.getRepository(Consent).create({ userId, consentType: 'privacy', policyVersion: '2026-01-01', granted: true }),
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reports both documents as outstanding', async () => {
    const res = await http.get('/me/consents/status').set(auth(token)).expect(200);
    expect(res.body.upToDate).toBe(false);
    expect(res.body.outdated.map((o: { type: string }) => o.type).sort()).toEqual(['privacy', 'terms']);
    const privacy = res.body.outdated.find((o: { type: string }) => o.type === 'privacy');
    expect(privacy.acceptedVersion).toBe('2026-01-01');
    expect(privacy.currentVersion).not.toBe('2026-01-01');
  });

  it('refuses a partial acceptance', async () => {
    // Agreeing to revised Terms while declining the revised Privacy Policy is
    // not a state the product has; recording it would log consent not given.
    await http.post('/me/consents/reaccept').set(auth(token)).send({ types: ['terms'] }).expect(400);
    const still = await http.get('/me/consents/status').set(auth(token)).expect(200);
    expect(still.body.upToDate).toBe(false);
  });

  it('records a new row per document and clears the gate', async () => {
    await http.post('/me/consents/reaccept').set(auth(token)).send({ types: ['terms', 'privacy'] }).expect(200);

    const res = await http.get('/me/consents/status').set(auth(token)).expect(200);
    expect(res.body.upToDate).toBe(true);
    expect(res.body.outdated).toEqual([]);

    // The old agreement is preserved, not overwritten — the history of what
    // someone agreed to and when is the whole point of the record.
    const rows = await ds.getRepository(Consent).find({ where: { userId, consentType: 'privacy' } });
    expect(rows.map((r) => r.policyVersion).sort()).toContain('2026-01-01');
    expect(rows).toHaveLength(2);
  });

  it('is idempotent on a retry', async () => {
    await http.post('/me/consents/reaccept').set(auth(token)).send({ types: ['terms', 'privacy'] }).expect(200);
    const rows = await ds.getRepository(Consent).find({ where: { userId, consentType: 'privacy' } });
    // A dropped response or a double-tap must not stack duplicate rows.
    expect(rows).toHaveLength(2);
  });

  it('records the caller IP on the acceptance', async () => {
    // Every other consent capture site passes @Ip(). This one declared the
    // parameter and never supplied it, so the acceptance of the REVISED
    // documents — the one most likely to be contested — was the only consent in
    // the product with no IP evidence behind it.
    const rows = await ds.getRepository(Consent).find({ where: { userId, consentType: 'privacy' } });
    const fresh = rows.find((r) => r.policyVersion !== '2026-01-01');
    expect(fresh).toBeTruthy();
    expect(fresh!.sourceIp).toBeTruthy();
  });
});

/**
 * A version that moves BACKWARDS — a rollback, or a dashboard typo like
 * '2025-09-10' — must not brick the apps.
 *
 * The gate replaces the entire app, and `status` takes the lexical MAX of a
 * user's accepted versions while `reaccept` stamps the CURRENT one. So under an
 * exact-equality test the sequence was: accepted 2026-09-10 → env reverts →
 * outdated → user taps Accept → an older row is written → the max does not move
 * → still outdated → the response is seeded straight back into the cache and the
 * gate re-renders. Unclearable, for every user at once, from one env var that is
 * validated only as a non-empty string and set by hand in a dashboard.
 */
describe('a rolled-back policy version does not lock everyone out', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let config: AppConfigService;
  let aheadToken: string;
  let neverToken: string;
  let original: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    config = app.get(AppConfigService);
    original = config.env.POLICY_VERSION_PRIVACY;

    const mk = async (phone: string, versions: string[] | null) => {
      const user = await ds.getRepository(User).save(
        ds.getRepository(User).create({
          role: 'parent',
          phoneE164: phone,
          fullName: 'Rollback Parent',
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );
      if (versions) {
        for (const consentType of ['terms', 'privacy']) {
          for (const policyVersion of versions) {
            await ds
              .getRepository(Consent)
              .save(
                ds.getRepository(Consent).create({ userId: user.id, consentType, policyVersion, granted: true }),
              );
          }
        }
      }
      return (await app.get(TokenService).issuePair({ id: user.id, role: 'parent' })).accessToken;
    };

    // Accepted the CURRENT documents, then the env is rolled back beneath them.
    aheadToken = await mk('+233296000011', [original, config.env.POLICY_VERSION_TERMS]);
    neverToken = await mk('+233296000012', null);
  });

  afterAll(async () => {
    setVersions(original, config.env.POLICY_VERSION_TERMS);
    await app?.close();
  });

  const setVersions = (privacy: string, terms: string) => {
    const env = config.env as unknown as Record<string, string>;
    env.POLICY_VERSION_PRIVACY = privacy;
    env.POLICY_VERSION_TERMS = terms;
  };

  it('treats a consent AHEAD of the published version as up to date', () => {
    setVersions('2020-01-01', '2020-01-01');
    return http
      .get('/me/consents/status')
      .set(auth(aheadToken))
      .expect(200)
      .expect((res) => {
        expect(res.body.upToDate).toBe(true);
        expect(res.body.outdated).toEqual([]);
      });
  });

  it('still reports someone who never consented at all', async () => {
    // `undefined < '2020-01-01'` is FALSE in JS, so the missing case has to be
    // handled explicitly — swapping `!==` for `<` alone would silently mark
    // every never-consented user as compliant.
    setVersions('2020-01-01', '2020-01-01');
    const res = await http.get('/me/consents/status').set(auth(neverToken)).expect(200);
    expect(res.body.upToDate).toBe(false);
    expect(res.body.outdated.map((o: { type: string }) => o.type).sort()).toEqual(['privacy', 'terms']);
    expect(res.body.outdated[0].acceptedVersion).toBeNull();
  });
});
