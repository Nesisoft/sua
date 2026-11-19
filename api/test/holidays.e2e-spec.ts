import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, In, MoreThan } from 'typeorm';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  Notification,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { TokenService } from '../src/identity/token/token.service';
import { SessionSchedulingService } from '../src/sessions/session-scheduling.service';
import { EscrowService } from '../src/wallet/escrow.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DAY = 86_400_000;

/**
 * Public holidays. `calendar_exceptions` has been honoured by lesson creation
 * since Phase 3, but nothing could add a row, so lessons were created for
 * Christmas Day like any other. Adding a holiday must also take that day's
 * lessons OFF the timetable — not cancel them: a cancelled row is still billed
 * and blocks the slot from coming back if the holiday is removed.
 */
describe('public holidays', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let scheduling: SessionSchedulingService;
  let adminToken: string;
  let parentToken: string;
  let contractId: string;
  let parentId: string;
  let teacherId: string;
  /** The calendar day of the first upcoming lesson — the day we make a holiday. */
  let day: string;
  let lessonsThatDay: number;
  let allUpcoming: string[];
  let holidayId: string;

  const upcoming = async () =>
    (
      await ds.getRepository(Session).find({
        where: { contractId, status: In(['scheduled', 'reminded']), scheduledStart: MoreThan(new Date()) },
      })
    )
      .map((s) => s.scheduledStart.toISOString())
      .sort();
  const rowsOn = (d: string) =>
    ds
      .getRepository(Session)
      .createQueryBuilder('s')
      .where('s.contract_id = :contractId', { contractId })
      .andWhere("(s.scheduled_start AT TIME ZONE 'UTC')::date = :d", { d })
      .getCount();
  const notes = (userId: string, template: string) =>
    ds.getRepository(Notification).find({ where: { userId, template } });

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    scheduling = app.get(SessionSchedulingService);
    const tokens = app.get(TokenService);
    const admin = await app.get(UsersService).provisionStaff('+233294000099', 'admin', 'Admin');
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;

    const users = ds.getRepository(User);
    const teacher = await users.save(
      users.create({ role: 'teacher', phoneE164: '+233294000001', fullName: 'Kofi Tutor', status: 'active', phoneVerifiedAt: new Date() }),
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
    const parent = await users.save(
      users.create({ role: 'parent', phoneE164: '+233294000002', fullName: 'Ama Mensah', status: 'active', phoneVerifiedAt: new Date() }),
    );
    parentId = parent.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Kojo Mensah', levelId: 3 }));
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
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10),
        confirmedBy: admin.user.id,
      }),
    );
    contractId = contract.id;
    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const line = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId,
        wardId: ward.id,
        subjectId: subject.id,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 2,
      }),
    );
    const today = new Date().getUTCDay();
    for (const weekday of [(today + 2) % 7, (today + 4) % 7]) {
      await ds.getRepository(ContractSchedule).save(
        ds.getRepository(ContractSchedule).create({
          contractSubjectId: line.id,
          weekday,
          startTime: '10:00',
          durationMinutes: 60,
        }),
      );
    }
    await scheduling.generate(contractId, new Date(), new Date(Date.now() + 28 * DAY));
    allUpcoming = await upcoming();
    day = allUpcoming[0].slice(0, 10);
    lessonsThatDay = await rowsOn(day);
  });

  afterAll(async () => {
    await app.close();
  });

  it('says what a date would take off the timetable before anyone confirms', async () => {
    const res = await http.get(`/admin/holidays/impact?date=${day}`).set(auth(adminToken)).expect(200);
    expect(res.body).toEqual({ date: day, lessons: lessonsThatDay, arrangements: 1 });
    expect(lessonsThatDay).toBeGreaterThan(0);
  });

  it('is for staff only', async () => {
    await http.get('/admin/holidays').set(auth(parentToken)).expect(403);
    await http.post('/admin/holidays').set(auth(parentToken)).send({ date: day, label: 'Test' }).expect(403);
  });

  it('refuses a past day and a day that does not exist', async () => {
    await http.post('/admin/holidays').set(auth(adminToken)).send({ date: '2020-01-01', label: 'Old' }).expect(400);
    await http.post('/admin/holidays').set(auth(adminToken)).send({ date: '2031-02-30', label: 'No' }).expect(400);
    await http.post('/admin/holidays').set(auth(adminToken)).send({ date: '25/12/2031', label: 'No' }).expect(400);
  });

  it('takes that day’s lessons off the timetable, and only that day’s', async () => {
    const escrow = app.get(EscrowService);
    const bounds = escrow.monthBounds(day.slice(0, 7));
    const billedBefore = await escrow.computeMonthAmount(contractId, bounds);

    const res = await http
      .post('/admin/holidays')
      .set(auth(adminToken))
      .send({ date: day, label: '  Founders’ Day ' })
      .expect(201);
    holidayId = res.body.holiday.id;
    expect(res.body).toMatchObject({
      holiday: { date: day, label: 'Founders’ Day' },
      lessonsRemoved: lessonsThatDay,
      arrangements: 1,
    });

    // Gone entirely — a cancelled row would still be billed and would block the
    // slot from coming back.
    expect(await rowsOn(day)).toBe(0);
    expect(await upcoming()).toEqual(allUpcoming.filter((s) => !s.startsWith(day)));
    expect(await escrow.computeMonthAmount(contractId, bounds)).toBe(billedBefore - lessonsThatDay * 10000);

    // The hourly sweep does not put them back.
    await scheduling.generateForActiveContracts(new Date(), new Date(Date.now() + 28 * DAY));
    expect(await rowsOn(day)).toBe(0);

    const audit = await ds.getRepository(AuditLog).findOneOrFail({ where: { action: 'calendar.holiday_added' } });
    expect(audit.changes).toMatchObject({ date: day, lessonsRemoved: lessonsThatDay });
  });

  it('tells the family and the tutor once each, naming the child and the day', async () => {
    for (const userId of [parentId, teacherId]) {
      const sent = await notes(userId, 'holiday_no_lessons');
      expect(sent).toHaveLength(1);
      expect(sent[0].payload).toMatchObject({ contractId, date: day, label: 'Founders’ Day', wardName: 'Kojo' });
    }
    const inbox = await http.get('/me/notifications').set(auth(parentToken)).expect(200);
    const row = inbox.body.find((n: { template: string }) => n.template === 'holiday_no_lessons');
    expect(row.body).toMatch(/Kojo’s lesson on .* won’t take place — it’s Founders’ Day, a public holiday/);
  });

  it('refuses the same day twice', async () => {
    await http.post('/admin/holidays').set(auth(adminToken)).send({ date: day, label: 'Again' }).expect(409);
  });

  it('lists the holidays', async () => {
    const res = await http.get('/admin/holidays').set(auth(adminToken)).expect(200);
    expect(res.body).toEqual([{ id: holidayId, date: day, label: 'Founders’ Day' }]);
  });

  it('puts the lessons back when the holiday is removed', async () => {
    const res = await http.delete(`/admin/holidays/${holidayId}`).set(auth(adminToken)).expect(200);
    expect(res.body).toEqual({ lessonsRestored: lessonsThatDay, arrangements: 1 });
    expect(await upcoming()).toEqual(allUpcoming);
    for (const userId of [parentId, teacherId]) {
      expect(await notes(userId, 'holiday_lessons_restored')).toHaveLength(1);
    }
    await http.delete(`/admin/holidays/${holidayId}`).set(auth(adminToken)).expect(404);
  });
});
