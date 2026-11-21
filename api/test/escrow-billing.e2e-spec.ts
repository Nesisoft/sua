import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  Notification,
  Session,
  SessionEvent,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { SettlementService } from '../src/wallet/settlement.service';
import { EscrowLifecycleService } from '../src/wallet/escrow-lifecycle.service';
import { UsersService } from '../src/identity/users/users.service';
import { PAYMENT_PROVIDER, type InitializeParams } from '../src/payments/payment-provider';
import { resetAndMigrate } from './utils/reset-db';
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

/**
 * The monthly billing loop (roadmap #2).
 *
 * Policy under test: an unfunded month does NOT stop lessons immediately — a
 * family is not cut off over a late MoMo payment — but the tutor does not carry
 * open-ended credit risk either. Once their unpaid delivered work reaches the
 * contract's weekly cadence, upcoming sessions pause until the month is funded.
 */
describe('monthly escrow billing (roadmap #2)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let parentToken: string;
  let teacherToken: string;
  let adminToken: string;
  let contractId: string;
  let csId: string;
  let teacherId: string;
  let parentId: string;
  let wardId: string;

  /**
   * Seed dates, clamped to stay inside the month being billed.
   *
   * `statusFor` bills the calendar month containing `now` (see
   * `EscrowService.monthBounds`), so a naive `now + 2 days` silently lands in
   * NEXT month on the 30th/31st — the month under test then has nothing
   * scheduled, `dueMinor` is 0, and three of these tests fail for a reason that
   * has nothing to do with billing. Backward offsets need no clamp:
   * `unfundedDelivered` is contract-wide, not month-scoped.
   *
   * The clamp lands just before midnight, NOT at midday. A clamped instant that
   * has already passed is not merely imprecise: `statusFor` marks a month whose
   * first session is in the past as `overdue`, which is a different billing
   * state than these tests mean, so the sweep chases instead of reminding.
   * (Clamping to 12:00 did exactly that for any CI run after midday on the
   * 31st — green at 01:04 UTC, red at 13:19 on the same day.)
   */
  const MONTH_END_MARGIN_MS = 60_000;
  const monthEnd = () => {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1) - MONTH_END_MARGIN_MS);
  };
  const dayFromNow = (n: number) => {
    const d = new Date(Date.now() + n * 86_400_000);
    const end = monthEnd();
    return n > 0 && d > end ? end : d;
  };

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: PAYMENT_PROVIDER, useValue: new FakePaystack() }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233291000001',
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
        phoneE164: '+233291000002',
        fullName: 'Parent',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Ward', levelId: 3 }));
    wardId = ward.id;
    const admin = await app.get(UsersService).provisionStaff('+233291000099', 'admin', 'Admin');

    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;

    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 0,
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
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: admin.user.id,
      }),
    );
    contractId = contract.id;
    // 2 sessions/week → the exposure cap is 2 unpaid delivered sessions.
    csId = (
      await ds.getRepository(ContractSubject).save(
        ds.getRepository(ContractSubject).create({
          contractId,
          wardId,
          subjectId: subject.id,
          mode: 'in_person',
          hourlyRateMinor: 10000,
          hoursPerSession: 1,
          sessionsPerWeek: 2,
        }),
      )
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const seedSession = (status: string, when: Date) =>
    ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId: csId,
        teacherId,
        wardId,
        mode: 'in_person',
        status: status as never,
        scheduledStart: when,
        scheduledEnd: new Date(when.getTime() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
      }),
    );

  it('reports what is owed for the month, and when it is due', async () => {
    await seedSession('scheduled', dayFromNow(2));
    const res = await http
      .get(`/contracts/${contractId}/escrow`)
      .set(auth(parentToken))
      .expect(200);
    expect(res.body.dueMinor).toBe(10000);
    expect(res.body.funded).toBe(false);
    // Nothing paid, so the next lesson is not paid for — and is called off if it
    // still is not, LESSON_PAYMENT_CUTOFF_HOURS before it starts.
    expect(res.body.nextLessonPaid).toBe(false);
    expect(new Date(res.body.callOffAt).getTime()).toBe(
      new Date(res.body.nextLessonAt).getTime() - 3 * 3_600_000,
    );
    // Nothing has been called off yet, so lessons are not off.
    expect(res.body.paused).toBe(false);
    expect(res.body.endsOn).toBeNull();
    // Due 3 days before the month's first session (ESCROW_DUE_LEAD_DAYS).
    expect(res.body.dueOn).toBeTruthy();
  });

  it('lets the tutor see whether the month behind their lessons is funded', async () => {
    const res = await http
      .get(`/contracts/${contractId}/escrow`)
      .set(auth(teacherToken))
      .expect(200);
    expect(res.body.funded).toBe(false);
    // ...but nobody else can.
    await http.get(`/contracts/${contractId}/escrow`).set(auth(adminToken)).expect(403);
  });

  it('lists every live arrangement a party owes on, labelled so it can be acted on', async () => {
    // The per-contract read only helps someone who already opened that booking.
    // This is what lets the app say "you owe X by Y" without the parent hunting.
    const mine = await http.get('/me/escrow').set(auth(parentToken)).expect(200);
    const row = mine.body.find((r: { contractId: string }) => r.contractId === contractId);
    expect(row).toBeDefined();
    expect(row.dueMinor).toBeGreaterThan(0);
    expect(row.funded).toBe(false);
    // A contract UUID is not something a parent can act on — the prompt needs names.
    expect(row.counterpartName).toEqual(expect.any(String));
    expect(row.wardNames.length).toBeGreaterThan(0);

    // The tutor sees the same arrangement from their side, labelled with the
    // PARENT — the name is the counterpart's, not the teacher's, which is why the
    // field could not keep being called `teacherName`: on the tutor's own screen
    // that read as the wrong person entirely.
    const theirs = await http.get('/me/escrow').set(auth(teacherToken)).expect(200);
    const theirRow = theirs.body.find((r: { contractId: string }) => r.contractId === contractId);
    expect(theirRow).toBeDefined();
    expect(theirRow.counterpartName).toBe('Parent');
    expect(row.counterpartName).not.toBe(theirRow.counterpartName);
    // What the tutor is actually owed, so their side can say so without guessing.
    expect(theirRow.unfundedSessions).toEqual(expect.any(Number));
    expect(theirRow.nextLessonPaid).toBe(false);

    // Staff are not a party to anyone's contracts.
    await http.get('/me/escrow').set(auth(adminToken)).expect(403);
    await http.get('/me/escrow').expect(401);
  });

  it('reminds the parent when payment is due, and only once', async () => {
    // Driven through the service with an explicit `now` rather than over HTTP,
    // because this is the one case whose MEANING depends on where the clock
    // sits: "due" is a month whose first session is still ahead, and the route
    // can only ever sweep from the wall clock. Sweeping from two days before
    // the month's own session pins that state on any date, including the last
    // minutes of a month, where no future instant inside the month exists at
    // all. The route itself stays covered by the pause/resume cases below.
    const lifecycle = app.get(EscrowLifecycleService);
    const upcoming = await ds.getRepository(Session).findOneOrFail({
      where: { contractId, status: 'scheduled' as never },
      order: { scheduledStart: 'ASC' },
    });
    const monthStart = new Date(
      Date.UTC(upcoming.scheduledStart.getUTCFullYear(), upcoming.scheduledStart.getUTCMonth(), 1),
    );
    // Two days earlier, but never out of the session's own month — a sweep from
    // the previous month would bill a month the session is not in.
    const dueDay = new Date(
      Math.max(upcoming.scheduledStart.getTime() - 2 * 86_400_000, monthStart.getTime()),
    );

    const first = await lifecycle.sweep(dueDay);
    expect(first.reminded).toBe(1);

    const notes = await ds.getRepository(Notification).find({ where: { userId: parentId } });
    expect(notes.some((n) => n.template === 'escrow_funding_due')).toBe(true);

    // A daily sweep must not nag.
    const again = await lifecycle.sweep(dueDay);
    expect(again.reminded).toBe(0);
  });

  it('leaves an unpaid lesson on the timetable until it is close', async () => {
    // Lessons delivered before the paid-before rule, never paid for: what the
    // tests below build on.
    await seedSession('logged', dayFromNow(-1));
    const res = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(res.body.unfundedSessions).toBe(1);
    expect(res.body.paused).toBe(false);

    // The next lesson is days away: the family can still pay, so it stays.
    const sweep = await http.post('/admin/scheduler/call-off-unpaid').set(auth(adminToken)).expect(200);
    expect(sweep.body.calledOff).toBe(0);
    const upcoming = await ds
      .getRepository(Session)
      .count({ where: { contractId, status: In(['scheduled', 'reminded']) } });
    expect(upcoming).toBeGreaterThan(0);
  });

  it('calls off an unpaid lesson about to start, and tells both sides', async () => {
    await seedSession('logged', dayFromNow(-2));
    const soon = await seedSession('scheduled', new Date(Date.now() + 3_600_000));

    const sweep = await http.post('/admin/scheduler/call-off-unpaid').set(auth(adminToken)).expect(200);
    expect(sweep.body.calledOff).toBe(1);
    expect((await ds.getRepository(Session).findOneByOrFail({ id: soon.id })).status).toBe('cancelled');
    const event = await ds.getRepository(SessionEvent).findOneOrFail({
      where: { sessionId: soon.id, eventType: 'cancelled' as never },
    });
    expect(event.payload).toMatchObject({ cause: 'not_paid' });
    // Calling off is not repeated.
    expect((await http.post('/admin/scheduler/call-off-unpaid').set(auth(adminToken)).expect(200)).body.calledOff).toBe(0);

    // BOTH sides are told — the tutor must not travel to it.
    const endsOn = new Date(soon.scheduledStart.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
    for (const [userId, audience] of [
      [parentId, 'parent'],
      [teacherId, 'teacher'],
    ] as const) {
      const notes = await ds.getRepository(Notification).find({ where: { userId } });
      const note = notes.find((n) => n.template === 'lesson_called_off_unpaid');
      expect(note?.payload).toMatchObject({ contractId, sessionId: soon.id, endsOn, audience });
    }

    // Lessons are off until the family pays, and the end date is shown.
    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.paused).toBe(true);
    expect(status.body.endsOn).toBe(endsOn);
  });

  it('does not end the arrangement before the end date, nor bring the lesson back', async () => {
    const sweep = await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    expect(sweep.body.ended).toBe(0);
    await http.post('/admin/scheduler/generate').set(auth(adminToken)).expect(200);
    const offNow = await ds.getRepository(Session).count({ where: { contractId, status: 'cancelled' as never } });
    expect(offNow).toBe(1);
    expect((await ds.getRepository(Contract).findOneByOrFail({ id: contractId })).status).toBe('active');
  });

  it('shows the contract on the admin unfunded queue, worst first', async () => {
    const queue = await http.get('/admin/escrow/unfunded').set(auth(adminToken)).expect(200);
    const row = queue.body.find((r: { contractId: string }) => r.contractId === contractId);
    expect(row).toBeTruthy();
    expect(row.paused).toBe(true);
    expect(row.unfundedSessions).toBe(2);
    await http.get('/admin/escrow/unfunded').set(auth(parentToken)).expect(403);
  });

  it('carries forward money paid for lessons that never happened, or refunds it on request', async () => {
    // A no-show or cancellation leaves its value sitting in that month's hold.
    // Holds are period-scoped, so it cannot pay for a later month by itself —
    // without this it is simply stranded.
    //
    // By this point the contract already carries TWO delivered-but-unpaid
    // lessons (seeded above, from before the paid-before rule), each GH₵100. Under
    // decision 2026-09 the leftover pays for delivered work before it is the
    // family's to take back, so GH₵100 of the GH₵120 covers the first of them
    // and only GH₵20 is genuinely spare. The second lesson gets nothing: a
    // partial reserve would settle nobody, so it is not held back either.
    const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1));
    const thisMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 12000,
        currency: 'GHS',
        periodStart: lastMonth.toISOString().slice(0, 10),
        periodEnd: thisMonth.toISOString().slice(0, 10), // period has ENDED
      }),
    );

    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.creditMinor).toBe(2000);

    // On request it goes back instead — into refund_clearing, from which the
    // MoMo reversal is a manual ops step.
    const refunded = await http
      .post(`/contracts/${contractId}/escrow/refund-credit`)
      .set(auth(parentToken))
      .expect(200);
    expect(refunded.body.refundedMinor).toBe(2000);

    const after = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(after.body.creditMinor).toBe(0); // consumed

    // Asking twice must not refund twice.
    const again = await http
      .post(`/contracts/${contractId}/escrow/refund-credit`)
      .set(auth(parentToken))
      .expect(200);
    expect(again.body.refundedMinor).toBe(0);

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);

    // A tutor cannot ask for the family's money back.
    await http
      .post(`/contracts/${contractId}/escrow/refund-credit`)
      .set(auth(teacherToken))
      .expect(403);
  });

  it('does not hand back credit a lesson already taught is still waiting on', async () => {
    // "Refund my credit instead" is parent-facing and self-serve. A lesson
    // delivered near the end of a month is still `logged` when that month's
    // period closes — the dispute window alone is 48h — so its hold reads as
    // ended with money left. Refunding the whole balance takes the tutor's pay
    // for work they did: settlement can then find nothing to draw on.
    const y = new Date().getUTCFullYear();
    const m = new Date().getUTCMonth();
    const start = new Date(Date.UTC(y, m - 2, 1));
    const end = new Date(Date.UTC(y, m - 1, 1));
    const hold = await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 13000, // one GH₵100 lesson delivered + GH₵30 genuinely spare
        currency: 'GHS',
        periodStart: start.toISOString().slice(0, 10),
        periodEnd: end.toISOString().slice(0, 10), // period has ENDED
      }),
    );
    await app.get(LedgerService).post(
      `test:reserve:fund:${hold.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -13000 },
        { account: { type: 'escrow_holding' }, amountMinor: 13000 },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
    const delivered = await seedSession('logged', new Date(Date.UTC(y, m - 2, 20, 10)));

    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    expect(status.body.creditMinor).toBe(3000); // NOT 13000

    const refunded = await http
      .post(`/contracts/${contractId}/escrow/refund-credit`)
      .set(auth(parentToken))
      .expect(200);
    expect(refunded.body.refundedMinor).toBe(3000);

    // The decisive assertion: the lesson can still be paid for.
    await ds
      .getRepository(Session)
      .update({ id: delivered.id }, { status: 'verified', verifiedAt: new Date() });
    const row = await ds.getRepository(Session).findOneByOrFail({ id: delivered.id });
    await app.get(SettlementService).settleSession(row);
    expect((await ds.getRepository(Session).findOneByOrFail({ id: delivered.id })).status).toBe(
      'settled',
    );

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('pays a lesson out of two holds when carried-forward credit cannot cover it alone', async () => {
    // Carrying credit forward EXTENDS the old hold over the new month, and it is
    // the oldest so settlement reaches for it first. `escrow_holds` carries
    // CHECK (released + refunded <= amount), so drawing a whole lesson from a
    // hold holding less than one — a no-show's 70% remainder, say — violates the
    // constraint and the lesson can never settle at all.
    const y = new Date().getUTCFullYear();
    const m = new Date().getUTCMonth();
    const carried = await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 7000, // less than one GH₵100 lesson
        currency: 'GHS',
        periodStart: new Date(Date.UTC(y, m - 4, 1)).toISOString().slice(0, 10),
        periodEnd: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), // carried over
      }),
    );
    const current = await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 3000, // the rest of that lesson
        currency: 'GHS',
        periodStart: new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10),
        periodEnd: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10),
      }),
    );
    await app.get(LedgerService).post(
      `test:split:fund:${carried.id}`,
      [
        { account: { type: 'momo_clearing' }, amountMinor: -10000 },
        { account: { type: 'escrow_holding' }, amountMinor: 10000 },
      ],
      { description: 'test escrow', currency: 'GHS' },
    );
    const lesson = await seedSession('verified', new Date(Date.UTC(y, m - 3, 12, 10)));
    await ds.getRepository(Session).update({ id: lesson.id }, { verifiedAt: new Date() });

    await app
      .get(SettlementService)
      .settleSession(await ds.getRepository(Session).findOneByOrFail({ id: lesson.id }));

    expect((await ds.getRepository(Session).findOneByOrFail({ id: lesson.id })).status).toBe(
      'settled',
    );
    // Drawn oldest first: the carried credit is spent, the rest comes from the month's own hold.
    expect((await ds.getRepository(EscrowHold).findOneByOrFail({ id: carried.id })).releasedMinor).toBe(7000);
    expect((await ds.getRepository(EscrowHold).findOneByOrFail({ id: current.id })).releasedMinor).toBe(3000);

    const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
    expect(rec.body.ok).toBe(true);
  });

  it('lets a parent edit a child, and refuses to delete one with lessons on record', async () => {
    // The Children screen now exposes Edit and Remove, so the guard that stops a
    // parent deleting a child who already has lessons — which would orphan the
    // contract and session history — needs pinning.
    const created = await http
      .post('/parents/me/wards')
      .set(auth(parentToken))
      .send({ fullName: 'Adwoa Mensah', age: 11, levelId: 3, acceptChildDataConsent: true })
      .expect(201);

    // Edit: correcting a name and moving the child up a class.
    const edited = await http
      .put(`/parents/me/wards/${created.body.id}`)
      .set(auth(parentToken))
      .send({ fullName: 'Adwoa Mensah-Boateng', levelId: 4, schoolName: 'Ridge School' })
      .expect(200);
    expect(edited.body.fullName).toBe('Adwoa Mensah-Boateng');
    expect(edited.body.levelId).toBe(4);

    // The edit is recorded: which fields changed, and the class move — but never
    // the child's name or school, which would be a second copy of a minor's data
    // that erasing the child does not reach.
    const edits = () =>
      ds.getRepository(AuditLog).find({ where: { action: 'parent.ward_updated', entityId: created.body.id } });
    const [audit] = await edits();
    expect(audit).toBeTruthy();
    expect(audit.actorId).toBeTruthy();
    const changes = audit.changes as { fields: string[]; levelFrom?: number; levelTo?: number };
    expect([...changes.fields].sort()).toEqual(['fullName', 'levelId', 'schoolName']);
    expect(changes).toMatchObject({ levelFrom: 3, levelTo: 4 });
    expect(JSON.stringify(audit.changes)).not.toMatch(/Adwoa|Mensah|Ridge/);

    // Re-sending the same details is not an edit, and leaves no record of one.
    await http
      .put(`/parents/me/wards/${created.body.id}`)
      .set(auth(parentToken))
      .send({ fullName: 'Adwoa Mensah-Boateng', levelId: 4 })
      .expect(200);
    expect(await edits()).toHaveLength(1);

    // A child with no history can be removed.
    await http.delete(`/parents/me/wards/${created.body.id}`).set(auth(parentToken)).expect(204);
    const after = await http.get('/parents/me/wards').set(auth(parentToken)).expect(200);
    expect(after.body.find((w: { id: string }) => w.id === created.body.id)).toBeFalsy();

    // ...but the child on this suite's live contract cannot be, because removing
    // them would orphan that history.
    await http.delete(`/parents/me/wards/${wardId}`).set(auth(parentToken)).expect(409);
    const still = await http.get('/parents/me/wards').set(auth(parentToken)).expect(200);
    expect(still.body.find((w: { id: string }) => w.id === wardId)).toBeTruthy();

    // And another family cannot touch this child at all.
    await http
      .put(`/parents/me/wards/${wardId}`)
      .set(auth(teacherToken))
      .send({ fullName: 'Not mine' })
      .expect(403);
  });

  it('lets lessons go ahead again once the month is paid', async () => {
    const bounds = new Date();
    const periodStart = new Date(Date.UTC(bounds.getUTCFullYear(), bounds.getUTCMonth(), 1));
    const periodEnd = new Date(Date.UTC(bounds.getUTCFullYear(), bounds.getUTCMonth() + 1, 1));
    // Fund the month directly (the Paystack path is covered in wallet.e2e).
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 100000,
        currency: 'GHS',
        periodStart: periodStart.toISOString().slice(0, 10),
        periodEnd: periodEnd.toISOString().slice(0, 10),
      }),
    );

    const status = await http.get(`/contracts/${contractId}/escrow`).set(auth(parentToken)).expect(200);
    // The hold covers the delivered work and the next lesson: it goes ahead.
    expect(status.body.paused).toBe(false);
    expect(status.body.nextLessonPaid).toBe(true);
    expect(status.body.endsOn).toBeNull();

    await http.post('/admin/scheduler/escrow-billing').set(auth(adminToken)).expect(200);
    const queue = await http.get('/admin/escrow/unfunded').set(auth(adminToken)).expect(200);
    expect(queue.body.find((r: { contractId: string }) => r.contractId === contractId)).toBeFalsy();
  });
});
