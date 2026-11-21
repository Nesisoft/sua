import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource, In, MoreThan } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  EscrowHold,
  Notification,
  Payment,
  Session,
  SessionEvent,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import { SessionSchedulingService } from '../src/sessions/session-scheduling.service';
import { EscrowLifecycleService } from '../src/wallet/escrow-lifecycle.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const signWebhook = (body: string) => createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LESSON = 10_000; // GH₵100

class FakePaystack {
  readonly name = 'paystack';
  async initialize(p: InitializeParams) {
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

/**
 * Rolling monthly arrangements, every lesson paid for before it happens
 * (decision 2026-11).
 *
 *  - A lesson still unpaid LESSON_PAYMENT_CUTOFF_HOURS (3) before it starts is
 *    called off, and both sides are told. Money covers lessons in date order.
 *  - Lessons called off for UNPAID_ARRANGEMENT_END_DAYS (14) with nothing paid
 *    end the arrangement, and whatever is left is refunded.
 *  - Either side may stop after this month, with no approval; the one who chose
 *    it may change their mind. When the day passes the arrangement ends and any
 *    money not used is refunded.
 */
describe('paid before it happens (decision 2026-11)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let lifecycle: EscrowLifecycleService;
  let parentToken: string;
  let teacherToken: string;
  let strangerToken: string;
  let adminToken: string;
  let parentId: string;
  let teacherId: string;
  let wardId: string;
  let subjectId: string;
  let adminId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    lifecycle = app.get(EscrowLifecycleService);
    const tokens = app.get(TokenService);

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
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
    const stranger = await users.save(
      users.create({ role: 'parent', phoneE164: '+233294000003', fullName: 'Someone Else', status: 'active', phoneVerifiedAt: new Date() }),
    );
    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId, fullName: 'Esi Mensah', levelId: 3 }))
    ).id;
    const admin = await app.get(UsersService).provisionStaff('+233294000099', 'admin', 'Admin');
    adminId = admin.user.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    strangerToken = (await tokens.issuePair({ id: stranger.id, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  /** A live, confirmed, rolling arrangement (no trial, no end date). */
  const makeContract = async (): Promise<{ contractId: string; csId: string }> => {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 1,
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
        startDate: new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10),
        confirmedBy: adminId,
      }),
    );
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId,
        subjectId,
        mode: 'in_person',
        hourlyRateMinor: LESSON,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    return { contractId: contract.id, csId: cs.id };
  };

  const seedSession = (contractId: string, csId: string, status: string, when: Date) =>
    ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId: csId,
        teacherId,
        wardId,
        mode: 'in_person',
        status: status as never,
        scheduledStart: when,
        scheduledEnd: new Date(when.getTime() + HOUR),
        amountMinor: LESSON,
        currency: 'GHS',
      }),
    );

  /** A lesson called off for not being paid for, the way the sweep records it. */
  const seedCalledOff = async (contractId: string, csId: string, when: Date) => {
    const s = await seedSession(contractId, csId, 'cancelled', when);
    await ds.getRepository(SessionEvent).save(
      ds.getRepository(SessionEvent).create({
        sessionId: s.id,
        eventType: 'cancelled' as never,
        payload: { cause: 'not_paid' },
      }),
    );
    return s;
  };

  /** An open-ended hold (covers any day), with the ledger posting funding makes. */
  const fundHold = async (contractId: string, amountMinor: number) => {
    const hold = await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({ contractId, amountMinor, currency: 'GHS' }),
    );
    await app.get(LedgerService).post(
      `test:escrow:fund:${hold.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -amountMinor },
        { account: { type: 'escrow_holding' }, amountMinor },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
    return hold;
  };

  const notes = (userId: string, template: string) =>
    ds.getRepository(Notification).find({ where: { userId, template: template as never } });

  it('lets a paid-for lesson go ahead and calls off the next one the money does not reach', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, LESSON); // one lesson's worth
    const first = await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + HOUR));
    const second = await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 2 * HOUR));

    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.nextLessonPaid).toBe(true);

    const res = await lifecycle.callOffUnpaid(new Date());
    expect(res.calledOff).toBe(1);
    // Money covers lessons in date order: the earlier one is paid for.
    expect((await ds.getRepository(Session).findOneByOrFail({ id: first.id })).status).toBe('scheduled');
    expect((await ds.getRepository(Session).findOneByOrFail({ id: second.id })).status).toBe('cancelled');
    const [teacherNote] = await notes(teacherId, 'lesson_called_off_unpaid');
    expect(teacherNote.payload).toMatchObject({ sessionId: second.id, audience: 'teacher', wardName: 'Esi' });
    expect((await notes(parentId, 'lesson_called_off_unpaid'))[0].payload).toMatchObject({ audience: 'parent' });
  });

  it('reads a lesson stored to the microsecond as unpaid, not paid', async () => {
    // Postgres keeps microseconds; a JS Date only milliseconds. A window ending
    // at the start read back through a Date stopped just short of such a row,
    // left the lesson out, and reported it paid with nothing paid at all.
    const { contractId, csId } = await makeContract();
    const s = await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 5 * HOUR));
    await ds.query(`UPDATE sessions SET scheduled_start = scheduled_start + interval '123 microseconds' WHERE id = $1`, [s.id]);
    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.nextLessonPaid).toBe(false);
  });

  it('leaves a lesson beyond the cut-off alone, even unpaid', async () => {
    const { contractId, csId } = await makeContract();
    const later = await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 5 * HOUR));
    await lifecycle.callOffUnpaid(new Date());
    expect((await ds.getRepository(Session).findOneByOrFail({ id: later.id })).status).toBe('scheduled');
  });

  it('ends an arrangement 14 days after its first called-off lesson, refunding what is left', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, 4_000); // not enough for a lesson
    await seedCalledOff(contractId, csId, new Date(Date.now() - 15 * DAY));
    const next = await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 2 * DAY));

    // Thirteen days in: not yet.
    expect((await lifecycle.sweep(new Date(Date.now() - 2 * DAY))).ended).toBe(0);
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).status).toBe('active');

    const refundBefore = await app.get(LedgerService).balanceOf('refund_clearing', null);
    expect((await lifecycle.sweep(new Date())).ended).toBe(1);
    const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    expect(contract.status).toBe('cancelled');
    expect((await ds.getRepository(Session).findOneByOrFail({ id: next.id })).status).toBe('cancelled');
    // The GH₵40 left is the family's, and a refund is owed for it.
    expect(await app.get(LedgerService).balanceOf('refund_clearing', null)).toBe(refundBefore + 4_000);
    const owed = await ds.getRepository(Payment).findOneOrFail({ where: { contractId, paymentType: 'refund' as never } });
    expect(owed.amountMinor).toBe(4_000);
    for (const [userId, audience] of [
      [parentId, 'parent'],
      [teacherId, 'teacher'],
    ] as const) {
      const [n] = (await notes(userId, 'contract_ended_unpaid')).filter((x) => x.payload?.contractId === contractId);
      expect(n?.payload).toMatchObject({ audience, refundedMinor: 4_000 });
    }
  });

  it('does not end an arrangement whose next lesson has been paid for', async () => {
    const { contractId, csId } = await makeContract();
    await seedCalledOff(contractId, csId, new Date(Date.now() - 15 * DAY));
    await fundHold(contractId, LESSON);
    await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 2 * DAY));
    await lifecycle.sweep(new Date());
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).status).toBe('active');
    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.paused).toBe(false);
  });

  it('starts the clock again once a lesson has gone ahead', async () => {
    const { contractId, csId } = await makeContract();
    await seedCalledOff(contractId, csId, new Date(Date.now() - 20 * DAY));
    await fundHold(contractId, LESSON);
    await seedSession(contractId, csId, 'verified', new Date(Date.now() - 10 * DAY)); // paid, went ahead
    await seedSession(contractId, csId, 'scheduled', new Date(Date.now() + 2 * DAY)); // unpaid
    await lifecycle.sweep(new Date());
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).status).toBe('active');
    expect(await lifecycle.unpaidRun(contractId)).toBeNull();
  });

  it('tells the tutor when a family pays after lessons were called off — and only then', async () => {
    const offWhen = new Date(Date.now() + 3 * DAY);
    const period = offWhen.toISOString().slice(0, 7);
    for (const calledOff of [true, false]) {
      const { contractId, csId } = await makeContract();
      if (calledOff) await seedCalledOff(contractId, csId, new Date(Date.now() - DAY));
      await seedSession(contractId, csId, 'scheduled', offWhen);
      const before = (await notes(teacherId, 'sessions_resumed')).length;
      const fund = await http
        .post(`/contracts/${contractId}/escrow/fund`)
        .set(auth(parentToken))
        .send({ period })
        .expect(200);
      const body = JSON.stringify({
        event: 'charge.success',
        data: { reference: fund.body.reference, amount: fund.body.amountMinor },
      });
      await http
        .post('/payments/paystack/webhook')
        .set('content-type', 'application/json')
        .set('x-paystack-signature', signWebhook(body))
        .send(body)
        .expect(200);
      expect((await notes(teacherId, 'sessions_resumed')).length - before).toBe(calledOff ? 1 : 0);
    }
  });

  it('asks for next month once this month is settled, before its first lesson', async () => {
    const { contractId, csId } = await makeContract();
    const n = new Date();
    const nextMonthFirst = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1, 10));
    await seedSession(contractId, csId, 'scheduled', nextMonthFirst);
    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    // Nothing is owed this month, so the month to pay is the next lesson's.
    expect(status.body.period).toBe(nextMonthFirst.toISOString().slice(0, 7));
    expect(status.body.outstandingMinor).toBe(LESSON);
    expect(status.body.nextLessonPaid).toBe(false);
  });

  describe('stop after this month', () => {
    let contractId: string;
    const monthEnd = () => {
      const n = new Date();
      return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    };
    const afterMonthEnd = (id: string) =>
      ds.getRepository(Session).count({
        where: {
          contractId: id,
          status: In(['scheduled', 'reminded']),
          scheduledStart: MoreThan(new Date(`${monthEnd()}T23:59:59Z`)),
        },
      });

    beforeAll(async () => {
      const c = await makeContract();
      contractId = c.contractId;
      // A lesson every day of the week, so some always fall after the month end.
      for (let weekday = 0; weekday < 7; weekday++) {
        await ds.getRepository(ContractSchedule).save(
          ds.getRepository(ContractSchedule).create({
            contractSubjectId: c.csId,
            weekday,
            startTime: '10:00',
            durationMinutes: 60,
          }),
        );
      }
      await app.get(SessionSchedulingService).generate(contractId, new Date(), new Date(Date.now() + 40 * DAY));
      expect(await afterMonthEnd(contractId)).toBeGreaterThan(0);
    });

    it('lets either party stop at the end of the month, with no approval', async () => {
      const res = await http.post(`/contracts/${contractId}/stop`).set(auth(parentToken)).expect(201);
      expect(res.body).toMatchObject({ stopsOn: monthEnd(), requestedBy: 'parent', canStop: false, canUndo: true });
      expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).endDate).toBe(monthEnd());
      // No lesson is left after the last day, so nobody is billed or reminded for one.
      expect(await afterMonthEnd(contractId)).toBe(0);

      const [told] = await notes(teacherId, 'contract_stopping');
      expect(told.payload).toMatchObject({ contractId, endDate: monthEnd(), counterpartName: 'Ama Mensah', audience: 'teacher' });

      // The tutor sees it, and cannot undo a stop the family chose.
      const theirs = await http.get(`/contracts/${contractId}/stop`).set(auth(teacherToken)).expect(200);
      expect(theirs.body).toMatchObject({ requestedBy: 'parent', canUndo: false });
      await http.delete(`/contracts/${contractId}/stop`).set(auth(teacherToken)).expect(409);
      await http.post(`/contracts/${contractId}/stop`).set(auth(teacherToken)).expect(409);
      await http.get(`/contracts/${contractId}/stop`).set(auth(strangerToken)).expect(403);
      await http.get(`/contracts/${contractId}/stop`).set(auth(adminToken)).expect(403);
    });

    it('lets the one who stopped it change their mind, and the lessons come back', async () => {
      const res = await http.delete(`/contracts/${contractId}/stop`).set(auth(parentToken)).expect(200);
      expect(res.body).toMatchObject({ stopsOn: null, requestedBy: null, canStop: true, canUndo: false });
      // Deleted rather than cancelled, so the same slots can be generated again.
      await app.get(SessionSchedulingService).generate(contractId, new Date(), new Date(Date.now() + 40 * DAY));
      expect(await afterMonthEnd(contractId)).toBeGreaterThan(0);
      expect((await notes(teacherId, 'contract_stop_withdrawn'))[0].payload).toMatchObject({ counterpartName: 'Ama Mensah' });
    });
  });

  it('ends an arrangement once its end date passes, and refunds what was not used', async () => {
    const { contractId } = await makeContract();
    await ds
      .getRepository(Contract)
      .update({ id: contractId }, { endDate: new Date(Date.now() - DAY).toISOString().slice(0, 10) });
    await fundHold(contractId, 7_000);
    const refundBefore = await app.get(LedgerService).balanceOf('refund_clearing', null);

    const res = await http.post('/admin/scheduler/advance-contracts').set(auth(adminToken)).expect(200);
    expect(res.body.toCompleted).toBeGreaterThanOrEqual(1);
    const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    expect(contract.status).toBe('completed');
    expect(contract.cancelledBy).toBeNull();
    expect(await app.get(LedgerService).balanceOf('refund_clearing', null)).toBe(refundBefore + 7_000);
    const [n] = (await notes(parentId, 'contract_ended')).filter((x) => x.payload?.contractId === contractId);
    expect(n?.payload).toMatchObject({ audience: 'parent', refundedMinor: 7_000 });

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });
});
