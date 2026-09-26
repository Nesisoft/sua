import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  FeeRule,
  LedgerAccount,
  Session,
  SessionLog,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { LedgerService } from '../src/wallet/ledger.service';
import { SettlementService } from '../src/wallet/settlement.service';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

/**
 * The two settlement windows are the terms agreed when the contract was
 * confirmed — not whatever `fee_rules` says at sweep time (migration 0014).
 *
 * Before this, both sweeps resolved one live rule and applied it to EVERY
 * session on the platform, so a single `PUT /admin/catalog/fee-rules/:id` could
 * retroactively strip every family's right to contest a lesson and pay out
 * every outstanding tutor at once.
 */
describe('settlement windows are snapshotted per contract (0014)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let settlement: SettlementService;
  let subjectId: string;
  let teacherId: string;
  let parentId: string;
  let wardId: string;
  let adminToken: string;
  let feeRuleId: string;

  const statusOf = async (id: string) =>
    (await ds.getRepository(Session).findOneByOrFail({ id })).status;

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
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    settlement = app.get(SettlementService);

    feeRuleId = (await ds.getRepository(FeeRule).findOneByOrFail({ currency: 'GHS' })).id;
    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;

    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233296000001',
        fullName: 'Tutor W',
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
        phoneE164: '+233296000002',
        fullName: 'Parent W',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    wardId = (
      await ds
        .getRepository(Ward)
        .save(ds.getRepository(Ward).create({ parentId, fullName: 'Ward W', levelId: 3 }))
    ).id;

    const admin = await app.get(UsersService).provisionStaff('+233296000099', 'admin', 'Admin W');
    adminToken = (await app.get(TokenService).issuePair({ id: admin.user.id, role: 'admin' }))
      .accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  /** A confirmed contract carrying the given snapshot (null = pre-0014/0017 shape). */
  async function makeContract(windows: {
    disputeWindowHours: number | null;
    escrowAutoreleaseHours: number | null;
    noAccessFeeBps?: number | null;
  }): Promise<{ contractId: string; contractSubjectId: string }> {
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
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        confirmedBy: teacherId,
        ...windows,
      }),
    );
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId,
        subjectId,
        levelId: 3,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    return { contractId: contract.id, contractSubjectId: cs.id };
  }

  async function makeSession(
    c: { contractId: string; contractSubjectId: string },
    fields: Partial<Session>,
  ): Promise<string> {
    const s = await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId: c.contractId,
        contractSubjectId: c.contractSubjectId,
        teacherId,
        wardId,
        mode: 'in_person',
        scheduledStart: hoursAgo(3),
        scheduledEnd: hoursAgo(2),
        amountMinor: 10000,
        currency: 'GHS',
        ...fields,
      }),
    );
    return s.id;
  }

  /** A session log submitted `h` hours ago — what the dispute window runs from. */
  async function logSession(sessionId: string, h: number): Promise<void> {
    await ds
      .getRepository(SessionLog)
      .save(ds.getRepository(SessionLog).create({ sessionId, topicsCovered: 'Algebra' }));
    // submitted_at is a CreateDateColumn, so TypeORM ignores an explicit value.
    await ds.query('UPDATE session_logs SET submitted_at = $1 WHERE session_id = $2', [
      hoursAgo(h),
      sessionId,
    ]);
  }

  /** Back the contract's sessions with escrow, books balanced. */
  async function fundEscrow(contractId: string, amountMinor: number): Promise<void> {
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor,
        releasedMinor: 0,
        currency: 'GHS',
        periodStart: null,
        periodEnd: null,
      }),
    );
    await app.get(LedgerService).post(
      `test:fund:${contractId}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -amountMinor },
        { account: { type: 'escrow_holding' }, amountMinor },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
  }

  const setFeeWindows = (dispute: number, autorelease: number) =>
    http
      .put(`/admin/catalog/fee-rules/${feeRuleId}`)
      .set(auth(adminToken))
      .send({ disputeWindowHours: dispute, escrowAutoreleaseHours: autorelease })
      .expect(200);

  it('a fee-rule edit does not move a live contract\'s dispute window', async () => {
    // Agreed at the platform default: 48h to contest a logged lesson.
    const live = await makeContract({ disputeWindowHours: 48, escrowAutoreleaseHours: 72 });
    const session = await makeSession(live, { status: 'logged' });
    await logSession(session, 2); // logged 2h ago — well inside the agreed window

    // An admin now sets both windows to 0 (the documented instant-settlement
    // shortcut). This must apply to NEW contracts only.
    await setFeeWindows(0, 0);

    await settlement.verifyDueSessions();

    // Before 0014 this read the live rule and verified immediately, silently
    // ending this family's right to contest a lesson they had 46 hours left on.
    expect(await statusOf(session)).toBe('logged');
  });

  it('a contract confirmed AFTER the edit is bound by the new window', async () => {
    // A booking awaiting a match, with its scaffold contract (confirmed_by NULL).
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'matching',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 8000,
      }),
    );
    const scaffold = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        status: 'pending',
        currency: 'GHS',
        commissionBps: 1500,
        confirmedBy: null,
      }),
    );
    expect(scaffold.disputeWindowHours).toBeNull(); // nothing agreed yet

    await http
      .post(`/admin/bookings/${booking.id}/confirm`)
      .set(auth(adminToken))
      .send({})
      .expect(200);

    const confirmed = await ds.getRepository(Contract).findOneByOrFail({ id: scaffold.id });
    expect(confirmed.disputeWindowHours).toBe(0);
    expect(confirmed.escrowAutoreleaseHours).toBe(0);

    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: confirmed.id,
        wardId,
        subjectId,
        levelId: 3,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    const session = await makeSession(
      { contractId: confirmed.id, contractSubjectId: cs.id },
      { status: 'logged' },
    );
    await logSession(session, 0);

    await settlement.verifyDueSessions();
    expect(await statusOf(session)).toBe('verified');
  });

  it('a contract with no snapshot falls back to the rule in force today', async () => {
    // Confirmed before 0014 existed, or never backfilled. It must keep behaving
    // exactly as it does now rather than being stuck unsettleable forever.
    const legacy = await makeContract({
      disputeWindowHours: null,
      escrowAutoreleaseHours: null,
    });
    const session = await makeSession(legacy, { status: 'logged' });
    await logSession(session, 0);

    await settlement.verifyDueSessions();
    expect(await statusOf(session)).toBe('verified');
  });

  it('the auto-release window is the contract\'s, not the live rule\'s', async () => {
    const agreed = await makeContract({ disputeWindowHours: 48, escrowAutoreleaseHours: 72 });
    const instant = await makeContract({ disputeWindowHours: 0, escrowAutoreleaseHours: 0 });
    await fundEscrow(agreed.contractId, 10000);
    await fundEscrow(instant.contractId, 10000);

    const held = await makeSession(agreed, { status: 'verified', verifiedAt: hoursAgo(1) });
    const due = await makeSession(instant, { status: 'verified', verifiedAt: hoursAgo(1) });

    const walletBefore = await balanceOf('teacher_wallet', teacherId);
    await settlement.settleDueSessions();

    // The live rule says 0h for both. Only the contract that AGREED 0h pays out.
    expect(await statusOf(held)).toBe('verified');
    expect(await statusOf(due)).toBe('settled');
    expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore + 8500); // GH₵100 − 15%

    const recon = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(recon.body.ok).toBe(true);
  });

  /**
   * The third term 0014 left behind (migration 0017).
   *
   * `no_access_fee_bps` is what a tutor is paid for a trip to a lesson that
   * could not happen, and it was read from `fee_rules` at SWEEP time by both
   * the payout (`settleNoAccess`) and the reserve (`EscrowService.pendingDraws`).
   * So editing it re-priced every claim already sitting in its window — a money
   * RATE rather than a deadline, and one whose default has already moved once
   * in this repo's history (0012, 40% -> 30%).
   */
  describe('the no-access rate is the contract\'s, not the live rule\'s (0017)', () => {
    const setNoAccessRate = (bps: number) =>
      http
        .put(`/admin/catalog/fee-rules/${feeRuleId}`)
        .set(auth(adminToken))
        .send({ noAccessFeeBps: bps })
        .expect(200);

    /** A wasted trip whose auto-release window has already elapsed. */
    async function wastedTrip(c: { contractId: string; contractSubjectId: string }): Promise<string> {
      const id = await makeSession(c, { status: 'no_access' });
      // The sweep anchors on the FIRST `parent_not_available` event, so the
      // claim has to carry one, aged past the window.
      await ds.query(
        `INSERT INTO session_events (session_id, event_type, actor_id, payload, created_at)
         VALUES ($1, 'parent_not_available', $2, '{}'::jsonb, now() - interval '200 hours')`,
        [id, teacherId],
      );
      return id;
    }

    it('a fee-rule edit does not re-price a claim already made', async () => {
      // Agreed at 30% of a GH₵100 lesson.
      const live = await makeContract({
        disputeWindowHours: 48,
        escrowAutoreleaseHours: 72,
        noAccessFeeBps: 3000,
      });
      await fundEscrow(live.contractId, 10000);
      const claim = await wastedTrip(live);

      // An admin now raises the platform rate to 90%.
      await setNoAccessRate(9000);

      const walletBefore = await balanceOf('teacher_wallet', teacherId);
      await settlement.settleDueSessions();

      expect(await statusOf(claim)).toBe('settled');
      // 3000, the rate this family agreed — not 9000, today's rule.
      expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore + 3000);

      const recon = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(recon.body.ok).toBe(true);
    });

    it('a contract with no snapshot falls back to the rule in force today', async () => {
      // Confirmed before 0017 existed. It must keep behaving as it does now
      // rather than being stuck unsettleable, so this passes either way by
      // design — nobody should "fix" this by requiring a snapshot.
      const legacy = await makeContract({
        disputeWindowHours: 48,
        escrowAutoreleaseHours: 72,
        noAccessFeeBps: null,
      });
      await fundEscrow(legacy.contractId, 10000);
      const claim = await wastedTrip(legacy);

      await setNoAccessRate(2000);
      const walletBefore = await balanceOf('teacher_wallet', teacherId);
      await settlement.settleDueSessions();

      expect(await statusOf(claim)).toBe('settled');
      expect(await balanceOf('teacher_wallet', teacherId)).toBe(walletBefore + 2000);
    });

    it('a contract confirmed after the edit carries the new rate', async () => {
      await setNoAccessRate(4500);
      const booking = await ds.getRepository(Booking).save(
        ds.getRepository(Booking).create({
          parentId,
          teacherId,
          status: 'matching',
          currency: 'GHS',
          durationMonths: 3,
          estimatedTotalMinor: 0,
          bookingFeeMinor: 8000,
        }),
      );
      const scaffold = await ds.getRepository(Contract).save(
        ds.getRepository(Contract).create({
          bookingId: booking.id,
          parentId,
          teacherId,
          status: 'pending',
          currency: 'GHS',
          commissionBps: 1500,
          confirmedBy: null,
        }),
      );
      expect(scaffold.noAccessFeeBps).toBeNull(); // nothing agreed yet

      await http
        .post(`/admin/bookings/${booking.id}/confirm`)
        .set(auth(adminToken))
        .send({})
        .expect(200);

      const confirmed = await ds.getRepository(Contract).findOneByOrFail({ id: scaffold.id });
      expect(confirmed.noAccessFeeBps).toBe(4500);
    });
  });
});
