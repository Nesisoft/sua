import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Consent,
  Contract,
  ContractSubject,
  Notification,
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

  // --- the tutor's correction ------------------------------------------------
  //
  // The report that drove this: a tutor followed the pin, reached the right
  // building, and was led to the opposite side of the house. He was standing on
  // the correct spot and had no way to say so. It carries money — an unfindable
  // house becomes `no_access`, which pays him a share of a lesson nobody taught
  // out of this family's escrow.

  // ~18m north-east of the parent's pin: the realistic "wrong side of the
  // house" correction, not a different address.
  const SUG_LAT = 5.60386;
  const SUG_LNG = -0.18692;

  it('lets only the tutor suggest a correction', async () => {
    // The parent has their own route (PUT .../location) and must not be able to
    // route round it; a non-party must not even learn the contract exists.
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(parentToken))
      .send({ latitude: SUG_LAT, longitude: SUG_LNG })
      .expect(404);
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(strangerToken))
      .send({ latitude: SUG_LAT, longitude: SUG_LNG })
      .expect(404);
  });

  it('rejects an implausible suggested pin', async () => {
    // Same guard as the parent's pin: 0,0 is ~380km off the coast and looks
    // like a real place on a map of Ghana.
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(teacherToken))
      .send({ latitude: 0, longitude: 0 })
      .expect(400);
  });

  it('records a suggestion WITHOUT touching the real location, and tells the parent', async () => {
    // The whole design in one assertion: the tutor writes `suggested*` and the
    // parent's `location*` is untouched. That split is what keeps the published
    // Privacy Policy's "the exact spot YOU pin on the map" literally true.
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(teacherToken))
      .send({ latitude: SUG_LAT, longitude: SUG_LNG, label: 'Blue gate is on the Ring Road side' })
      .expect(201);

    const row = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });
    expect(Number(row.locationLat)).toBeCloseTo(LAT, 5);
    expect(Number(row.locationLng)).toBeCloseTo(LNG, 5);
    expect(Number(row.suggestedLocationLat)).toBeCloseTo(SUG_LAT, 5);
    expect(row.suggestedLocationBy).toBe(teacherId);

    const notes = await ds.getRepository(Notification).find({ where: { userId: parentId } });
    expect(notes.map((n) => n.template)).toContain('lesson_location_suggested');

    // The audit row records that a correction was proposed and never the
    // coordinates — the same rule the read audit follows.
    const logs = await ds
      .getRepository(AuditLog)
      .find({ where: { entityId: contractId, action: 'contract.location_suggested' } });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs[0].changes)).not.toContain(String(SUG_LAT));
  });

  it('shows the parent how far the correction moves the pin', async () => {
    // This is what the parent actually decides on: ~18m round the back of the
    // house is obviously right; a 4km jump means the tutor went somewhere else.
    const res = await http
      .get(`/contracts/${contractId}/meeting-point`)
      .set(auth(parentToken))
      .expect(200);
    expect(res.body.suggestion.byName).toBe('Kofi Tutor');
    expect(res.body.suggestion.label).toBe('Blue gate is on the Ring Road side');
    expect(res.body.suggestion.metresFromCurrent).toBeGreaterThan(5);
    expect(res.body.suggestion.metresFromCurrent).toBeLessThan(60);
  });

  it('carries an outstanding suggestion into the parent’s data export', async () => {
    // It is a precise coordinate for THIS family's home that Sua is holding, so
    // it is theirs to see even though the tutor authored it.
    const res = await http.get('/me/data-export').set(auth(parentToken)).expect(200);
    const entry = res.body.lessonLocations.find(
      (l: { contractId: string }) => l.contractId === contractId,
    );
    expect(entry.suggested).not.toBeNull();
    expect(entry.suggested.latitude).toBeCloseTo(SUG_LAT, 5);
  });

  it('refuses a suggestion from a tutor safeguarding has suspended', async () => {
    // The sharpest case, mirroring the read gate: a frozen tutor stops having a
    // say in where a child is sent, immediately — not after an outcome.
    const before = (await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } })).status;
    await ds.getRepository(Contract).update({ id: contractId }, { status: 'suspended' });
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(teacherToken))
      .send({ latitude: SUG_LAT, longitude: SUG_LNG })
      .expect(400);
    await ds.getRepository(Contract).update({ id: contractId }, { status: before });
  });

  it('applies the correction only when the PARENT approves, and tells the tutor', async () => {
    await http
      .post(`/contracts/${contractId}/location/suggestion/approve`)
      .set(auth(teacherToken))
      .expect(404);

    await http
      .post(`/contracts/${contractId}/location/suggestion/approve`)
      .set(auth(parentToken))
      .expect(201);

    const row = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });
    expect(Number(row.locationLat)).toBeCloseTo(SUG_LAT, 5);
    expect(row.locationLabel).toBe('Blue gate is on the Ring Road side');
    // The PARENT is recorded as having set it, because they did — they approved
    // it. The tutor's authorship lives in the audit row.
    expect(row.locationSetBy).toBe(parentId);
    // …and the suggestion is gone, so it cannot be approved twice.
    expect(row.suggestedLocationLat).toBeNull();
    expect(row.suggestedLocationBy).toBeNull();

    const notes = await ds.getRepository(Notification).find({ where: { userId: teacherId } });
    expect(notes.map((n) => n.template)).toContain('lesson_location_suggestion_approved');

    await http
      .post(`/contracts/${contractId}/location/suggestion/approve`)
      .set(auth(parentToken))
      .expect(400);
  });

  it('keeps the parent’s own note when the tutor suggested none', async () => {
    // The directions were what was WRONG, so an empty suggestion note must not
    // silently wipe the parent's "blue gate opposite the Shell station".
    await ds
      .getRepository(Contract)
      .update({ id: contractId }, { locationLabel: 'Opposite the Shell station' });
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(teacherToken))
      .send({ latitude: LAT, longitude: LNG })
      .expect(201);
    await http
      .post(`/contracts/${contractId}/location/suggestion/approve`)
      .set(auth(parentToken))
      .expect(201);
    const row = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });
    expect(row.locationLabel).toBe('Opposite the Shell station');
  });

  it('clears a rejected correction, moves nothing, and still tells the tutor', async () => {
    await http
      .post(`/contracts/${contractId}/location/suggestion`)
      .set(auth(teacherToken))
      .send({ latitude: SUG_LAT, longitude: SUG_LNG })
      .expect(201);
    const before = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });

    await http
      .post(`/contracts/${contractId}/location/suggestion/reject`)
      .set(auth(parentToken))
      .expect(201);

    const after = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });
    expect(Number(after.locationLat)).toBeCloseTo(Number(before.locationLat), 5);
    expect(after.suggestedLocationLat).toBeNull();

    // A correction that silently vanishes leaves the tutor unable to tell
    // "pending" from "refused" — and they have to find the door again next week.
    const notes = await ds.getRepository(Notification).find({ where: { userId: teacherId } });
    expect(notes.map((n) => n.template)).toContain('lesson_location_suggestion_rejected');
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

  it('erases a pending correction from BOTH sides', async () => {
    // contracts.location_* is scoped by parentId and meeting_link by teacherId;
    // a tutor-authored coordinate about a family's home belongs to both. The
    // attribution CHECK makes a half-scrub impossible anyway: coordinates with
    // no author violate it, so nulling only `by` would fail the update outright.
    //
    // Seeded directly rather than through the route, because this runs after the
    // contract has been killed off by the revocation tests above — erasure must
    // work on a dead contract too, which is exactly when it is usually asked for.
    await ds.getRepository(Contract).update(
      { id: contractId },
      {
        suggestedLocationLat: 5.60386,
        suggestedLocationLng: -0.18692,
        suggestedLocationBy: teacherId,
        suggestedLocationAt: new Date(),
      },
    );

    await http
      .post(`/admin/compliance/users/${teacherId}/erase`)
      .set(auth(adminToken))
      .expect(200)
      .expect((res) => {
        expect(res.body.anonymized).toContain('contract_location_suggestions');
      });

    const row = await ds.getRepository(Contract).findOneOrFail({ where: { id: contractId } });
    expect(row.suggestedLocationLat).toBeNull();
    expect(row.suggestedLocationBy).toBeNull();
    // The family's own pin is untouched — erasing the tutor must not delete
    // where their lessons happen.
    expect(row.locationLat).not.toBeNull();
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
