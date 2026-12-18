import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Booking, Consent, Contract, Dispute, PayoutPreference, User, Ward } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * Self-serve account deletion (Apple 5.1.1(v) / Play data-deletion).
 * The guards refuse deletion while money or obligations are outstanding; a clean
 * account erases to an anonymized tombstone and is signed out immediately.
 */
describe('self-serve account deletion', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let cleanParentToken: string;
  let cleanParentId: string;
  let richTeacherToken: string;
  let richTeacherId: string;
  let boundParentToken: string;
  let adminToken: string;
  let liveContractId: string;

  const mk = (role: 'parent' | 'teacher', phone: string, name: string) =>
    ds.getRepository(User).save(
      ds.getRepository(User).create({
        role,
        phoneE164: phone,
        fullName: name,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    // (1) a clean parent — a ward + consents, but no contracts and no money
    const cleanParent = await mk('parent', '+233281000001', 'Clean Parent');
    cleanParentId = cleanParent.id;
    await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: cleanParentId, fullName: 'Ama', levelId: 3 }));
    await ds.getRepository(Consent).save(
      ds.getRepository(Consent).create({
        userId: cleanParentId,
        consentType: 'privacy',
        policyVersion: '2026-01-01',
        granted: true,
      }),
    );

    // (2) a teacher holding unwithdrawn earnings
    const richTeacher = await mk('teacher', '+233281000002', 'Rich Tutor');
    richTeacherId = richTeacher.id;
    await app.get(LedgerService).post(
      `test:seed:${richTeacher.id}`,
      [
        { account: { type: 'escrow_holding' }, amountMinor: -7500 },
        { account: { type: 'teacher_wallet', ownerId: richTeacher.id }, amountMinor: 7500 },
      ],
      { description: 'seed wallet' },
    );

    // (3) a parent bound to a live (trial) contract
    const boundParent = await mk('parent', '+233281000003', 'Bound Parent');
    const contractTeacher = await mk('teacher', '+233281000004', 'Contract Tutor');
    const admin = await app.get(UsersService).provisionStaff('+233281000099', 'admin', 'Admin');
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: boundParent.id,
        teacherId: contractTeacher.id,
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
        parentId: boundParent.id,
        teacherId: contractTeacher.id,
        status: 'trial',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: admin.user.id,
      }),
    );
    liveContractId = contract.id;

    cleanParentToken = (await tokens.issuePair({ id: cleanParentId, role: 'parent' })).accessToken;
    richTeacherToken = (await tokens.issuePair({ id: richTeacher.id, role: 'teacher' })).accessToken;
    boundParentToken = (await tokens.issuePair({ id: boundParent.id, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('refuses deletion while earnings are still in the wallet', async () => {
    const check = await http.get('/me/account/deletion-check').set(auth(richTeacherToken)).expect(200);
    expect(check.body.canDelete).toBe(false);
    const blocker = check.body.blockers.find((b: { code: string }) => b.code === 'wallet_balance');
    expect(blocker).toBeTruthy();
    expect(blocker.amountMinor).toBe(7500);
    // Theirs to clear: withdraw and come back.
    expect(blocker.resolution).toBe('you');

    const res = await http.post('/me/account/delete').set(auth(richTeacherToken)).expect(409);
    expect(res.body.blockers.some((b: { code: string }) => b.code === 'wallet_balance')).toBe(true);

    // still active — nothing was scrubbed
    const stillThere = await http.get('/me/data-export').set(auth(richTeacherToken)).expect(200);
    expect(stillThere.body.user.fullName).toBe('Rich Tutor');
  });

  it('shows an admin what an erasure would skip, before they erase', async () => {
    // The admin erase path bypasses these checks on purpose (it is how a stuck
    // account is closed), so the console reads them first. A request that came
    // in through the website would otherwise be erased with money still owed.
    const res = await http
      .get(`/admin/compliance/users/${richTeacherId}/deletion-check`)
      .set(auth(adminToken))
      .expect(200);
    expect(res.body.canDelete).toBe(false);
    const wallet = res.body.blockers.find((b: { code: string }) => b.code === 'wallet_balance');
    expect(wallet?.amountMinor).toBe(7500);

    // A typo is not "nothing in the way".
    await http
      .get('/admin/compliance/users/00000000-0000-4000-8000-000000000999/deletion-check')
      .set(auth(adminToken))
      .expect(404);
    await http
      .get(`/admin/compliance/users/${richTeacherId}/deletion-check`)
      .set(auth(cleanParentToken))
      .expect(403);
  });

  it('refuses deletion while a contract is still live', async () => {
    const check = await http.get('/me/account/deletion-check').set(auth(boundParentToken)).expect(200);
    expect(check.body.canDelete).toBe(false);
    const blocker = check.body.blockers.find((b: { code: string }) => b.code === 'live_contracts');
    expect(blocker).toBeTruthy();
    expect(blocker.count).toBe(1);
    expect(blocker.resolution).toBe('you');

    await http.post('/me/account/delete').set(auth(boundParentToken)).expect(409);
  });

  it('allows deletion once the contract is no longer live', async () => {
    await ds.getRepository(Contract).update({ id: liveContractId }, { status: 'completed' });
    const check = await http.get('/me/account/deletion-check').set(auth(boundParentToken)).expect(200);
    expect(check.body.canDelete).toBe(true);
    expect(check.body.blockers).toEqual([]);

    await http.post('/me/account/delete').set(auth(boundParentToken)).expect(200);

    // the contract row survives the erasure (books still reconcile)
    const contract = await ds.getRepository(Contract).findOne({ where: { id: liveContractId } });
    expect(contract).toBeTruthy();
  });

  it('erases a clean account: scrubs PII, deactivates, and signs the user out', async () => {
    const check = await http.get('/me/account/deletion-check').set(auth(cleanParentToken)).expect(200);
    expect(check.body.canDelete).toBe(true);

    const res = await http.post('/me/account/delete').set(auth(cleanParentToken)).expect(200);
    expect(res.body.erased).toBe(true);
    expect(res.body.anonymized).toEqual(expect.arrayContaining(['user', 'wards']));

    const user = await ds.getRepository(User).findOneOrFail({ where: { id: cleanParentId } });
    expect(user.fullName).toBeNull();
    expect(user.status).toBe('deactivated');
    expect(user.phoneE164).toBe(`erased:${cleanParentId}`);

    const ward = await ds.getRepository(Ward).findOneOrFail({ where: { parentId: cleanParentId } });
    expect(ward.fullName).toBe('[erased]');

    const consent = await ds
      .getRepository(Consent)
      .findOneOrFail({ where: { userId: cleanParentId, consentType: 'privacy' } });
    expect(consent.withdrawnAt).not.toBeNull();

    // the existing token is now rejected (JWT guard re-validates user status)
    await http.get('/me/data-export').set(auth(cleanParentToken)).expect(401);
  });

  it('does not tell someone to resolve a dispute only the other party can withdraw', async () => {
    // The dead end this closes. Withdrawing is raiser-only (DisputesService
    // .withdraw 403s anyone else) and nothing times a dispute out, so one the
    // OTHER party opened blocks deletion forever — while the dialog said
    // "please resolve the following" and never mentioned that an admin can
    // finish it. A right you cannot exercise, and are not told how to, is not a
    // right.
    //
    // Self-contained fixtures: the shared bound-parent is erased by an earlier
    // case in this file, and Jest runs `it` blocks in declaration order.
    const parent = await mk('parent', '+233281000005', 'Disputed Parent');
    const tutor = await mk('teacher', '+233281000006', 'Disputing Tutor');
    const token = (await app.get(TokenService).issuePair({ id: parent.id, role: 'parent' })).accessToken;
    const disputeBooking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: parent.id,
        teacherId: tutor.id,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 1,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 8000,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: disputeBooking.id,
        parentId: parent.id,
        teacherId: tutor.id,
        status: 'completed', // isolate the dispute as the only blocker
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
      }),
    );
    const dispute = await ds.getRepository(Dispute).save(
      ds.getRepository(Dispute).create({
        contractId: contract.id,
        raisedBy: tutor.id, // the TUTOR raised it, not this parent
        raisedRole: 'teacher',
        status: 'open',
        reason: 'Session not as agreed',
      }),
    );

    const theirs = await http.get('/me/account/deletion-check').set(auth(token)).expect(200);
    const blocked = theirs.body.blockers.find((b: { code: string }) => b.code === 'open_disputes');
    expect(blocked).toBeTruthy();
    expect(blocked.resolution).toBe('support');
    expect(blocked.message).toMatch(/Only Sua can close it/);
    await http.post('/me/account/delete').set(auth(token)).expect(409);

    // The same dispute raised by THIS person is genuinely theirs to withdraw,
    // so it must not be labelled as needing support.
    dispute.raisedBy = parent.id;
    dispute.raisedRole = 'parent';
    await ds.getRepository(Dispute).save(dispute);
    const mine = await http.get('/me/account/deletion-check').set(auth(token)).expect(200);
    const own = mine.body.blockers.find((b: { code: string }) => b.code === 'open_disputes');
    expect(own.resolution).toBe('you');
    expect(own.message).toMatch(/Withdraw it/);

    // Support really can finish it — the admin erase path bypasses the blockers,
    // which is what makes the "we'll do it for you" promise true rather than a
    // way of saying no politely.
    await http
      .post(`/admin/compliance/users/${parent.id}/erase`)
      .set(auth(adminToken))
      .send({ reason: 'User asked support to complete deletion' })
      .expect(200);
    const erased = await ds.getRepository(User).findOneOrFail({ where: { id: parent.id } });
    expect(erased.status).toBe('deactivated');
  });

  it("forgets a tutor's saved mobile money number", async () => {
    const tutor = await mk('teacher', '+233281000077', 'Momo Tutor');
    await ds.getRepository(PayoutPreference).save(
      ds.getRepository(PayoutPreference).create({
        teacherId: tutor.id,
        momoNumber: '+233244000077',
        momoChannel: 'mtn_momo',
        autoWithdraw: true,
      }),
    );
    const res = await http
      .post(`/admin/compliance/users/${tutor.id}/erase`)
      .set(auth(adminToken))
      .expect(200);
    expect(res.body.anonymized).toContain('payout_preferences');
    const pref = await ds.getRepository(PayoutPreference).findOneOrFail({ where: { teacherId: tutor.id } });
    expect(pref.momoNumber).toBeNull();
    expect(pref.autoWithdraw).toBe(false);
  });

  it('does not let an admin self-delete', async () => {
    await http.post('/me/account/delete').set(auth(adminToken)).expect(403);
  });

  it('requires authentication', async () => {
    await http.post('/me/account/delete').expect(401);
    await http.get('/me/account/deletion-check').expect(401);
  });
});
