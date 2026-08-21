import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  LedgerAccount,
  LedgerTransaction,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import { PAYOUT_PROVIDER, type TransferParams } from '../src/wallet/payout-provider';
import { RedisService } from '../src/redis/redis.service';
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

class FakePayout {
  readonly name = 'paystack';
  async transfer(p: TransferParams) {
    if (p.momoNumber === 'FAIL') throw new Error('forced transfer failure');
    // 'PENDING' stays in-flight (processing) without posting the ledger debit —
    // exercises the in-flight reservation guard against over-withdraw.
    if (p.momoNumber === 'PENDING') {
      return { status: 'pending' as const, providerRef: `tr_${p.reference}`, raw: {} };
    }
    return { status: 'success' as const, providerRef: `tr_${p.reference}`, raw: {} };
  }
}

describe('money engine (Phase 4)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let teacherToken: string;
  let parentToken: string;
  let adminToken: string;
  let teacherId: string;
  let contractId: string;
  let csId: string;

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
    const ctx = await createTestApp([
      { provide: PAYMENT_PROVIDER, useValue: new FakePaystack() },
      { provide: PAYOUT_PROVIDER, useValue: new FakePayout() },
    ]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    // settle immediately in the test (no real waiting)
    await ds.query("UPDATE fee_rules SET dispute_window_hours = 0, escrow_autorelease_hours = 0");

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233290000001',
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
        phoneE164: '+233290000002',
        fullName: 'Parent',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: parent.id, fullName: 'Ward', levelId: 3 }));
    const admin = await app.get(UsersService).provisionStaff('+233290000099', 'admin', 'Admin');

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
    csId = (
      await ds.getRepository(ContractSubject).save(
        ds.getRepository(ContractSubject).create({
          contractId,
          wardId: ward.id,
          subjectId: subject.id,
          mode: 'in_person',
          hourlyRateMinor: 10000,
          hoursPerSession: 1,
          sessionsPerWeek: 2,
        }),
      )
    ).id;

    // 2 logged + 1 no_access session this month, GH₵100 gross each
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
      sRepo.create({ ...base, status: 'logged' }),
      sRepo.create({ ...base, status: 'no_access' }),
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('funds monthly escrow via Paystack, posting momo → escrow', async () => {
    const period = new Date().toISOString().slice(0, 7);
    const fund = await http
      .post(`/contracts/${contractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(200);
    expect(fund.body.amountMinor).toBe(30000); // 3 sessions × GH₵100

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

    const hold = await ds.getRepository(EscrowHold).findOneByOrFail({ contractId });
    expect(hold.amountMinor).toBe(30000);
    expect(await balanceOf('escrow_holding', null)).toBe(30000);
    expect(await balanceOf('momo_clearing', null)).toBe(-30000);

    // Replaying the identical signed webhook must not double-fund (idempotent).
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
    expect(await ds.getRepository(EscrowHold).count({ where: { contractId } })).toBe(1);
    expect(await balanceOf('escrow_holding', null)).toBe(30000);
  });

  it('settles verified sessions and no-access escrow → wallet − commission', async () => {
    const settled = await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(settled.body.verified).toBe(2);
    expect(settled.body.settled).toBe(3); // 2 verified + 1 no_access

    // 2 × (net 8500) + no_access 40% of 10000 = 4000  →  21000
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(21000);
    expect(await balanceOf('platform_revenue', null)).toBe(3000); // 2 × 1500 commission
    // escrow: 30000 funded − (10000 + 10000 + 4000 released) = 6000 left
    expect(await balanceOf('escrow_holding', null)).toBe(6000);

    const wallet = await http.get('/wallet/me').set(auth(teacherToken)).expect(200);
    expect(wallet.body.balanceMinor).toBe(21000);
  });

  it('pays out to MoMo, and a forced failure lands in the manual fallback queue', async () => {
    const ok = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 5000, momoNumber: '0241112222' })
      .expect(200);
    expect(ok.body.status).toBe('paid');
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(16000);

    // forced failure → retries (max 2) → failed
    const bad = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 1000, momoNumber: 'FAIL' })
      .expect(200);
    expect(bad.body.status).toBe('processing'); // attempt 1 failed
    await http.post('/admin/scheduler/auto-payouts').set(auth(adminToken)).expect(200); // retry → attempt 2
    const failedQueue = await http.get('/admin/payouts/failed').set(auth(adminToken)).expect(200);
    expect(failedQueue.body.some((p: { id: string }) => p.id === bad.body.id)).toBe(true);
    // a failed payout moved no money
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(16000);
  });

  it('cannot over-withdraw: in-flight payouts are reserved against the balance', async () => {
    const before = await balanceOf('teacher_wallet', teacherId); // 16000, no debit posted yet
    // A 'pending' payout stays in-flight (processing) without debiting the ledger,
    // so the raw balance is unchanged but that amount is now reserved.
    const pending = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 2000, momoNumber: 'PENDING' })
      .expect(200);
    expect(pending.body.status).toBe('processing');
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before); // ledger not debited

    // Raw balance is still `before`, but requesting all of it must be REJECTED —
    // in-flight payouts (the pending 2000 + the earlier failed 1000) are reserved.
    // Pre-fix this over-withdrew because it only checked the raw balance.
    await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: before, momoNumber: '0241112222' })
      .expect(400);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before); // nothing moved
  });

  it('reconciles the ledger to zero imbalance', async () => {
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
    expect(rec.body.accounts.every((a: { driftMinor: number }) => a.driftMinor === 0)).toBe(true);
  });

  it('enforces role-based access on wallet + admin money routes', async () => {
    await http.get('/wallet/me').expect(401);
    await http.get('/wallet/me').set(auth(parentToken)).expect(403); // teacher-only
    await http.get('/admin/reconciliation').set(auth(teacherToken)).expect(403); // admin-only
  });

  // --- Phase 8 hardening ---

  it('is idempotent on the ledger reference (a retry never double-posts)', async () => {
    const ledger = app.get(LedgerService);
    const before = await balanceOf('refund_clearing', null);
    const ref = `test:idem:${Date.now()}`;
    const legs = [
      { account: { type: 'escrow_holding' as const }, amountMinor: -100 },
      { account: { type: 'refund_clearing' as const }, amountMinor: 100 },
    ];
    const t1 = await ledger.post(ref, legs, { description: 'idempotency test' });
    const t2 = await ledger.post(ref, legs, { description: 'idempotency test' }); // retry
    expect(t2.id).toBe(t1.id); // same transaction returned, not re-posted

    const count = await ds.getRepository(LedgerTransaction).count({ where: { reference: ref } });
    expect(count).toBe(1);
    expect(await balanceOf('refund_clearing', null)).toBe(before + 100); // money moved once
  });

  it('re-running the settle sweep settles nothing new and keeps the ledger balanced', async () => {
    const again = await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(again.body.verified).toBe(0);
    expect(again.body.settled).toBe(0);
    // Balances unchanged from the earlier settlement.
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(16000);
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  let poisonSessionId: string;

  it('one unsettleable session does not stop every other teacher being paid', async () => {
    // The failure this guards: settleDueSessions used to `await settleSession(s)`
    // with no try/catch, so ONE session whose month was never funded threw out of
    // the loop and halted settlement platform-wide — silently, and forever, since
    // the hourly job re-hit the same row.
    const sRepo = ds.getRepository(Session);
    const good = await sRepo.findOneByOrFail({ contractId });
    const funded = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });

    // Poison row: a contract with no escrow hold at all (an unfunded month).
    const poisonBooking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: funded.parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 1,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 0,
      }),
    );
    const poisonContract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: poisonBooking.id,
        parentId: funded.parentId,
        teacherId,
        status: 'trial',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
      }),
    );
    const poisonCs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: poisonContract.id,
        wardId: good.wardId,
        subjectId: (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    const verifiedAt = new Date(Date.now() - 30 * 86_400_000); // long past the release window
    const [poison, payable] = await sRepo.save([
      sRepo.create({
        contractId: poisonContract.id,
        contractSubjectId: poisonCs.id,
        teacherId,
        wardId: good.wardId,
        mode: 'in_person' as const,
        status: 'verified',
        scheduledStart: new Date(),
        scheduledEnd: new Date(Date.now() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
        verifiedAt,
      }),
      // Payable row on the funded contract — 5000 fits the 6000 still held.
      sRepo.create({
        contractId,
        contractSubjectId: csId,
        teacherId,
        wardId: good.wardId,
        mode: 'in_person' as const,
        status: 'verified',
        scheduledStart: new Date(),
        scheduledEnd: new Date(Date.now() + 3_600_000),
        amountMinor: 5000,
        currency: 'GHS',
        verifiedAt,
      }),
    ]);
    poisonSessionId = poison.id;

    const walletBefore = await balanceOf('teacher_wallet', teacherId);
    // The sweep must SUCCEED despite the poison row, not 500.
    const sweep = await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(sweep.body.settled).toBe(1); // the payable one, not the poison one

    expect((await sRepo.findOneByOrFail({ id: payable.id })).status).toBe('settled');
    expect((await sRepo.findOneByOrFail({ id: poison.id })).status).toBe('verified'); // untouched
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore + 4250); // 5000 − 15%

    // And the books still balance with a failure mid-sweep.
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('quarantines a persistently failing session instead of retrying it forever', async () => {
    const redis = app.get(RedisService).client;
    const key = `settle:fail:${poisonSessionId}`;
    expect(Number(await redis.get(key))).toBe(1); // one failure from the previous test

    // Drive it to the cap; each sweep must still return 200.
    for (let i = 0; i < 4; i++) {
      await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    }
    expect(Number(await redis.get(key))).toBe(5);

    // Quarantined: further sweeps skip it entirely, burning no more attempts.
    await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(Number(await redis.get(key))).toBe(5);
  });
});
