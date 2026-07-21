import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Subject, TeacherProfile, TeacherSubject, User } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * Teacher weekly availability: an approved teacher isn't bookable until they set
 * availability; the parent's booking is validated against those windows (outside
 * → 400) and against existing bookings (double-booking → 400).
 */
describe('teacher availability', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let tokens: TokenService;
  let subjectId: string;
  let teacherId: string;
  let teacherToken: string;
  let parentToken: string;
  let wardId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    tokens = app.get(TokenService);

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'teacher', phoneE164: '+233295000001', fullName: 'Avail Tutor', status: 'active', phoneVerifiedAt: new Date() }),
    );
    teacherId = teacher.id;
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacherId,
        capability: 'in_person',
        serviceGeohash5: 'gbjk2',
        serviceRadiusKm: 10,
        languages: ['English'],
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
      }),
    );
    await ds.getRepository(TeacherSubject).save(
      ds.getRepository(TeacherSubject).create({ teacherId, subjectId, mode: 'in_person', hourlyRateMinor: 9000, currency: 'GHS' }),
    );
    await seedTeacherLevel(ds, teacherId, 3, 9000);
    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;

    const parent = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'parent', phoneE164: '+233295000002', status: 'active', phoneVerifiedAt: new Date() }),
    );
    parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    wardId = (
      await http.post('/parents/me/wards').set(auth(parentToken)).send({ fullName: 'Ama', age: 15, levelId: 3, acceptChildDataConsent: true }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  const book = (schedule: { weekday: number; startTime: string; durationMinutes: number }[]) =>
    http
      .post('/bookings')
      .set(auth(parentToken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [{ wardId, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: schedule.length, schedule }],
      });

  it('approved teacher with no availability is hidden from discovery + unbookable', async () => {
    const list = await http.get('/teachers').query({ subjectId }).expect(200);
    expect(list.body.some((t: { id: string }) => t.id === teacherId)).toBe(false);
    await http.get(`/teachers/${teacherId}`).expect(404);
    await book([{ weekday: 1, startTime: '16:00', durationMinutes: 60 }]).expect(400);
  });

  it('rejects invalid windows, then sets availability → teacher becomes bookable', async () => {
    await http
      .put('/teachers/me/availability/windows')
      .set(auth(teacherToken))
      .send({ windows: [{ weekday: 1, startTime: '18:00', endTime: '15:00' }] })
      .expect(400); // end before start

    const set = await http
      .put('/teachers/me/availability/windows')
      .set(auth(teacherToken))
      .send({ windows: [{ weekday: 1, startTime: '15:00', endTime: '18:00' }, { weekday: 3, startTime: '15:00', endTime: '18:00' }] })
      .expect(200);
    expect(set.body).toHaveLength(2);

    const list = await http.get('/teachers').query({ subjectId }).expect(200);
    const found = list.body.find((t: { id: string }) => t.id === teacherId);
    expect(found).toBeDefined();
    expect(found.availabilityWindows).toHaveLength(2);
  });

  it('rejects a booking outside the availability windows', async () => {
    // Monday 09:00 is outside the Mon 15:00–18:00 window.
    await book([{ weekday: 1, startTime: '09:00', durationMinutes: 60 }]).expect(400);
    // Monday 17:30 + 60min runs past 18:00 → outside.
    await book([{ weekday: 1, startTime: '17:30', durationMinutes: 60 }]).expect(400);
  });

  it('books a valid slot, then rejects a second booking that double-books it', async () => {
    await book([{ weekday: 1, startTime: '16:00', durationMinutes: 60 }]).expect(201);
    // Overlapping Monday 16:30 with the same teacher → double-booked.
    await book([{ weekday: 1, startTime: '16:30', durationMinutes: 60 }]).expect(400);
    // A non-overlapping window slot is fine.
    await book([{ weekday: 3, startTime: '15:00', durationMinutes: 60 }]).expect(201);
  });
});
