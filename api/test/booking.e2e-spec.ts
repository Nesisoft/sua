import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  FeeRule,
  Notification,
  Payment,
  Session,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  TeacherSubject,
  User,
} from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import {
  PAYMENT_PROVIDER,
  type InitializeParams,
  type PaymentProvider,
} from '../src/payments/payment-provider';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Mocks the Paystack HTTP client; signature verification still runs for real. */
class FakePaystack implements PaymentProvider {
  readonly name = 'paystack';
  /** What the gateway was actually told, so the callback can be asserted on the wire. */
  lastInit?: InitializeParams;
  async initialize(p: InitializeParams) {
    this.lastInit = p;
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

function signWebhook(body: string): string {
  return createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
}

describe('discovery & booking (Phase 2)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let adminToken: string;
  let subjectId: string;
  let teacherId: string;
  let gateway: FakePaystack;

  beforeAll(async () => {
    await resetAndMigrate();
    gateway = new FakePaystack();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: gateway }]);
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    // Seed an approved teacher offering a seeded SHS subject @ GH₵90/hr.
    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    subjectId = subject.id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233270000001',
        fullName: 'Approved Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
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
        ratingAvg: 4.5,
        completedSessions: 0,
      }),
    );
    await ds.getRepository(TeacherSubject).save(
      ds.getRepository(TeacherSubject).create({
        teacherId,
        subjectId,
        mode: 'in_person',
        hourlyRateMinor: 9000,
        currency: 'GHS',
      }),
    );
    // Per-session model: the tutor's per-level rate is what prices + lists them.
    await seedTeacherLevel(ds, teacherId, 3, 9000);
    // Availability (every day 08:00–20:00) so the teacher is bookable + slots validate.
    await ds.getRepository(TeacherAvailability).save(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );

    await app.get(UsersService).provisionStaff('+233200000999', 'admin', 'Ops Admin');
    adminToken = (await login('+233200000999')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(phone: string, reg?: Record<string, unknown>) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, ...(reg ?? {}) })
      .expect(200);
    return res.body;
  }

  it('requires child-data consent to add a ward', async () => {
    const parent = await login('+233271000001', {
      role: 'parent',
      fullName: 'Parent A',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    await http
      .post('/parents/me/wards')
      .set(auth(parent.accessToken))
      .send({ fullName: 'Kojo', levelId: 3, acceptChildDataConsent: false })
      .expect(400);
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(parent.accessToken))
      .send({ fullName: 'Kojo', age: 16, levelId: 3, acceptChildDataConsent: true })
      .expect(201);
    expect(ward.body.id).toEqual(expect.any(String));

    // child_data consent recorded on the ward's behalf
    const consents = await ds.query(
      "SELECT consent_type, on_behalf_of_ward FROM consents WHERE on_behalf_of_ward = $1",
      [ward.body.id],
    );
    expect(consents[0].consent_type).toBe('child_data');
  });

  it('searches discovery with subject / rate / distance filters', async () => {
    const bySubject = await http.get('/teachers').query({ subjectId }).expect(200);
    expect(bySubject.body.some((t: { id: string }) => t.id === teacherId)).toBe(true);

    const near = await http.get('/teachers').query({ near: 'gbjk2', radiusKm: 50 }).expect(200);
    const found = near.body.find((t: { id: string }) => t.id === teacherId);
    expect(found.distanceKm).toBe(0);

    const tooPricey = await http.get('/teachers').query({ minRateMinor: 10000 }).expect(200);
    expect(tooPricey.body.some((t: { id: string }) => t.id === teacherId)).toBe(false);
  });

  it('runs search → booking → Paystack pay → webhook → admin match → pending contract', async () => {
    const parent = await login('+233271000002', {
      role: 'parent',
      fullName: 'Parent B',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ptoken = parent.accessToken;
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(ptoken))
      .send({ fullName: 'Abena', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    // min-contract-months enforced
    await http
      .post('/bookings')
      .set(auth(ptoken))
      .send({
        teacherId,
        durationMonths: 2,
        lines: [{ wardId: ward.body.id, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: 2 }],
      })
      .expect(400);

    const booking = await http
      .post('/bookings')
      .set(auth(ptoken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId: ward.body.id,
            subjectId,
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 2,
            schedule: [
              { weekday: 1, startTime: '16:00', durationMinutes: 60 },
              { weekday: 3, startTime: '16:00', durationMinutes: 60 },
            ],
          },
        ],
      })
      .expect(201);
    // 9000 × 1h × 2/wk × 13 weeks = 234000; fee clamps to the GHS 80 minimum (pct_bps=0)
    expect(booking.body.estimatedTotalMinor).toBe(234000);
    expect(booking.body.bookingFeeMinor).toBe(8000);
    expect(booking.body.contractId).toEqual(expect.any(String));
    expect(booking.body.contractStatus).toBe('pending');
    const bookingId = booking.body.id;

    const pay = await http.post(`/bookings/${bookingId}/pay`).set(auth(ptoken)).expect(200);
    expect(pay.body.authorizationUrl).toContain('paystack.test');
    const reference = pay.body.reference;

    // Synthetic signed webhook (real signature verification path)
    const webhookBody = JSON.stringify({
      event: 'charge.success',
      data: { reference, amount: 8000, channel: 'mobile_money' },
    });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', 'bad-signature')
      .send(webhookBody)
      .expect(401);
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(webhookBody))
      .send(webhookBody)
      .expect(200);
    // idempotent re-delivery
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(webhookBody))
      .send(webhookBody)
      .expect(200);

    const paidBooking = await ds.getRepository(Booking).findOneByOrFail({ id: bookingId });
    expect(paidBooking.status).toBe('matching');
    const payment = await ds
      .getRepository(Payment)
      .findOneByOrFail({ bookingId, paymentType: 'booking_fee' });
    expect(payment.status).toBe('success');

    // Admin sees it in the match queue and confirms
    const queue = await http.get('/admin/bookings').set(auth(adminToken)).expect(200);
    expect(queue.body.some((b: { bookingId: string }) => b.bookingId === bookingId)).toBe(true);

    const confirmed = await http
      .post(`/admin/bookings/${bookingId}/confirm`)
      .set(auth(adminToken))
      .send({})
      .expect(200);
    expect(confirmed.body.status).toBe('contract_created');
    // Match confirmation enters the contract into its trial window (§5.2).
    expect(confirmed.body.contractStatus).toBe('trial');

    const contract = await ds
      .getRepository(Contract)
      .findOneByOrFail({ bookingId });
    expect(contract.status).toBe('trial');
    expect(contract.confirmedBy).toEqual(expect.any(String)); // the admin who confirmed
    expect(contract.commissionBps).toBe(1500);
    expect(contract.startDate).toEqual(expect.any(String));
    expect(contract.trialEndsOn).toEqual(expect.any(String));
    expect(contract.endDate).toEqual(expect.any(String));

    // Both sides hear about the match. Before this, a tutor's first signal of a new
    // family was a reminder 24h before they were due at a stranger's house.
    const notes = await ds.getRepository(Notification).find();
    const matched = notes.filter((n) => n.template === 'booking_matched');
    expect(matched.map((n) => n.userId).sort()).toEqual(
      [contract.parentId, contract.teacherId].sort(),
    );

    // Confirmation is the moment the two parties' numbers — and, for in-person,
    // the family's location — become visible to each other. The parent is told,
    // once, rather than finding out by accident. Never done silently.
    const shared = notes.filter((n) => n.template === 'contact_shared');
    expect(shared.map((n) => n.userId)).toEqual([contract.parentId]);
  });

  it('books with a weekly schedule → sessions generate → escrow is fundable', async () => {
    const parent = await login('+233271000050', {
      role: 'parent',
      fullName: 'Schedule Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ptoken = parent.accessToken;
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(ptoken))
      .send({ fullName: 'Kwame', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    // A concrete weekly timetable (every weekday @ 10:00) — what the parent app now sends.
    const schedule = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '10:00', durationMinutes: 60 }));
    const booking = await http
      .post('/bookings')
      .set(auth(ptoken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [{ wardId: ward.body.id, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: 7, schedule }],
      })
      .expect(201);
    const bookingId = booking.body.id;

    const pay = await http.post(`/bookings/${bookingId}/pay`).set(auth(ptoken)).expect(200);
    const webhookBody = JSON.stringify({ event: 'charge.success', data: { reference: pay.body.reference, amount: 8000 } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(webhookBody))
      .send(webhookBody)
      .expect(200);
    await http.post(`/admin/bookings/${bookingId}/confirm`).set(auth(adminToken)).send({}).expect(200);

    // sessions materialise from the schedule (was 0 before — the funding blocker)
    const gen = await http.post('/admin/scheduler/generate').set(auth(adminToken)).expect(200);
    expect(gen.body.generated).toBeGreaterThan(0);

    const contract = await ds.getRepository(Contract).findOneByOrFail({ bookingId });
    const sessions = await ds.getRepository(Session).find({ where: { contractId: contract.id } });
    expect(sessions.length).toBeGreaterThan(0);

    // escrow is now fundable for a month that has sessions (previously threw
    // "No sessions scheduled for that month to fund")
    const period = sessions.map((s) => s.scheduledStart.toISOString().slice(0, 7)).sort()[0];
    const fund = await http
      .post(`/contracts/${contract.id}/escrow/fund`)
      .set(auth(ptoken))
      .send({ period })
      .expect(200);
    expect(fund.body.amountMinor).toBeGreaterThan(0);
    // Escrow funding returns the browser to the app too — the controller has to
    // thread the origin through, which is the half a grep would not catch.
    expect(gateway.lastInit?.callbackUrl).toContain(`/pay/${fund.body.paymentId}`);
  });

  it('funds escrow right after a match with NO prior generate sweep (on-demand generation)', async () => {
    const parent = await login('+233271000051', {
      role: 'parent',
      fullName: 'No-Sweep Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ptoken = parent.accessToken;
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(ptoken))
      .send({ fullName: 'Abena', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    // Every weekday @ 12:00 — a free slot (other tests use this teacher at 10:00/16:00/18:00).
    const schedule = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '12:00', durationMinutes: 60 }));
    const booking = await http
      .post('/bookings')
      .set(auth(ptoken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [{ wardId: ward.body.id, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: 7, schedule }],
      })
      .expect(201);
    const bookingId = booking.body.id;

    const pay = await http.post(`/bookings/${bookingId}/pay`).set(auth(ptoken)).expect(200);
    const webhookBody = JSON.stringify({ event: 'charge.success', data: { reference: pay.body.reference, amount: 8000 } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(webhookBody))
      .send(webhookBody)
      .expect(200);
    await http.post(`/admin/bookings/${bookingId}/confirm`).set(auth(adminToken)).send({}).expect(200);

    const contract = await ds.getRepository(Contract).findOneByOrFail({ bookingId });
    // The reported failure state: matched, but the generate sweep hasn't run → 0 sessions.
    expect(await ds.getRepository(Session).count({ where: { contractId: contract.id } })).toBe(0);

    // Funding the current month WITHOUT any /admin/scheduler/generate now succeeds:
    // it materialises the month's sessions on demand instead of throwing.
    const fund = await http.post(`/contracts/${contract.id}/escrow/fund`).set(auth(ptoken)).send({}).expect(200);
    expect(fund.body.amountMinor).toBeGreaterThan(0);
    expect(await ds.getRepository(Session).count({ where: { contractId: contract.id } })).toBeGreaterThan(0);
  });

  it('re-pays a payment_pending booking with a fresh Paystack init (resume)', async () => {
    const parent = await login('+233271000077', {
      role: 'parent',
      fullName: 'Resume Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ptoken = parent.accessToken;
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(ptoken))
      .send({ fullName: 'Ama', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    // Tue/Thu @ 18:00 — a slot not already booked with this shared test teacher.
    const booking = await http
      .post('/bookings')
      .set(auth(ptoken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId: ward.body.id,
            subjectId,
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 2,
            schedule: [
              { weekday: 2, startTime: '18:00', durationMinutes: 60 },
              { weekday: 4, startTime: '18:00', durationMinutes: 60 },
            ],
          },
        ],
      })
      .expect(201);
    const bookingId = booking.body.id;

    // First pay → payment_pending + reference #1.
    const pay1 = await http.post(`/bookings/${bookingId}/pay`).set(auth(ptoken)).expect(200);
    expect(pay1.body.authorizationUrl).toContain('paystack.test');
    expect((await ds.getRepository(Booking).findOneByOrFail({ id: bookingId })).status).toBe(
      'payment_pending',
    );

    // Abandoned checkout → re-pay returns a DIFFERENT reference (fresh init), still 200.
    const pay2 = await http.post(`/bookings/${bookingId}/pay`).set(auth(ptoken)).expect(200);
    expect(pay2.body.reference).not.toEqual(pay1.body.reference);
    expect(pay2.body.authorizationUrl).toContain('paystack.test');
    expect((await ds.getRepository(Booking).findOneByOrFail({ id: bookingId })).status).toBe(
      'payment_pending',
    );

    // Settle the SECOND reference → booking matching.
    const webhookBody = JSON.stringify({
      event: 'charge.success',
      data: { reference: pay2.body.reference, amount: 8000 },
    });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(webhookBody))
      .send(webhookBody)
      .expect(200);

    expect((await ds.getRepository(Booking).findOneByOrFail({ id: bookingId })).status).toBe(
      'matching',
    );
    // Exactly one successful booking_fee payment; the first (abandoned) reference stays pending.
    const feePayments = await ds
      .getRepository(Payment)
      .find({ where: { bookingId, paymentType: 'booking_fee' } });
    expect(feePayments.filter((p) => p.status === 'success')).toHaveLength(1);
    expect(feePayments.length).toBeGreaterThanOrEqual(2);
  });

  it('ignores a fee rule scheduled to start in the future', async () => {
    // `effective_from` is accepted by PUT /admin/catalog/fee-rules/:id, and every
    // reader used to test only `effective_to` — so a rule dated to start next term
    // passed the filter AND sorted first (newest effectiveFrom wins), applying
    // immediately. An operator scheduling November's terms changed today's.
    const feeRules = ds.getRepository(FeeRule);
    const current = await feeRules.findOneOrFail({ where: { currency: 'GHS' } });
    const future = await feeRules.save(
      feeRules.create({
        ...current,
        id: undefined,
        // Unmistakable, so the assertion cannot pass by coincidence.
        bookingFeeMinMinor: 99900,
        bookingFeeMaxMinor: 99900,
        effectiveFrom: '2099-01-01',
        effectiveTo: null,
      }),
    );

    const parent = await login('+233271000090', {
      role: 'parent',
      fullName: 'Effective Dating Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ptoken = parent.accessToken;
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(ptoken))
      .send({ fullName: 'Efua', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    try {
      const booking = await http
        .post('/bookings')
        .set(auth(ptoken))
        .send({
          teacherId,
          durationMonths: 3,
          lines: [
            {
              wardId: ward.body.id,
              subjectId,
              mode: 'in_person',
              hoursPerSession: 1,
              sessionsPerWeek: 1,
              schedule: [{ weekday: 6, startTime: '09:00', durationMinutes: 60 }],
            },
          ],
        })
        .expect(201);
      // The rule in force today, not the one that starts in 2099.
      expect(booking.body.bookingFeeMinor).toBe(8000);
    } finally {
      await feeRules.delete(future.id);
    }
  });

  it('enforces role-based access on booking routes', async () => {
    await http.post('/bookings').expect(401);
    // a teacher cannot create a booking
    const teacherLogin = await login('+233270000001');
    await http
      .post('/bookings')
      .set(auth(teacherLogin.accessToken))
      .send({ teacherId, durationMonths: 3, lines: [] })
      .expect(403);
  });

  it('lets a teacher pause bookings — hidden from discovery + un-bookable — then resume', async () => {
    const ttoken = (await login('+233270000001')).accessToken;

    // self-view exposes the flag (defaults on)
    const before = await http.get('/teachers/me').set(auth(ttoken)).expect(200);
    expect(before.body.acceptingBookings).toBe(true);

    // pause
    const paused = await http
      .put('/teachers/me/availability')
      .set(auth(ttoken))
      .send({ acceptingBookings: false })
      .expect(200);
    expect(paused.body.acceptingBookings).toBe(false);

    // dropped from discovery + direct public view
    const hidden = await http.get('/teachers').query({ subjectId }).expect(200);
    expect(hidden.body.some((t: { id: string }) => t.id === teacherId)).toBe(false);
    await http.get(`/teachers/${teacherId}`).expect(404);

    // un-bookable
    const parent = await login('+233271000009', {
      role: 'parent',
      fullName: 'Parent C',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(parent.accessToken))
      .send({ fullName: 'Yaa', age: 14, levelId: 3, acceptChildDataConsent: true })
      .expect(201);
    await http
      .post('/bookings')
      .set(auth(parent.accessToken))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [{ wardId: ward.body.id, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: 2 }],
      })
      .expect(400);

    // resume → discoverable again
    const resumed = await http
      .put('/teachers/me/availability')
      .set(auth(ttoken))
      .send({ acceptingBookings: true })
      .expect(200);
    expect(resumed.body.acceptingBookings).toBe(true);
    const shown = await http.get('/teachers').query({ subjectId }).expect(200);
    expect(shown.body.some((t: { id: string }) => t.id === teacherId)).toBe(true);
  });
});
