import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  Contract,
  ContractSubject,
  EscrowHold,
  LedgerAccount,
  Notification,
  Payment,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * Money Sua owes back to parents.
 *
 * The defect this closes: five paths credited the `refund_clearing` ledger
 * account, and `refund_clearing` is a platform singleton with `owner_id NULL` —
 * so the books recorded THAT money was owed but never TO WHOM. There was no
 * queue, no phone number to send MoMo to, and nothing told the family. A refund
 * could sit unpaid forever while reconciliation still read green, because the
 * ledger balances whether or not anyone is actually paid.
 */
describe('refunds owed to parents', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let parentToken: string;
  let teacherToken: string;
  let adminToken: string;
  let contractId: string;
  let parentId: string;

  const balanceOf = async (type: string): Promise<number> => {
    const acct = await ds
      .getRepository(LedgerAccount)
      .findOne({ where: { accountType: type as never, currency: 'GHS' } });
    return acct?.balanceMinor ?? 0;
  };

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233293000001',
        fullName: 'Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacher.id,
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
        fullName: 'Ama Parent',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Kofi', levelId: 3 }));
    const admin = await app.get(UsersService).provisionStaff('+233293000099', 'admin', 'Admin');

    teacherToken = (await tokens.issuePair({ id: teacher.id, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;

    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId: teacher.id,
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
        teacherId: teacher.id,
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: admin.user.id,
      }),
    );
    contractId = contract.id;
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
    );
    // A funded month with nothing released — the shape an escrow refund acts on.
    await ds.getRepository(EscrowHold).save(
      ds.getRepository(EscrowHold).create({
        contractId,
        amountMinor: 40_000,
        releasedMinor: 0,
        refundedMinor: 0,
        currency: 'GHS',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      }),
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('turns an escrow refund into a NAMED obligation with the parent’s number', async () => {
    // Before: nothing owed, and refund_clearing is flat.
    const before = await http.get('/admin/refunds').set(auth(adminToken)).expect(200);
    expect(before.body).toHaveLength(0);

    await http
      .post(`/admin/contracts/${contractId}/escrow-refund`)
      .set(auth(adminToken))
      .expect(200);

    const res = await http.get('/admin/refunds').set(auth(adminToken)).expect(200);
    expect(res.body).toHaveLength(1);
    const refund = res.body[0];
    expect(refund.amountMinor).toBe(40_000);
    expect(refund.status).toBe('pending');
    expect(refund.reason).toBe('escrow_cancelled');
    expect(refund.parentId).toBe(parentId);
    // The whole point for ops: you cannot send mobile money to a UUID.
    expect(refund.parentName).toBe('Ama Parent');
    expect(refund.parentPhoneE164).toBe('+233293000002');

    // The money really is sitting in refund_clearing waiting to go out.
    expect(await balanceOf('refund_clearing')).toBe(40_000);
  });

  it('tells the family a refund is coming', async () => {
    const notes = await ds
      .getRepository(Notification)
      .find({ where: { userId: parentId, template: 'refund_owed' } });
    expect(notes.length).toBeGreaterThan(0);
  });

  it('lets the parent see what they are owed without asking', async () => {
    const res = await http.get('/me/refunds').set(auth(parentToken)).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].amountMinor).toBe(40_000);
    expect(res.body[0].status).toBe('pending');
  });

  it('reports the queue as agreeing with the ledger', async () => {
    const res = await http.get('/admin/refunds/summary').set(auth(adminToken)).expect(200);
    expect(res.body.owedCount).toBe(1);
    expect(res.body.owedMinor).toBe(40_000);
    expect(res.body.ledgerBalanceMinor).toBe(40_000);
    // The number that proves the worklist is complete rather than merely plausible.
    expect(res.body.driftMinor).toBe(0);
  });

  it('discharges the debt when ops records the transfer, and stays idempotent', async () => {
    const owed = (await http.get('/admin/refunds').set(auth(adminToken)).expect(200)).body[0];

    const paid = await http
      .post(`/admin/refunds/${owed.id}/mark-paid`)
      .set(auth(adminToken))
      .send({ providerRef: 'MOMO-REF-001', channel: 'mtn_momo', note: 'Sent by ops' })
      .expect(200);
    expect(paid.body.status).toBe('success');
    expect(paid.body.paidRef).toBe('MOMO-REF-001');

    // refund_clearing → momo_clearing, mirroring a teacher payout exactly.
    expect(await balanceOf('refund_clearing')).toBe(0);
    expect(await balanceOf('momo_clearing')).toBe(40_000);

    // A double-click must not pay twice.
    await http
      .post(`/admin/refunds/${owed.id}/mark-paid`)
      .set(auth(adminToken))
      .send({ providerRef: 'MOMO-REF-001' })
      .expect(200);
    expect(await balanceOf('refund_clearing')).toBe(0);
    expect(await balanceOf('momo_clearing')).toBe(40_000);

    // It leaves the worklist, and the family is told.
    const left = await http.get('/admin/refunds').set(auth(adminToken)).expect(200);
    expect(left.body).toHaveLength(0);
    const notes = await ds
      .getRepository(Notification)
      .find({ where: { userId: parentId, template: 'refund_paid' } });
    expect(notes.length).toBeGreaterThan(0);
  });

  it('never owes the same family twice for one refund', async () => {
    // The escrow refund is idempotent on the hold, so re-running it must not
    // create a second obligation — the settlement sweeps retry by design.
    await http
      .post(`/admin/contracts/${contractId}/escrow-refund`)
      .set(auth(adminToken))
      .expect(200);
    const rows = await ds
      .getRepository(Payment)
      .find({ where: { parentId, paymentType: 'refund' } });
    expect(rows).toHaveLength(1);
  });

  it('keeps the queue away from non-admins', async () => {
    await http.get('/admin/refunds').set(auth(parentToken)).expect(403);
    await http.get('/admin/refunds').set(auth(teacherToken)).expect(403);
    await http.get('/me/refunds').set(auth(teacherToken)).expect(403);
    await http.get('/admin/refunds').expect(401);
  });
});
