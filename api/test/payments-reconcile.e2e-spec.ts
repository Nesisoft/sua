import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Notification,
  Payment,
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

/** Paystack mock whose verify always reports success (the money was really taken). */
class FakePaystack implements PaymentProvider {
  readonly name = 'paystack';
  /** What the gateway was actually told, so the callback can be asserted on the wire. */
  lastInit?: InitializeParams;
  async initialize(p: InitializeParams) {
    this.lastInit = p;
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  /** What the gateway reports was taken. 0 = "not stated", which skips the amount check. */
  verifyAmountMinor = 0;
  async verify(reference: string) {
    return { status: 'success', amountMinor: this.verifyAmountMinor, channel: 'mobile_money', raw: { reference } };
  }
}

const signWebhook = (body: string) => createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');

describe('payment status + reconcile (webhook-missed recovery)', () => {
  let app: INestApplication;
  let otp: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let subjectId: string;
  let teacherId: string;
  let adminToken: string;
  let gateway: FakePaystack;

  beforeAll(async () => {
    await resetAndMigrate();
    gateway = new FakePaystack();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: gateway }]);
    app = ctx.app;
    otp = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    subjectId = subject.id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233270000050',
        fullName: 'Tutor',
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
      ds.getRepository(TeacherSubject).create({ teacherId, subjectId, mode: 'in_person', hourlyRateMinor: 9000, currency: 'GHS' }),
    );
    await seedTeacherLevel(ds, teacherId, 3, 9000);
    await ds.getRepository(TeacherAvailability).save(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );

    await app.get(UsersService).provisionStaff('+233200000050', 'admin', 'Ops');
    adminToken = (await login('+233200000050')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(phone: string, reg?: Record<string, unknown>) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otp.lastCodeFor(phone);
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code, ...(reg ?? {}) }).expect(200);
    return res.body;
  }

  let nextSlotHour = 8;
  async function bookAndInit(phone: string) {
    const parent = await login(phone, { role: 'parent', fullName: 'Payer', acceptTerms: true, acceptPrivacy: true });
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(parent.accessToken))
      .send({ fullName: 'Kid', age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);
    const startTime = `${String(nextSlotHour++).padStart(2, '0')}:00`;
    const booking = await http
      .post('/bookings')
      .set(auth(parent.accessToken))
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
              { weekday: 1, startTime, durationMinutes: 60 },
              { weekday: 3, startTime, durationMinutes: 60 },
            ],
          },
        ],
      })
      .expect(201);
    const pay = await http.post(`/bookings/${booking.body.id}/pay`).set(auth(parent.accessToken)).expect(200);
    return { token: parent.accessToken as string, bookingId: booking.body.id as string, paymentId: pay.body.paymentId as string };
  }

  it('reconciles a pending (webhook-missed) charge: settles once, then idempotent', async () => {
    const { token, bookingId, paymentId } = await bookAndInit('+233271000050');

    // no webhook delivered → payment is pending, booking payment_pending
    const listed = await http.get('/me/payments').set(auth(token)).expect(200);
    const mine = listed.body.find((p: { id: string }) => p.id === paymentId);
    expect(mine.status).toBe('pending');

    // reconcile → verifies success + settles
    const first = await http.post(`/me/payments/${paymentId}/reconcile`).set(auth(token)).expect(200);
    expect(first.body.status).toBe('success');
    expect(first.body.settled).toBe(true);
    const booking = await ds.getRepository(Booking).findOneByOrFail({ id: bookingId });
    expect(booking.status).toBe('matching');

    // idempotent — already settled, no double-post
    const second = await http.post(`/me/payments/${paymentId}/reconcile`).set(auth(token)).expect(200);
    expect(second.body.status).toBe('success');
    expect(second.body.settled).toBe(false);
  });

  it('restricts reconcile to the payer, and lets an admin reconcile any charge', async () => {
    const { paymentId } = await bookAndInit('+233271000051');

    // a different parent cannot reconcile someone else's payment
    const other = await login('+233271000052', { role: 'parent', fullName: 'Other', acceptTerms: true, acceptPrivacy: true });
    await http.post(`/me/payments/${paymentId}/reconcile`).set(auth(other.accessToken)).expect(403);

    // admin can, via the ops route
    const byAdmin = await http.post(`/admin/payments/${paymentId}/reconcile`).set(auth(adminToken)).expect(200);
    expect(byAdmin.body.status).toBe('success');

    // admin can list + filter
    const pending = await http.get('/admin/payments').query({ status: 'success' }).set(auth(adminToken)).expect(200);
    expect(pending.body.some((p: { id: string }) => p.id === paymentId)).toBe(true);
  });

  it('tells the gateway where to send the browser back, with the id in the path', async () => {
    // Sua passed no callback_url at all until now, so the browser stopped on the
    // gateway's completion page and the only way back was for the parent to find
    // the app and tap "I've paid — re-check". This is what makes the return the
    // normal path.
    const { paymentId } = await bookAndInit('+233271000053');
    const callbackUrl = gateway.lastInit?.callbackUrl as string;
    expect(callbackUrl).toBeDefined();
    expect(callbackUrl.endsWith(`/pay/${paymentId}`)).toBe(true);
    // A query parameter could collide with the ?reference=…&trxref=… the gateway
    // appends on redirect; a path segment cannot.
    expect(callbackUrl).not.toContain('?');
  });

  it('serves the return page publicly, and says nothing about the payment', async () => {
    const { paymentId } = await bookAndInit('+233271000054');

    // No Authorization header: the browser coming back from the gateway has no
    // Sua session, which is exactly why the page must reveal nothing.
    const page = await http.get(`/pay/${paymentId}`).expect(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.text).toContain('/pay/app.js');
    expect(page.text).not.toContain(paymentId);
    // Not a bare 'GH' — 'font-weight' contains it. These are what an actual leak
    // would look like.
    for (const leak of ['GH\u20b5', 'amount', 'succeeded', 'booking fee', 'escrow']) {
      expect(page.text.toLowerCase()).not.toContain(leak.toLowerCase());
    }

    // Declared before the :paymentId route, or the param route swallows it and
    // serves HTML as JavaScript.
    const script = await http.get('/pay/app.js').expect(200);
    expect(script.headers['content-type']).toContain('javascript');
    expect(script.text).toContain('suaparent://pay/');
  });

  describe('a charge Sua cannot apply pages ops', () => {
    // Real money in the gateway balance with no ledger row and no credit to anyone.
    // It used to be a log line, and reconciliation cannot see it: there is
    // nothing in the books to reconcile against.
    const deliver = (data: Record<string, unknown>) => {
      const body = JSON.stringify({ event: 'charge.success', data });
      return http
        .post('/payments/paystack/webhook')
        .set('content-type', 'application/json')
        .set('x-paystack-signature', signWebhook(body))
        .send(body)
        .expect(200);
    };
    const alertsFor = (reference: string) =>
      ds
        .getRepository(Notification)
        .createQueryBuilder('n')
        .where('n.template = :t', { t: 'ops_payment_unmatched' })
        .andWhere(`n.payload->>'reference' = :reference`, { reference })
        .getMany();

    it('alerts once for a Sua reference with no payment behind it, and keeps a record', async () => {
      const reference = `sua_${randomUUID()}`;
      await deliver({ reference, amount: 12345, currency: 'GHS' });
      // the gateway retries; ops hears about it once
      await deliver({ reference, amount: 12345, currency: 'GHS' });

      const alerts = await alertsFor(reference);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].payload).toMatchObject({ reason: 'unknown_reference', amountMinor: 12345 });

      const audit = await ds
        .getRepository(AuditLog)
        .createQueryBuilder('a')
        .where('a.action = :a', { a: 'payment.unmatched' })
        .andWhere(`a.changes->>'reference' = :reference`, { reference })
        .getMany();
      expect(audit).toHaveLength(1);
    });

    it('stays quiet about a charge that is not Sua\'s', async () => {
      // Another integration on the same gateway account gets the same webhook.
      const reference = `other_${randomUUID()}`;
      await deliver({ reference, amount: 500 });
      expect(await alertsFor(reference)).toHaveLength(0);
    });

    it('alerts when the webhook amount disagrees, and does not settle it', async () => {
      const { paymentId } = await bookAndInit('+233271000056');
      const payment = await ds.getRepository(Payment).findOneByOrFail({ id: paymentId });
      const reference = payment.providerRef as string;

      await deliver({ reference, amount: payment.amountMinor + 100 });

      expect((await ds.getRepository(Payment).findOneByOrFail({ id: paymentId })).status).not.toBe('success');
      const alerts = await alertsFor(reference);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].payload).toMatchObject({
        reason: 'amount_mismatch',
        amountMinor: payment.amountMinor + 100,
        expectedMinor: payment.amountMinor,
        paymentId,
      });
    });

    it('alerts when a re-check finds the gateway took a different amount', async () => {
      const { token, paymentId } = await bookAndInit('+233271000057');
      const payment = await ds.getRepository(Payment).findOneByOrFail({ id: paymentId });
      gateway.verifyAmountMinor = payment.amountMinor + 1;
      try {
        const res = await http.post(`/me/payments/${paymentId}/reconcile`).set(auth(token)).expect(200);
        expect(res.body.settled).toBe(false);
      } finally {
        gateway.verifyAmountMinor = 0;
      }
      const alerts = await alertsFor(payment.providerRef as string);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].payload).toMatchObject({ reason: 'amount_mismatch', expectedMinor: payment.amountMinor });
    });
  });
});
