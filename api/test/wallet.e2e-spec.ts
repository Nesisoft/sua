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
  Notification,
  Payment,
  Payout,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import {
  PAYOUT_PROVIDER,
  type GatewayBalance,
  type PayoutProvider,
  type TransferParams,
} from '../src/wallet/payout-provider';
import { RedisService } from '../src/redis/redis.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { PayoutService } from '../src/wallet/payout.service';
import { TreasuryService } from '../src/wallet/treasury.service';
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
 * Stands in for Paystack Transfers, and — unlike a stub that just returns a
 * status — REMEMBERS what the gateway now holds for each reference. That is what
 * makes a duplicate send observable: the bug being guarded is one withdrawal
 * leaving the bank several times under different references while the ledger,
 * posted once, still reconciles to zero.
 */
// `implements` is load-bearing: `ProviderOverride.useValue` is typed `unknown`
// (test/utils/test-app.ts), so a fake that merely looks like the interface
// compiles clean and blows up at runtime the moment the interface grows.
class FakePayout implements PayoutProvider {
  readonly name = 'paystack';
  /** every reference the gateway was asked to send, in order */
  readonly sent: string[] = [];
  private readonly outcomes = new Map<string, 'success' | 'pending' | 'failed'>();

  /** How many real transfers this payout has caused. Should never exceed 1 for a
   *  withdrawal that the gateway accepted. */
  sentFor(payoutId: string): number {
    return this.sent.filter((r) => r.startsWith(`payout:${payoutId}:`)).length;
  }
  lastRefFor(payoutId: string): string {
    return [...this.sent].reverse().find((r) => r.startsWith(`payout:${payoutId}:`)) as string;
  }
  /** Simulate the gateway finishing an in-flight transfer. */
  resolve(reference: string, status: 'success' | 'failed'): void {
    this.outcomes.set(reference, status);
  }

  /** The gateway's own float. `null` = "cannot say", which must never block a payout. */
  balanceMinor: number | null = null;
  balanceError: string | null = null;

  async balance(currency: string): Promise<GatewayBalance | null> {
    if (this.balanceError) throw new Error(this.balanceError);
    return this.balanceMinor === null ? null : { currency, amountMinor: this.balanceMinor };
  }

  async transfer(p: TransferParams) {
    this.sent.push(p.reference);
    if (p.momoNumber === 'FAIL') {
      // Rejected outright. The throw is all the caller sees, but the gateway does
      // hold a failed record — which is what verify must report.
      this.outcomes.set(p.reference, 'failed');
      throw new Error('forced transfer failure');
    }
    if (p.momoNumber === 'PENDING') {
      // The normal Ghana MoMo case: accepted, resolved minutes later.
      this.outcomes.set(p.reference, 'pending');
      return { status: 'pending' as const, providerRef: `tr_${p.reference}`, raw: {} };
    }
    this.outcomes.set(p.reference, 'success');
    return { status: 'success' as const, providerRef: `tr_${p.reference}`, raw: {} };
  }

  async verifyTransfer(reference: string) {
    const status = this.outcomes.get(reference);
    if (!status) return null; // never reached the gateway
    return { status, providerRef: `tr_${reference}`, raw: {} };
  }
}

describe('money engine (Phase 4)', () => {
  const payoutProvider = new FakePayout();
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let teacherToken: string;
  let parentToken: string;
  let adminToken: string;
  let adminId: string;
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
      { provide: PAYOUT_PROVIDER, useValue: payoutProvider },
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
    adminId = admin.user.id;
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

  it('refuses a second charge for a month that is already paid for', async () => {
    // A parent unsure whether their MoMo prompt landed taps again. A second full
    // month is roughly GHS 1,500-2,000, recoverable only by an admin refund plus
    // a manual MoMo reversal.
    const period = new Date().toISOString().slice(0, 7);
    await http
      .post(`/contracts/${contractId}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(409);

    // ...and no second hold was created.
    expect(await ds.getRepository(EscrowHold).count({ where: { contractId } })).toBe(1);
  });

  it('resumes the same checkout instead of opening a second charge', async () => {
    // Before settlement there is no hold, so the "already paid" guard cannot
    // fire — yet two rapid taps must still produce exactly ONE charge.
    const funded = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    const booking2 = await ds.getRepository(Booking).save(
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
    const c2 = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking2.id,
        parentId: funded.parentId,
        teacherId,
        status: 'trial',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: funded.confirmedBy,
      }),
    );
    const seed = await ds.getRepository(Session).findOneByOrFail({ contractId });
    const cs2 = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: c2.id,
        wardId: seed.wardId,
        subjectId: (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId: c2.id,
        contractSubjectId: cs2.id,
        teacherId,
        wardId: seed.wardId,
        mode: 'in_person',
        status: 'scheduled',
        scheduledStart: new Date(),
        scheduledEnd: new Date(Date.now() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
      }),
    );

    const period = new Date().toISOString().slice(0, 7);
    const first = await http
      .post(`/contracts/${c2.id}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(200);
    const second = await http
      .post(`/contracts/${c2.id}/escrow/fund`)
      .set(auth(parentToken))
      .send({ period })
      .expect(200);

    // Same checkout handed back — not a second charge.
    expect(second.body.paymentId).toBe(first.body.paymentId);
    expect(second.body.reference).toBe(first.body.reference);
    expect(second.body.authorizationUrl).toBe(first.body.authorizationUrl);
    expect(
      await ds
        .getRepository(Payment)
        .count({ where: { contractId: c2.id, paymentType: 'escrow_funding' } }),
    ).toBe(1);
  });

  it('settles verified sessions and no-access escrow → wallet − commission', async () => {
    const settled = await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
    expect(settled.body.verified).toBe(2);
    expect(settled.body.settled).toBe(3); // 2 verified + 1 no_access

    // 2 × (net 8500) + no_access 30% of 10000 = 3000  →  20000
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(20000);
    expect(await balanceOf('platform_revenue', null)).toBe(3000); // 2 × 1500 commission
    // escrow: 30000 funded − (10000 + 10000 + 3000 released) = 7000 left
    expect(await balanceOf('escrow_holding', null)).toBe(7000);

    const wallet = await http.get('/wallet/me').set(auth(teacherToken)).expect(200);
    expect(wallet.body.balanceMinor).toBe(20000);
  });

  it('pays out to MoMo, and a forced failure lands in the manual fallback queue', async () => {
    const ok = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 5000, momoNumber: '0241112222' })
      .expect(200);
    expect(ok.body.status).toBe('paid');
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(15000);

    // forced failure → retries (max 2) → failed
    const bad = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 1000, momoNumber: 'FAIL' })
      .expect(200);
    expect(bad.body.status).toBe('processing'); // attempt 1 threw — outcome unknown
    // Two sweeps, not one: a thrown transfer is AMBIGUOUS (the gateway may still
    // have created it), so each attempt is confirmed dead by verify before the
    // next is sent. Slower to reach the queue, but it cannot double-send.
    await http.post('/admin/scheduler/auto-payouts').set(auth(adminToken)).expect(200);
    await http.post('/admin/scheduler/auto-payouts').set(auth(adminToken)).expect(200);
    const failedQueue = await http.get('/admin/payouts/failed').set(auth(adminToken)).expect(200);
    expect(failedQueue.body.some((p: { id: string }) => p.id === bad.body.id)).toBe(true);
    // a failed payout moved no money
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(15000);
  });

  it('cannot over-withdraw: in-flight payouts are reserved against the balance', async () => {
    const before = await balanceOf('teacher_wallet', teacherId); // 15000, no debit posted yet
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
    // the pending 2000 is reserved. (The earlier FAILED payout is deliberately not
    // reserved: that transfer never happened, so the money is still the tutor's.)
    // Pre-fix this over-withdrew because it only checked the raw balance.
    await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: before, momoNumber: '0241112222' })
      .expect(400);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before); // nothing moved

    // The wallet the tutor SEES must match the rule the server enforces. Showing
    // the raw balance offers money already on its way to MoMo, so the obvious
    // action is refused with "Insufficient wallet balance" for money on screen.
    const view = await http.get('/wallet/me').set(auth(teacherToken)).expect(200);
    expect(view.body.balanceMinor).toBe(before);
    expect(view.body.pendingPayoutMinor).toBe(2000); // only the in-flight one
    expect(view.body.availableMinor).toBe(before - 2000);
    // The figure on screen is exactly the server's boundary: one pesewa more is
    // refused. (Asserted by rejection rather than by actually withdrawing — a
    // real payout here would move the balance the later tests build on.)
    await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: view.body.availableMinor + 1, momoNumber: '0241112222' })
      .expect(400);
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
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(15000);
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  let poisonSessionId: string;

  // --- Payout safety (roadmap #3) ---

  it('never re-sends a pending transfer, and resolves it by asking the gateway', async () => {
    // The bug: Paystack reports normal Ghana MoMo transfers as `pending`, and the
    // hourly retry job re-issued transfer() for every `processing` payout under a
    // NEW reference (payout:<id>:<attemptCount>). Real cash left the bank once an
    // hour while the ledger — posted once under the stable payout:<id> — showed a
    // single debit and reconciliation stayed green.
    const req = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 1000, momoNumber: 'PENDING' })
      .expect(200);
    expect(req.body.status).toBe('processing');
    expect(payoutProvider.sentFor(req.body.id)).toBe(1);

    // Three retry sweeps must send NOTHING further while it is pending.
    for (let i = 0; i < 3; i++) {
      await http.post('/admin/scheduler/auto-payouts').set(auth(adminToken)).expect(200);
    }
    expect(payoutProvider.sentFor(req.body.id)).toBe(1); // NOT 4

    // The gateway finally reports success → the sweep settles it, once.
    payoutProvider.resolve(payoutProvider.lastRefFor(req.body.id), 'success');
    const walletBefore = await balanceOf('teacher_wallet', teacherId);
    await http.post('/admin/scheduler/auto-payouts').set(auth(adminToken)).expect(200);

    const paid = await ds.getRepository(Payout).findOneByOrFail({ id: req.body.id });
    expect(paid.status).toBe('paid');
    expect(payoutProvider.sentFor(req.body.id)).toBe(1); // still exactly one transfer
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore - 1000);

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('settles a payout from a transfer.success webhook', async () => {
    const req = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 1000, momoNumber: 'PENDING' })
      .expect(200);
    const ref = payoutProvider.lastRefFor(req.body.id);
    const walletBefore = await balanceOf('teacher_wallet', teacherId);

    const body = JSON.stringify({
      event: 'transfer.success',
      data: { reference: ref, transfer_code: `tr_${ref}` },
    });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);

    const paid = await ds.getRepository(Payout).findOneByOrFail({ id: req.body.id });
    expect(paid.status).toBe('paid');
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore - 1000);

    // Replaying the same webhook must not debit twice.
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore - 1000);
  });

  it('returns the money to the teacher when the gateway reverses a paid transfer', async () => {
    const req = await http
      .post('/wallet/me/payouts')
      .set(auth(teacherToken))
      .send({ amountMinor: 1000, momoNumber: '0241112222' })
      .expect(200);
    expect(req.body.status).toBe('paid');
    const ref = payoutProvider.lastRefFor(req.body.id);
    const afterPaid = await balanceOf('teacher_wallet', teacherId);

    const body = JSON.stringify({ event: 'transfer.reversed', data: { reference: ref } });
    await http
      .post('/payments/paystack/webhook')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', signWebhook(body))
      .send(body)
      .expect(200);

    // The teacher never received it, so the debit is undone and it goes to ops.
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(afterPaid + 1000);
    const reversed = await ds.getRepository(Payout).findOneByOrFail({ id: req.body.id });
    expect(reversed.status).toBe('failed');
    expect(reversed.lastError).toMatch(/reversed/i);

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('tells both sides when money moves', async () => {
    // Neither wallet/ nor payments/ imported NotificationsService at all: a family
    // sent GHS 400 by mobile money and Sua said nothing back, and a tutor learned
    // a lesson had been paid only by opening their wallet.
    const parent = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
    const parentNotes = await ds
      .getRepository(Notification)
      .find({ where: { userId: parent.parentId } });
    expect(parentNotes.some((n) => n.template === 'payment_received')).toBe(true);

    const teacherNotes = await ds.getRepository(Notification).find({ where: { userId: teacherId } });
    expect(teacherNotes.some((n) => n.template === 'session_earned')).toBe(true);
    expect(teacherNotes.some((n) => n.template === 'payout_paid')).toBe(true);
    expect(teacherNotes.some((n) => n.template === 'payout_failed')).toBe(true);
  });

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
      // Payable row on the funded contract — 5000 fits the 7000 still held.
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

  it('tells an operator about a quarantined settlement, and says why', async () => {
    // The whole hazard: nothing was POSTED, so reconciliation reads clean while
    // the tutor goes unpaid and the family's escrow stays locked. Without this
    // the only signal is one log line in the hosting provider's stream.
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true); // green, and yet money is stuck

    const before = await countNotifications(adminId, 'ops_settlement_stuck');
    const run = await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
    expect(run.body.quarantinedSettlements).toBe(1);
    expect(await countNotifications(adminId, 'ops_settlement_stuck')).toBe(before + 1);

    const alert = await ds.getRepository(Notification).findOne({
      where: { userId: adminId, template: 'ops_settlement_stuck' },
      order: { createdAt: 'DESC' },
    });
    expect(alert?.payload).toMatchObject({ sessionId: poisonSessionId });
    // The reason is the one thing the count cannot tell an operator.
    expect(String((alert?.payload as { reason?: string })?.reason ?? '')).toContain('escrow');

    // It also shows up on the metrics snapshot an operator actually opens.
    const metrics = await http.get('/admin/metrics').set(auth(adminToken)).expect(200);
    expect(metrics.body.quarantinedSettlements).toBe(1);

    // De-duped: a second sweep the same day must not re-page anyone.
    await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
    expect(await countNotifications(adminId, 'ops_settlement_stuck')).toBe(before + 1);
  });

  async function countNotifications(userId: string, template: string): Promise<number> {
    return ds.getRepository(Notification).count({ where: { userId, template: template as never } });
  }

  /**
   * Payouts are gateway transfers drawn from the gateway's own balance, so that
   * balance is the hard ceiling on every withdrawal — and nothing in the product
   * read it.
   *
   * The old behaviour, measured before the fix: an empty balance burned all four
   * attempts in ~4 hours, sent the tutor `payout_failed` (copy that tells them to
   * check their MoMo number), overwrote the gateway's own reason with "Transfer
   * never reached the gateway", and then — because a `failed` payout no longer
   * reserves the balance — `autoWithdrawDue` minted a fresh one on the next tick.
   * An unbounded loop with a critical SMS per cycle, against the same gateway
   * budget interactive OTP logins share.
   *
   * NOTE these cases could not have been written against the old fake: it records
   * an outcome for EVERY reference it is asked to send, so `verifyTransfer` always
   * found something and the "gateway holds no record" branch — the one an empty
   * balance takes — was unreachable by construction.
   */
  describe('the gateway balance is the ceiling on payouts', () => {
    let brokeTeacher: string;
    let brokeToken: string;

    beforeAll(async () => {
      const u = await ds.getRepository(User).save(
        ds.getRepository(User).create({
          role: 'teacher',
          phoneE164: '+233291000077',
          fullName: 'Broke Tutor',
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );
      brokeTeacher = u.id;
      await ds.getRepository(TeacherProfile).save(
        ds.getRepository(TeacherProfile).create({
          userId: brokeTeacher,
          capability: 'virtual',
          verificationStatus: 'approved',
          ratingAvg: 0,
          completedSessions: 0,
          serviceRadiusKm: 10,
          languages: ['English'],
        }),
      );
      brokeToken = (await app.get(TokenService).issuePair({ id: brokeTeacher, role: 'teacher' }))
        .accessToken;
      await app.get(LedgerService).post(
        `test:fund:broke:${brokeTeacher}`,
        [
          { account: { type: 'escrow_holding' }, amountMinor: -40000 },
          { account: { type: 'teacher_wallet', ownerId: brokeTeacher }, amountMinor: 40000 },
        ],
        { description: 'test', currency: 'GHS' },
      );
    });

    afterAll(() => {
      payoutProvider.balanceMinor = null; // back to "cannot say" for any later suite
      payoutProvider.balanceError = null;
      app.get(TreasuryService).forget();
    });

    it('holds a withdrawal instead of burning it when the gateway is empty', async () => {
      payoutProvider.balanceMinor = 0;
      app.get(TreasuryService).forget();
      const sentBefore = payoutProvider.sent.length;

      const res = await http
        .post('/wallet/me/payouts')
        .set(auth(brokeToken))
        .send({ amountMinor: 30000, momoNumber: '0244000999' })
        .expect(200);

      // Nothing was sent, and no attempt was spent: this is not the payout's fault.
      expect(payoutProvider.sent.length).toBe(sentBefore);
      const row = await ds.getRepository(Payout).findOneByOrFail({ id: res.body.id });
      expect(row.attemptCount).toBe(0);
      expect(row.status).toBe('processing'); // reserved, so no duplicate can be minted
      expect(row.lastError).toMatch(/Waiting for platform funding/);

      // And the tutor is NOT told their withdrawal failed — they did nothing wrong
      // and there is nothing they can do about it.
      const told = await ds
        .getRepository(Notification)
        .count({ where: { userId: brokeTeacher, template: 'payout_failed' } });
      expect(told).toBe(0);
    });

    it('does not burn attempts or mint duplicates however long the balance stays empty', async () => {
      const payouts = app.get(PayoutService);
      for (let i = 0; i < 6; i++) {
        await payouts.autoWithdrawDue();
        await payouts.reconcileInFlight();
      }
      const rows = await ds.getRepository(Payout).find({ where: { teacherId: brokeTeacher } });
      // One row, still unspent. Before the fix this was a fresh payout every ~4
      // hours, each burning 4 attempts and SMS-ing the tutor.
      expect(rows).toHaveLength(1);
      expect(rows[0].attemptCount).toBe(0);
      expect(
        await ds
          .getRepository(Notification)
          .count({ where: { userId: brokeTeacher, template: 'payout_failed' } }),
      ).toBe(0);
    });

    it('tells the operators, since they are the only ones who can fix it', async () => {
      const res = await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
      expect(res.body.treasuryShort).toBe(1);
      const alert = await ds
        .getRepository(Notification)
        .findOne({ where: { userId: adminId, template: 'ops_treasury_short' } });
      expect(alert).toBeTruthy();
      expect(String(alert?.payload?.reason)).toMatch(/held/);
      // Deduped: an unchanged shortfall must not page the on-call every sweep.
      const again = await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
      expect(again.body.treasuryShort).toBe(0);
    });

    it('shows ops the balance, the books and what tutors could withdraw', async () => {
      const res = await http.get('/admin/treasury').set(auth(adminToken)).expect(200);
      expect(res.body.balanceMinor).toBe(0);
      expect(res.body.readError).toBeNull();
      expect(res.body.withdrawableNowMinor).toBeGreaterThan(0);
      // The identity that makes this comparable at all: the books' claim about the
      // gateway is exactly everything Sua is holding.
      expect(res.body.expectedMinor).toBe(
        res.body.escrowHeldMinor +
          res.body.withdrawableNowMinor +
          res.body.refundsOwedMinor +
          res.body.platformRevenueMinor,
      );
      const held = await http.get('/admin/payouts/held').set(auth(adminToken)).expect(200);
      expect(held.body).toHaveLength(1);
    });

    it('resumes on its own once the money arrives', async () => {
      payoutProvider.balanceMinor = 10_000_000;
      app.get(TreasuryService).forget();
      await app.get(PayoutService).reconcileInFlight();
      const row = await ds.getRepository(Payout).findOneByOrFail({ teacherId: brokeTeacher });
      expect(row.attemptCount).toBe(1); // now it really was sent
      expect(row.status).toBe('paid');
    });

    it('FAILS OPEN: a balance it cannot read never stops a withdrawal', async () => {
      // The whole point. One flaky HTTP call must not be the reason every tutor
      // on the platform goes unpaid — so an unreadable balance sends anyway.
      payoutProvider.balanceError = 'paystack unreachable';
      app.get(TreasuryService).forget();
      const sentBefore = payoutProvider.sent.length;
      const res = await http
        .post('/wallet/me/payouts')
        .set(auth(brokeToken))
        .send({ amountMinor: 5000, momoNumber: '0244000998' })
        .expect(200);
      expect(payoutProvider.sent.length).toBe(sentBefore + 1); // sent regardless
      const row = await ds.getRepository(Payout).findOneByOrFail({ id: res.body.id });
      expect(row.attemptCount).toBe(1);

      // And ops is told WHY the figure is missing, rather than being shown zero.
      const view = await http.get('/admin/treasury').set(auth(adminToken)).expect(200);
      expect(view.body.balanceMinor).toBeNull();
      expect(view.body.readError).toBe('paystack unreachable');
      expect(view.body.driftMinor).toBeNull();
    });
  });

});
