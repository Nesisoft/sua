import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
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
import { EscrowLifecycleService } from '../src/wallet/escrow-lifecycle.service';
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

/** A day of NEXT month at 10:00 UTC — always in the future, whatever today is. */
const n = new Date();
const nextMonth = (day: number) => new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, day, 10));
const NEXT = nextMonth(1).toISOString().slice(0, 7);
const LAST = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, 15, 10));
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Paying a month in two halves (decision 2026-11).
 *
 *  - Half is half of what is still owed, rounded up, offered only as the month's
 *    FIRST payment and only when it pays for at least the next unpaid lesson.
 *  - Money covers lessons in date order, so the half pays the month's first
 *    lessons; the rest is due ESCROW_DUE_LEAD_DAYS before the lesson it pays for.
 *  - Failed or abandoned attempts are not payments. A pending checkout is reused
 *    only for the same month AND the same amount.
 *  - "Overdue" means a lesson was called off for want of money since the family
 *    last paid — not "the month has started", which every half-payer meets.
 */
describe('paying a month in two halves (decision 2026-11)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let lifecycle: EscrowLifecycleService;
  let parentToken: string;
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
      users.create({ role: 'teacher', phoneE164: '+233295000001', fullName: 'Kofi Tutor', status: 'active', phoneVerifiedAt: new Date() }),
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
      users.create({ role: 'parent', phoneE164: '+233295000002', fullName: 'Ama Mensah', status: 'active', phoneVerifiedAt: new Date() }),
    );
    parentId = parent.id;
    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId, fullName: 'Esi Mensah', levelId: 3 }))
    ).id;
    adminId = (await app.get(UsersService).provisionStaff('+233295000099', 'admin', 'Admin')).user.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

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
        startDate: ymd(new Date(Date.now() - 60 * DAY)),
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

  const seedSession = (contractId: string, csId: string, status: string, when: Date, amountMinor = LESSON) =>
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
        amountMinor,
        currency: 'GHS',
      }),
    );

  /** Four weekly lessons next month: the 2nd, 9th, 16th and 23rd. */
  const fourLessons = async (contractId: string, csId: string) =>
    Promise.all([2, 9, 16, 23].map((d) => seedSession(contractId, csId, 'scheduled', nextMonth(d))));

  const fund = (contractId: string, body: Record<string, unknown>) =>
    http.post(`/contracts/${contractId}/escrow/fund`).set(auth(parentToken)).send(body);

  const settle = async (reference: string, amountMinor: number) => {
    const body = JSON.stringify({ event: 'charge.success', data: { reference, amount: amountMinor } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
  };

  const status = async (contractId: string) =>
    (await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200)).body;

  const dueNotes = async (contractId: string) =>
    (await ds.getRepository(Notification).find({ where: { userId: parentId, template: 'escrow_funding_due' as never } }))
      .filter((x) => x.payload?.contractId === contractId);

  it('charges half (rounded up), pays the first lessons in date order, then asks only for the rest', async () => {
    const { contractId, csId } = await makeContract();
    // Three lessons of GH₵33.33: half of GH₵99.99 is GH₵50.00, never GH₵49.99.
    const lessons = await Promise.all(
      [2, 9, 16].map((d) => seedSession(contractId, csId, 'scheduled', nextMonth(d), 3_333)),
    );

    const before = await status(contractId);
    expect(before.period).toBe(NEXT);
    expect(before.outstandingMinor).toBe(9_999);
    expect(before.halfMinor).toBe(5_000);
    expect(before.paidInPart).toBe(false);
    expect(before.dueOn).toBe(ymd(new Date(nextMonth(2).getTime() - 3 * DAY)));

    const half = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    expect(half.body).toMatchObject({ amountMinor: 5_000, part: 'half' });
    const row = await ds.getRepository(Payment).findOneByOrFail({ id: half.body.paymentId });
    expect(row.rawResponse?.escrow).toMatchObject({ part: 'half' });
    await settle(half.body.reference, 5_000);

    const after = await status(contractId);
    expect(after.outstandingMinor).toBe(4_999);
    expect(after.halfMinor).toBeNull(); // half is a first payment only
    expect(after.paidInPart).toBe(true);
    expect(after.nextLessonPaid).toBe(true); // the 2nd is paid for
    // GH₵50 covers the 2nd whole and part of the 9th: the 9th still needs money.
    expect(after.firstUncoveredAt).toBe(lessons[1].scheduledStart.toISOString());
    expect(after.dueOn).toBe(ymd(new Date(nextMonth(9).getTime() - 3 * DAY)));

    const again = await fund(contractId, { period: NEXT, part: 'half' }).expect(409);
    expect(again.body.message).toMatch(/pay the rest/);

    const rest = await fund(contractId, { period: NEXT }).expect(200);
    expect(rest.body).toMatchObject({ amountMinor: 4_999, part: 'full' });
    await settle(rest.body.reference, 4_999);
    // Paid up: nothing is owed for next month, so the status falls back to this
    // month, which has nothing in it either.
    const done = await status(contractId);
    expect(done.outstandingMinor).toBe(0);
    expect(done.paidInPart).toBe(false);
    expect(done.nextLessonPaid).toBe(true);
    const paid = await lifecycle.statusFor(contractId, nextMonth(1));
    expect(paid).toMatchObject({ period: NEXT, outstandingMinor: 0, funded: true, firstUncoveredAt: null });
  });

  it('does not call a family overdue once their first paid lesson has happened', async () => {
    const { contractId, csId } = await makeContract();
    const [first] = await fourLessons(contractId, csId);
    const half = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    expect(half.body.amountMinor).toBe(2 * LESSON);
    await settle(half.body.reference, 2 * LESSON);

    // The 3rd: the first lesson went ahead, paid for. The old rule read "the
    // month's first lesson has passed and money is owed" as overdue.
    await ds.getRepository(Session).update(first.id, { status: 'verified' as never });
    const s = await lifecycle.statusFor(contractId, nextMonth(3));
    expect(s.outstandingMinor).toBe(2 * LESSON);
    expect(s.overdue).toBe(false);
    expect(s.dueOn).toBe(ymd(new Date(nextMonth(16).getTime() - 3 * DAY)));
  });

  it('still calls a month overdue once a lesson in it is called off unpaid — until the family pays', async () => {
    const { contractId, csId } = await makeContract();
    const off = await seedSession(contractId, csId, 'cancelled', nextMonth(2));
    await ds.getRepository(SessionEvent).save(
      ds.getRepository(SessionEvent).create({ sessionId: off.id, eventType: 'cancelled' as never, payload: { cause: 'not_paid' } }),
    );
    await Promise.all([9, 16, 23].map((d) => seedSession(contractId, csId, 'scheduled', nextMonth(d))));

    expect((await status(contractId)).overdue).toBe(true);

    // Paying half after the call-off: the next lesson is paid for, so they are
    // not behind any more — they owe the rest before the lesson it pays for.
    const half = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    expect(half.body.amountMinor).toBe(15_000);
    await settle(half.body.reference, 15_000);
    const s = await status(contractId);
    expect(s.overdue).toBe(false);
    expect(s.paidInPart).toBe(true);
  });

  it('refuses half when it would not pay for the next lesson, and for an earlier month', async () => {
    const one = await makeContract();
    await seedSession(one.contractId, one.csId, 'scheduled', nextMonth(5));
    expect((await status(one.contractId)).halfMinor).toBeNull();
    const single = await fund(one.contractId, { period: NEXT, part: 'half' }).expect(409);
    expect(single.body.message).toMatch(/next lesson/);

    const earlier = await makeContract();
    await seedSession(earlier.contractId, earlier.csId, 'verified', LAST);
    await seedSession(earlier.contractId, earlier.csId, 'verified', new Date(LAST.getTime() + DAY));
    const past = await fund(earlier.contractId, { period: LAST.toISOString().slice(0, 7), part: 'half' }).expect(409);
    expect(past.body.message).toMatch(/earlier month/);
  });

  it('does not count a failed attempt, and reuses a checkout only for the same amount', async () => {
    const { contractId, csId } = await makeContract();
    await fourLessons(contractId, csId);

    const first = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    const same = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    expect(same.body.paymentId).toBe(first.body.paymentId);

    // A full checkout while a half one is pending is a different charge.
    const full = await fund(contractId, { period: NEXT }).expect(200);
    expect(full.body.paymentId).not.toBe(first.body.paymentId);
    expect(full.body.amountMinor).toBe(4 * LESSON);

    // Both attempts fail: nothing was paid, so half is still on offer.
    await ds.getRepository(Payment).update([first.body.paymentId, full.body.paymentId], { status: 'failed' as never });
    expect((await status(contractId)).halfMinor).toBe(2 * LESSON);
    const retry = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    expect(retry.body.paymentId).not.toBe(first.body.paymentId);
    expect(retry.body.amountMinor).toBe(2 * LESSON);
  });

  it('reminds about the rest once, even though the month was already asked for', async () => {
    const { contractId, csId } = await makeContract();
    await fourLessons(contractId, csId);

    // The day before the first lesson: the month is asked for.
    await lifecycle.sweep(nextMonth(1));
    expect((await dueNotes(contractId)).map((x) => x.payload?.rest ?? false)).toEqual([false]);

    const half = await fund(contractId, { period: NEXT, part: 'half' }).expect(200);
    await settle(half.body.reference, 2 * LESSON);

    // Two days before the 16th, the first lesson the half does not cover.
    await lifecycle.sweep(nextMonth(14));
    await lifecycle.sweep(nextMonth(14));
    const notes = await dueNotes(contractId);
    expect(notes).toHaveLength(2);
    const rest = notes.find((x) => x.payload?.rest === true);
    expect(rest?.payload).toMatchObject({ period: NEXT, amountMinor: 2 * LESSON });
  });

  it('rejects an unknown part', async () => {
    const { contractId, csId } = await makeContract();
    await fourLessons(contractId, csId);
    await fund(contractId, { period: NEXT, part: 'quarter' }).expect(400);
  });
});
