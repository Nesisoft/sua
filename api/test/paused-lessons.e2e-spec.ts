import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, In, MoreThan } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  EscrowHold,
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
import { EscrowLifecycleService } from '../src/wallet/escrow-lifecycle.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DAY = 86_400_000;

/**
 * Paused lessons come back.
 *
 * `generate` skips any slot that already has a session row in ANY status. The
 * non-payment pause and the safeguarding freeze used to mark upcoming lessons
 * `cancelled`, so paying (or being cleared) regenerated only the slots past the
 * four weeks already on the timetable: the very next month of lessons stayed
 * gone. The old test of this asserted `upcoming >= 0`, which cannot fail.
 *
 * These tests use a contract with a real weekly timetable, record the exact
 * slots it produces, and require the SAME slots after the pause lifts.
 */
describe('paused lessons come back', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let tokens: TokenService;
  let scheduling: SessionSchedulingService;
  let adminId: string;
  let adminToken: string;
  let subjectId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    tokens = app.get(TokenService);
    scheduling = app.get(SessionSchedulingService);
    const admin = await app.get(UsersService).provisionStaff('+233293000099', 'admin', 'Admin');
    adminId = admin.user.id;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;
    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  /** A confirmed, active contract that meets twice a week, with nothing on the timetable yet. */
  async function liveContract(n: number) {
    const users = ds.getRepository(User);
    const teacher = await users.save(
      users.create({
        role: 'teacher',
        phoneE164: `+2332930001${n}0`,
        fullName: `Tutor ${n}`,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacher.id,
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
      users.create({
        role: 'parent',
        phoneE164: `+2332930001${n}1`,
        fullName: `Parent ${n}`,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: parent.id, fullName: `Ward ${n}`, levelId: 3 }));
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: parent.id,
        teacherId: teacher.id,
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
        parentId: parent.id,
        teacherId: teacher.id,
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10),
        confirmedBy: adminId,
      }),
    );
    const line = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId: ward.id,
        subjectId,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 2,
      }),
    );
    // Two weekdays that start tomorrow and the day after next, so the window
    // always holds lessons whatever day the suite runs.
    const today = new Date().getUTCDay();
    for (const weekday of [(today + 1) % 7, (today + 3) % 7]) {
      await ds.getRepository(ContractSchedule).save(
        ds.getRepository(ContractSchedule).create({
          contractSubjectId: line.id,
          weekday,
          startTime: '10:00',
          durationMinutes: 60,
        }),
      );
    }
    return { contract, line, teacher, parent, ward };
  }

  /** The upcoming lesson slots on the timetable, as sorted ISO start times. */
  async function upcomingSlots(contractId: string): Promise<string[]> {
    const rows = await ds.getRepository(Session).find({
      where: { contractId, status: In(['scheduled', 'reminded']), scheduledStart: MoreThan(new Date()) },
    });
    return rows.map((s) => s.scheduledStart.toISOString()).sort();
  }

  async function cancelledUpcoming(contractId: string): Promise<number> {
    return ds.getRepository(Session).count({
      where: { contractId, status: 'cancelled' as never, scheduledStart: MoreThan(new Date()) },
    });
  }

  const window = () => {
    const now = new Date();
    return [now, new Date(now.getTime() + 28 * DAY)] as const;
  };

  it('puts every lesson back once a family that was paused for non-payment pays', async () => {
    const { contract, line, teacher, parent, ward } = await liveContract(1);
    await scheduling.generate(contract.id, ...window());
    const before = await upcomingSlots(contract.id);
    expect(before.length).toBeGreaterThanOrEqual(6);

    // Two lessons taught and not paid for — the cap for a twice-weekly contract.
    for (const daysAgo of [1, 2]) {
      const start = new Date(Date.now() - daysAgo * DAY - 3 * 3_600_000);
      await ds.getRepository(Session).save(
        ds.getRepository(Session).create({
          contractId: contract.id,
          contractSubjectId: line.id,
          teacherId: teacher.id,
          wardId: ward.id,
          mode: 'in_person',
          status: 'logged' as never,
          scheduledStart: start,
          scheduledEnd: new Date(start.getTime() + 3_600_000),
          amountMinor: 10000,
          currency: 'GHS',
        }),
      );
    }

    const lifecycle = app.get(EscrowLifecycleService);
    const paused = await lifecycle.sweep(new Date());
    expect(paused.paused).toBe(1);
    expect(await upcomingSlots(contract.id)).toEqual([]);
    // REMOVED, not cancelled: a cancelled row would block its slot for good.
    expect(await cancelledUpcoming(contract.id)).toBe(0);

    // The hourly sweep must not put them back while the family still owes.
    await scheduling.generateForActiveContracts(...window());
    expect(await upcomingSlots(contract.id)).toEqual([]);

    // The family pays for the work already done.
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({ contractId: contract.id, amountMinor: 1_000_000, currency: 'GHS' }),
    );
    const resumed = await lifecycle.sweep(new Date());
    expect(resumed.resumed).toBe(1);
    // The SAME lessons, not merely some: the old code brought back only the
    // slots past the four weeks already generated.
    expect(await upcomingSlots(contract.id)).toEqual(before);

    for (const userId of [parent.id, teacher.id]) {
      const notes = await ds.getRepository(Notification).find({ where: { userId } });
      expect(notes.filter((n) => n.template === 'sessions_resumed')).toHaveLength(1);
    }
    // Told once, not on every daily sweep.
    expect((await lifecycle.sweep(new Date())).resumed).toBe(0);
  });

  it('never tells a family its lessons "resumed" when they were never paused', async () => {
    const { parent } = await liveContract(2);
    // Nothing on the timetable yet — as for a contract confirmed minutes ago.
    await app.get(EscrowLifecycleService).sweep(new Date());
    const notes = await ds.getRepository(Notification).find({ where: { userId: parent.id } });
    expect(notes.some((n) => n.template === 'sessions_resumed')).toBe(false);
  });

  it('puts every lesson back when a frozen tutor is reinstated', async () => {
    const { contract, teacher, parent } = await liveContract(3);
    await scheduling.generate(contract.id, ...window());
    const before = await upcomingSlots(contract.id);
    expect(before.length).toBeGreaterThanOrEqual(6);

    const parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    await http
      .post('/conduct/complaints')
      .set(auth(parentToken))
      .send({ teacherId: teacher.id, category: 'welfare', detail: 'a welfare concern to review' })
      .expect(201);
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contract.id })).status).toBe('suspended');
    expect(await upcomingSlots(contract.id)).toEqual([]);
    expect(await cancelledUpcoming(contract.id)).toBe(0);

    const cases = await http.get('/admin/safeguarding-cases').set(auth(adminToken)).expect(200);
    const c = cases.body.find((x: { teacherId: string }) => x.teacherId === teacher.id);
    await http
      .post(`/admin/safeguarding-cases/${c.id}/resolve`)
      .set(auth(adminToken))
      .send({ outcome: 'reinstated' })
      .expect(200);

    expect(await upcomingSlots(contract.id)).toEqual(before);
  });
});
