import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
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

/** Mocks the Paystack HTTP client; signature verification still runs for real. */
class FakePaystack implements PaymentProvider {
  readonly name = 'paystack';
  async initialize(p: InitializeParams) {
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

function signWebhook(body: string): string {
  return createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
}

/**
 * Parent booking cancellation + non-refundable booking-fee credit (Phase C).
 * The fee is never refunded to cash — a paid booking's fee carries to the
 * parent's next booking as credit, which fully covers a later fee.
 */
describe('booking cancel & fee credit (Phase C)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let subjectId: string;
  let teacherId: string;
  let adminToken: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    subjectId = subject.id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233270000021',
        fullName: 'Cancel Tutor',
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
    await seedTeacherLevel(ds, teacherId, 3, 9000);
    await ds.getRepository(TeacherAvailability).save(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );

    await app.get(UsersService).provisionStaff('+233200000998', 'admin', 'Ops Admin');
    adminToken = (await login('+233200000998')).accessToken;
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

  async function loginParent(phone: string) {
    return login(phone, { role: 'parent', fullName: 'Parent', acceptTerms: true, acceptPrivacy: true });
  }

  async function addWard(token: string, name: string) {
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(token))
      .send({ fullName: name, age: 15, levelId: 3, acceptChildDataConsent: true })
      .expect(201);
    return ward.body.id as string;
  }

  // A distinct start time per booking so slots never double-book the shared teacher.
  let nextSlotHour = 8;
  async function createBooking(token: string, wardId: string) {
    const startTime = `${String(nextSlotHour++).padStart(2, '0')}:00`;
    const booking = await http
      .post('/bookings')
      .set(auth(token))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId,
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
    return booking.body;
  }

  async function payViaGateway(token: string, bookingId: string) {
    const pay = await http.post(`/bookings/${bookingId}/pay`).set(auth(token)).expect(200);
    const body = JSON.stringify({
      event: 'charge.success',
      data: { reference: pay.body.reference, amount: 8000, channel: 'mobile_money' },
    });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
    return pay.body;
  }

  async function credit(token: string): Promise<number> {
    const profile = await http.get('/parents/me').set(auth(token)).expect(200);
    return profile.body.bookingFeeCreditMinor as number;
  }

  it('cancels a paid booking → fee is credited (not refunded), contract cancelled', async () => {
    const parent = await loginParent('+233271100001');
    const token = parent.accessToken;
    const wardId = await addWard(token, 'Ama');

    const booking = await createBooking(token, wardId);
    expect(booking.bookingFeeMinor).toBe(8000);
    const pay = await payViaGateway(token, booking.id);
    expect(pay.settled).toBeFalsy();
    expect(pay.authorizationUrl).toContain('paystack.test');

    expect((await ds.getRepository(Booking).findOneByOrFail({ id: booking.id })).status).toBe('matching');
    expect(await credit(token)).toBe(0);

    const cancelled = await http.post(`/bookings/${booking.id}/cancel`).set(auth(token)).send({}).expect(200);
    expect(cancelled.body.creditedMinor).toBe(8000);
    expect(cancelled.body.booking.status).toBe('cancelled');

    const dbBooking = await ds.getRepository(Booking).findOneByOrFail({ id: booking.id });
    expect(dbBooking.status).toBe('cancelled');
    const contract = await ds.getRepository(Contract).findOneByOrFail({ bookingId: booking.id });
    expect(contract.status).toBe('cancelled');
    expect(contract.cancelledBy).toBe('parent');

    // Fee stays platform revenue (NOT reversed); the parent gets credit instead.
    const payment = await ds
      .getRepository(Payment)
      .findOneByOrFail({ bookingId: booking.id, paymentType: 'booking_fee' });
    expect(payment.status).toBe('success');
    expect(await credit(token)).toBe(8000);
  });

  it('applies credit to fully cover the next booking fee (no gateway charge)', async () => {
    const parent = await loginParent('+233271100002');
    const token = parent.accessToken;
    const wardId = await addWard(token, 'Kofi');

    // Seed 8000 credit by paying then cancelling a first booking.
    const first = await createBooking(token, wardId);
    await payViaGateway(token, first.id);
    await http.post(`/bookings/${first.id}/cancel`).set(auth(token)).send({}).expect(200);
    expect(await credit(token)).toBe(8000);

    // Next booking's fee is fully covered by credit → settled internally.
    const second = await createBooking(token, wardId);
    const pay = await http.post(`/bookings/${second.id}/pay`).set(auth(token)).expect(200);
    expect(pay.body.settled).toBe(true);
    expect(pay.body.authorizationUrl).toBe('');
    expect(pay.body.creditAppliedMinor).toBe(8000);

    expect((await ds.getRepository(Booking).findOneByOrFail({ id: second.id })).status).toBe('matching');
    const walletPayment = await ds
      .getRepository(Payment)
      .findOneByOrFail({ bookingId: second.id, paymentType: 'booking_fee' });
    expect(walletPayment.channel).toBe('wallet');
    expect(walletPayment.status).toBe('success');
    expect(await credit(token)).toBe(0);

    // Cancelling the credit-covered booking restores the credit.
    const cancelled = await http.post(`/bookings/${second.id}/cancel`).set(auth(token)).send({}).expect(200);
    expect(cancelled.body.creditedMinor).toBe(8000);
    expect(await credit(token)).toBe(8000);
  });

  it('cannot cancel once the admin has confirmed the match (contract created)', async () => {
    const parent = await loginParent('+233271100003');
    const token = parent.accessToken;
    const wardId = await addWard(token, 'Esi');

    const booking = await createBooking(token, wardId);
    await payViaGateway(token, booking.id);
    await http.post(`/admin/bookings/${booking.id}/confirm`).set(auth(adminToken)).send({}).expect(200);

    await http.post(`/bookings/${booking.id}/cancel`).set(auth(token)).send({}).expect(400);
  });

  it("cannot cancel another parent's booking", async () => {
    const owner = await loginParent('+233271100004');
    const wardId = await addWard(owner.accessToken, 'Yaw');
    const booking = await createBooking(owner.accessToken, wardId);

    const other = await loginParent('+233271100005');
    await http.post(`/bookings/${booking.id}/cancel`).set(auth(other.accessToken)).send({}).expect(404);

    // unauthenticated is rejected too
    await http.post(`/bookings/${booking.id}/cancel`).send({}).expect(401);
  });
});
