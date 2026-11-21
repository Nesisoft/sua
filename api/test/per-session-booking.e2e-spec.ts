import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Contract,
  ContractSubject,
  ContractSubjectTopic,
  Session,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  User,
} from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { TokenService } from '../src/identity/token/token.service';
import {
  PAYMENT_PROVIDER,
  type InitializeParams,
  type PaymentProvider,
} from '../src/payments/payment-provider';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

class FakePaystack implements PaymentProvider {
  readonly name = 'paystack';
  async initialize(p: InitializeParams) {
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}
const signWebhook = (body: string) => createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');

/**
 * Per-session / per-level booking model (migration 0009): the parent books ONE
 * session (per level) covering up to 3 subjects, priced at the tutor's per-level
 * rate × session-hours — one charge, not per subject. Discovery matches on the
 * child's level; the tutor need not teach the chosen subjects.
 */
describe('per-session / per-level booking', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let tokens: TokenService;
  let adminToken: string;
  let teacherId: string;
  let teacherToken: string;
  let shsSubjects: string[]; // three level-3 subjects
  let jhsSubjectId: string; // a level-2 subject

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    tokens = app.get(TokenService);

    shsSubjects = (await ds.getRepository(Subject).find({ where: { levelId: 3 } })).slice(0, 3).map((s) => s.id);
    jhsSubjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 2 } })).id;
    expect(shsSubjects.length).toBe(3);

    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233270000801',
        fullName: 'Session Tutor',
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
        ratingAvg: 4.8,
        completedSessions: 0,
      }),
    );
    // Deliberately NO teacher_subjects — proving subjects don't gate booking.
    await seedTeacherLevel(ds, teacherId, 3, 9000); // SHS @ GH₵90/hr per session
    await ds.getRepository(TeacherAvailability).save(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );
    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;

    await app.get(UsersService).provisionStaff('+233200000801', 'admin', 'Ops Admin');
    adminToken = (await login('+233200000801')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(phone: string, reg?: Record<string, unknown>) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code, ...(reg ?? {}) }).expect(200);
    return res.body;
  }
  async function parentWithWard(phone: string, wardLevelId: number) {
    const parent = await login(phone, { role: 'parent', fullName: 'Parent', acceptTerms: true, acceptPrivacy: true });
    const ward = await http
      .post('/parents/me/wards')
      .set(auth(parent.accessToken))
      .send({ fullName: 'Kid', age: 15, levelId: wardLevelId, acceptChildDataConsent: true })
      .expect(201);
    return { token: parent.accessToken as string, wardId: ward.body.id as string };
  }

  it('lists a tutor by LEVEL even with no subjects; excludes levels they do not teach', async () => {
    const byLevel = await http.get('/teachers').query({ levelId: 3 }).expect(200);
    expect(byLevel.body.some((t: { id: string }) => t.id === teacherId)).toBe(true);
    // The tutor teaches level 3 only → excluded from a level-2 search.
    const otherLevel = await http.get('/teachers').query({ levelId: 2 }).expect(200);
    expect(otherLevel.body.some((t: { id: string }) => t.id === teacherId)).toBe(false);
    // The DTO carries the per-level rate + an (empty) strengths list.
    const one = await http.get(`/teachers/${teacherId}`).expect(200);
    expect(one.body.levels).toEqual([expect.objectContaining({ levelId: 3, hourlyRateMinor: 9000 })]);
    expect(one.body.subjects).toEqual([]);
  });

  /**
   * Distance in discovery, and the exact reason the parent app's default is
   * "any distance" rather than a 5km radius.
   *
   * `near` alone MEASURES; `radiusKm` EXCLUDES. A tutor with no service area
   * cannot be measured, so a radius drops them silently — which would have culled
   * every already-registered tutor the moment parents started having an area.
   * If someone later makes a no-area tutor hard-excluded from `near`, this fails.
   */
  it('measures distance without excluding a tutor who has no area; a radius does exclude', async () => {
    const far = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233270000802',
        fullName: 'Arealess Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: far.id,
        capability: 'in_person',
        serviceGeohash5: null,
        serviceRadiusKm: 10,
        languages: ['English'],
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 5,
        completedSessions: 0,
      }),
    );
    await seedTeacherLevel(ds, far.id, 3, 9000);
    await ds.getRepository(TeacherAvailability).save(
      ds.getRepository(TeacherAvailability).create({
        teacherId: far.id,
        weekday: 1,
        startTime: '08:00',
        endTime: '20:00',
      }),
    );

    type Row = { id: string; distanceKm: number | null };
    // 'gbjk2' is the seeded tutor's own cell, so their distance is ~0.
    const measured = await http
      .get('/teachers')
      .query({ levelId: 3, near: 'gbjk2', sort: 'distance' })
      .expect(200);
    const rows = measured.body as Row[];
    const ids = rows.map((t) => t.id);
    expect(ids).toContain(teacherId);
    expect(ids).toContain(far.id); // still listed — measurement is not a filter
    expect(rows.find((t) => t.id === teacherId)!.distanceKm).toBeLessThan(5);
    expect(rows.find((t) => t.id === far.id)!.distanceKm ?? null).toBeNull();
    // Unmeasurable sorts last, so the area-less tutor is a nudge, not a ghost.
    expect(ids.indexOf(teacherId)).toBeLessThan(ids.indexOf(far.id));

    const narrowed = await http
      .get('/teachers')
      .query({ levelId: 3, near: 'gbjk2', radiusKm: 5 })
      .expect(200);
    const narrowIds = (narrowed.body as Row[]).map((t) => t.id);
    expect(narrowIds).toContain(teacherId);
    expect(narrowIds).not.toContain(far.id);
  });

  it('stores the parent\u2019s own area, normalised, and refuses a junk one', async () => {
    const parent = await parentWithWard('+233270000803', 3);
    await http
      .put('/parents/me/profile')
      .set(auth(parent.token))
      .send({ addressGeohash5: 'GBJK2' })
      .expect(200);
    const me = await http.get('/parents/me').set(auth(parent.token)).expect(200);
    expect(me.body.addressGeohash5).toBe('gbjk2');

    // 'a', 'i', 'l' and 'o' are not in the geohash alphabet. Unvalidated, this
    // decodes to nothing, so a "tutors near me" search would quietly return an
    // empty list with no error anywhere to explain it.
    await http
      .put('/parents/me/profile')
      .set(auth(parent.token))
      .send({ addressGeohash5: 'ailou' })
      .expect(400);

    // An empty string is how the parent clears it — allowed, and stored as null.
    await http.put('/parents/me/profile').set(auth(parent.token)).send({ addressGeohash5: '' }).expect(200);
    const cleared = await http.get('/parents/me').set(auth(parent.token)).expect(200);
    expect(cleared.body.addressGeohash5).toBeNull();
  });

  it('books ONE session covering 3 subjects, priced rate × hours (not per subject)', async () => {
    const { token, wardId } = await parentWithWard('+233271000801', 3);
    const schedule = [
      { weekday: 1, startTime: '16:00', durationMinutes: 120 },
      { weekday: 3, startTime: '16:00', durationMinutes: 120 },
    ];
    const booking = await http
      .post('/bookings')
      .set(auth(token))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [{ wardId, subjectIds: shsSubjects, mode: 'in_person', hoursPerSession: 2, sessionsPerWeek: 2, schedule }],
      })
      .expect(201);

    // 9000/hr × 2h × 2/wk × 4 weeks (one month — rolling monthly) = 144000 —
    // one charge per session, NOT × 3 subjects.
    expect(booking.body.estimatedTotalMinor).toBe(144000);
    expect(booking.body.lines).toHaveLength(1);
    expect(booking.body.lines[0].levelId).toBe(3);
    expect(booking.body.lines[0].hourlyRateMinor).toBe(9000);
    expect([...booking.body.lines[0].subjectIds].sort()).toEqual([...shsSubjects].sort());
    expect(booking.body.lines[0].subjectNames).toHaveLength(3);

    // Booking list/detail is enriched for recognisable cards: tutor + child + subjects.
    expect(booking.body.teacherName).toBe('Session Tutor');
    expect(booking.body.wardNames).toEqual(['Kid']);
    expect(booking.body.subjectNames).toHaveLength(3);
    const list = await http.get('/bookings').set(auth(token)).expect(200);
    const listed = list.body.find((x: { id: string }) => x.id === booking.body.id);
    expect(listed.teacherName).toBe('Session Tutor');
    expect(listed.wardNames).toEqual(['Kid']);
    expect(listed.subjectNames.length).toBe(3);

    // One session line + three topic rows (not three lines / three sessions per slot).
    const contract = await ds.getRepository(Contract).findOneByOrFail({ bookingId: booking.body.id });
    const csRows = await ds.getRepository(ContractSubject).find({ where: { contractId: contract.id } });
    expect(csRows).toHaveLength(1);
    expect(await ds.getRepository(ContractSubjectTopic).count({ where: { contractSubjectId: csRows[0].id } })).toBe(3);

    // Pay → match → generate → each session bills rate × hours = 18000.
    const bookingId = booking.body.id;
    const pay = await http.post(`/bookings/${bookingId}/pay`).set(auth(token)).expect(200);
    const wh = JSON.stringify({ event: 'charge.success', data: { reference: pay.body.reference, amount: 8000 } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(wh))
      .send(wh)
      .expect(200);
    // The admin match console shows both parties by NAME; before this the family
    // was a raw UUID, which is not something an operator can act on.
    const adminView = await http.get(`/admin/bookings/${bookingId}`).set(auth(adminToken)).expect(200);
    expect(adminView.body.parentName).toBe('Parent');
    expect(adminView.body.teacherName).toBe('Session Tutor');

    await http.post(`/admin/bookings/${bookingId}/confirm`).set(auth(adminToken)).send({}).expect(200);
    await http.post('/admin/scheduler/generate').set(auth(adminToken)).expect(200);

    const sessions = await ds.getRepository(Session).find({ where: { contractId: contract.id } });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.amountMinor === 18000)).toBe(true);

    // Session enrichment lists all three subjects the session covers.
    const mine = await http.get('/sessions/me').set(auth(teacherToken)).expect(200);
    const enriched = mine.body.find((s: { contractId: string }) => s.contractId === contract.id);
    expect(enriched.subjectNames).toHaveLength(3);
    // Per-session model: the session carries its LEVEL (the card headline).
    expect(enriched.levelCode).toBe('SHS');
    expect(enriched.levelName).toContain('Senior High');

    // The month's escrow is fundable at the per-session amount.
    const period = sessions.map((s) => s.scheduledStart.toISOString().slice(0, 7)).sort()[0];
    const fund = await http.post(`/contracts/${contract.id}/escrow/fund`).set(auth(token)).send({ period }).expect(200);
    expect(fund.body.amountMinor).toBeGreaterThan(0);
  });

  it('books two children with one tutor and applies the sibling discount', async () => {
    // The sibling discount has been computed server-side since Phase 2 and no
    // client could ever reach it — the wizard sent a single line. This is the
    // first booking of TWO children, which is what makes it real.
    const parent = await login('+233271000810', {
      role: 'parent',
      fullName: 'Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const token = parent.accessToken as string;
    const kid = async (fullName: string) =>
      (
        await http
          .post('/parents/me/wards')
          .set(auth(token))
          .send({ fullName, age: 15, levelId: 3, acceptChildDataConsent: true })
          .expect(201)
      ).body.id as string;
    const [first, second] = [await kid('Abena'), await kid('Kwabena')];

    // Different days: the tutor cannot teach two children at once, and
    // `assertSchedulable` rejects the whole booking for an overlap. Tue/Thu
    // because an earlier test in this suite already books this tutor Mon + Wed,
    // and a `pending` contract counts as a live commitment.
    const line = (wardId: string, weekday: number) => ({
      wardId,
      subjectIds: [shsSubjects[0]],
      mode: 'in_person' as const,
      hoursPerSession: 2,
      sessionsPerWeek: 1,
      schedule: [{ weekday, startTime: '16:00', durationMinutes: 120 }],
    });

    const booking = await http
      .post('/bookings')
      .set(auth(token))
      .send({ teacherId, durationMonths: 3, lines: [line(first, 2), line(second, 4)] })
      .expect(201);

    expect(booking.body.lines).toHaveLength(2);
    expect([...booking.body.wardNames].sort()).toEqual(['Abena', 'Kwabena']);

    // The discount is by the ORDER the children arrive in: first full price,
    // second at the fee rule's ward-2 rate.
    const detail = await http.get(`/bookings/${booking.body.id}`).set(auth(token)).expect(200);
    const wardsByIndex = [...detail.body.wardDiscounts].sort(
      (a: { wardIndex: number }, b: { wardIndex: number }) => a.wardIndex - b.wardIndex,
    );
    expect(wardsByIndex.map((w: { wardId: string }) => w.wardId)).toEqual([first, second]);
    expect(wardsByIndex[0].discountBps).toBe(0);
    expect(wardsByIndex[1].discountBps).toBeGreaterThan(0);
    expect(detail.body.projectedDiscountMinor).toBeGreaterThan(0);

    // Both children are on the contract, each with their own session line.
    const contract = await ds.getRepository(Contract).findOneByOrFail({ bookingId: booking.body.id });
    const csRows = await ds.getRepository(ContractSubject).find({ where: { contractId: contract.id } });
    expect(csRows).toHaveLength(2);
    expect(new Set(csRows.map((r) => r.wardId))).toEqual(new Set([first, second]));
  });

  it('refuses two children booked into the same slot', async () => {
    // The tutor can only teach one at a time. The wizard pre-checks this so it is
    // fixable where it was made, but the server is the boundary.
    //
    // Friday, deliberately: on a day this suite has already booked, the 400 would
    // come from the clash with THAT contract and this test would pass without
    // ever exercising the two children against each other.
    const parent = await login('+233271000811', {
      role: 'parent',
      fullName: 'Parent',
      acceptTerms: true,
      acceptPrivacy: true,
    });
    const token = parent.accessToken as string;
    const kid = async (fullName: string) =>
      (
        await http
          .post('/parents/me/wards')
          .set(auth(token))
          .send({ fullName, age: 15, levelId: 3, acceptChildDataConsent: true })
          .expect(201)
      ).body.id as string;
    const [a, b] = [await kid('Esi'), await kid('Yaw')];
    const sameSlot = (wardId: string) => ({
      wardId,
      subjectIds: [shsSubjects[0]],
      mode: 'in_person' as const,
      hoursPerSession: 2,
      sessionsPerWeek: 1,
      schedule: [{ weekday: 5, startTime: '16:00', durationMinutes: 120 }],
    });
    await http
      .post('/bookings')
      .set(auth(token))
      .send({ teacherId, durationMonths: 3, lines: [sameSlot(a), sameSlot(b)] })
      .expect(400);

    // ...and the same child alone on that slot is fine, which is what proves the
    // rejection above was about the two of them and not the day.
    await http
      .post('/bookings')
      .set(auth(token))
      .send({ teacherId, durationMonths: 3, lines: [sameSlot(a)] })
      .expect(201);
  });

  it('rejects a subject that is not for the child’s level', async () => {
    const { token, wardId } = await parentWithWard('+233271000802', 3);
    await http
      .post('/bookings')
      .set(auth(token))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId,
            subjectIds: [shsSubjects[0], jhsSubjectId], // a JHS subject for an SHS child
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 1,
            schedule: [{ weekday: 2, startTime: '09:00', durationMinutes: 60 }],
          },
        ],
      })
      .expect(400);
  });

  it('rejects a tutor who does not teach the child’s level', async () => {
    const { token, wardId } = await parentWithWard('+233271000803', 2); // JHS child
    await http
      .post('/bookings')
      .set(auth(token))
      .send({
        teacherId, // teaches SHS only
        durationMonths: 3,
        lines: [
          {
            wardId,
            subjectIds: [jhsSubjectId],
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 1,
            schedule: [{ weekday: 2, startTime: '09:00', durationMinutes: 60 }],
          },
        ],
      })
      .expect(400);
  });

  it('rejects more than 3 subjects in a session', async () => {
    const { token, wardId } = await parentWithWard('+233271000804', 3);
    const four = (await ds.getRepository(Subject).find({ where: { levelId: 3 } })).slice(0, 4).map((s) => s.id);
    if (four.length < 4) return; // catalog has <4 SHS subjects; skip
    await http
      .post('/bookings')
      .set(auth(token))
      .send({
        teacherId,
        durationMonths: 3,
        lines: [
          {
            wardId,
            subjectIds: four,
            mode: 'in_person',
            hoursPerSession: 1,
            sessionsPerWeek: 1,
            schedule: [{ weekday: 2, startTime: '09:00', durationMinutes: 60 }],
          },
        ],
      })
      .expect(400);
  });
});
