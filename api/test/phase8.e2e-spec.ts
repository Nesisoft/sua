import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { RedisThrottlerStorage } from '../src/common/redis-throttler.storage';
import { RedisService } from '../src/redis/redis.service';
import {
  Booking,
  Consent,
  Contract,
  ContractSubject,
  LedgerAccount,
  Notification,
  Session,
  Subject,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { LedgerService } from '../src/wallet/ledger.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('hardening, compliance & observability (Phase 8)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let parentToken: string;
  let adminToken: string;
  let parentId: string;
  let teacherAId: string;
  let teacherBId: string;

  const balanceOf = async (type: string, ownerId: string | null): Promise<number> => {
    const acct = await ds
      .getRepository(LedgerAccount)
      .createQueryBuilder('a')
      .where('a.account_type = :type', { type })
      .andWhere(ownerId ? 'a.owner_id = :ownerId' : 'a.owner_id IS NULL', { ownerId })
      .getOne();
    return acct?.balanceMinor ?? 0;
  };

  const consent = (userId: string, consentType: string, ward?: string) =>
    ds.getRepository(Consent).save(
      ds.getRepository(Consent).create({
        userId,
        consentType,
        policyVersion: '2026-01-01',
        granted: true,
        onBehalfOfWard: ward ?? null,
      }),
    );

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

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

    const teacherA = await mk('teacher', '+233280000001', 'Tutor A');
    const teacherB = await mk('teacher', '+233280000002', 'Tutor B'); // no consents → coverage gap
    const parent = await mk('parent', '+233280000003', 'Parent');
    const admin = await app.get(UsersService).provisionStaff('+233280000099', 'admin', 'Admin');
    teacherAId = teacherA.id;
    teacherBId = teacherB.id;
    parentId = parent.id;

    // teacher A: profile with encrypted card + a KYC document + a referee (all PII to erase)
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacherAId,
        ghanaCardNumber: 'ENCRYPTED-CIPHERTEXT',
        ghanaCardBlindIndex: 'blind-index-abc',
        bio: 'Experienced maths tutor',
        capability: 'both',
        verificationStatus: 'approved',
        approvedAt: new Date(),
        serviceGeohash5: 'w4xyz',
        serviceRadiusKm: 10,
        languages: ['English'],
      }),
    );
    await ds.getRepository(TeacherDocument).save(
      ds.getRepository(TeacherDocument).create({
        teacherId: teacherAId,
        docType: 'ghana_card_front',
        fileUrl: `uploads/${teacherAId}/card-front`,
        status: 'accepted',
      }),
    );
    await ds.getRepository(TeacherReference).save(
      ds.getRepository(TeacherReference).create({
        teacherId: teacherAId,
        refName: 'Referee One',
        refPhone: '+233240000000',
        relationship: 'Head teacher',
      }),
    );
    await consent(teacherAId, 'terms');
    await consent(teacherAId, 'privacy');
    await consent(teacherAId, 'kyc_processing');

    // parent: profile + ward + consents
    await ds.getRepository(Ward).save(
      ds.getRepository(Ward).create({ parentId, fullName: 'Ama', levelId: 3, schoolName: 'Accra High' }),
    );
    await consent(parentId, 'terms');
    await consent(parentId, 'privacy');
    await consent(parentId, 'child_data');

    // Give teacher A a wallet balance so erasure must preserve the ledger.
    await app.get(LedgerService).post(
      `test:seed:${teacherAId}`,
      [
        { account: { type: 'escrow_holding' }, amountMinor: -5000 },
        { account: { type: 'teacher_wallet', ownerId: teacherAId }, amountMinor: 5000 },
      ],
      { description: 'seed wallet' },
    );

    // A stuck 'open' session (scheduled end well in the past) for the monitor.
    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({ parentId, teacherId: teacherAId, status: 'contract_created', currency: 'GHS', durationMonths: 3, estimatedTotalMinor: 0, bookingFeeMinor: 8000 }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({ bookingId: booking.id, parentId, teacherId: teacherAId, status: 'active', currency: 'GHS', commissionBps: 1500, startDate: new Date().toISOString().slice(0, 10) }),
    );
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({ contractId: contract.id, wardId: (await ds.getRepository(Ward).findOneByOrFail({ parentId })).id, subjectId: subject.id, mode: 'in_person', hourlyRateMinor: 10000, hoursPerSession: 1, sessionsPerWeek: 1 }),
    );
    const past = new Date(Date.now() - 2 * 86_400_000);
    await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId: contract.id,
        contractSubjectId: cs.id,
        teacherId: teacherAId,
        wardId: cs.wardId,
        mode: 'in_person',
        status: 'open',
        scheduledStart: past,
        scheduledEnd: new Date(past.getTime() + 3_600_000),
        openedAt: past,
        amountMinor: 10000,
        currency: 'GHS',
      }),
    );

    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Act 843 data-subject rights', () => {
    it('exports a data subject their own bundle (no Ghana Card plaintext)', async () => {
      const teacherAToken = (await app.get(TokenService).issuePair({ id: teacherAId, role: 'teacher' })).accessToken;
      const res = await http.get('/me/data-export').set(auth(teacherAToken)).expect(200);
      expect(res.body.user.id).toBe(teacherAId);
      expect(res.body.teacherProfile).toBeTruthy();
      expect(res.body.teacherProfile.ghanaCardNumber).toBeUndefined();
      expect(res.body.teacherProfile.ghanaCardBlindIndex).toBeUndefined();
      expect(res.body.consents.length).toBeGreaterThanOrEqual(3);
    });

    it('lets a parent export their wards + consents', async () => {
      const res = await http.get('/me/data-export').set(auth(parentToken)).expect(200);
      expect(res.body.wards.length).toBe(1);
      expect(res.body.consents.some((c: { consentType: string }) => c.consentType === 'child_data')).toBe(true);
    });

    it('reports consent-coverage gaps to an admin', async () => {
      const res = await http.get('/admin/compliance/consent-coverage').set(auth(adminToken)).expect(200);
      const gap = res.body.gaps.find((g: { userId: string }) => g.userId === teacherBId);
      expect(gap).toBeTruthy();
      expect(gap.missing).toEqual(expect.arrayContaining(['terms', 'privacy', 'kyc_processing']));
    });

    it('leads a Privacy Policy withdrawal to closing the account rather than locking the app', async () => {
      // Decision 4B: Sua can't run an account without it, so the withdrawal is
      // closing the account, which the app leads into. A bare withdrawal is refused.
      const res = await http.post('/me/consents/privacy/withdraw').set(auth(parentToken)).expect(409);
      expect(res.body.route).toBe('close_account');
      const after = await http.get('/me/data-export').set(auth(parentToken)).expect(200);
      const privacy = after.body.consents.find((c: { consentType: string }) => c.consentType === 'privacy');
      expect(privacy.withdrawnAt).toBeNull();
    });

    it('erases a user: scrubs PII but preserves the ledger (reconciles to zero)', async () => {
      const res = await http.post(`/admin/compliance/users/${teacherAId}/erase`).set(auth(adminToken)).expect(200);
      expect(res.body.erased).toBe(true);
      expect(res.body.anonymized).toEqual(expect.arrayContaining(['user', 'teacher_profile', 'teacher_documents']));

      const user = await ds.getRepository(User).findOneByOrFail({ id: teacherAId });
      expect(user.fullName).toBeNull();
      expect(user.phoneE164).toBe(`erased:${teacherAId}`);
      expect(user.status).toBe('deactivated');

      const tp = await ds.getRepository(TeacherProfile).findOneByOrFail({ userId: teacherAId });
      expect(tp.ghanaCardNumber).toBeNull();
      expect(tp.ghanaCardBlindIndex).toBeNull();
      expect(tp.bio).toBeNull();

      // KYC document rows gone; referee PII scrubbed.
      expect(await ds.getRepository(TeacherDocument).count({ where: { teacherId: teacherAId } })).toBe(0);
      const ref = await ds.getRepository(TeacherReference).findOneByOrFail({ teacherId: teacherAId });
      expect(ref.refName).toBe('[erased]');

      // Ledger is untouched: the wallet account + balance survive, still reconciled.
      expect(await balanceOf('teacher_wallet', teacherAId)).toBe(5000);
      const rec = await http.get('/admin/reconciliation').set(auth(adminToken)).expect(200);
      expect(rec.body.ok).toBe(true);
    });
  });

  describe('observability & alerting', () => {
    it('detects a stuck session and alerts admins', async () => {
      const res = await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
      expect(res.body.stuckSessions).toBeGreaterThanOrEqual(1);
      const alerts = await ds
        .getRepository(Notification)
        .find({ where: { template: 'ops_stuck_session' } });
      expect(alerts.length).toBeGreaterThanOrEqual(1);
    });

    it('also alerts on a lesson stuck at CLOSED — the state it cannot leave on its own', async () => {
      // `closed` has one exit in the state machine and only the tutor can take
      // it, so it is the worse of the two stuck states — and the monitor used to
      // watch only `open`, which made it the invisible one. Asserted by the
      // specific session id, not a count, so it fails if `closed` is not scanned.
      const contract = await ds.getRepository(Contract).findOneOrFail({ where: { teacherId: teacherAId } });
      const cs = await ds
        .getRepository(ContractSubject)
        .findOneOrFail({ where: { contractId: contract.id } });
      const past = new Date(Date.now() - 3 * 86_400_000);
      const closed = await ds.getRepository(Session).save(
        ds.getRepository(Session).create({
          contractId: contract.id,
          contractSubjectId: cs.id,
          teacherId: teacherAId,
          wardId: cs.wardId,
          mode: 'in_person',
          status: 'closed',
          scheduledStart: past,
          scheduledEnd: new Date(past.getTime() + 3_600_000),
          amountMinor: 10000,
          currency: 'GHS',
        }),
      );

      await http.post('/admin/scheduler/monitor').set(auth(adminToken)).expect(200);
      const alerts = await ds
        .getRepository(Notification)
        .find({ where: { template: 'ops_stuck_session' } });
      expect(
        alerts.some((a) => (a.payload as { sessionId?: string }).sessionId === closed.id),
      ).toBe(true);

      const metrics = await http.get('/admin/metrics').set(auth(adminToken)).expect(200);
      expect(metrics.body.stuckSessions).toBeGreaterThanOrEqual(2);
    });

    it('exposes an ops metrics snapshot', async () => {
      const res = await http.get('/admin/metrics').set(auth(adminToken)).expect(200);
      expect(typeof res.body.completionRate).toBe('number');
      expect(res.body.stuckSessions).toBeGreaterThanOrEqual(1);
      expect(res.body.liveOps).toBeTruthy();
    });
  });

  describe('security hardening', () => {
    it('forbids a non-admin from the KYC verification detail', async () => {
      await http.get(`/admin/verifications/${teacherBId}`).set(auth(parentToken)).expect(403);
    });

    it('rate-limits the public student-join endpoint (429)', async () => {
      let last = 0;
      for (let i = 0; i < 11; i++) {
        const res = await http.post('/sessions/student-join').send({ code: 'nope1234' });
        last = res.status;
      }
      expect(last).toBe(429);
    });

    it('counts rate limits in Redis, not in this process', () => {
      // The test above passes with EITHER storage, so it cannot catch the
      // defect: ThrottlerModule's default is an in-memory Map, which makes every
      // limit per-instance — two API processes would silently allow twice the
      // configured rate, and a restart forgets every counter. Nothing else fails
      // if `storage:` is dropped from app.module, so this asserts the wiring
      // directly. The storage's own behaviour is covered in
      // throttler-storage.e2e-spec.ts.
      expect(app.get(ThrottlerStorage)).toBeInstanceOf(RedisThrottlerStorage);
    });

    it('rate-limits per caller, not per proxy', async () => {
      // The bucket key is `req.ip`. With no trusted hops that resolved to the
      // edge for everyone, so this limiter was one platform-wide cap and a
      // single busy client 429'd the whole platform — proved at the time by
      // four requests from four addresses producing ONE key with four hits.
      //
      // Asserted on the hit counts, not just the key count: two keys could also
      // mean the callers were split the wrong way.
      const redis = app.get(RedisService);
      for (const k of await redis.client.keys('throttle:*')) await redis.client.del(k);

      await http.get('/support').set('X-Forwarded-For', '203.0.113.1').expect(200);
      await http.get('/support').set('X-Forwarded-For', '203.0.113.2').expect(200);
      await http.get('/support').set('X-Forwarded-For', '203.0.113.1').expect(200);

      const keys = await redis.client.keys('throttle:*');
      const counts = (await Promise.all(keys.map((k) => redis.client.get(k))))
        .map(Number)
        .sort();
      expect(counts).toEqual([1, 2]); // the repeat caller shares its own bucket
    });

    it('does not spend a Redis round trip on health checks', async () => {
      // Render polls the health path every few seconds and the interval is not
      // configurable, so on a global Redis-backed guard that was ~17k commands a
      // day before a single user existed.
      //
      // The sharper reason is correctness: there is nothing here to limit. It
      // was sharper still before TRUST_PROXY_HOPS was set, when every caller
      // shared ONE bucket keyed on the edge proxy and the prober alone spent
      // ~12 of the global 60/min — pushed over, the health check 429s, and
      // Render restarts a service whose health check fails for 60s.
      // Asserted by counting keys rather than by reading the decorator,
      // because the decorator being present is not the same as the guard
      // actually skipping.
      const redis = app.get(RedisService);
      const before = (await redis.client.keys('throttle:*')).length;

      for (let i = 0; i < 5; i += 1) {
        await http.get('/health').expect(200);
      }

      expect((await redis.client.keys('throttle:*')).length).toBe(before);
    });
  });
});
