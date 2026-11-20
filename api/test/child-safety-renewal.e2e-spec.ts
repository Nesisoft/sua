import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { SYSTEM_SENTINEL_USER_ID } from '@sua/shared';
import {
  Notification,
  SafetyDeclaration,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  User,
} from '../src/database/entities';
import { AppConfigService } from '../src/config/app-config.service';
import { TokenService } from '../src/identity/token/token.service';
import {
  CHILD_SAFETY_PUBLISHED,
  POLICY_PUBLICATION_ENTITY,
} from '../src/teachers/child-safety-renewal.service';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DAY = 86_400_000;
/** A version older than the one in force: a tutor who signed before the revision. */
const OLD = '2025-06-01';

/**
 * Re-signing a revised Child Safety policy (decision 6B).
 *
 * A revision is the state where an approved tutor's newest declaration is behind
 * the version in force. They keep appearing for the grace period (14 days from
 * when the version was first published), then drop out of search and new
 * bookings until they sign. The grace running out is simulated by moving the
 * publication record back in time — which is exactly what time does.
 */
describe('re-signing a revised Child Safety policy', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let current: string;
  let subjectId: string;

  let signedId: string;
  let behindId: string;
  let behindToken: string;
  let parentToken: string;
  let adminToken: string;
  let wardId: string;

  const tutor = async (phone: string, name: string, signedVersion: string) => {
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'teacher', phoneE164: phone, fullName: name, status: 'active', phoneVerifiedAt: new Date() }),
    );
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: u.id,
        capability: 'in_person',
        serviceGeohash5: 'ebzze',
        serviceRadiusKm: 10,
        languages: ['English'],
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
      }),
    );
    await seedTeacherLevel(ds, u.id, 3, 9000);
    await ds.getRepository(TeacherAvailability).save(
      ds.getRepository(TeacherAvailability).create({ teacherId: u.id, weekday: 1, startTime: '16:00', endTime: '19:00' }),
    );
    await ds.getRepository(SafetyDeclaration).save(
      ds.getRepository(SafetyDeclaration).create({ teacherId: u.id, policyVersion: signedVersion }),
    );
    return u.id;
  };

  const searchIds = async () =>
    ((await http.get('/teachers').query({ levelId: 3 }).expect(200)).body as { id: string }[]).map((t) => t.id);

  const book = (teacherId: string) =>
    http
      .post('/bookings')
      .set(auth(parentToken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId,
            subjectIds: [subjectId],
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 1,
            schedule: [{ weekday: 1, startTime: '16:00', durationMinutes: 60 }],
          },
        ],
      });

  const runSweep = async () =>
    (await http.post('/admin/scheduler/child-safety-renewal').set(auth(adminToken)).expect(200)).body;

  const notes = (template: string) =>
    ds.getRepository(Notification).find({ where: { userId: behindId, template } });

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    current = app.get(AppConfigService).env.POLICY_VERSION_CHILD_SAFETY;
    const tokens = app.get(TokenService);

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
    signedId = await tutor('+233297200001', 'Signed Tutor', current);
    behindId = await tutor('+233297200002', 'Behind Tutor', OLD);
    behindToken = (await tokens.issuePair({ id: behindId, role: 'teacher' })).accessToken;

    const parent = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'parent', phoneE164: '+233297200003', status: 'active', phoneVerifiedAt: new Date() }),
    );
    parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    wardId = (
      await http
        .post('/parents/me/wards')
        .set(auth(parentToken))
        .send({ fullName: 'Ama', levelId: 3, acceptChildDataConsent: true })
        .expect(201)
    ).body.id;
    const admin = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'admin', phoneE164: '+233297200009', fullName: 'Ops', status: 'active', phoneVerifiedAt: new Date() }),
    );
    adminToken = (await tokens.issuePair({ id: admin.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('records when the version in force was first published, once', async () => {
    const rows = await ds.query(
      `SELECT changes, created_at FROM audit_log WHERE entity_type = $1 AND entity_id = $2 AND action = $3`,
      [POLICY_PUBLICATION_ENTITY, SYSTEM_SENTINEL_USER_ID, CHILD_SAFETY_PUBLISHED],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].changes).toEqual({ version: current });
  });

  it('keeps a tutor who is behind in search during the grace, and tells them by when', async () => {
    expect(await searchIds()).toEqual(expect.arrayContaining([signedId, behindId]));

    const me = (await http.get('/teachers/me').set(auth(behindToken)).expect(200)).body;
    expect(me.childSafetyRenewal).toMatchObject({ currentVersion: current, signedVersion: OLD, hidden: false });
    const days = (Date.parse(me.childSafetyRenewal.deadline) - Date.parse(me.childSafetyRenewal.publishedAt)) / DAY;
    expect(days).toBe(14);
  });

  it('asks nothing of a tutor who has signed the version in force', async () => {
    const token = (await app.get(TokenService).issuePair({ id: signedId, role: 'teacher' })).accessToken;
    const me = (await http.get('/teachers/me').set(auth(token)).expect(200)).body;
    expect(me.childSafetyRenewal).toBeNull();
  });

  it('tells each tutor who is behind once, however often the sweep runs', async () => {
    expect(await runSweep()).toEqual({ unsigned: 1, notified: 1, hidden: 0 });
    expect(await runSweep()).toEqual({ unsigned: 1, notified: 0, hidden: 0 });
    const sent = await notes('child_safety_resign_needed');
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ version: current, daysLeft: 14 });
    // The tutor who signed is never told anything.
    expect(await ds.getRepository(Notification).count({ where: { userId: signedId } })).toBe(0);
  });

  it('lists who has not signed for ops, and refuses anyone but staff', async () => {
    const res = await http.get('/admin/compliance/child-safety').set(auth(adminToken)).expect(200);
    expect(res.body).toMatchObject({ currentVersion: current, graceDays: 14 });
    expect(res.body.unsigned).toEqual([
      { teacherId: behindId, fullName: 'Behind Tutor', phoneE164: '+233297200002', signedVersion: OLD, hidden: false },
    ]);
    await http.get('/admin/compliance/child-safety').set(auth(parentToken)).expect(403);
  });

  describe('once the grace has run out', () => {
    beforeAll(async () => {
      await ds.query(
        `UPDATE audit_log SET created_at = created_at - interval '15 days' WHERE entity_type = $1 AND action = $2`,
        [POLICY_PUBLICATION_ENTITY, CHILD_SAFETY_PUBLISHED],
      );
    });

    it('drops the tutor from search and their profile page, but not the one who signed', async () => {
      const ids = await searchIds();
      expect(ids).toContain(signedId);
      expect(ids).not.toContain(behindId);
      await http.get(`/teachers/${behindId}`).expect(404);
    });

    it('refuses a new booking with them, and still takes one with the tutor who signed', async () => {
      const refused = await book(behindId).expect(400);
      expect(refused.body.message).toBe('Teacher is not available for booking');
      await book(signedId).expect(201);
    });

    it('tells the tutor they are hidden, once, and shows ops the same', async () => {
      const me = (await http.get('/teachers/me').set(auth(behindToken)).expect(200)).body;
      expect(me.childSafetyRenewal.hidden).toBe(true);

      expect(await runSweep()).toEqual({ unsigned: 1, notified: 1, hidden: 1 });
      expect(await runSweep()).toMatchObject({ notified: 0 });
      expect(await notes('child_safety_resign_overdue')).toHaveLength(1);

      const report = await http.get('/admin/compliance/child-safety').set(auth(adminToken)).expect(200);
      expect(report.body.unsigned[0].hidden).toBe(true);
    });

    it('brings them straight back once they sign', async () => {
      await http
        .post('/teachers/me/safety-declaration')
        .set(auth(behindToken))
        .send({ policyVersion: current })
        .expect(200);

      expect(await searchIds()).toContain(behindId);
      const me = (await http.get('/teachers/me').set(auth(behindToken)).expect(200)).body;
      expect(me.childSafetyRenewal).toBeNull();
      const report = await http.get('/admin/compliance/child-safety').set(auth(adminToken)).expect(200);
      expect(report.body.unsigned).toEqual([]);
    });
  });
});
