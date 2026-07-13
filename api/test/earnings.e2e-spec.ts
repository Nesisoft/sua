import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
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

/**
 * Teacher earnings pipeline (Big Bet 2). Seeds one delivered-and-settled session
 * (→ available/ledger), one delivered-but-unsettled (`closed` → in-flight), and
 * one upcoming (`scheduled`), all this month, then asserts each bucket. GH₵100/hr
 * @ 1500 bps ⇒ net 8500/session.
 */
describe('teacher earnings pipeline', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let teacherToken: string;
  let parentToken: string;
  let adminToken: string;
  let teacherId: string;
  let contractId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    // settle immediately (no real waiting)
    await ds.query('UPDATE fee_rules SET dispute_window_hours = 0, escrow_autorelease_hours = 0');

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233291000001',
        fullName: 'Earnings Tutor',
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
        phoneE164: '+233291000002',
        fullName: 'Earnings Parent',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: parent.id, fullName: 'Ward', levelId: 3 }));
    const admin = await app.get(UsersService).provisionStaff('+233291000099', 'admin', 'Admin');

    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;

    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: parent.id,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 8000,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId: parent.id,
        teacherId,
        status: 'pending',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: admin.user.id,
      }),
    );
    contractId = contract.id;
    const csId = (
      await ds.getRepository(ContractSubject).save(
        ds.getRepository(ContractSubject).create({
          contractId,
          wardId: ward.id,
          subjectId: subject.id,
          mode: 'in_person',
          hourlyRateMinor: 10000,
          hoursPerSession: 1,
          sessionsPerWeek: 3,
        }),
      )
    ).id;

    // A logged (→ will settle), B scheduled (upcoming), C closed (in-flight); GH₵100 each, this month.
    const sRepo = ds.getRepository(Session);
    const base = {
      contractId,
      contractSubjectId: csId,
      teacherId,
      wardId: ward.id,
      mode: 'in_person' as const,
      scheduledStart: new Date(),
      scheduledEnd: new Date(Date.now() + 3_600_000),
      amountMinor: 10000,
      currency: 'GHS',
    };
    await sRepo.save([
      sRepo.create({ ...base, status: 'logged' }),
      sRepo.create({ ...base, status: 'scheduled' }),
      sRepo.create({ ...base, status: 'closed' }),
    ]);

    // Fund this month's escrow (3 × GH₵100 = 30000), then settle only the logged one.
    const period = new Date().toISOString().slice(0, 7);
    const fund = await http
      .post(`/contracts/${contractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(200);
    expect(fund.body.amountMinor).toBe(30000);
    const body = JSON.stringify({
      event: 'charge.success',
      data: { reference: fund.body.reference, amount: 30000 },
    });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);

    // scheduled + closed aren't swept; only logged → verified → settled.
    const settled = await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(settled.body.verified).toBe(1);
    expect(settled.body.settled).toBe(1);
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the earnings pipeline bucketed by settled / in-flight / upcoming / this-month', async () => {
    const res = await http.get('/wallet/me/earnings').set(auth(teacherToken)).expect(200);
    expect(res.body).toEqual({
      currency: 'GHS',
      availableMinor: 8500, // net of the one settled session (ledger balance)
      inFlightMinor: 8500, // the closed session, net
      upcomingMinor: 8500, // the scheduled session, net
      thisMonthProjectedMinor: 25500, // all three this month, net
      escrowSecuredMinor: 17000, // net of the 20000 remaining hold, capped at the pipeline
    });
  });

  it('enforces teacher-only access', async () => {
    await http.get('/wallet/me/earnings').expect(401);
    await http.get('/wallet/me/earnings').set(auth(parentToken)).expect(403);
  });
});
