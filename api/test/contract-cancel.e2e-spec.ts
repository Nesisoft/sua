import { INestApplication } from '@nestjs/common';
import { createHmac } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  LedgerAccount,
  Notification,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { EscrowService } from '../src/wallet/escrow.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { SettlementService } from '../src/wallet/settlement.service';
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

  /**
   * A contract with PERIOD-SCOPED holds and dated sessions.
   *
   * The other fixtures here fund through the real endpoint, and the ones in
   * trust.e2e seed `periodStart: null` — which `holdCovers` treats as covering
   * every day. Neither can express a hold that covers one month and not the
   * next, so neither can see a reserve taken against the wrong hold. That is
   * exactly the shape of the two defects below.
   */
  async function seedPeriodContract(
    holdSpecs: { periodStart: string; periodEnd: string; amountMinor: number; releasedMinor: number }[],
    sessionSpecs: { startDay: string; status: 'logged' | 'scheduled' | 'verified' | 'closed'; amountMinor: number }[],
  ) {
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
        startDate: day(-40),
        trialEndsOn: day(-30),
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

    const holds = [];
    let funded = 0;
    for (const h of holdSpecs) {
      holds.push(
        await ds.getRepository(EscrowHold).save(
          ds.getRepository(EscrowHold).create({
            contractId: contract.id,
            amountMinor: h.amountMinor,
            releasedMinor: h.releasedMinor,
            currency: 'GHS',
            periodStart: h.periodStart,
            periodEnd: h.periodEnd,
          }),
        ),
      );
      funded += h.amountMinor - h.releasedMinor;
    }
    // Put the unreleased portion in escrow_holding so the books balance.
    await app.get(LedgerService).post(
      `test:period:fund:${contract.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -funded },
        { account: { type: 'escrow_holding' }, amountMinor: funded },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );

    const sessions = [];
    for (const spec of sessionSpecs) {
      sessions.push(
        await ds.getRepository(Session).save(
          ds.getRepository(Session).create({
            contractId: contract.id,
            contractSubjectId: cs.id,
            teacherId,
            wardId,
            mode: 'in_person',
            status: spec.status,
            scheduledStart: new Date(`${spec.startDay}T10:00:00.000Z`),
            scheduledEnd: new Date(`${spec.startDay}T11:00:00.000Z`),
            amountMinor: spec.amountMinor,
            currency: 'GHS',
          }),
        ),
      );
    }
    return { contractId: contract.id, holds, sessions };
  }

  it('refunds surplus too small to pay the lesson it would be held for', async () => {
    // A delivered lesson in an UNFUNDED month is a state the product designs for
    // — the escrow exposure cap permits up to a week of them. Surplus from a
    // finished period is now carried forward onto such a lesson (see the test
    // below), but only when it covers the lesson IN FULL: `allocateForSession`
    // refuses to pay a session out of escrow that is short of its value, so a
    // partial reserve would settle nobody — the tutor still could not draw it
    // and the family would no longer get it back. Here GH₵20 of surplus faces a
    // GH₵100 lesson, so it goes back to the family.
    const { contractId, holds } = await seedPeriodContract(
      [{ periodStart: day(-40), periodEnd: day(-10), amountMinor: 20000, releasedMinor: 18000 }],
      [{ startDay: day(-5), status: 'logged', amountMinor: 10000 }], // outside every hold's period
    );
    const before = await balanceOf('refund_clearing', null);

    await http
      .post(`/admin/contracts/${contractId}/cancel`)
      .set(auth(adminToken))
      .send({ initiatedBy: 'teacher', reason: 'period test' })
      .expect(200);

    // The GH₵20 surplus belongs to the family — it is not backing anything payable.
    expect(await balanceOf('refund_clearing', null)).toBe(before + 2000);
    const hold = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    expect(hold.refundedMinor).toBe(2000);
    expect(await reconciles()).toBe(true);
  });

  it('carries surplus forward onto delivered work the family never funded, and the tutor is paid', async () => {
    // The case decision 2026-09 settles. A lesson was DELIVERED in a month the
    // family never funded, and there is surplus sitting in an earlier month
    // (lessons that were cancelled, say). That surplus used to be refunded in
    // full while the tutor went unpaid for a lesson they had actually taught —
    // the one outcome neither side would call fair.
    //
    // Note the two halves: reserving the money only stops it being refunded.
    // `allocateForSession` pays out of a hold whose PERIOD covers the lesson's
    // day, so the period has to be moved as well or the money is stranded — paid
    // to nobody. The decisive assertion is therefore not the refund figure but
    // that the session afterwards SETTLES.
    const { contractId, holds, sessions } = await seedPeriodContract(
      // GH₵300 left over from a finished month.
      [{ periodStart: day(-40), periodEnd: day(-10), amountMinor: 30000, releasedMinor: 0 }],
      // A GH₵200 lesson delivered five days ago — outside every hold's period.
      [{ startDay: day(-5), status: 'verified', amountMinor: 20000 }],
    );
    const refundBefore = await balanceOf('refund_clearing', null);
    const walletBefore = await balanceOf('teacher_wallet', teacherId);

    await http
      .post(`/admin/contracts/${contractId}/cancel`)
      .set(auth(adminToken))
      .send({ initiatedBy: 'teacher', reason: 'period test' })
      .expect(200);

    // Only the TRUE remainder goes back: GH₵300 held − GH₵200 owed = GH₵100.
    // Before this change the family was refunded the whole GH₵300.
    expect(await balanceOf('refund_clearing', null)).toBe(refundBefore + 10000);
    const hold = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    expect(hold.refundedMinor).toBe(10000);
    // The period was stretched over the delivered lesson, or nothing can reach it.
    expect(hold.periodEnd! > day(-5)).toBe(true);

    // The proof: the lesson now settles, out of exactly that carried-forward money.
    const session = await ds.getRepository(Session).findOneByOrFail({ id: sessions[0].id });
    await app.get(SettlementService).settleSession(session);

    const settled = await ds.getRepository(Session).findOneByOrFail({ id: sessions[0].id });
    expect(settled.status).toBe('settled');
    // GH₵200 less 15% commission.
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore + 17000);
    const drained = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    expect(drained.releasedMinor).toBe(20000);
    expect(drained.releasedMinor + drained.refundedMinor).toBe(drained.amountMinor);
    expect(await reconciles()).toBe(true);
  });

  it('keeps back the parent-facing credit for a lesson taught in a month never funded', async () => {
    // The sibling path: "Refund my credit instead" is parent-facing and
    // self-serve, so the same rule has to hold there or the family can take the
    // money out before the contract ever ends. A fresh contract, because this
    // has to be read off exact figures.
    const { contractId, holds, sessions } = await seedPeriodContract(
      [{ periodStart: day(-40), periodEnd: day(-10), amountMinor: 30000, releasedMinor: 0 }],
      [{ startDay: day(-5), status: 'logged', amountMinor: 20000 }], // delivered, unfunded month
    );

    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.creditMinor).toBe(10000); // GH₵300 held − GH₵200 owed, NOT GH₵300

    const refunded = await http
      .post(`/contracts/${contractId}/escrow/refund-credit`)
      .set(auth(parentToken))
      .expect(200);
    expect(refunded.body.refundedMinor).toBe(10000);

    // The tutor's GH₵200 is still there — and, the part that makes holding it
    // worthwhile, the next month's funding moves the period onto the lesson so
    // settlement can reach it. Protected but unreachable would be worth no more
    // to the tutor than refunded away.
    const kept = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    expect(kept.amountMinor - kept.releasedMinor - kept.refundedMinor).toBe(20000);

    await app.get(EscrowService).carryForward(contractId, day(30));
    await ds
      .getRepository(Session)
      .update({ id: sessions[0].id }, { status: 'verified', verifiedAt: new Date() });
    await app
      .get(SettlementService)
      .settleSession(await ds.getRepository(Session).findOneByOrFail({ id: sessions[0].id }));
    expect((await ds.getRepository(Session).findOneByOrFail({ id: sessions[0].id })).status).toBe(
      'settled',
    );
    expect(await reconciles()).toBe(true);
  });

  it('never refunds out of the hold that still backs a delivered lesson', async () => {
    // The reserve used to be one contract-wide number while holds are
    // period-scoped, so the greedy allocation could satisfy the refund out of
    // exactly the hold a delivered session still needed. That session then has
    // no covering hold, settlement throws, and the tutor is never paid for work
    // they did.
    const { contractId, holds, sessions } = await seedPeriodContract(
      [
        // OLD: only GH₵10 left, and it is the only thing that can pay the delivered lesson.
        { periodStart: day(-40), periodEnd: day(-10), amountMinor: 20000, releasedMinor: 19000 },
        // NEW: fully funded, backs only sessions the cancellation will cancel.
        { periodStart: day(-9), periodEnd: day(20), amountMinor: 8000, releasedMinor: 0 },
      ],
      [
        { startDay: day(-20), status: 'logged', amountMinor: 1000 }, // delivered, inside OLD
        { startDay: day(2), status: 'scheduled', amountMinor: 8000 }, // future, inside NEW
      ],
    );
    const before = await balanceOf('refund_clearing', null);

    await http
      .post(`/admin/contracts/${contractId}/cancel`)
      .set(auth(adminToken))
      .send({ initiatedBy: 'teacher', reason: 'period test' })
      .expect(200);

    // Only NEW's money is the family's; OLD's GH₵10 stays put for the tutor.
    expect(await balanceOf('refund_clearing', null)).toBe(before + 8000);

    const oldHold = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    expect(oldHold.refundedMinor).toBe(0);
    // The decisive assertion: OLD must still COVER the delivered lesson, i.e. it
    // is not exhausted. Otherwise that lesson can never settle.
    expect(oldHold.releasedMinor + oldHold.refundedMinor).toBeLessThan(oldHold.amountMinor);

    const delivered = await ds.getRepository(Session).findOneByOrFail({ id: sessions[0].id });
    expect(delivered.status).toBe('logged'); // untouched by the cancellation
    expect(await reconciles()).toBe(true);
  });

  it('reserves across every hold a lesson can spill into, not just the first', async () => {
    // Carrying credit forward EXTENDS an old hold's period over the new month,
    // so two holds cover the same days. `pickCoveringHold` takes the first with
    // any balance left, and settlement over-draws it and spills the next lesson
    // into the hold behind it — so a reserve that attributes every covered
    // session to that first hold and drops the overflow leaves the holds behind
    // it looking fully refundable, when they are what actually pays.
    const { contractId, holds, sessions } = await seedPeriodContract(
      [
        // OLD: GH₵20 of carried-forward credit, period extended over the new month.
        { periodStart: day(-40), periodEnd: day(20), amountMinor: 2000, releasedMinor: 0 },
        // NEW: this month, funded for all three lessons below.
        { periodStart: day(-9), periodEnd: day(20), amountMinor: 60000, releasedMinor: 0 },
      ],
      [
        { startDay: day(-5), status: 'logged', amountMinor: 20000 },
        { startDay: day(-4), status: 'logged', amountMinor: 20000 },
        { startDay: day(-3), status: 'logged', amountMinor: 20000 },
      ],
    );
    const before = {
      refund: await balanceOf('refund_clearing', null),
      wallet: await balanceOf('teacher_wallet', teacherId),
      revenue: await balanceOf('platform_revenue', null),
      escrow: await balanceOf('escrow_holding', null),
    };

    await http
      .post(`/admin/contracts/${contractId}/cancel`)
      .set(auth(adminToken))
      .send({ initiatedBy: 'teacher', reason: 'overlapping holds' })
      .expect(200);

    // GH₵620 funded against GH₵600 of delivered lessons: only GH₵20 is spare.
    expect(await balanceOf('refund_clearing', null)).toBe(before.refund + 2000);

    // The decisive assertion: every delivered lesson must still settle. The
    // tutor taught all three; a reserve that protected only the first hold
    // refunds the second out from under two of them, and they throw forever.
    const settlement = app.get(SettlementService);
    for (const seeded of sessions) {
      await ds
        .getRepository(Session)
        .update({ id: seeded.id }, { status: 'verified', verifiedAt: new Date() });
      const row = await ds.getRepository(Session).findOneByOrFail({ id: seeded.id });
      await settlement.settleSession(row);
    }
    for (const seeded of sessions) {
      const row = await ds.getRepository(Session).findOneByOrFail({ id: seeded.id });
      expect(row.status).toBe('settled');
    }

    const gross = 60000;
    const commission = Math.round((gross * 1500) / 10000);
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before.wallet + (gross - commission));
    expect(await balanceOf('platform_revenue', null)).toBe(before.revenue + commission);
    // GH₵620 in, GH₵20 refunded, GH₵600 settled — this contract's escrow is empty.
    expect(await balanceOf('escrow_holding', null)).toBe(before.escrow - 62000);
    expect(await reconciles()).toBe(true);

    // Both holds ordered: OLD's credit went first, NEW covered the rest.
    const oldHold = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[0].id });
    const newHold = await ds.getRepository(EscrowHold).findOneByOrFail({ id: holds[1].id });
    expect(oldHold.refundedMinor).toBe(0);
    expect(newHold.refundedMinor).toBe(2000);
  });

  async function reconciles(): Promise<boolean> {
    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    return rec.body.ok === true && rec.body.accounts.every((a: { driftMinor: number }) => a.driftMinor === 0);
  }

  // No penalty for ending since arrangements roll month to month (decision
  // 2026-11): the one-lesson fee a family used to pay for ending after the trial
  // went with the trial.
  it('parent cancels a contract confirmed under the old trial → no penalty, every untaught lesson refunded; delivered stay settled', async () => {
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

    // futureGross 20000, all refunded: the tutor and Sua take nothing for an
    // ending. (It was 10000 to the family, 8500 to the tutor, 1500 to Sua.)
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(before.wallet);
    expect(await balanceOf('platform_revenue', null)).toBe(before.revenue);
    expect(await balanceOf('escrow_holding', null)).toBe(before.escrow - 20000);
    expect(await balanceOf('refund_clearing', null)).toBe(before.refund + 20000);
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

  it('lists a month that was funded SHORT, which the pause rule calls funded', async () => {
    // The invisible case, and the fixture has to be exact to prove it: THIS
    // month is fully paid, so the old queue condition (`dueMinor > 0 && !funded`)
    // excludes the contract outright. What is wrong is an EARLIER month funded
    // short of the lesson delivered in it.
    //
    // `unfundedDelivered` asks whether a hold covers the lesson's day AT ALL, so
    // a hold holding GH₵50 against a GH₵200 lesson reads as funded: it never
    // counts toward the exposure cap, the family is never chased, and nothing
    // surfaces it until `allocateForSession` refuses it ("short of its value")
    // and the row quarantines.
    const now = new Date();
    const ymd = (y: number, m: number, d: number) =>
      new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
    const [y, m] = [now.getUTCFullYear(), now.getUTCMonth()];

    const { contractId } = await seedPeriodContract(
      [
        // This month: funded in full.
        { periodStart: ymd(y, m, 1), periodEnd: ymd(y, m + 1, 1), amountMinor: 10000, releasedMinor: 0 },
        // Last month: GH₵50 behind a GH₵200 lesson that was delivered in it.
        { periodStart: ymd(y, m - 1, 1), periodEnd: ymd(y, m, 1), amountMinor: 5000, releasedMinor: 0 },
      ],
      [
        { startDay: ymd(y, m, 15), status: 'scheduled', amountMinor: 10000 },
        { startDay: ymd(y, m - 1, 15), status: 'logged', amountMinor: 20000 },
      ],
    );
    // The chase list scans live contracts; the seeder leaves them `pending`.
    await ds.getRepository(Contract).update({ id: contractId }, { status: 'active' });

    const queue = await http.get('/admin/escrow/unfunded').set(auth(adminToken)).expect(200);
    const row = queue.body.find((r: { contractId: string }) => r.contractId === contractId);
    // Listed ONLY because of the shortfall — this month owes nothing.
    expect(row).toBeTruthy();
    // This month owes nothing — due and funded match — so the only reason this
    // row is here at all is the shortfall.
    expect(row.dueMinor).toBe(10000);
    expect(row.fundedMinor).toBe(10000);
    expect(row.shortfallMinor).toBe(15000); // GH₵200 owed − GH₵50 held

    // And the pause rule is deliberately UNCHANGED: a part-funded month does not
    // stop a family's lessons, which is the whole point of listing it instead.
    expect(row.paused).toBe(false);
    expect(row.unfundedSessions).toBe(0);
  });

  it('gives a lesson delivered but never written up a way out, both ways', async () => {
    // A `closed` session has exactly ONE exit in the state machine and only the
    // tutor can take it: submitting the log. A removed tutor therefore leaves it
    // frozen with no transition available at all — escrow reserved against it,
    // the tutor never paid, the family never refunded. Note the first assertion:
    // before this, `cancel` was rejected too, so there was genuinely no route.
    const { contractId, holds, sessions } = await seedPeriodContract(
      [{ periodStart: day(-40), periodEnd: day(20), amountMinor: 20000, releasedMinor: 0 }],
      [
        { startDay: day(-6), status: 'closed', amountMinor: 10000 },
        { startDay: day(-5), status: 'closed', amountMinor: 10000 },
      ],
    );
    const [toSettle, toRefund] = sessions;

    // The pre-existing exits do not apply to it.
    await http.post(`/admin/sessions/${toSettle.id}/cancel`).set(auth(adminToken)).send({}).expect(400);

    // The note is not a formality — this moves a family's money.
    await http
      .post(`/admin/sessions/${toSettle.id}/resolve`)
      .set(auth(adminToken))
      .send({ outcome: 'settle', note: 'short' })
      .expect(400);
    await http
      .post(`/admin/sessions/${toSettle.id}/resolve`)
      .set(auth(adminToken))
      .send({ note: 'Tutor removed; both parties scanned out, parent confirmed by phone.' })
      .expect(400); // no outcome

    // settle → supplies the missing write-up only. It lands on `verified`, NOT
    // `settled`: the ordinary sweep pays it after the contract's auto-release
    // window, which is what leaves the family the window to dispute it.
    const settled = await http
      .post(`/admin/sessions/${toSettle.id}/resolve`)
      .set(auth(adminToken))
      .send({ outcome: 'settle', note: 'Tutor removed; both parties scanned out, parent confirmed by phone.' })
      .expect(200);
    expect(settled.body.status).toBe('verified');
    const verified = await ds.getRepository(Session).findOneByOrFail({ id: toSettle.id });
    expect(verified.verifiedAt).toBeTruthy();

    // Both parties are told, because the window to contest it is finite.
    const told = await ds.getRepository(Notification).find({
      where: { template: 'session_resolved_no_log' },
    });
    expect(told.map((n) => n.userId).sort()).toEqual([parentId, teacherId].sort());

    // refund → cancels the lesson, freeing the escrow reserved against it. No
    // ledger movement here: the money becomes surplus and goes back through the
    // paths that already exist.
    const refunded = await http
      .post(`/admin/sessions/${toRefund.id}/resolve`)
      .set(auth(adminToken))
      .send({ outcome: 'refund', note: 'Parent says this lesson never went ahead; tutor unreachable.' })
      .expect(200);
    expect(refunded.body.status).toBe('cancelled');

    // The decision is recoverable afterwards, with its reasoning.
    const audited = await ds
      .getRepository(AuditLog)
      .find({ where: { action: 'session.resolved_stuck' } });
    expect(audited).toHaveLength(2);
    expect(JSON.stringify(audited[0].changes)).toContain('note');

    // A lesson that is not stuck is refused, and a parent cannot do any of this.
    const future = await seedPeriodContract(
      [{ periodStart: day(-40), periodEnd: day(20), amountMinor: 10000, releasedMinor: 0 }],
      [{ startDay: day(3), status: 'scheduled', amountMinor: 10000 }],
    );
    await http
      .post(`/admin/sessions/${future.sessions[0].id}/resolve`)
      .set(auth(adminToken))
      .send({ outcome: 'settle', note: 'This lesson has not happened yet.' })
      .expect(400);
    await http
      .post(`/admin/sessions/${toRefund.id}/resolve`)
      .set(auth(parentToken))
      .send({ outcome: 'refund', note: 'Let me have my money back please.' })
      .expect(403);

    expect(holds).toHaveLength(1);
    expect(await reconciles()).toBe(true);
    expect(contractId).toBeTruthy();
  });
});
