import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSubject,
  Notification,
  ProgressSummary,
  Session,
  SessionLog,
  Subject,
  TeacherProfile,
  User,
  UserDevice,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { PUSH_SENDER, PushTokenRevoked, type PushMessage, type PushSender, type PushTarget } from '../src/comms/push/push-sender';
import { SMS_SENDER } from '../src/comms/sms/sms-sender';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const pushCalls: { token: string; message: PushMessage }[] = [];
const smsCalls: { to: string; body: string }[] = [];

// `implements PushSender` on purpose: a useValue fake is the one way a sender can
// skip the interface, and the dispatcher now reads `platforms` off it.
class FakePush implements PushSender {
  readonly name = 'fake';
  readonly platforms = ['android', 'web'];
  async send(target: PushTarget, message: PushMessage) {
    // A token the gateway calls dead, so the dispatcher's clean-up runs against
    // the real repository.
    if (target.token.startsWith('fcm_dead')) throw new PushTokenRevoked('UNREGISTERED');
    pushCalls.push({ token: target.token, message });
    return { providerRef: `push_${pushCalls.length}` };
  }
}
class FakeSms {
  readonly name = 'fake';
  async send(to: string, body: string) {
    smsCalls.push({ to, body });
    return { providerRef: `sms_${smsCalls.length}` };
  }
}

describe('comms & notifications (Phase 6)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let parentToken: string;
  let teacherToken: string;
  let otherParentToken: string;
  let adminToken: string;

  let teacherId: string;
  let contractId: string;
  let contractSubjectId: string;
  let wardId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([
      { provide: PUSH_SENDER, useValue: new FakePush() },
      { provide: SMS_SENDER, useValue: new FakeSms() },
    ]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    const mkUser = (role: 'parent' | 'teacher', phone: string, name: string) =>
      ds.getRepository(User).save(
        ds.getRepository(User).create({
          role,
          phoneE164: phone,
          fullName: name,
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );

    const teacher = await mkUser('teacher', '+233260000001', 'Tutor');
    const parent = await mkUser('parent', '+233260000002', 'Parent');
    const otherParent = await mkUser('parent', '+233260000003', 'Other Parent');
    const admin = await app.get(UsersService).provisionStaff('+233260000099', 'admin', 'Admin');
    teacherId = teacher.id;

    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: parent.id, fullName: 'Ama', levelId: 3 }));
    wardId = ward.id;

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
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
      }),
    );
    contractId = contract.id;

    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
    contractSubjectId = (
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

    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    otherParentToken = (await tokens.issuePair({ id: otherParent.id, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('masked messaging', () => {
    it('redacts a phone number in a parent→teacher message', async () => {
      const res = await http
        .post(`/contracts/${contractId}/messages`)
        .set(auth(parentToken))
        .send({ body: 'Please call me on 0241234567 to reschedule' })
        .expect(201);
      expect(res.body.body).not.toContain('0241234567');
      expect(res.body.body).toContain('••••');
    });

    it('lets the teacher read the thread and see the redacted body', async () => {
      const res = await http
        .get(`/contracts/${contractId}/messages`)
        .set(auth(teacherToken))
        .expect(200);
      expect(res.body.messages).toHaveLength(1);
      expect(res.body.messages[0].body).not.toContain('0241234567');
    });

    it('records a message_received notification for the counterparty', async () => {
      const notes = await ds
        .getRepository(Notification)
        .find({ where: { userId: teacherId, template: 'message_received' } });
      expect(notes.length).toBeGreaterThanOrEqual(1);
    });

    it('enriches the conversation list with the counterpart display name', async () => {
      const asParent = await http.get('/me/conversations').set(auth(parentToken)).expect(200);
      expect(asParent.body.find((c: { contractId: string }) => c.contractId === contractId).counterpartName).toBe('Tutor');

      const asTeacher = await http.get('/me/conversations').set(auth(teacherToken)).expect(200);
      expect(asTeacher.body.find((c: { contractId: string }) => c.contractId === contractId).counterpartName).toBe('Parent');
    });

    it('shows the tutor\u2019s approved photo on the parent\u2019s inbox row, and never a pending one', async () => {
      const profiles = ds.getRepository(TeacherProfile);
      await profiles.save(
        profiles.create({
          userId: teacherId,
          capability: 'both',
          verificationStatus: 'approved',
          ratingAvg: 0,
          completedSessions: 0,
          serviceRadiusKm: 10,
          languages: ['English'],
          pendingPhotoKey: `uploads/${teacherId}/pending.jpg`,
          pendingPhotoContentType: 'image/jpeg',
          pendingPhotoAt: new Date(),
        }),
      );
      const row = async (token: string) => {
        const res = await http.get('/me/conversations').set(auth(token)).expect(200);
        return res.body.find((c: { contractId: string }) => c.contractId === contractId);
      };

      // Awaiting review \u2014 not reachable from here either.
      expect((await row(parentToken)).counterpartPhotoUrl).toBeNull();

      await profiles.update(
        { userId: teacherId },
        { photoKey: `uploads/${teacherId}/live.jpg`, photoContentType: 'image/jpeg' },
      );
      expect((await row(parentToken)).counterpartPhotoUrl).toMatch(
        new RegExp(`^https?://[^/]+/teachers/${teacherId}/photo$`),
      );

      // The tutor's own inbox: the counterpart is a PARENT, and parents have no
      // photo, so the row keeps its glyph. Design, not a gap.
      expect((await row(teacherToken)).counterpartPhotoUrl).toBeNull();
    });

    it('rejects a non-party (403)', async () => {
      await http
        .get(`/contracts/${contractId}/messages`)
        .set(auth(otherParentToken))
        .expect(403);
    });

    it('lets an admin read the thread and writes an audit row', async () => {
      const res = await http
        .get(`/admin/conversations/${contractId}/messages`)
        .set(auth(adminToken))
        .expect(200);
      expect(res.body.messages.length).toBeGreaterThanOrEqual(1);
      const audits = await ds
        .getRepository(AuditLog)
        .find({ where: { action: 'conversation.read', entityType: 'conversations' } });
      expect(audits.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('notification fan-out', () => {
    beforeEach(() => {
      pushCalls.length = 0;
      smsCalls.length = 0;
    });

    it('delivers a critical notification via push when a device token is registered', async () => {
      await http
        .put('/me/devices')
        .set(auth(teacherToken))
        .send({ platform: 'android', pushToken: 'fcm_tok_teacher' })
        .expect(204);
      await ds.getRepository(Notification).save(
        ds
          .getRepository(Notification)
          .create({ userId: teacherId, template: 'session_reminder', payload: {}, channel: 'in_app', status: 'queued' }),
      );

      const res = await http
        .post('/admin/scheduler/dispatch-notifications')
        .set(auth(adminToken))
        .expect(200);
      expect(res.body.pushed).toBeGreaterThanOrEqual(1);
      expect(pushCalls.some((c) => c.token === 'fcm_tok_teacher')).toBe(true);
    });

    it('keeps pushing to the Android phone after the tutor adds an iPhone', async () => {
      // The real query, against the real repository — the unit test's fake reads
      // TypeORM's `In` internals, so only this proves the filter actually runs in
      // SQL. Registered LAST and therefore the newest device row: before the
      // platform filter this one won, and every push went to FCM with an APNs
      // token the gateway cannot use.
      await http
        .put('/me/devices')
        .set(auth(teacherToken))
        .send({ platform: 'ios', pushToken: 'apns_tok_teacher' })
        .expect(204);
      await ds.getRepository(Notification).save(
        ds
          .getRepository(Notification)
          .create({ userId: teacherId, template: 'session_reminder', payload: {}, channel: 'in_app', status: 'queued' }),
      );

      await http.post('/admin/scheduler/dispatch-notifications').set(auth(adminToken)).expect(200);

      expect(pushCalls.some((c) => c.token === 'fcm_tok_teacher')).toBe(true);
      expect(pushCalls.some((c) => c.token === 'apns_tok_teacher')).toBe(false);
    });

    it('forgets a dead token and reaches the phone the family still has', async () => {
      const other = await ds.getRepository(User).findOneOrFail({ where: { phoneE164: '+233260000003' } });
      const devices = ds.getRepository(UserDevice);
      await devices.save([
        devices.create({ userId: other.id, platform: 'android', pushToken: 'fcm_alive_other', lastSeenAt: new Date('2026-01-01T00:00:00Z') }),
        // Seen more recently, so tried first — but the app was uninstalled.
        devices.create({ userId: other.id, platform: 'android', pushToken: 'fcm_dead_other', lastSeenAt: new Date('2026-06-01T00:00:00Z') }),
      ]);
      await ds.getRepository(Notification).save(
        ds
          .getRepository(Notification)
          .create({ userId: other.id, template: 'session_reminder', payload: {}, channel: 'in_app', status: 'queued' }),
      );

      await http.post('/admin/scheduler/dispatch-notifications').set(auth(adminToken)).expect(200);

      expect(pushCalls.some((c) => c.token === 'fcm_alive_other')).toBe(true);
      const left = await devices.find({ where: { userId: other.id } });
      expect(left.map((d) => d.pushToken)).toEqual(['fcm_alive_other']);
      // Leave the family as the next case expects: no phone at all.
      await devices.delete({ userId: other.id });
    });

    it('falls back to SMS for a critical alert when push is unavailable', async () => {
      // otherParent has no registered device.
      const other = await ds.getRepository(User).findOneOrFail({ where: { phoneE164: '+233260000003' } });
      await ds.getRepository(Notification).save(
        ds
          .getRepository(Notification)
          .create({ userId: other.id, template: 'teacher_no_show', payload: {}, channel: 'in_app', status: 'queued' }),
      );

      const res = await http
        .post('/admin/scheduler/dispatch-notifications')
        .set(auth(adminToken))
        .expect(200);
      expect(res.body.smsFallback).toBeGreaterThanOrEqual(1);
      expect(smsCalls.some((c) => c.to === '+233260000003')).toBe(true);
    });

    it('exposes the notification inbox', async () => {
      const res = await http.get('/me/notifications').set(auth(teacherToken)).expect(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('a phone signed out of an account stops receiving it', () => {
    // Each case mints its own users and tokens: revoking a refresh token or
    // taking a phone over must not reach into the fixtures the other suites use.
    let issue: TokenService;
    let seq = 0;
    const mint = async () => {
      seq += 1;
      const user = await ds.getRepository(User).save(
        ds.getRepository(User).create({
          role: 'parent',
          phoneE164: `+23326100${String(seq).padStart(4, '0')}`,
          fullName: `Phone Owner ${seq}`,
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );
      const pair = await issue.issuePair({ id: user.id, role: 'parent' });
      return { user, access: pair.accessToken, refresh: pair.refreshToken };
    };
    const register = (access: string, pushToken: string) =>
      http.put('/me/devices').set(auth(access)).send({ platform: 'android', pushToken }).expect(204);
    const devicesOf = async (userId: string) =>
      (await ds.getRepository(UserDevice).find({ where: { userId } })).map((d) => d.pushToken).sort();
    const alert = (userId: string) =>
      ds.getRepository(Notification).save(
        ds
          .getRepository(Notification)
          .create({ userId, template: 'teacher_no_show', payload: {}, channel: 'in_app', status: 'queued' }),
      );
    const dispatch = () => http.post('/admin/scheduler/dispatch-notifications').set(auth(adminToken)).expect(200);

    beforeAll(() => {
      issue = app.get(TokenService);
    });
    beforeEach(() => {
      pushCalls.length = 0;
      smsCalls.length = 0;
    });

    it('signing out unregisters the phone, so the next alert goes by SMS instead', async () => {
      const a = await mint();
      await register(a.access, 'fcm_signout_a');
      // Before: the phone receives the account's alerts.
      await alert(a.user.id);
      await dispatch();
      expect(pushCalls.some((c) => c.token === 'fcm_signout_a')).toBe(true);

      await http
        .post('/auth/logout')
        .set(auth(a.access))
        .send({ refreshToken: a.refresh, pushToken: 'fcm_signout_a' })
        .expect(204);
      expect(await devicesOf(a.user.id)).toEqual([]);

      // After: nothing more reaches that phone. A critical alert still reaches the
      // person, by SMS to their own number rather than to whoever holds the phone.
      pushCalls.length = 0;
      await alert(a.user.id);
      await dispatch();
      expect(pushCalls.some((c) => c.token === 'fcm_signout_a')).toBe(false);
      expect(smsCalls.some((c) => c.to === a.user.phoneE164)).toBe(true);
    });

    it('can only unregister the caller’s own phone', async () => {
      const a = await mint();
      const b = await mint();
      await register(b.access, 'fcm_owner_b');
      // a names b's token. The server scopes the delete to the signed-in caller,
      // so naming someone else's phone does nothing to it.
      await http
        .post('/auth/logout')
        .set(auth(a.access))
        .send({ refreshToken: a.refresh, pushToken: 'fcm_owner_b' })
        .expect(204);
      expect(await devicesOf(b.user.id)).toEqual(['fcm_owner_b']);
    });

    it('still signs out a build that does not send the token', async () => {
      const a = await mint();
      await register(a.access, 'fcm_old_build');
      await http.post('/auth/logout').set(auth(a.access)).send({ refreshToken: a.refresh }).expect(204);
      // The session ended...
      await http.post('/auth/refresh').send({ refreshToken: a.refresh }).expect(401);
      // ...and the phone stays registered until the next account takes it over.
      expect(await devicesOf(a.user.id)).toEqual(['fcm_old_build']);
    });

    it('the next account to register a phone takes it over, and only that phone', async () => {
      const a = await mint();
      const b = await mint();
      await register(a.access, 'fcm_shared_phone');
      await register(a.access, 'fcm_a_tablet');
      // b signs in on a's old phone. a never signed out from it (an old build, or
      // offline), which is exactly the case sign-out alone cannot cover.
      await register(b.access, 'fcm_shared_phone');
      await register(b.access, 'fcm_shared_phone'); // idempotent for its new owner
      expect(await devicesOf(a.user.id)).toEqual(['fcm_a_tablet']);
      expect(await devicesOf(b.user.id)).toEqual(['fcm_shared_phone']);

      // So a's alerts reach a's own tablet and never the phone b now holds.
      await alert(a.user.id);
      await dispatch();
      expect(pushCalls.some((c) => c.token === 'fcm_a_tablet')).toBe(true);
      expect(pushCalls.some((c) => c.token === 'fcm_shared_phone')).toBe(false);
    });

    it('deleting an account removes its phones', async () => {
      const a = await mint();
      await register(a.access, 'fcm_erased');
      const res = await http
        .post(`/admin/compliance/users/${a.user.id}/erase`)
        .set(auth(adminToken))
        .expect(200);
      expect(res.body.anonymized).toContain('user_devices');
      expect(await devicesOf(a.user.id)).toEqual([]);
    });
  });

  describe('USSD (tier-3)', () => {
    beforeAll(async () => {
      // A future scheduled session so "next session" resolves for the parent.
      await ds.getRepository(Session).save(
        ds.getRepository(Session).create({
          contractId,
          contractSubjectId,
          teacherId,
          wardId,
          mode: 'in_person',
          status: 'scheduled',
          scheduledStart: new Date(Date.now() + 86_400_000),
          scheduledEnd: new Date(Date.now() + 90_000_000),
          amountMinor: 10000,
          currency: 'GHS',
        }),
      );
    });

    it('returns a session status for a registered caller', async () => {
      const sessionId = 'ussd-sess-1';
      const init = await http
        .post('/ussd')
        .send({ sessionId, msisdn: '233260000002', type: 'Initiation' })
        .expect(200);
      expect(init.body.type).toBe('Response');
      expect(init.body.message).toContain('Next session');

      const next = await http
        .post('/ussd')
        .send({ sessionId, msisdn: '233260000002', type: 'Response', message: '1' })
        .expect(200);
      expect(next.body.message.toLowerCase()).toContain('session');
    });

    it('tells an unregistered number it is not on Sua', async () => {
      const res = await http
        .post('/ussd')
        .send({ sessionId: 'ussd-x', msisdn: '233555555555', type: 'Initiation' })
        .expect(200);
      expect(res.body.type).toBe('Release');
      expect(res.body.message).toContain('not registered');
    });
  });

  describe('monthly progress summary', () => {
    it('generates a summary from the previous month’s verified sessions', async () => {
      // Two verified sessions dated in the previous calendar month + logs.
      const now = new Date();
      const prevMonth15 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 10));
      const sRepo = ds.getRepository(Session);
      const base = {
        contractId,
        contractSubjectId,
        teacherId,
        wardId,
        mode: 'in_person' as const,
        status: 'verified' as const,
        scheduledStart: prevMonth15,
        scheduledEnd: new Date(prevMonth15.getTime() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
        verifiedAt: prevMonth15,
      };
      const s1 = await sRepo.save(sRepo.create(base));
      const s2 = await sRepo.save(sRepo.create(base));
      const lRepo = ds.getRepository(SessionLog);
      await lRepo.save(lRepo.create({ sessionId: s1.id, topicsCovered: 'Fractions', engagement: 3, homework: 'Ex 4' }));
      await lRepo.save(lRepo.create({ sessionId: s2.id, topicsCovered: 'Decimals', engagement: 2, homework: null }));

      const gen = await http.post('/admin/scheduler/progress').set(auth(adminToken)).expect(200);
      expect(gen.body.generated).toBeGreaterThanOrEqual(1);

      const rows = await ds.getRepository(ProgressSummary).find({ where: { contractId, wardId } });
      expect(rows).toHaveLength(1);
      expect(rows[0].sessionsCompleted).toBe(2);
      expect(Number(rows[0].avgEngagement)).toBeCloseTo(2.5);
    });

    it('is idempotent (re-run updates, does not duplicate)', async () => {
      await http.post('/admin/scheduler/progress').set(auth(adminToken)).expect(200);
      const rows = await ds.getRepository(ProgressSummary).find({ where: { contractId, wardId } });
      expect(rows).toHaveLength(1);
    });

    it('lets the parent read their progress summaries', async () => {
      const res = await http.get('/me/progress-summaries').set(auth(parentToken)).expect(200);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
      expect(res.body[0].summary.topics).toEqual(expect.arrayContaining(['Fractions', 'Decimals']));
      // The child's FIRST name only — enough to label a report, no more.
      expect(res.body[0].wardName).toBe('Ama');
    });

    /**
     * The tutor writes the session logs these are built from. Until this, the
     * route was parent-only and `listForContract` (which does admit a teacher)
     * had no client at all — so a parent could quote a report back at a tutor
     * who had no way to look it up.
     */
    it('lets the tutor read the same report, scoped to their own contracts', async () => {
      const res = await http.get('/me/progress-summaries').set(auth(teacherToken)).expect(200);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
      expect(res.body[0].contractId).toBe(contractId);
      expect(res.body[0].summary.topics).toEqual(expect.arrayContaining(['Fractions', 'Decimals']));
      expect(res.body[0].wardName).toBe('Ama');
    });

    it('tells BOTH parties a report is ready', async () => {
      for (const token of [parentToken, teacherToken]) {
        const inbox = await http.get('/me/notifications').set(auth(token)).expect(200);
        const rows = (inbox.body as { template: string }[]).filter(
          (n) => n.template === 'progress_summary_ready',
        );
        expect(rows.length).toBeGreaterThanOrEqual(1);
      }
    });
  });
});
