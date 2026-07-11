import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  LedgerAccount,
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

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/**
 * Contract cancellation + admin session cancel (Phase D). A confirmed contract
 * can be ended by request + counter-party approval (admin can force). Money rule:
 * delivered sessions stay settled; undelivered escrow is refunded, minus a
 * 1-session penalty only when the parent cancels after the trial window.
 */
describe('contract cancellation & admin session cancel (Phase D)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let tokens: TokenService;
  let subjectId: string;
  let teacherId: string;
  let parentId: string;
  let wardId: string;
  let adminId: string;
  let teacherToken: string;
  let parentToken: string;
  let adminToken: string;

  const balanceOf = async (type: string, ownerId: string | null): Promise<number> => {
    const acct = await ds
      .getRepository(LedgerAccount)
      .createQueryBuilder('a')
      .where('a.account_type = :type', { type })
      .andWhere(ownerId ? 'a.owner_id = :ownerId' : 'a.owner_id IS NULL', { ownerId })
      .getOne();
    return acct?.balanceMinor ?? 0;
  };

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    tokens = app.get(TokenService);

    // Settle immediately in tests (no real waiting).
    await ds.query('UPDATE fee_rules SET dispute_window_hours = 0, escrow_autorelease_hours = 0');

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233293000001',
        fullName: 'Tutor D',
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
        fullName: 'Parent D',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId, fullName: 'Ward D', levelId: 3 }))
    ).id;
    const admin = await app.get(UsersService).provisionStaff('+233293000099', 'admin', 'Admin D');
    adminId = admin.user.id;

    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Build a confirmed contract with `delivered` logged sessions + `future`
   * scheduled sessions (GH₵100 gross each), fund the month's escrow, and settle
   * the delivered ones — leaving the future sessions' escrow held.
   */
  async function setupContract(opts: { trialEndsOn: string; delivered: number; future: number }) {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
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
        parentId,
        teacherId,
        status: 'pending',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: day(-7),
        trialEndsOn: opts.trialEndsOn,
        confirmedBy: adminId,
      }),
    );
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId,
        subjectId,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 2,
      }),
    );
    const sRepo = ds.getRepository(Session);
    const base = {
      contractId: contract.id,
      contractSubjectId: cs.id,
      teacherId,
      wardId,
      mode: 'in_person' as const,
      scheduledStart: new Date(),
      scheduledEnd: new Date(Date.now() + 3_600_000),
      amountMinor: 10000,
      currency: 'GHS',
    };
    const rows: Session[] = [];
    for (let i = 0; i < opts.delivered; i++) rows.push(sRepo.create({ ...base, status: 'logged' }));
    for (let i = 0; i < opts.future; i++) rows.push(sRepo.create({ ...base, status: 'scheduled' }));
    const saved = await sRepo.save(rows);
    const futureIds = saved.filter((s) => s.status === 'scheduled').map((s) => s.id);

    // Fund this month's escrow (Σ all sessions × GH₵100) then settle the delivered ones.
    const period = new Date().toISOString().slice(0, 7);
    const fund = await http
      .post(`/contracts/${contract.id}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(200);
    const body = JSON.stringify({ event: 'charge.success', data: { reference: fund.body.reference, amount: fund.body.amountMinor } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
    if (opts.delivered > 0) {
      await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    }
    return { contractId: contract.id, futureIds };
  }

  async function reconciles(): Promise<boolean> {
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    return rec.body.ok === true && rec.body.accounts.every((a: { driftMinor: number }) => a.driftMinor === 0);
  }

  it('parent cancels AFTER trial → penalty to teacher + refund of the rest; delivered stay settled', async () => {
    const { contractId, futureIds } = await setupContract({ trialEndsOn: day(-1), delivered: 2, future: 2 });

    const before = {
      wallet: await balanceOf('teacher_wallet', teacherId),
      revenue: await balanceOf('platform_revenue', null),
      escrow: await balanceOf('escrow_holding', null),
      refund: await balanceOf('refund_clearing', null),
    };

    const proposed = await http
      .post(`/contracts/${contractId}/amendments`)
      .set(auth(parentToken))
      .send({ amendmentType: 'contract_cancellation', changePayload: { reason: 'Not a fit' } })
      .expect(201);
    // proposer can't approve their own request
    await http.post(`/amendments/${proposed.body.id}/respond`).set(auth(parentToken)).send({ decision: 'approve' }).expect(403);
    // counter-party (teacher) approves → applied
    const applied = await http
      .post(`/amendments/${proposed.body.id}/respond`)
      .set(auth(teacherToken))
      .send({ decision: 'approve' })
      .expect(200);
    expect(applied.body.status).toBe('applied');

    const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    expect(contract.status).toBe('cancelled');
    expect(contract.cancelledBy).toBe('parent');
    for (const id of futureIds) {
      expect((await ds.getRepository(Session).findOneByOrFail({ id })).status).toBe('cancelled');
    }

    // futureGross 20000: penalty 10000 → net 8500 + commission 1500; refund 10000.
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before.wallet + 8500);
    expect(await balanceOf('platform_revenue', null)).toBe(before.revenue + 1500);
    expect(await balanceOf('escrow_holding', null)).toBe(before.escrow - 20000);
    expect(await balanceOf('refund_clearing', null)).toBe(before.refund + 10000);
    expect(await reconciles()).toBe(true);
  });

  it('parent cancels WITHIN trial → free trial, full refund of undelivered escrow, no penalty', async () => {
    const { contractId } = await setupContract({ trialEndsOn: day(1), delivered: 1, future: 2 });
    const before = {
      wallet: await balanceOf('teacher_wallet', teacherId),
      refund: await balanceOf('refund_clearing', null),
    };

    const proposed = await http
      .post(`/contracts/${contractId}/amendments`)
      .set(auth(parentToken))
      .send({ amendmentType: 'contract_cancellation', changePayload: {} })
      .expect(201);
    await http.post(`/amendments/${proposed.body.id}/respond`).set(auth(teacherToken)).send({ decision: 'approve' }).expect(200);

    // 2 future × GH₵100 refunded; teacher unchanged (no penalty).
    expect(await balanceOf('refund_clearing', null)).toBe(before.refund + 20000);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before.wallet);
    expect(await reconciles()).toBe(true);
  });

  it('teacher cancels → full refund of undelivered escrow, no parent penalty', async () => {
    const { contractId } = await setupContract({ trialEndsOn: day(-1), delivered: 1, future: 2 });
    const before = {
      wallet: await balanceOf('teacher_wallet', teacherId),
      refund: await balanceOf('refund_clearing', null),
    };

    const proposed = await http
      .post(`/contracts/${contractId}/amendments`)
      .set(auth(teacherToken))
      .send({ amendmentType: 'contract_cancellation', changePayload: { reason: 'Relocating' } })
      .expect(201);
    const applied = await http
      .post(`/amendments/${proposed.body.id}/respond`)
      .set(auth(parentToken))
      .send({ decision: 'approve' })
      .expect(200);
    expect(applied.body.status).toBe('applied');

    const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    expect(contract.cancelledBy).toBe('teacher');
    expect(await balanceOf('refund_clearing', null)).toBe(before.refund + 20000);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before.wallet);
    expect(await reconciles()).toBe(true);
  });

  it('rejects a non-party proposer and lets an admin force-cancel', async () => {
    const { contractId } = await setupContract({ trialEndsOn: day(-1), delivered: 0, future: 2 });

    // a non-party (fresh parent) cannot propose on this contract
    const stranger = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'parent', phoneE164: '+233293000050', status: 'active', phoneVerifiedAt: new Date() }),
    );
    const strangerToken = (await tokens.issuePair({ id: stranger.id, role: 'parent' })).accessToken;
    await http
      .post(`/contracts/${contractId}/amendments`)
      .set(auth(strangerToken))
      .send({ amendmentType: 'contract_cancellation', changePayload: {} })
      .expect(403);

    const before = await balanceOf('refund_clearing', null);
    const forced = await http
      .post(`/admin/contracts/${contractId}/cancel`)
      .set(auth(adminToken))
      .send({ initiatedBy: 'teacher', reason: 'Ops decision' })
      .expect(200);
    expect(forced.body.status).toBe('applied');
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).status).toBe('cancelled');
    expect(await balanceOf('refund_clearing', null)).toBe(before + 20000); // teacher-attributed → no penalty
    // a teacher cannot hit the admin route
    await http.post(`/admin/contracts/${contractId}/cancel`).set(auth(teacherToken)).send({ initiatedBy: 'parent' }).expect(403);
    expect(await reconciles()).toBe(true);
  });

  it('admin cancels a scheduled session; a delivered/settled session is rejected', async () => {
    const { contractId, futureIds } = await setupContract({ trialEndsOn: day(-1), delivered: 1, future: 1 });
    const scheduledId = futureIds[0];

    // admin can list sessions filtered by status + contract
    const list = await http
      .get('/admin/sessions')
      .query({ status: 'scheduled', contractId })
      .set(auth(adminToken))
      .expect(200);
    expect(list.body.some((s: { id: string }) => s.id === scheduledId)).toBe(true);
    await http.get('/admin/sessions').set(auth(parentToken)).expect(403); // admin-only

    const cancelled = await http.post(`/admin/sessions/${scheduledId}/cancel`).set(auth(adminToken)).send({ reason: 'Duplicate' }).expect(200);
    expect(cancelled.body.status).toBe('cancelled');

    // the delivered (now settled) session on this contract can't be cancelled
    const settled = await ds.getRepository(Session).findOneOrFail({ where: { contractId, status: 'settled' } });
    await http.post(`/admin/sessions/${settled.id}/cancel`).set(auth(adminToken)).send({}).expect(400);

    // a parent cannot hit the admin session route
    await http.post(`/admin/sessions/${scheduledId}/cancel`).set(auth(parentToken)).send({}).expect(403);
  });
});
