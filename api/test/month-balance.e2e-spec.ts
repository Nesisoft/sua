import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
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
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const signWebhook = (body: string) => createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');

class FakePaystack {
  readonly name = 'paystack';
  async initialize(p: InitializeParams) {
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

const LESSON = 10_000; // GH₵100, one hour at GH₵100/h
const NET = 8_500; // after 15% commission

/**
 * What a month still owes, and what a full refund returns (decisions 2026-11).
 *
 *  - 1C: a month left SHORT — paid, but not enough for the lessons taught in it —
 *    or never paid, is offered to the family as its own balance, charged for
 *    exactly what its lessons still need.
 *  - The bug found doing it: a month paid partly with carried-forward credit read
 *    as unpaid, and paying again charged the WHOLE month a second time.
 *  - 7B: a full refund returns whatever escrow actually holds for the lesson, and
 *    never fails for want of it.
 */
describe('month balances and full refunds (decisions 1C, 7B)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let parentToken: string;
  let adminToken: string;
  let parentId: string;
  let teacherId: string;
  let wardId: string;
  let subjectId: string;
  let adminId: string;

  // Month boundaries, in UTC, the way the billing code computes them.
  const now = new Date();
  const monthStart = (offset: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const prevPeriod = monthStart(-1).toISOString().slice(0, 7);
  const prevStart = monthStart(-1).toISOString().slice(0, 10);
  const thisStart = monthStart(0).toISOString().slice(0, 10);
  const nextStart = monthStart(1).toISOString().slice(0, 10);
  /** A day well inside last month. */
  const inPrevMonth = (day: number) => new Date(monthStart(-1).getTime() + (day - 1) * 86_400_000 + 10 * 3_600_000);
  /** Late this month — in the future on every day but the last hours of it. */
  const lateThisMonth = (hoursBeforeEnd: number) => new Date(monthStart(1).getTime() - hoursBeforeEnd * 3_600_000);

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233293000001',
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
        phoneE164: '+233293000002',
        fullName: 'Ama Mensah',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId, fullName: 'Esi Mensah', levelId: 3 }))
    ).id;
    const admin = await app.get(UsersService).provisionStaff('+233293000099', 'admin', 'Admin');
    adminId = admin.user.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  /** A live, confirmed arrangement with one weekly hour at GH₵100. */
  const makeContract = async (): Promise<{ contractId: string; csId: string }> => {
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
        startDate: prevStart,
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

  const seedSession = (contractId: string, csId: string, status: string, when: Date, extra: Partial<Session> = {}) =>
    ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId: csId,
        teacherId,
        wardId,
        mode: 'in_person',
        status: status as never,
        scheduledStart: when,
        scheduledEnd: new Date(when.getTime() + 3_600_000),
        amountMinor: LESSON,
        currency: 'GHS',
        ...extra,
      }),
    );

  /** A hold, with the ledger posting that real funding would have made. */
  const fundHold = async (contractId: string, amountMinor: number, periodStart: string, periodEnd: string) => {
    const hold = await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({ contractId, amountMinor, currency: 'GHS', periodStart, periodEnd }),
    );
    await app.get(LedgerService).post(
      `test:escrow:fund:${hold.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -amountMinor },
        { account: { type: 'escrow_holding' }, amountMinor: amountMinor },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
    return hold;
  };

  /** Settle a gateway charge the way Paystack's signed webhook does. */
  const settleCharge = async (reference: string, amountMinor: number) => {
    const body = JSON.stringify({ event: 'charge.success', data: { reference, amount: amountMinor } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
  };

  const escrowOf = async (contractId: string) =>
    (await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200)).body;

  /** Mark delivered lessons as verified long ago, so the next settle sweep pays them. */
  const readyToSettle = (ids: string[]) =>
    ds.getRepository(Session).update(
      { id: In(ids) },
      { status: 'verified', verifiedAt: new Date(Date.now() - 30 * 86_400_000) },
    );

  const statusOf = async (id: string) => (await ds.getRepository(Session).findOneByOrFail({ id })).status;

  // --- the double-charge bug ------------------------------------------------

  it('reads a month paid partly with credit as paid, and does not charge it again', async () => {
    const { contractId, csId } = await makeContract();
    // Last month: paid GH₵100 for a lesson that never happened → GH₵100 credit.
    await fundHold(contractId, LESSON, prevStart, thisStart);
    // This month: two lessons still to come.
    const a = await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));
    const b = await seedSession(contractId, csId, 'scheduled', lateThisMonth(4));

    const before = await escrowOf(contractId);
    expect(before.dueMinor).toBe(2 * LESSON);
    expect(before.outstandingMinor).toBe(LESSON); // the credit pays for one
    expect(before.funded).toBe(false);

    const fund = await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(200);
    expect(fund.body.amountMinor).toBe(LESSON);
    expect(fund.body.creditAppliedMinor).toBe(LESSON);
    await settleCharge(fund.body.reference, LESSON);

    const after = await escrowOf(contractId);
    expect(after.outstandingMinor).toBe(0);
    expect(after.funded).toBe(true);
    // The bug: this charged the WHOLE month (GH₵200) a second time.
    await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(409);

    // And the money is reachable: both lessons, once taught, are paid out.
    await readyToSettle([a.id, b.id]);
    await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(await statusOf(a.id)).toBe('settled');
    expect(await statusOf(b.id)).toBe('settled');
  });

  it('applies credit that covers the whole month without charging anything', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, 2 * LESSON, prevStart, thisStart);
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(4));

    expect((await escrowOf(contractId)).outstandingMinor).toBe(0);
    const fund = await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(200);
    expect(fund.body).toMatchObject({ settled: true, amountMinor: 0, paymentId: null, creditAppliedMinor: 2 * LESSON });
    expect(await ds.getRepository(Payment).count({ where: { contractId } })).toBe(0);
    // Once applied, there is nothing left to apply and nothing to pay.
    await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(409);
  });

  it('charges a "nobody was home" lesson its compensation share, not the whole lesson', async () => {
    const { contractId, csId } = await makeContract();
    await seedSession(contractId, csId, 'no_access', lateThisMonth(30));
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(4));
    // 30% of GH₵100 for the wasted trip, plus the lesson still to come.
    expect((await escrowOf(contractId)).outstandingMinor).toBe(3_000 + LESSON);
  });

  // --- 1C: an earlier month's balance -----------------------------------------

  let shortContractId: string;
  let shortLessons: string[];

  it('offers an earlier month paid short as its own balance, for exactly what is missing', async () => {
    const { contractId, csId } = await makeContract();
    shortContractId = contractId;
    // Last month was paid GH₵150, then two GH₵100 lessons were taught.
    await fundHold(contractId, 15_000, prevStart, thisStart);
    shortLessons = [
      (await seedSession(contractId, csId, 'closed', inPrevMonth(5))).id,
      (await seedSession(contractId, csId, 'closed', inPrevMonth(12))).id,
    ];

    const list = (await http.get('/me/escrow').set(auth(parentToken)).expect(200)).body;
    const row = list.find((r: { contractId: string }) => r.contractId === contractId);
    expect(row.earlierBalances).toEqual([{ period: prevPeriod, amountMinor: 5_000 }]);
    // A short month still does not pause lessons (unchanged rule).
    expect(row.paused).toBe(false);
  });

  it('reminds the family about it, but not every day', async () => {
    await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    const sent = await ds
      .getRepository(Notification)
      .find({ where: { userId: parentId, template: 'escrow_balance_due' } });
    const forThis = sent.filter((n) => (n.payload as { contractId?: string }).contractId === shortContractId);
    expect(forThis).toHaveLength(1);
    expect(forThis[0].payload).toMatchObject({ period: prevPeriod, amountMinor: 5_000 });
  });

  it('takes the payment into that month, so the tutor can then be paid for both lessons', async () => {
    const fund = await http
      .post(`/contracts/${shortContractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period: prevPeriod })
      .expect(200);
    expect(fund.body.amountMinor).toBe(5_000);
    expect(fund.body.periodStart).toBe(prevStart);
    await settleCharge(fund.body.reference, 5_000);

    // Topped up in place: still one hold for the month, now with enough in it.
    const holds = await ds.getRepository(EscrowHold).find({ where: { contractId: shortContractId } });
    expect(holds).toHaveLength(1);
    expect(holds[0].amountMinor).toBe(20_000);
    expect((await escrowOf(shortContractId)).earlierBalances).toEqual([]);

    const walletBefore = (await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200)).body;
    expect(walletBefore.ok).toBe(true);
    await readyToSettle(shortLessons);
    await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    for (const id of shortLessons) expect(await statusOf(id)).toBe('settled');
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('refuses to charge an earlier month that owes nothing', async () => {
    const res = await http
      .post(`/contracts/${shortContractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period: prevPeriod })
      .expect(409);
    expect(res.body.message).toBe('Nothing is owed for that month.');
  });

  it('asks a month never paid for only for the lessons actually taught, and creates no past lessons', async () => {
    const { contractId, csId } = await makeContract();
    // A weekly slot every day of the week, so generating last month WOULD create
    // lessons if the payment step ever asked it to.
    for (let weekday = 0; weekday < 7; weekday++) {
      await ds.getRepository(ContractSchedule).save(
        ds.getRepository(ContractSchedule).create({
          contractSubjectId: csId,
          weekday,
          startTime: '15:00',
          durationMinutes: 60,
        }),
      );
    }
    // Seven a week, so one unpaid lesson stays under the pause cap: a paused
    // arrangement generates nothing at all, which would hide the very thing
    // this test is watching for.
    await ds.getRepository(ContractSubject).update(csId, { sessionsPerWeek: 7 });
    const taught = await seedSession(contractId, csId, 'closed', inPrevMonth(8));
    // Left `scheduled` in a month that is over: it never happened.
    await seedSession(contractId, csId, 'scheduled', inPrevMonth(15));
    const pastCount = () =>
      ds
        .createQueryBuilder(Session, 's')
        .where('s.contract_id = :contractId', { contractId })
        .andWhere('s.scheduled_start >= :a AND s.scheduled_start < :b', { a: prevStart, b: thisStart })
        .getCount();
    const before = await pastCount();

    const row = (await http.get('/me/escrow').set(auth(parentToken)).expect(200)).body.find(
      (r: { contractId: string }) => r.contractId === contractId,
    );
    expect(row.earlierBalances).toEqual([{ period: prevPeriod, amountMinor: LESSON }]);

    const fund = await http
      .post(`/contracts/${contractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period: prevPeriod })
      .expect(200);
    expect(fund.body.amountMinor).toBe(LESSON);
    expect(await pastCount()).toBe(before);

    await settleCharge(fund.body.reference, LESSON);
    const hold = await ds.getRepository(EscrowHold).findOneByOrFail({ contractId });
    expect(hold).toMatchObject({ periodStart: prevStart, periodEnd: thisStart, amountMinor: LESSON });
    await readyToSettle([taught.id]);
    await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(await statusOf(taught.id)).toBe('settled');
  });

  // --- 7B: a full refund returns what escrow holds ----------------------------

  /** A "nobody was home" claim the family contests. */
  const contestedNoAccess = async (contractId: string, csId: string, when: Date) => {
    const session = await seedSession(contractId, csId, 'no_access', when);
    await ds.getRepository(SessionEvent).save(
      ds.getRepository(SessionEvent).create({
        sessionId: session.id,
        eventType: 'parent_not_available',
        actorId: teacherId,
        payload: {},
      }),
    );
    const dispute = (
      await http
        .post(`/sessions/${session.id}/dispute`)
        .set(auth(parentToken))
        .send({ reason: 'We were home all afternoon' })
        .expect(201)
    ).body;
    return { sessionId: session.id, disputeId: dispute.id as string };
  };

  const ledgerTotal = async (type: string): Promise<number> =>
    Number(
      (
        await ds.query(`SELECT COALESCE(SUM(balance_minor), 0) AS t FROM ledger_accounts WHERE account_type = $1`, [
          type,
        ])
      )[0].t,
    );

  it('refunds only what escrow holds for the lesson in a month paid short, and leaves other lessons paid', async () => {
    const { contractId, csId } = await makeContract();
    // GH₵130 held this month: GH₵100 for a lesson taught, GH₵30 left for the trip.
    await fundHold(contractId, 13_000, thisStart, nextStart);
    const taught = await seedSession(contractId, csId, 'closed', lateThisMonth(40));
    const { sessionId, disputeId } = await contestedNoAccess(contractId, csId, lateThisMonth(30));

    // While it is argued about, the family owes nothing more for the month: the
    // most a contested wasted trip can ever pay the tutor is the 30% share, and
    // GH₵130 covers that plus the lesson taught.
    expect((await escrowOf(contractId)).outstandingMinor).toBe(0);

    // The ruling dialog says what will actually go back, before anyone rules.
    const detail = (await http.get(`/admin/disputes/${disputeId}`).set(auth(adminToken)).expect(200)).body;
    expect(detail.settlement.fullRefundMinor).toBe(3_000);

    const refundBefore = await ledgerTotal('refund_clearing');
    const res = await http
      .post(`/admin/disputes/${disputeId}/resolve`)
      .set(auth(adminToken))
      .send({ resolution: 'full_refund', rulingNote: 'No evidence the tutor attended' })
      .expect(200);
    // Used to fail: it demanded the whole GH₵100 and the month held GH₵30 for it.
    expect(res.body.refundMinor).toBe(3_000);
    expect(await statusOf(sessionId)).toBe('cancelled');
    expect((await ledgerTotal('refund_clearing')) - refundBefore).toBe(3_000);

    // The taught lesson's GH₵100 was not touched: it still settles in full.
    const walletBefore = await ledgerTotal('teacher_wallet');
    await readyToSettle([taught.id]);
    await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(await statusOf(taught.id)).toBe('settled');
    expect((await ledgerTotal('teacher_wallet')) - walletBefore).toBe(NET);
    expect((await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200)).body.ok).toBe(true);
  });

  it('settles the ruling even when nothing was paid in for the lesson', async () => {
    const { contractId, csId } = await makeContract();
    const { sessionId, disputeId } = await contestedNoAccess(contractId, csId, lateThisMonth(30));
    const refundBefore = await ledgerTotal('refund_clearing');

    const res = await http
      .post(`/admin/disputes/${disputeId}/resolve`)
      .set(auth(adminToken))
      .send({ resolution: 'full_refund', rulingNote: 'No evidence the tutor attended' })
      .expect(200);
    expect(res.body.refundMinor).toBe(0);
    expect(res.body.status).toBe('resolved');
    expect(await statusOf(sessionId)).toBe('cancelled');
    expect(await ledgerTotal('refund_clearing')).toBe(refundBefore);
    // No refund is owed, so none is queued for ops to send.
    expect(
      await ds.getRepository(Payment).count({ where: { contractId, paymentType: 'refund' } }),
    ).toBe(0);
  });

  it('still refunds the whole lesson in a month paid in full', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, 2 * LESSON, thisStart, nextStart);
    await seedSession(contractId, csId, 'closed', lateThisMonth(40));
    const { disputeId } = await contestedNoAccess(contractId, csId, lateThisMonth(30));
    const res = await http
      .post(`/admin/disputes/${disputeId}/resolve`)
      .set(auth(adminToken))
      .send({ resolution: 'full_refund', rulingNote: 'Refunded in full' })
      .expect(200);
    expect(res.body.refundMinor).toBe(LESSON);
  });
});
