import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppConfigService } from '../src/config/app-config.service';
import {
  ParentProfile,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  User,
} from '../src/database/entities';
import { ReviewAccountsService } from '../src/identity/review/review-accounts.service';
import {
  DEMO_CHILD_NAME,
  ReviewAccountsSeeder,
  ReviewSeedError,
} from '../src/identity/review/review-seed';
import { PAYMENT_PROVIDER, type InitializeParams, type PaymentProvider } from '../src/payments/payment-provider';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

class FakePaystack implements PaymentProvider {
  readonly name = 'paystack';
  initialized = 0;
  async initialize(p: InitializeParams) {
    this.initialized++;
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

const REVIEW_CODE = '482915';
const DEMO_TUTOR_PHONE = '+233200000901';
const DEMO_PARENT_PHONE = '+233200000902';
const REAL_PARENT_PHONE = '+233200000903';

/**
 * Store-review demo accounts (decision 2026-12). Apple and Google test from
 * abroad and cannot receive an SMS sent to a Ghanaian number, so the accounts the
 * review:accounts command creates sign in with a fixed code — and are walled off
 * from every real user in search and in booking.
 */
describe('store-review demo accounts', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let env: Record<string, unknown>;
  let seeder: ReviewAccountsSeeder;
  const paystack = new FakePaystack();

  let realTutorId: string;
  let demoTutorId: string;
  let demoParentId: string;
  let jhsSubjectId: string;
  let fullCredit: number;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: paystack }]);
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    env = app.get(AppConfigService).env as unknown as Record<string, unknown>;
    env.APP_REVIEW_CODE = REVIEW_CODE;
    seeder = new ReviewAccountsSeeder(app);
    jhsSubjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 2 } })).id;

    // A real, approved, bookable JHS tutor.
    const real = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233200000904',
        fullName: 'Real Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    realTutorId = real.id;
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: realTutorId,
        capability: 'in_person',
        serviceGeohash5: 'ebzze',
        serviceRadiusKm: 10,
        languages: ['English'],
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
      }),
    );
    await seedTeacherLevel(ds, realTutorId, 2, 7000);
    await ds.getRepository(TeacherAvailability).save(
      [1, 2, 3, 4, 5, 6].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId: realTutorId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );

    const seeded = await seeder.seed({ tutorPhone: DEMO_TUTOR_PHONE, parentPhone: DEMO_PARENT_PHONE });
    demoTutorId = seeded.find((a) => a.role === 'teacher')!.userId;
    demoParentId = seeded.find((a) => a.role === 'parent')!.userId;
    expect(seeded.every((a) => a.created)).toBe(true);
    fullCredit = (await ds.getRepository(ParentProfile).findOneOrFail({ where: { userId: demoParentId } }))
      .bookingFeeCreditMinor;
    expect(fullCredit).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await app.close();
  });

  async function signIn(phone: string, app_: 'parent' | 'teacher', code?: string, reg?: Record<string, unknown>) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    return http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code: code ?? otpSender.lastCodeFor(phone), app: app_, ...(reg ?? {}) });
  }

  async function realParent(): Promise<{ token: string; wardId: string }> {
    const res = await signIn(REAL_PARENT_PHONE, 'parent', undefined, {
      role: 'parent',
      fullName: 'Real Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    }).then((r) => r.body);
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(res.accessToken))
      .send({ fullName: 'Real Kid', age: 13, levelId: 2, acceptChildDataConsent: true })
      .expect(201);
    return { token: res.accessToken, wardId: ward.body.id };
  }

  const booking = (teacherId: string, wardId: string) => ({
    teacherId,
    lines: [
      {
        wardId,
        subjectIds: [jhsSubjectId],
        mode: 'in_person',
        hoursPerSession: 1,
        sessionsPerWeek: 1,
        schedule: [{ weekday: 1, startTime: '10:00', durationMinutes: 60 }],
      },
    ],
  });

  describe('signing in', () => {
    it('signs a demo account in with the fixed code, sending no SMS', async () => {
      const res = await signIn(DEMO_PARENT_PHONE, 'parent', REVIEW_CODE);
      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe(demoParentId);
      expect(otpSender.lastCodeFor(DEMO_PARENT_PHONE)).toBeUndefined();

      const tutor = await signIn(DEMO_TUTOR_PHONE, 'teacher', REVIEW_CODE);
      expect(tutor.status).toBe(200);
      expect(tutor.body.user.id).toBe(demoTutorId);
    });

    it('never gives the fixed code to a real number', async () => {
      await http.post('/auth/otp/request').send({ phoneE164: '+233200000905' }).expect(202);
      const sent = otpSender.lastCodeFor('+233200000905');
      expect(sent).toMatch(/^\d{6}$/);
      expect(sent).not.toBe(REVIEW_CODE);
      await http
        .post('/auth/otp/verify')
        .send({ phoneE164: '+233200000905', code: REVIEW_CODE, role: 'parent', acceptTerms: true, acceptPrivacy: true })
        .expect(401);
    });

    it('sends a demo account a real SMS when no review code is set', async () => {
      env.APP_REVIEW_CODE = '';
      try {
        await http.post('/auth/otp/request').send({ phoneE164: DEMO_TUTOR_PHONE }).expect(202);
        expect(otpSender.lastCodeFor(DEMO_TUTOR_PHONE)).toMatch(/^\d{6}$/);
      } finally {
        env.APP_REVIEW_CODE = REVIEW_CODE;
      }
    });
  });

  describe('the wall between demo and real accounts', () => {
    let demoToken: string;
    let real: { token: string; wardId: string };
    let demoWardId: string;

    beforeAll(async () => {
      demoToken = (await signIn(DEMO_PARENT_PHONE, 'parent', REVIEW_CODE)).body.accessToken;
      real = await realParent();
      const wards = await http.get('/parents/me/wards').set(auth(demoToken)).expect(200);
      expect(wards.body.map((w: { fullName: string }) => w.fullName)).toEqual([DEMO_CHILD_NAME]);
      demoWardId = wards.body[0].id;
    });

    const ids = (body: Array<{ id: string }>) => body.map((t) => t.id);

    it('gives an existing real account a real SMS, never the fixed code', async () => {
      // The property that makes the fixed code safe: it applies only to accounts
      // review:accounts marked, so a real person's number is never opened by it.
      await http.post('/auth/otp/request').send({ phoneE164: REAL_PARENT_PHONE }).expect(202);
      const sent = otpSender.lastCodeFor(REAL_PARENT_PHONE);
      expect(sent).toMatch(/^\d{6}$/);
      expect(sent).not.toBe(REVIEW_CODE);
      await http
        .post('/auth/otp/verify')
        .send({ phoneE164: REAL_PARENT_PHONE, code: REVIEW_CODE, app: 'parent' })
        .expect(401);
    });

    it('shows a demo parent only demo tutors', async () => {
      const res = await http.get('/teachers').query({ levelId: 2 }).set(auth(demoToken)).expect(200);
      expect(ids(res.body)).toEqual([demoTutorId]);
      await http.get(`/teachers/${demoTutorId}`).set(auth(demoToken)).expect(200);
      await http.get(`/teachers/${realTutorId}`).set(auth(demoToken)).expect(404);
    });

    it('never shows a demo tutor to anyone else, signed in or not', async () => {
      for (const res of [
        await http.get('/teachers').query({ levelId: 2 }).expect(200),
        await http.get('/teachers').query({ levelId: 2 }).set(auth(real.token)).expect(200),
      ]) {
        expect(ids(res.body)).toContain(realTutorId);
        expect(ids(res.body)).not.toContain(demoTutorId);
      }
      await http.get(`/teachers/${demoTutorId}`).expect(404);
      await http.get(`/teachers/${demoTutorId}`).set(auth(real.token)).expect(404);
    });

    it('refuses a sign-in that is sent but not valid, rather than serving the anonymous list', async () => {
      await http.get('/teachers').set(auth('not-a-token')).expect(401);
    });

    it('refuses bookings across the wall, both ways', async () => {
      await http.post('/bookings').set(auth(demoToken)).send(booking(realTutorId, demoWardId)).expect(400);
      await http.post('/bookings').set(auth(real.token)).send(booking(demoTutorId, real.wardId)).expect(400);
    });

    it('lets a demo parent book the demo tutor, with the fee paid from credit and no card payment', async () => {
      const made = await http.post('/bookings').set(auth(demoToken)).send(booking(demoTutorId, demoWardId)).expect(201);
      const before = paystack.initialized;
      const pay = await http.post(`/bookings/${made.body.id}/pay`).set(auth(demoToken)).expect(200);
      expect(pay.body.settled).toBe(true);
      expect(paystack.initialized).toBe(before);
    });
  });

  describe('the review:accounts command', () => {
    it('refuses to turn a real account into a demo one', async () => {
      await expect(seeder.seed({ parentPhone: REAL_PARENT_PHONE })).rejects.toThrow(ReviewSeedError);
      expect(await app.get(ReviewAccountsService).isReviewAccount(
        (await ds.getRepository(User).findOneOrFail({ where: { phoneE164: REAL_PARENT_PHONE } })).id,
      )).toBe(false);
    });

    it('refreshes in place, topping up the booking credit a reviewer used', async () => {
      const profiles = ds.getRepository(ParentProfile);
      await profiles.update(demoParentId, { bookingFeeCreditMinor: 0 });
      const again = await seeder.seed({ tutorPhone: DEMO_TUTOR_PHONE, parentPhone: DEMO_PARENT_PHONE });
      expect(again.map((a) => a.created)).toEqual([false, false]);
      expect(again.map((a) => a.userId).sort()).toEqual([demoParentId, demoTutorId].sort());
      expect((await profiles.findOneOrFail({ where: { userId: demoParentId } })).bookingFeeCreditMinor).toBe(fullCredit);
    });

    it('closes a demo account by erasing it, keeping it walled off, and frees the number', async () => {
      await seeder.remove(DEMO_TUTOR_PHONE);
      const closed = await ds.getRepository(User).findOneOrFail({ where: { id: demoTutorId } });
      expect(closed.status).toBe('deactivated');
      expect(closed.phoneE164).not.toBe(DEMO_TUTOR_PHONE);
      expect(await app.get(ReviewAccountsService).isReviewAccount(demoTutorId)).toBe(true);

      const fresh = await seeder.seed({ tutorPhone: DEMO_TUTOR_PHONE });
      expect(fresh[0].created).toBe(true);
      expect(fresh[0].userId).not.toBe(demoTutorId);
      await expect(seeder.remove(REAL_PARENT_PHONE)).rejects.toThrow(ReviewSeedError);
    });
  });
});
