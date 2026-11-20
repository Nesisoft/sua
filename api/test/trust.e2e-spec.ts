import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  LedgerAccount,
  Notification,
  SafeguardingCase,
  Session,
  SessionEvent,
  Subject,
  TeacherAvailability,
  TeacherProfile,
  User,
  Ward,
  WelfareReport,
} from '../src/database/entities';
import { MonitoringService } from '../src/observability/monitoring.service';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import {
  PAYOUT_PROVIDER,
  type GatewayBalance,
  type PayoutProvider,
  type TransferParams,
} from '../src/wallet/payout-provider';
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

class FakePaystack {
  readonly name = 'paystack';
  async initialize(p: InitializeParams) {
    return { reference: p.reference, authorizationUrl: `https://paystack.test/${p.reference}` };
  }
  async verify(reference: string) {
    return { status: 'success', amountMinor: 0, channel: 'card', raw: { reference } };
  }
}

class FakePayout implements PayoutProvider {
  readonly name = 'paystack';
  async balance(currency: string): Promise<GatewayBalance | null> {
    return { currency, amountMinor: 100_000_000 }; // plenty — this suite is not about treasury
  }
  async transfer(p: TransferParams) {
    return { status: 'success' as const, providerRef: `tr_${p.reference}`, raw: {} };
  }
  async verifyTransfer() {
    return null;
  }
}

describe('trust & operations (Phase 5)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let parentToken: string;
  let parent2Token: string;
  let teacherAToken: string;
  let adminToken: string;

  let parentId: string;
  let teacherAId: string;
  let teacherBId: string;
  let teacherCId: string;
  let teacherCToken: string;
  let subjectId: string;
  let wardId: string;

  let contractAId: string;
  let contractBId: string; // no verified session (review-eligibility 400)
  let sFull: string;
  let sPartial: string;
  let sFavour: string;
  let sWithdraw: string;
  let contractCId: string;
  let contractC2Id: string; // same tutor, frozen by the same case — the family ends this one themselves
  let sessionCId: string; // teacher C, scheduled — for welfare check-in block

  const balanceOf = async (type: string, ownerId: string | null): Promise<number> => {
    const acct = await ds
      .getRepository(LedgerAccount)
      .createQueryBuilder('a')
      .where('a.account_type = :type', { type })
      .andWhere(ownerId ? 'a.owner_id = :ownerId' : 'a.owner_id IS NULL', { ownerId })
      .getOne();
    return acct?.balanceMinor ?? 0;
  };

  const balances = async () => ({
    escrow: await balanceOf('escrow_holding', null),
    refund: await balanceOf('refund_clearing', null),
    wallet: await balanceOf('teacher_wallet', teacherAId),
    platform: await balanceOf('platform_revenue', null),
  });

  const makeUser = async (
    role: 'teacher' | 'parent',
    phone: string,
    name: string,
  ): Promise<string> => {
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role,
        phoneE164: phone,
        fullName: name,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    return u.id;
  };

  const approveTeacher = async (userId: string) => {
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId,
        capability: 'in_person',
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
        serviceRadiusKm: 10,
        languages: ['English'],
      }),
    );
    // Availability so the approved teacher is discoverable (bookability gate).
    await ds.getRepository(TeacherAvailability).save(
      [1, 3].map((weekday) =>
        ds.getRepository(TeacherAvailability).create({ teacherId: userId, weekday, startTime: '08:00', endTime: '20:00' }),
      ),
    );
    // Per-session model: a priced level is required to be discoverable + bookable.
    await seedTeacherLevel(ds, userId, 3, 10000);
  };

  const makeContract = async (
    teacherId: string,
    status: 'active' | 'pending',
  ): Promise<{ contractId: string; csId: string }> => {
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
        status,
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: null,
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
    return { contractId: contract.id, csId: cs.id };
  };

  const makeSession = async (
    contractId: string,
    csId: string,
    teacherId: string,
    status: string,
    extra: Partial<Session> = {},
  ): Promise<string> => {
    const s = await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId: csId,
        teacherId,
        wardId,
        mode: 'in_person',
        status: status as Session['status'],
        scheduledStart: new Date(),
        scheduledEnd: new Date(Date.now() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
        ...extra,
      }),
    );
    return s.id;
  };

  const openDispute = async (token: string, sessionId: string, reason = 'Concern') => {
    const res = await http
      .post(`/sessions/${sessionId}/dispute`)
      .set(auth(token))
      .send({ reason })
      .expect(201);
    return res.body;
  };

  const statusOf = async (sessionId: string): Promise<string> =>
    (await ds.getRepository(Session).findOneByOrFail({ id: sessionId })).status;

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
    const ledger = app.get(LedgerService);

    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;

    teacherAId = await makeUser('teacher', '+233280000001', 'Tutor A');
    teacherBId = await makeUser('teacher', '+233280000002', 'Tutor B');
    teacherCId = await makeUser('teacher', '+233280000003', 'Tutor C');
    await Promise.all([approveTeacher(teacherAId), approveTeacher(teacherBId), approveTeacher(teacherCId)]);

    parentId = await makeUser('parent', '+233280000010', 'Parent');
    const parent2Id = await makeUser('parent', '+233280000011', 'Parent Two');
    wardId = (
      await ds.getRepository(Ward).save(
        ds.getRepository(Ward).create({ parentId, fullName: 'Ward', levelId: 3 }),
      )
    ).id;
    const admin = await app.get(UsersService).provisionStaff('+233280000099', 'admin', 'Admin');

    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    parent2Token = (await tokens.issuePair({ id: parent2Id, role: 'parent' })).accessToken;
    teacherAToken = (await tokens.issuePair({ id: teacherAId, role: 'teacher' })).accessToken;
    teacherCToken = (await tokens.issuePair({ id: teacherCId, role: 'teacher' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;

    // Contract A: 4 logged dispute sessions + 1 already-verified session (review-eligible).
    const a = await makeContract(teacherAId, 'active');
    contractAId = a.contractId;
    sFull = await makeSession(contractAId, a.csId, teacherAId, 'logged');
    sPartial = await makeSession(contractAId, a.csId, teacherAId, 'logged');
    sFavour = await makeSession(contractAId, a.csId, teacherAId, 'logged');
    sWithdraw = await makeSession(contractAId, a.csId, teacherAId, 'logged');
    await makeSession(contractAId, a.csId, teacherAId, 'logged', { verifiedAt: new Date() });

    // Fund escrow for Contract A (balanced ledger posting keeps reconciliation at zero).
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId: contractAId,
        amountMinor: 50000,
        currency: 'GHS',
        periodStart: null,
        periodEnd: null,
      }),
    );
    await ledger.post(
      'test:escrow:fund:A',
      [
        { account: { type: 'momo_clearing' }, amountMinor: -50000 },
        { account: { type: 'escrow_holding' }, amountMinor: 50000 },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );

    // Contract B: no verified session (used for the review-eligibility rejection).
    const b = await makeContract(teacherAId, 'active');
    contractBId = b.contractId;
    await makeSession(contractBId, b.csId, teacherAId, 'logged');

    // Contract C: teacher C, one scheduled session (welfare check-in block), with
    // the month PREPAID. The family's money is the whole point of the removal
    // path, and without a hold here that path asserts nothing.
    const c = await makeContract(teacherCId, 'active');
    contractCId = c.contractId;
    sessionCId = await makeSession(c.contractId, c.csId, teacherCId, 'scheduled');
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId: contractCId,
        amountMinor: 10000,
        currency: 'GHS',
        periodStart: null,
        periodEnd: null,
      }),
    );
    await ledger.post(
      'test:escrow:fund:C',
      [
        { account: { type: 'momo_clearing' }, amountMinor: -10000 },
        { account: { type: 'escrow_holding' }, amountMinor: 10000 },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );

    // Contract C2: the same tutor and the same family, also prepaid. The freeze
    // catches both; this is the one the family ends themselves rather than
    // waiting for the case to conclude.
    const c2 = await makeContract(teacherCId, 'active');
    contractC2Id = c2.contractId;
    await makeSession(c2.contractId, c2.csId, teacherCId, 'scheduled');
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId: contractC2Id,
        amountMinor: 20000,
        currency: 'GHS',
        periodStart: null,
        periodEnd: null,
      }),
    );
    await ledger.post(
      'test:escrow:fund:C2',
      [
        { account: { type: 'momo_clearing' }, amountMinor: -20000 },
        { account: { type: 'escrow_holding' }, amountMinor: 20000 },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  // --- reviews --------------------------------------------------------------

  describe('reviews', () => {
    it('tells the app whether this parent has already reviewed, in a body it can parse', async () => {
      // A review is one per CONTRACT but the parent's session screen is per
      // SESSION, so it offered "Leave a review" on every verified one — on a
      // term contract that is well over a hundred, each dead-ending in a 400
      // after the parent had picked stars and typed. The screen now asks first,
      // which makes this endpoint load-bearing; it had no coverage at all.
      const before = await http
        .get(`/contracts/${contractBId}/review`)
        .set(auth(parentToken))
        .expect(200);
      // The body must be PARSEABLE, not merely absent: the mobile client runs
      // `res.json()` on every non-204, so an empty 200 would throw for exactly
      // the common case — a parent who has not reviewed yet.
      expect(before.text.trim()).not.toBe('');
      expect(before.body).toEqual({ review: null });
    });

    it('lets a parent review a contract with a verified session, updating rating_avg', async () => {
      const res = await http
        .post(`/contracts/${contractAId}/review`)
        .set(auth(parentToken))
        .send({ rating: 5, comment: 'Excellent tutor' })
        .expect(201);
      expect(res.body.rating).toBe(5);
      expect(res.body.teacherId).toBe(teacherAId);

      const list = await http.get(`/teachers/${teacherAId}/reviews`).expect(200);
      expect(list.body.count).toBe(1);
      expect(list.body.ratingAvg).toBe(5);
      expect(list.body.reviews[0].comment).toBe('Excellent tutor');
    });

    it('returns the review once left, so the button stops being offered', async () => {
      const res = await http
        .get(`/contracts/${contractAId}/review`)
        .set(auth(parentToken))
        .expect(200);
      expect(res.body.review.rating).toBe(5);
      expect(res.body.review.comment).toBe('Excellent tutor');

      // Not the tutor's to read on the parent's behalf.
      await http.get(`/contracts/${contractAId}/review`).set(auth(teacherAToken)).expect(403);
    });

    it('rejects a second review for the same contract', async () => {
      await http
        .post(`/contracts/${contractAId}/review`)
        .set(auth(parentToken))
        .send({ rating: 3 })
        .expect(400);
    });

    it('rejects a review before any session is verified', async () => {
      await http
        .post(`/contracts/${contractBId}/review`)
        .set(auth(parentToken))
        .send({ rating: 4 })
        .expect(400);
    });

    it('forbids a non-parent from reviewing', async () => {
      await http
        .post(`/contracts/${contractAId}/review`)
        .set(auth(teacherAToken))
        .send({ rating: 1 })
        .expect(403);
    });
  });

  // --- disputes -------------------------------------------------------------

  describe('disputes', () => {
    it('opens a dispute: snapshots evidence, freezes the session, skips auto-settle', async () => {
      const dispute = await openDispute(parentToken, sFull, 'Session never happened');
      expect(dispute.status).toBe('open');
      expect(dispute.sessionId).toBe(sFull);
      expect(dispute.evidence.length).toBeGreaterThan(0);
      expect(await statusOf(sFull)).toBe('disputed');

      // The settlement sweep must not touch a disputed session.
      await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
      expect(await statusOf(sFull)).toBe('disputed');
    });

    it('forbids a non-party from opening a dispute', async () => {
      await http
        .post(`/sessions/${sPartial}/dispute`)
        .set(auth(parent2Token))
        .send({ reason: 'not my contract' })
        .expect(403);
    });

    it('resolves a full refund: escrow → refund_clearing, session cancelled', async () => {
      const before = await balances();
      // sFull already has an open dispute (from the earlier test); fetch it.
      const list = await http
        .get('/admin/disputes')
        .query({ status: 'open' })
        .set(auth(adminToken))
        .expect(200);
      const open = list.body.find((d: { sessionId: string }) => d.sessionId === sFull);
      expect(open).toBeDefined();
      const res = await http
        .post(`/admin/disputes/${open.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'full_refund', rulingNote: 'Parent refunded in full' })
        .expect(200);
      expect(res.body.status).toBe('resolved');
      expect(res.body.refundMinor).toBe(10000);
      expect(await statusOf(sFull)).toBe('cancelled');

      const after = await balances();
      expect(after.escrow - before.escrow).toBe(-10000);
      expect(after.refund - before.refund).toBe(10000);
      expect(after.wallet - before.wallet).toBe(0);
    });

    it('resolves a partial refund: split refund / teacher net / commission', async () => {
      const dispute = await openDispute(parentToken, sPartial);
      const before = await balances();
      const res = await http
        .post(`/admin/disputes/${dispute.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'partial_refund', refundMinor: 4000 })
        .expect(200);
      expect(res.body.status).toBe('resolved');
      expect(await statusOf(sPartial)).toBe('settled');

      const after = await balances();
      expect(after.escrow - before.escrow).toBe(-10000);
      expect(after.refund - before.refund).toBe(4000);
      expect(after.wallet - before.wallet).toBe(5100); // net of 6000 remainder @ 15%
      expect(after.platform - before.platform).toBe(900);
    });

    it('rejects a partial refund with no amount', async () => {
      const dispute = await openDispute(parentToken, sFavour);
      await http
        .post(`/admin/disputes/${dispute.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'partial_refund' })
        .expect(400);
      // resolve it properly in teacher's favour so the session settles fully
      const before = await balances();
      await http
        .post(`/admin/disputes/${dispute.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'teacher_favour' })
        .expect(200);
      expect(await statusOf(sFavour)).toBe('settled');
      const after = await balances();
      expect(after.wallet - before.wallet).toBe(8500);
      expect(after.platform - before.platform).toBe(1500);
      expect(after.escrow - before.escrow).toBe(-10000);
    });

    it('lets the raiser withdraw, returning the session to verified', async () => {
      const dispute = await openDispute(parentToken, sWithdraw);
      expect(await statusOf(sWithdraw)).toBe('disputed');
      const res = await http
        .post(`/disputes/${dispute.id}/withdraw`)
        .set(auth(parentToken))
        .expect(200);
      expect(res.body.status).toBe('withdrawn');
      expect(await statusOf(sWithdraw)).toBe('verified');
    });

    it('forbids a non-admin from resolving', async () => {
      const list = await http.get('/disputes/mine').set(auth(parentToken)).expect(200);
      const anyDispute = list.body[0];
      await http
        .post(`/admin/disputes/${anyDispute.id}/resolve`)
        .set(auth(parentToken))
        .send({ resolution: 'teacher_favour' })
        .expect(403);
    });
  });

  // --- contested no-access --------------------------------------------------

  // "Nobody was home" is the only money outcome on the platform decided entirely
  // by one party's word: the tutor taps it, a share of the lesson fee is released
  // to them automatically, and until now neither the family nor Sua could
  // question it. These pin the three ways that argument can end, and the one
  // thing that must never happen — contesting it paying the tutor MORE than not
  // contesting it.
  describe('contested no-access', () => {
    const NO_ACCESS_SHARE = 3000; // 30% of 10000 (fee_rules.no_access_fee_bps)
    const FULL_NET = 8500; // what a DELIVERED lesson pays: 10000 less 15% commission

    let contractDId: string;
    let sClaimUpheld: string; // tutor wins → must pay the share, not the lesson
    let sClaimRejected: string; // family wins → full refund
    let sWithdrawn: string; // family backs down → back to no_access, not verified
    let sAlreadySettled: string; // window closed → cannot be contested
    let sSplit: string; // ruled part-way → the split must come out of the SHARE
    let sOverRefund: string; // an amount aimed at the whole lesson must be refused
    let withdrawnArrivalId: string; // the immutable anchor the sweep must use

    /** The event a real no-access session always carries: the tutor's arrival. */
    const recordArrival = async (sessionId: string): Promise<string> =>
      (
        await ds.getRepository(SessionEvent).save(
          ds.getRepository(SessionEvent).create({
            sessionId,
            eventType: 'parent_not_available',
            actorId: teacherAId,
            payload: {},
          }),
        )
      ).id;

    beforeAll(async () => {
      const ledger = app.get(LedgerService);
      const d = await makeContract(teacherAId, 'active');
      contractDId = d.contractId;
      sClaimUpheld = await makeSession(contractDId, d.csId, teacherAId, 'no_access');
      sClaimRejected = await makeSession(contractDId, d.csId, teacherAId, 'no_access');
      sWithdrawn = await makeSession(contractDId, d.csId, teacherAId, 'no_access');
      sAlreadySettled = await makeSession(contractDId, d.csId, teacherAId, 'settled');
      sSplit = await makeSession(contractDId, d.csId, teacherAId, 'no_access');
      sOverRefund = await makeSession(contractDId, d.csId, teacherAId, 'no_access');

      // Arrivals are recorded at `now`, so the auto-release window has NOT
      // elapsed and the sweeps these tests fire leave them alone until each one
      // is ready for it. (Backdating here would settle them out from under
      // their own tests.)
      await recordArrival(sClaimUpheld);
      await recordArrival(sClaimRejected);
      await recordArrival(sSplit);
      await recordArrival(sOverRefund);
      withdrawnArrivalId = await recordArrival(sWithdrawn);

      await ds.getRepository(EscrowHold).save(
        ds.getRepository(EscrowHold).create({
          contractId: contractDId,
          amountMinor: 50000,
          currency: 'GHS',
          periodStart: null,
          periodEnd: null,
        }),
      );
      await ledger.post(
        'test:escrow:fund:D',
        [
          { account: { type: 'momo_clearing' }, amountMinor: -50000 },
          { account: { type: 'escrow_holding' }, amountMinor: 50000 },
        ],
        { description: 'test escrow', currency: 'GHS' },
      );
    });

    it('lets the family contest a no-access claim, freezing the compensation', async () => {
      const dispute = await openDispute(parentToken, sClaimUpheld, 'We were home all afternoon');
      expect(dispute.status).toBe('open');
      expect(await statusOf(sClaimUpheld)).toBe('disputed');

      // The pre-dispute status is what tells the ruling admin whether they are
      // looking at a contested wasted trip or a delivered lesson. It used to
      // record `disputed`, because the transition had already overwritten it.
      const checkin = dispute.evidence.find(
        (e: { evidenceType: string }) => e.evidenceType === 'checkin',
      );
      expect(checkin.snapshot.statusAtDispute).toBe('no_access');

      // Frozen: the sweep pays no compensation while it is being argued about.
      await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
      expect(await statusOf(sClaimUpheld)).toBe('disputed');
    });

    it('pays the NO-ACCESS SHARE, not a full lesson, when the tutor is believed', async () => {
      const list = await http
        .get('/admin/disputes')
        .query({ status: 'open' })
        .set(auth(adminToken))
        .expect(200);
      const open = list.body.find((d: { sessionId: string }) => d.sessionId === sClaimUpheld);
      expect(open).toBeDefined();

      const before = await balances();
      await http
        .post(`/admin/disputes/${open.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'teacher_favour', rulingNote: "The tutor's account stands" })
        .expect(200);

      expect(await statusOf(sClaimUpheld)).toBe('settled');
      const after = await balances();
      // The whole point: a contested wasted trip pays what an uncontested one
      // pays. Settling it as a delivered lesson would hand the tutor 8500 —
      // making the family's objection profitable for them.
      expect(after.wallet - before.wallet).toBe(NO_ACCESS_SHARE);
      expect(after.wallet - before.wallet).not.toBe(FULL_NET);
      expect(after.escrow - before.escrow).toBe(-NO_ACCESS_SHARE);
      expect(after.platform - before.platform).toBe(0); // no commission on a no-access
    });

    it('refunds the whole lesson and pays the tutor nothing when the family is believed', async () => {
      const dispute = await openDispute(parentToken, sClaimRejected, 'Nobody ever came');
      const before = await balances();
      const res = await http
        .post(`/admin/disputes/${dispute.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'full_refund', rulingNote: 'No evidence the tutor attended' })
        .expect(200);
      expect(res.body.refundMinor).toBe(10000);
      expect(await statusOf(sClaimRejected)).toBe('cancelled');

      const after = await balances();
      expect(after.wallet - before.wallet).toBe(0);
      expect(after.refund - before.refund).toBe(10000);
      expect(after.escrow - before.escrow).toBe(-10000);

      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
    });

    it('returns a withdrawn claim to no_access — backing down cannot pay a full lesson', async () => {
      const dispute = await openDispute(parentToken, sWithdrawn, 'Actually we may have missed them');
      expect(await statusOf(sWithdrawn)).toBe('disputed');

      await http.post(`/disputes/${dispute.id}/withdraw`).set(auth(parentToken)).expect(200);
      // NOT `verified`: that is the delivered-lesson state, and the sweep would
      // then pay the tutor the whole fee for a trip nobody says happened.
      expect(await statusOf(sWithdrawn)).toBe('no_access');

      // And the tutor's wait is not restarted by the round trip. Age ONLY the
      // original arrival: `updated_at` was touched by the withdrawal a moment
      // ago, and the restore wrote a second `parent_not_available` that is
      // equally fresh — so this settles only if the window is anchored on the
      // EARLIEST arrival, which is the whole point.
      await ds.query(
        `UPDATE session_events SET created_at = now() - interval '96 hours' WHERE id = $1`,
        [withdrawnArrivalId],
      );
      const before = await balances();
      await http.post('/admin/scheduler/settle').set(auth(adminToken)).expect(200);
      expect(await statusOf(sWithdrawn)).toBe('settled');
      const after = await balances();
      expect(after.wallet - before.wallet).toBe(NO_ACCESS_SHARE);
    });

    it('tells the admin only the compensation share is in play', async () => {
      const dispute = await openDispute(parentToken, sSplit, 'We were out for ten minutes');
      const detail = await http
        .get(`/admin/disputes/${dispute.id}`)
        .set(auth(adminToken))
        .expect(200);

      // Without this the console shows the session amount and an operator rules
      // against a pot three times the size of the one that actually moves.
      const p = detail.body.settlement;
      expect(p.statusAtDispute).toBe('no_access');
      expect(p.sessionAmountMinor).toBe(10000);
      expect(p.poolMinor).toBe(NO_ACCESS_SHARE);
      expect(p.maxRefundMinor).toBe(NO_ACCESS_SHARE);
      expect(p.commissionBps).toBe(0);
      expect(p.teacherFavourMinor).toBe(NO_ACCESS_SHARE);
    });

    it('refuses a partial refund aimed at the whole lesson', async () => {
      const dispute = await openDispute(parentToken, sOverRefund, 'Half of it at most');
      // 6000 is a perfectly ordinary partial refund on a GH₵100 lesson — and on
      // a wasted trip it is DOUBLE everything that will ever leave escrow.
      // Before the cap this paid the tutor net(10000 - 6000) = 3400 out of a
      // 3000 pot: more than the uncontested claim, out of money that was not
      // there.
      await http
        .post(`/admin/disputes/${dispute.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'partial_refund', refundMinor: 6000, rulingNote: 'Split it' })
        .expect(400);
      expect(await statusOf(sOverRefund)).toBe('disputed'); // untouched
    });

    it('splits only the compensation share, with no commission', async () => {
      const list = await http
        .get('/admin/disputes')
        .query({ status: 'open' })
        .set(auth(adminToken))
        .expect(200);
      const open = list.body.find((d: { sessionId: string }) => d.sessionId === sSplit);

      const profileBefore = await ds
        .getRepository(TeacherProfile)
        .findOneByOrFail({ userId: teacherAId });
      const before = await balances();
      await http
        .post(`/admin/disputes/${open.id}/resolve`)
        .set(auth(adminToken))
        .send({ resolution: 'partial_refund', refundMinor: 1000, rulingNote: 'Both partly right' })
        .expect(200);

      expect(await statusOf(sSplit)).toBe('settled');
      const after = await balances();
      // 3000 leaves escrow, split 1000 to the family and 2000 to the tutor. The
      // other 7000 of the lesson never moves — it stays as the family's credit,
      // exactly as it would have if nobody had argued.
      expect(after.escrow - before.escrow).toBe(-NO_ACCESS_SHARE);
      expect(after.refund - before.refund).toBe(1000);
      expect(after.wallet - before.wallet).toBe(2000);
      expect(after.platform - before.platform).toBe(0); // no commission on a wasted trip

      // And it is not a delivered lesson: the tutor's public count must not move.
      const profileAfter = await ds
        .getRepository(TeacherProfile)
        .findOneByOrFail({ userId: teacherAId });
      expect(profileAfter.completedSessions).toBe(profileBefore.completedSessions);

      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
    });

    it('refuses to contest a claim once it has settled', async () => {
      await http
        .post(`/sessions/${sAlreadySettled}/dispute`)
        .set(auth(parentToken))
        .send({ reason: 'too late' })
        .expect(400);
    });

    it('counts one contested wasted trip once on the ops dashboard', async () => {
      // Putting a contested session back records a SECOND `parent_not_available`,
      // so counting events would report one wasted trip as two.
      expect(
        await ds
          .getRepository(SessionEvent)
          .countBy({ sessionId: sClaimUpheld, eventType: 'parent_not_available' }),
      ).toBe(2);

      const win = `event_type = 'parent_not_available' AND created_at >= now() - interval '24 hours'`;
      const [{ n: sessions }] = await ds.query(
        `SELECT COUNT(DISTINCT session_id)::int AS n FROM session_events WHERE ${win}`,
      );
      const [{ n: events }] = await ds.query(
        `SELECT COUNT(*)::int AS n FROM session_events WHERE ${win}`,
      );
      // The two genuinely differ here, so this can only pass on the session count.
      expect(events).toBeGreaterThan(sessions);

      const ops = await http.get('/admin/dashboards/live-ops').set(auth(adminToken)).expect(200);
      expect(ops.body.recentNoAccess).toBe(sessions);
    });
  });

  // --- safeguarding ---------------------------------------------------------

  describe('safeguarding', () => {
    it('auto-pauses on 3 conduct complaints in 30 days (drops from discovery, blocks bookings)', async () => {
      await http.get(`/teachers/${teacherBId}`).expect(200); // discoverable before

      for (let i = 0; i < 3; i++) {
        await http
          .post('/conduct/complaints')
          .set(auth(parentToken))
          .send({ teacherId: teacherBId, category: 'conduct', detail: `complaint ${i + 1}` })
          .expect(201);
      }

      // suspended → dropped from discovery
      await http.get(`/teachers/${teacherBId}`).expect(404);
      const user = await ds.getRepository(User).findOneByOrFail({ id: teacherBId });
      expect(user.status).toBe('suspended');

      // a case was opened
      const cases = await http
        .get('/admin/safeguarding-cases')
        .set(auth(adminToken))
        .expect(200);
      const bCase = cases.body.find((c: { teacherId: string }) => c.teacherId === teacherBId);
      expect(bCase).toBeDefined();
      expect(bCase.severity).toBe('standard');

      // new bookings blocked
      await http
        .post('/bookings')
        .set(auth(parentToken))
        .send({
          teacherId: teacherBId,
          durationMonths: 3,
          lines: [{ wardId, subjectId, mode: 'in_person', hoursPerSession: 1, sessionsPerWeek: 2 }],
        })
        .expect(400);

      // admin reinstates → back in discovery
      await http
        .post(`/admin/safeguarding-cases/${bCase.id}/resolve`)
        .set(auth(adminToken))
        .send({ outcome: 'reinstated' })
        .expect(200);
      await http.get(`/teachers/${teacherBId}`).expect(200);
    });

    it('welfare complaint escalates + freezes contracts (check-in blocked)', async () => {
      await http.post(`/sessions/${sessionCId}/arrive`).set(auth(teacherCToken)).expect(200);
      // reset that session back to scheduled for the block test (arrive moved it to teacher_arrived)
      await ds.getRepository(Session).update({ id: sessionCId }, { status: 'scheduled' });

      await http
        .post('/conduct/complaints')
        .set(auth(parentToken))
        .send({ teacherId: teacherCId, category: 'welfare', detail: 'welfare concern' })
        .expect(201);

      const cCase = await ds
        .getRepository(SafeguardingCase)
        .findOneByOrFail({ teacherId: teacherCId });
      expect(cCase.severity).toBe('senior_escalation');

      const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractCId });
      expect(contract.status).toBe('suspended');

      // A suspended teacher cannot even authenticate → check-in blocked at the auth layer.
      await http.post(`/sessions/${sessionCId}/arrive`).set(auth(teacherCToken)).expect(401);

      // Reactivate the user but leave the contract frozen → the contract-level guard blocks (403).
      await ds.getRepository(User).update({ id: teacherCId }, { status: 'active' });
      await http.post(`/sessions/${sessionCId}/arrive`).set(auth(teacherCToken)).expect(403);
    });

    it('stops the sessions and tells the family when a tutor is frozen', async () => {
      // Freezing the CONTRACT alone left future sessions in place: reminders kept
      // firing and the family kept expecting a tutor who would be refused at
      // check-in, with nobody telling them anything.
      const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractCId });
      const future = await ds
        .getRepository(Session)
        .count({ where: { contractId: contract.id, status: In(['scheduled', 'reminded']) } });
      expect(future).toBe(0); // all cancelled by the freeze

      const notes = await ds
        .getRepository(Notification)
        .find({ where: { userId: contract.parentId } });
      expect(notes.some((n) => n.template === 'sessions_paused_safeguarding')).toBe(true);
    });

    it('lets the family end a frozen arrangement themselves and returns their money', async () => {
      // The trap this closes: ending a contract needs the COUNTER-PARTY to
      // approve, and the counter-party here is the tutor Sua just suspended —
      // 401'd at the auth layer, so they can never answer. The family was left
      // holding a dead arrangement and a prepaid month with no way out except an
      // admin resolving the safeguarding case, which has no deadline.
      const frozen = await ds.getRepository(Contract).findOneByOrFail({ id: contractC2Id });
      expect(frozen.status).toBe('suspended');

      const res = await http
        .post(`/contracts/${contractC2Id}/amendments`)
        .set(auth(parentToken))
        .send({
          amendmentType: 'contract_cancellation',
          changePayload: { reason: 'Found another tutor' },
        })
        .expect(201);

      // Applied outright: there is nobody left who could approve a request.
      expect(res.body.status).toBe('applied');
      const ended = await ds.getRepository(Contract).findOneByOrFail({ id: contractC2Id });
      expect(ended.status).toBe('cancelled');

      // Their whole prepayment comes back, with no cancellation penalty — the
      // family did not cause the suspension.
      const queue = (await http.get('/admin/refunds').set(auth(adminToken)).expect(200)).body;
      const owed = queue.filter((r: { contractId: string | null }) => r.contractId === contractC2Id);
      expect(owed).toHaveLength(1);
      expect(owed[0].amountMinor).toBe(20000);

      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
    });

    it('does not let the suspended tutor use that path to drop a family', async () => {
      // The earlier test reactivated this tutor's account while leaving the
      // contract frozen, which is a real intermediate state — so the guard has
      // to be the contract, not just the 401.
      await http
        .post(`/contracts/${contractCId}/amendments`)
        .set(auth(teacherCToken))
        .send({ amendmentType: 'contract_cancellation', changePayload: {} })
        .expect(403);
    });

    it('refunds the family and tells them when the tutor is removed', async () => {
      // The worst failure the pilot could produce: a tutor removed over a child
      // welfare concern, and the family never told while their prepaid escrow
      // sat in escrow_holding forever. resolve() used to be a bare status update.
      const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractCId });
      const cCase = await ds
        .getRepository(SafeguardingCase)
        .findOneByOrFail({ teacherId: teacherCId });

      await http
        .post(`/admin/safeguarding-cases/${cCase.id}/resolve`)
        .set(auth(adminToken))
        .send({ outcome: 'suspended', note: 'removed' })
        .expect(200);

      const ended = await ds.getRepository(Contract).findOneByOrFail({ id: contract.id });
      expect(ended.status).toBe('cancelled');

      const notes = await ds
        .getRepository(Notification)
        .find({ where: { userId: contract.parentId } });
      expect(notes.some((n) => n.template === 'contract_ended_safeguarding')).toBe(true);

      // The family prepaid GH₵100 for a lesson that will now never happen, so
      // they must be OWED it back. The freeze already cancelled that session, so
      // by the time this runs there is nothing "upcoming" left on the contract —
      // which must not be read as "nothing to refund".
      const queue = (await http.get('/admin/refunds').set(auth(adminToken)).expect(200)).body;
      const forC = queue.filter((r: { contractId: string | null }) => r.contractId === contract.id);
      expect(forC).toHaveLength(1);
      expect(forC[0].amountMinor).toBe(10000);
      expect(forC[0].parentPhoneE164).toBe('+233280000010');

      // The arrangement this family already ended themselves is not settled a
      // second time by the case resolution.
      const forC2 = queue.filter((r: { contractId: string | null }) => r.contractId === contractC2Id);
      expect(forC2).toHaveLength(1);

      // And the books still balance, with the money moved out of escrow.
      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
    });
  });

  // --- welfare reports (concern about a child/household) --------------------

  describe('welfare reports', () => {
    let reportId: string;

    it('lets a tutor report a concern about a child, alerting admins only', async () => {
      // The path the signed child-safety declaration promises. Before this the
      // teacher app had no button, form, number or email — and the complaint
      // tables are teacher-as-subject, so a concern about a HOME had nowhere to
      // go at all.
      const res = await http
        .post('/welfare-reports')
        .set(auth(teacherAToken))
        .send({ category: 'welfare', detail: 'Child came to the lesson hungry and withdrawn.' })
        .expect(201);
      reportId = res.body.id;
      expect(res.body.status).toBe('open');

      // Alert-only triage: admins are paged, nothing is auto-paused.
      const teacher = await ds.getRepository(User).findOneByOrFail({ id: teacherAId });
      expect(teacher.status).toBe('active');
      const cases = await ds.getRepository(SafeguardingCase).count({ where: { teacherId: teacherAId } });
      expect(cases).toBe(0);
    });

    it('shows the reporter their own concern, without what they must not see', async () => {
      // Before this, `GET /welfare-reports/me` had no caller in either app, so a
      // tutor acting on the declaration they signed got a toast and silence.
      const mine = await http.get('/welfare-reports/me').set(auth(teacherAToken)).expect(200);
      const row = mine.body.find((r: { id: string }) => r.id === reportId);
      expect(row).toBeTruthy();
      expect(row.status).toBe('open');
      // The narrative is decrypted on exactly one admin-only endpoint.
      expect(row.detail).toBeUndefined();
    });

    it('never returns the narrative in the queue listing', async () => {
      const queue = await http.get('/admin/welfare-reports').set(auth(adminToken)).expect(200);
      const row = queue.body.find((r: { id: string }) => r.id === reportId);
      expect(row).toBeTruthy();
      expect(row.detail).toBeUndefined(); // need-to-know only
      expect(row.reporterName).toBeTruthy();
    });

    it('decrypts the narrative only on the admin detail view', async () => {
      const detail = await http
        .get(`/admin/welfare-reports/${reportId}`)
        .set(auth(adminToken))
        .expect(200);
      expect(detail.body.detail).toBe('Child came to the lesson hungry and withdrawn.');

      // Stored encrypted at rest, not as plaintext.
      const raw = await ds.query('SELECT detail FROM welfare_reports WHERE id = $1', [reportId]);
      expect(raw[0].detail).not.toContain('hungry');

      // Opening it is logged — the privacy policy says so — and the log names
      // who opened it, never what it says.
      const opened = await ds.query(
        `SELECT a.changes, u.role FROM audit_log a JOIN users u ON u.id = a.actor_id
          WHERE a.action = 'welfare_report.opened' AND a.entity_id = $1`,
        [reportId],
      );
      expect(opened).toHaveLength(1);
      expect(opened[0].role).toBe('admin');
      expect(JSON.stringify(opened[0].changes ?? null)).not.toContain('hungry');
    });

    it('resolves with an outcome', async () => {
      const res = await http
        .post(`/admin/welfare-reports/${reportId}/resolve`)
        .set(auth(adminToken))
        .send({ outcome: 'supported', note: 'Spoke with the family; support arranged.' })
        .expect(200);
      expect(res.body.status).toBe('resolved');
      expect(res.body.outcome).toBe('supported');
    });

    it('tells the reporter it was reviewed, without telling them the outcome', async () => {
      const notes = await ds.getRepository(Notification).find({ where: { userId: teacherAId } });
      expect(notes.some((n) => n.template === 'welfare_report_resolved')).toBe(true);

      const mine = await http.get('/welfare-reports/me').set(auth(teacherAToken)).expect(200);
      const row = mine.body.find((r: { id: string }) => r.id === reportId);
      expect(row.status).toBe('resolved');
      // `referred_externally` would tell a tutor that Sua reported this family to
      // an outside agency — and that tutor is in their home twice a week. The
      // admin's resolution note is withheld for the same reason.
      expect(row.outcome).toBeNull();
      expect(row.resolutionNote).toBeUndefined();
      // resolve() stamps assignedTo with the reviewing admin; who that is is not
      // the reporter's business. Asserted HERE, not before the resolve, where the
      // column is null anyway and the check would pass with the scoping removed.
      expect(row.assignedTo).toBeNull();
    });

    it('rejects an empty concern and keeps the queue admin-only', async () => {
      await http
        .post('/welfare-reports')
        .set(auth(teacherAToken))
        .send({ category: 'welfare', detail: 'bad' })
        .expect(400);
      await http.get('/admin/welfare-reports').set(auth(teacherAToken)).expect(403);
      await http.get('/admin/welfare-reports').expect(401);
    });
  });

  // --- KPIs + reconciliation ------------------------------------------------

  describe('KPIs & reconciliation', () => {
    it('exposes operational KPI views', async () => {
      const completion = await http
        .get('/admin/kpi/completion-rate')
        .set(auth(adminToken))
        .expect(200);
      expect(completion.body.metric).toBe('session_completion_rate');
      expect(completion.body.scheduled).toBeGreaterThan(0);

      const disputes = await http
        .get('/admin/kpi/dispute-resolution-time')
        .set(auth(adminToken))
        .expect(200);
      expect(disputes.body.resolvedCount).toBeGreaterThanOrEqual(2);

      await http.get('/admin/kpi/payout-success-rate').set(auth(adminToken)).expect(200);
      await http.get('/admin/kpi/teacher-retention').set(auth(adminToken)).expect(200);

      const live = await http
        .get('/admin/dashboards/live-ops')
        .set(auth(adminToken))
        .expect(200);
      expect(typeof live.body.openDisputes).toBe('number');
      expect(typeof live.body.openSafeguardingCases).toBe('number');
    });

    it('keeps the ledger reconciled to zero imbalance across all dispute paths', async () => {
      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
      expect(rec.body.accounts.every((a: { driftMinor: number }) => a.driftMinor === 0)).toBe(true);
    });

    it('lists every complaint, including the ones that opened no case', async () => {
      // The route previously returned [] unless the caller already knew a
      // teacherId, so a complaint below the three-in-thirty auto-pause threshold
      // was recorded, audited and then seen by nobody — an operator cannot pass
      // an id they have no way to obtain.
      const all = await http.get('/admin/complaints').set(auth(adminToken)).expect(200);
      expect(all.body.length).toBeGreaterThan(0);
      // Readable: a name, not a bare UUID an operator cannot act on.
      expect(all.body.every((c: { teacherName?: string | null }) => 'teacherName' in c)).toBe(true);
      expect(all.body.some((c: { teacherName?: string | null }) => !!c.teacherName)).toBe(true);

      // Still filterable to one tutor.
      const mine = await http
        .get(`/admin/complaints?teacherId=${teacherBId}`)
        .set(auth(adminToken))
        .expect(200);
      expect(mine.body.length).toBeGreaterThan(0);
      expect(mine.body.every((c: { teacherId: string }) => c.teacherId === teacherBId)).toBe(true);
      expect(mine.body.length).toBeLessThan(all.body.length);

      await http.get('/admin/complaints').set(auth(parentToken)).expect(403);
    });

    // --- the safeguarding SLA ------------------------------------------------
    //
    // INTERNAL ops targets (approved 2026-09), deliberately not published to
    // families: a stated response time is a contractual commitment and that is
    // for the lawyer review. A breach raises an ops alert and nothing else —
    // it must never suspend a tutor or message a parent on its own.

    it('alerts admins about a safeguarding case nobody has picked up', async () => {
      const monitoring = app.get(MonitoringService);
      const repo = ds.getRepository(SafeguardingCase);
      const c = await repo.save(
        repo.create({
          teacherId: teacherBId,
          trigger: 'welfare_report',
          severity: 'senior_escalation',
          status: 'open',
          // 6h old, unclaimed: past the 4h acknowledge target for a
          // welfare/safety case, inside the 24h review one.
          createdAt: new Date(Date.now() - 6 * 3_600_000),
        }),
      );

      const before = await ds
        .getRepository(Notification)
        .count({ where: { template: 'ops_safeguarding_overdue' } });
      const alerted = await monitoring.detectSafeguardingOverdue();
      expect(alerted).toBeGreaterThan(0);
      const after = await ds
        .getRepository(Notification)
        .count({ where: { template: 'ops_safeguarding_overdue' } });
      expect(after).toBeGreaterThan(before);

      // The alert must carry the stage and the age and NOTHING identifying —
      // it is read off a lock screen, and the narrative is encrypted at rest
      // precisely so it never reaches a place like this.
      const alert = await ds.getRepository(Notification).findOneOrFail({
        where: { template: 'ops_safeguarding_overdue' },
        order: { createdAt: 'DESC' },
      });
      const payload = JSON.stringify(alert.payload ?? {});
      expect(payload).toContain('acknowledge');
      expect(payload).not.toContain(teacherBId);
      expect(payload).not.toContain(c.id);

      // De-duped for the day: a second sweep at the same stage stays quiet, or
      // an hourly job would page the same person every hour.
      expect(await monitoring.detectSafeguardingOverdue()).toBe(0);

      await repo.delete({ id: c.id });
    });

    it('stays silent on safeguarding work that is still inside its target', async () => {
      const monitoring = app.get(MonitoringService);
      const repo = ds.getRepository(SafeguardingCase);
      const fresh = await repo.save(
        repo.create({
          teacherId: teacherBId,
          trigger: '3_complaints_30d',
          severity: 'standard',
          status: 'open',
          // 6h old and unclaimed, but CONDUCT runs the 24h clock — alerting
          // here would train operators to ignore the one that matters.
          createdAt: new Date(Date.now() - 6 * 3_600_000),
        }),
      );
      expect(await monitoring.detectSafeguardingOverdue()).toBe(0);
      expect(await monitoring.countSafeguardingOverdue()).toBe(0);
      await repo.delete({ id: fresh.id });
    });

    it('counts an overdue welfare report on /admin/metrics', async () => {
      const repo = ds.getRepository(WelfareReport);
      const r = await repo.save(
        repo.create({
          reporterId: teacherBId,
          category: 'welfare',
          detail: 'encrypted-placeholder',
          status: 'open',
          createdAt: new Date(Date.now() - 30 * 3_600_000), // past the 24h review target
        }),
      );
      const res = await http.get('/admin/metrics').set(auth(adminToken)).expect(200);
      expect(res.body.safeguardingOverdue).toBeGreaterThan(0);
      await repo.delete({ id: r.id });
    });

    it('enforces auth on trust routes', async () => {
      await http.post('/conduct/complaints').expect(401);
      await http.get('/admin/disputes').set(auth(parentToken)).expect(403);
    });
  });
});
