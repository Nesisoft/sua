import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  Payment,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import { EscrowService } from '../src/wallet/escrow.service';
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

const LESSON = 10_000; // GH₵100

/**
 * Settlement draws exactly what one shared plan gives each lesson, and credit
 * is applied without anyone tapping Pay (option C, approved 2026-11).
 *
 * The bug it closes: paying a new month with credit carried forward EXTENDS the
 * previous month's hold over the new month — including the money in it that a
 * lesson already taught in the previous month is still waiting on. Settlement
 * took the oldest money it could find, so a new month's lesson that settled
 * first drained it, and the earlier lesson could then never be paid: it failed
 * every settle sweep until it was quarantined. Nothing on any screen was wrong;
 * the tutor simply never got paid for it.
 */
describe('settlement follows the plan (option C)', () => {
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

  const now = new Date();
  const monthStart = (offset: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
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
        phoneE164: '+233294000001',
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
        phoneE164: '+233294000002',
        fullName: 'Ama Mensah',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId, fullName: 'Esi Mensah', levelId: 3 }))
    ).id;
    const admin = await app.get(UsersService).provisionStaff('+233294000099', 'admin', 'Admin');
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
        scheduledEnd: new Date(when.getTime() + 3_600_000),
        amountMinor: LESSON,
        currency: 'GHS',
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

  const settleSweep = () => http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);

  const statusOf = async (id: string) => (await ds.getRepository(Session).findOneByOrFail({ id })).status;

  const holdsOf = (contractId: string) => ds.getRepository(EscrowHold).find({ where: { contractId } });

  it('pays a new month\'s lesson from its own money, so an earlier lesson can still be paid', async () => {
    const { contractId, csId } = await makeContract();
    // Last month was paid GH₵150. One GH₵100 lesson was taught and is still in
    // its dispute window; the other GH₵50 is the family's credit.
    await fundHold(contractId, 15_000, prevStart, thisStart);
    const earlier = await seedSession(contractId, csId, 'closed', inPrevMonth(26));
    // This month: one lesson to come.
    const later = await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));

    expect((await escrowOf(contractId)).outstandingMinor).toBe(5_000);
    const fund = await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(200);
    expect(fund.body).toMatchObject({ amountMinor: 5_000, creditAppliedMinor: 5_000 });
    await settleCharge(fund.body.reference, 5_000);

    // Paying with credit moved last month's hold over this month, money for the
    // earlier lesson included.
    const moved = (await holdsOf(contractId)).find((h) => h.periodStart === prevStart);
    expect(moved?.periodEnd).toBe(nextStart);

    // This month's lesson happens to settle first (the earlier one is still
    // waiting on its log). It must not take the earlier lesson's money.
    await readyToSettle([later.id]);
    await settleSweep();
    expect(await statusOf(later.id)).toBe('settled');

    await readyToSettle([earlier.id]);
    await settleSweep();
    // The bug: "The escrow covering this session is short of its value", every
    // sweep, until quarantine.
    expect(await statusOf(earlier.id)).toBe('settled');

    // Every pesewa the family paid went to a lesson, and nothing was drawn twice.
    const holds = await holdsOf(contractId);
    expect(holds.reduce((n, h) => n + h.releasedMinor, 0)).toBe(20_000);
    for (const h of holds) expect(h.releasedMinor).toBeLessThanOrEqual(h.amountMinor);
    const rec = (await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200)).body;
    expect(rec.ok).toBe(true);
  });

  it('settles two same-day lessons in a fixed order when there is money for only one', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, LESSON, thisStart, nextStart);
    const at = lateThisMonth(10);
    const x = await seedSession(contractId, csId, 'verified', at);
    const y = await seedSession(contractId, csId, 'verified', at);
    await readyToSettle([x.id, y.id]);

    // Whichever the sweep reaches first, the plan gives the money to the same
    // one. Were the order to depend on which lesson is being settled, each would
    // reserve the money for the other and neither would ever be paid.
    await settleSweep();
    await settleSweep();
    const statuses = [await statusOf(x.id), await statusOf(y.id)];
    expect(statuses.filter((s) => s === 'settled')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'verified')).toHaveLength(1);
  });

  it('applies credit in the nightly billing run, so nobody has to tap Pay for it', async () => {
    const { contractId, csId } = await makeContract();
    // Last month's GH₵200 was never used: this month's two lessons are covered.
    await fundHold(contractId, 2 * LESSON, prevStart, thisStart);
    const a = await seedSession(contractId, csId, 'scheduled', lateThisMonth(8));
    const b = await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));
    const before = await escrowOf(contractId);
    expect(before.outstandingMinor).toBe(0);
    expect(before.funded).toBe(true);

    const sweep = await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    expect(sweep.body.creditApplied).toBe(1);
    const [hold] = await holdsOf(contractId);
    expect(hold.periodEnd).toBe(nextStart);

    // Applied once: a second run has nothing to move.
    const again = await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    expect(again.body.creditApplied).toBe(0);

    // Before, these failed every settle sweep ("No funded escrow covers this
    // session") until the family happened to tap Pay.
    await readyToSettle([a.id, b.id]);
    await settleSweep();
    expect(await statusOf(a.id)).toBe('settled');
    expect(await statusOf(b.id)).toBe('settled');
    expect(await ds.getRepository(Payment).count({ where: { contractId } })).toBe(0);
  });

  it('moving a period never undoes a draw made while it was deciding', async () => {
    const { contractId } = await makeContract();
    const hold = await fundHold(contractId, 2 * LESSON, prevStart, thisStart);
    const escrow = app.get(EscrowService);
    // The state a race leaves: carryForward has read the hold, and a settlement
    // draws from it before carryForward writes. Saving the whole row it read
    // would put the old released amount back, so the same money could be paid
    // out twice.
    const read = (escrow as unknown as { endedHolds: (...a: unknown[]) => Promise<unknown> }).endedHolds.bind(escrow);
    const spy = jest
      .spyOn(escrow as unknown as { endedHolds: (...a: unknown[]) => Promise<unknown> }, 'endedHolds')
      .mockImplementationOnce(async (...args: unknown[]) => {
        const rows = await read(...args);
        await ds.getRepository(EscrowHold).increment({ id: hold.id }, 'releasedMinor', 5_000);
        return rows;
      });
    try {
      await escrow.carryForward(contractId, nextStart);
    } finally {
      spy.mockRestore();
    }
    const after = await ds.getRepository(EscrowHold).findOneByOrFail({ id: hold.id });
    expect(after.periodEnd).toBe(nextStart);
    expect(after.releasedMinor).toBe(5_000);
  });

  it('topping up a month never undoes a draw made while the payment was landing', async () => {
    const { contractId, csId } = await makeContract();
    const hold = await fundHold(contractId, LESSON, thisStart, nextStart);
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(8));
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));
    const fund = await http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send({}).expect(200);
    expect(fund.body.amountMinor).toBe(LESSON);

    // The webhook has read this month's hold to top it up, and a settlement
    // draws from it before the top-up is written.
    const escrow = app.get(EscrowService);
    const read = escrow.holdForPeriod.bind(escrow);
    const spy = jest.spyOn(escrow, 'holdForPeriod').mockImplementationOnce(async (...args) => {
      const row = await read(...args);
      await ds.getRepository(EscrowHold).increment({ id: hold.id }, 'releasedMinor', LESSON);
      return row;
    });
    try {
      await settleCharge(fund.body.reference, LESSON);
    } finally {
      spy.mockRestore();
    }
    const after = await ds.getRepository(EscrowHold).findOneByOrFail({ id: hold.id });
    expect(after.amountMinor).toBe(2 * LESSON);
    expect(after.releasedMinor).toBe(LESSON);
  });

  it('applies part-credit too, so it pays for the month\'s first lessons', async () => {
    const { contractId, csId } = await makeContract();
    await fundHold(contractId, LESSON, prevStart, thisStart);
    const first = await seedSession(contractId, csId, 'scheduled', lateThisMonth(8));
    await seedSession(contractId, csId, 'scheduled', lateThisMonth(6));
    expect((await escrowOf(contractId)).outstandingMinor).toBe(LESSON);

    const sweep = await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    expect(sweep.body.creditApplied).toBe(1);
    // Still owed for the second lesson — the credit did not make it disappear.
    expect((await escrowOf(contractId)).outstandingMinor).toBe(LESSON);

    await readyToSettle([first.id]);
    await settleSweep();
    expect(await statusOf(first.id)).toBe('settled');
  });
});
