import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Booking, Consent, Contract, User, Ward } from '../src/database/entities';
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

    const res = await http.post('/me/account/delete').set(auth(richTeacherToken)).expect(409);
    expect(res.body.blockers.some((b: { code: string }) => b.code === 'wallet_balance')).toBe(true);

    // still active — nothing was scrubbed
    const stillThere = await http.get('/me/data-export').set(auth(richTeacherToken)).expect(200);
    expect(stillThere.body.user.fullName).toBe('Rich Tutor');
  });

  it('refuses deletion while a contract is still live', async () => {
    const check = await http.get('/me/account/deletion-check').set(auth(boundParentToken)).expect(200);
    expect(check.body.canDelete).toBe(false);
    const blocker = check.body.blockers.find((b: { code: string }) => b.code === 'live_contracts');
    expect(blocker).toBeTruthy();
    expect(blocker.count).toBe(1);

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

  it('does not let an admin self-delete', async () => {
    await http.post('/me/account/delete').set(auth(adminToken)).expect(403);
  });

  it('requires authentication', async () => {
    await http.post('/me/account/delete').expect(401);
    await http.get('/me/account/deletion-check').expect(401);
  });
});
