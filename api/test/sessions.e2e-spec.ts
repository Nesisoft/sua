import { AppConfigService } from '../src/config/app-config.service';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  Booking,
  CalendarException,
  CheckinToken,
  Contract,
  ContractSchedule,
  ContractSubject,
  Notification,
  Session,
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

describe('session lifecycle (Phase 3)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let teacherToken: string;
  let parentToken: string;
  let adminToken: string;
  let teacherId: string;
  let parentId: string;
  let wardId: string;
  let contractId: string;
  let csInPerson: string;
  let csVirtual: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    const tokens = app.get(TokenService);

    const subjects = await ds.getRepository(Subject).find({ where: { levelId: 3 } });
    const [subjA, subjB] = subjects;

    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: '+233280000001',
        fullName: 'Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    teacherId = teacher.id;
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacherId,
        capability: 'both',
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
        phoneE164: '+233280000002',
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

    const admin = await app.get(UsersService).provisionStaff('+233280000099', 'admin', 'Admin');
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
    teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;

    const today = new Date().toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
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
        startDate: today,
        endDate,
        confirmedBy: admin.user.id,
      }),
    );
    contractId = contract.id;
    const csRepo = ds.getRepository(ContractSubject);
    csInPerson = (
      await csRepo.save(
        csRepo.create({
          contractId,
          wardId,
          subjectId: subjA.id,
          mode: 'in_person',
          hourlyRateMinor: 9000,
          hoursPerSession: 1,
          sessionsPerWeek: 2,
        }),
      )
    ).id;
    csVirtual = (
      await csRepo.save(
        csRepo.create({
          contractId,
          wardId,
          subjectId: subjB.id,
          mode: 'virtual',
          hourlyRateMinor: 9000,
          hoursPerSession: 1,
          sessionsPerWeek: 1,
        }),
      )
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function insertSession(extra: Partial<Session> = {}): Promise<Session> {
    const repo = ds.getRepository(Session);
    return repo.save(
      repo.create({
        contractId,
        contractSubjectId: csInPerson,
        teacherId,
        wardId,
        mode: 'in_person',
        status: 'scheduled',
        scheduledStart: new Date(Date.now() + 10 * 60_000),
        scheduledEnd: new Date(Date.now() + 70 * 60_000),
        amountMinor: 9000,
        currency: 'GHS',
        ...extra,
      }),
    );
  }

  it('generates sessions from the schedule, skipping calendar exceptions, idempotently', async () => {
    // schedule on a fixed weekday; first occurrence inside the window
    const weekday = (new Date().getUTCDay() + 2) % 7;
    await ds.getRepository(ContractSchedule).save(
      ds.getRepository(ContractSchedule).create({
        contractSubjectId: csInPerson,
        weekday,
        startTime: '10:00:00',
        durationMinutes: 60,
      }),
    );
    // mark the first matching date as a holiday → must be skipped
    const first = new Date();
    while (first.getUTCDay() !== weekday) first.setUTCDate(first.getUTCDate() + 1);
    const firstStr = first.toISOString().slice(0, 10);
    await ds.getRepository(CalendarException).save(
      ds.getRepository(CalendarException).create({ exceptionDate: firstStr, label: 'Holiday' }),
    );

    const gen = await http.post('/admin/scheduler/generate').set(auth(adminToken)).expect(200);
    expect(gen.body.generated).toBeGreaterThan(0);

    const onHoliday = await ds.query(
      "SELECT count(*)::int AS n FROM sessions WHERE contract_id=$1 AND scheduled_start::date=$2",
      [contractId, firstStr],
    );
    expect(onHoliday[0].n).toBe(0); // exception skipped

    const again = await http.post('/admin/scheduler/generate').set(auth(adminToken)).expect(200);
    expect(again.body.generated).toBe(0); // idempotent

    // sessions are enriched with display names (batched, no N+1)
    const mine = await http.get('/sessions/me').set(auth(teacherToken)).expect(200);
    expect(mine.body.length).toBeGreaterThan(0);
    expect(mine.body[0]).toMatchObject({
      subjectName: expect.any(String),
      levelCode: 'SHS', // resolved from the line's level (fallback: anchor subject's level)
      wardName: 'Ward', // ward.fullName 'Ward' → first name only
      teacherName: 'Tutor',
    });
  });

  it('shows the tutor on a session card only once their photo is APPROVED', async () => {
    const profiles = ds.getRepository(TeacherProfile);
    const mine = async () => {
      const res = await http.get('/sessions/me').set(auth(parentToken)).expect(200);
      expect(res.body.length).toBeGreaterThan(0);
      return res.body[0].teacherPhotoUrl as string | null;
    };

    expect(await mine()).toBeNull();

    // A photo still waiting on review must not reach a family here either —
    // the pending/live pair exists so no parent ever sees an unreviewed face.
    await profiles.update(
      { userId: teacherId },
      {
        pendingPhotoKey: `uploads/${teacherId}/pending.jpg`,
        pendingPhotoContentType: 'image/jpeg',
        pendingPhotoAt: new Date(),
      },
    );
    expect(await mine()).toBeNull();

    // Approved → the same stable path the discovery card already uses. A URL,
    // not a key: the bucket is private and a signed URL expires in minutes,
    // which a client-cached session list would outlive.
    await profiles.update(
      { userId: teacherId },
      { photoKey: `uploads/${teacherId}/live.jpg`, photoContentType: 'image/jpeg' },
    );
    expect(await mine()).toMatch(new RegExp(`^https?://[^/]+/teachers/${teacherId}/photo$`));
  });

  it('runs the in-person mutual scan → logged, with token security enforced', async () => {
    const session = await insertSession();

    // teacher arrives → open token (nonce)
    const arrive = await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(200);
    const nonce = arrive.body.nonce as string;
    // Crockford base32, short enough to read off a screen and type when the
    // camera is blocked, cracked or the battery is flat.
    expect(nonce).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);

    // wrong nonce rejected
    await http
      .post(`/sessions/${session.id}/scan-open`)
      .set(auth(parentToken))
      .send({ nonce: 'deadbeef' })
      .expect(401);

    // parent scans the correct nonce → open
    const opened = await http
      .post(`/sessions/${session.id}/scan-open`)
      .set(auth(parentToken))
      .send({ nonce, lat: 5.6, lng: -0.2, deviceId: 'parent-phone' })
      .expect(200);
    expect(opened.body.status).toBe('open');

    // replay of a consumed nonce fails (single-use)
    await http
      .post(`/sessions/${session.id}/scan-open`)
      .set(auth(parentToken))
      .send({ nonce })
      .expect(400);

    // parent issues close code, teacher scans it → closed
    const close = await http.post(`/sessions/${session.id}/close-code`).set(auth(parentToken)).expect(200);
    const closed = await http
      .post(`/sessions/${session.id}/scan-close`)
      .set(auth(teacherToken))
      .send({ nonce: close.body.nonce })
      .expect(200);
    expect(closed.body.status).toBe('closed');
    expect(closed.body.durationMinutes).not.toBeNull();

    // teacher submits the log → logged
    const log = await http
      .post(`/sessions/${session.id}/log`)
      .set(auth(teacherToken))
      .send({ topicsCovered: 'Algebra', engagement: 3, homework: 'Ex 4' })
      .expect(201);
    expect(log.body.topicsCovered).toBe('Algebra');

    const detail = await http.get(`/sessions/${session.id}`).set(auth(teacherToken)).expect(200);
    expect(detail.body.status).toBe('logged');
    const types = detail.body.events.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(
      expect.arrayContaining([
        'teacher_arrived',
        'qr_generated',
        'qr_scanned',
        'session_opened',
        'close_code_generated',
        'session_closed',
        'log_submitted',
      ]),
    );
    expect(detail.body.log.engagement).toBe(3);

    const notes = await ds
      .getRepository(Notification)
      .find({ where: { userId: parentId, template: 'session_log_submitted' } });
    expect(notes.length).toBeGreaterThanOrEqual(1);
  });

  it('accepts the code typed by hand, dashed and in any case', async () => {
    // The camera is not always usable — a hard-denied permission, a cracked lens
    // or a flat battery. Without a typed fallback a lesson that genuinely
    // happened ends as a terminal teacher_no_show with the escrow trapped.
    const session = await insertSession();
    const arrive = await http
      .post(`/sessions/${session.id}/arrive`)
      .set(auth(teacherToken))
      .expect(200);
    const nonce = arrive.body.nonce as string;
    const typed = `${nonce.slice(0, 4)}-${nonce.slice(4)}`.toLowerCase();

    const opened = await http
      .post(`/sessions/${session.id}/scan-open`)
      .set(auth(parentToken))
      .send({ nonce: typed })
      .expect(200);
    expect(opened.body.status).toBe('open');
  });

  it('rejects an expired check-in code', async () => {
    const session = await insertSession();
    const arrive = await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(200);
    // force-expire the open token
    await ds
      .getRepository(CheckinToken)
      .update({ sessionId: session.id, kind: 'open' }, { expiresAt: new Date(Date.now() - 1000) });
    await http
      .post(`/sessions/${session.id}/scan-open`)
      .set(auth(parentToken))
      .send({ nonce: arrive.body.nonce })
      .expect(400);
  });

  it('handles no-access and the teacher-no-show sweep', async () => {
    // no-access: teacher arrives, parent absent
    const s1 = await insertSession();
    await http.post(`/sessions/${s1.id}/arrive`).set(auth(teacherToken)).expect(200);
    const na = await http.post(`/sessions/${s1.id}/no-access`).set(auth(teacherToken)).send({}).expect(200);
    expect(na.body.status).toBe('no_access');

    // no-show: a session scheduled well in the past, never opened
    const s2 = await insertSession({
      scheduledStart: new Date(Date.now() - 60 * 60_000),
      scheduledEnd: new Date(Date.now() - 30 * 60_000),
    });
    await http.post('/admin/scheduler/timeouts').set(auth(adminToken)).expect(200);
    const swept = await ds.getRepository(Session).findOneByOrFail({ id: s2.id });
    expect(swept.status).toBe('teacher_no_show');
  });

  it('resolves a tutor who checked in but was never scanned in', async () => {
    // This state had NO sweep at all: the session sat in `teacher_arrived`
    // forever, never reached a terminal status, and the family's money never
    // moved. It now resolves the same way the tutor's own "Parent not home"
    // button does, so the wasted trip is compensated and the escrow unfreezes.
    const s = await insertSession({
      scheduledStart: new Date(Date.now() - 60 * 60_000),
      scheduledEnd: new Date(Date.now() - 30 * 60_000),
    });
    await http.post(`/sessions/${s.id}/arrive`).set(auth(teacherToken)).expect(200);
    // Backdate the arrival EVENT past the waiting window. The sweep anchors on
    // that event, not the row's updated_at, so a later touch of the session
    // cannot restart the tutor's wait. Raw SQL because the column is managed.
    await ds.query(
      "UPDATE session_events SET created_at = now() - interval '2 hours' WHERE session_id = $1 AND event_type = 'teacher_arrived'",
      [s.id],
    );

    await http.post('/admin/scheduler/timeouts').set(auth(adminToken)).expect(200);

    const resolved = await ds.getRepository(Session).findOneByOrFail({ id: s.id });
    expect(resolved.status).toBe('no_access');
  });

  /**
   * Decision 5A: off for the pilot. A child's device could open a lesson nobody
   * present could close, so pairing and the device check-in are refused at the
   * server, not just hidden in the app.
   */
  it('refuses child-device pairing and check-in while it is switched off', async () => {
    const created = await http
      .post(`/parents/me/wards/${wardId}/devices`)
      .set(auth(parentToken))
      .send({ deviceLabel: 'Ward tablet' })
      .expect(403);
    expect(created.body.message).toMatch(/switched off/);
    await http.post('/ward-devices/pair').send({ pairingCode: 'ABCD1234' }).expect(403);
    const session = await insertSession();
    await http
      .post(`/sessions/${session.id}/ward-scan-open`)
      .send({ nonce: 'x', wardDeviceId: session.id, deviceSecret: 'x' })
      .expect(403);
    // A parent can still see (and so revoke) anything paired before.
    await http.get(`/parents/me/wards/${wardId}/devices`).set(auth(parentToken)).expect(200);
  });

  it('lets a paired ward device open a session, notifying the parent (when switched on)', async () => {
    const env = app.get(AppConfigService).env as unknown as Record<string, unknown>;
    env.WARD_DEVICE_CHECKIN_ENABLED = true;
    try {
      await pairedDeviceOpensSession();
    } finally {
      env.WARD_DEVICE_CHECKIN_ENABLED = false;
    }
  });

  async function pairedDeviceOpensSession() {
    // parent issues a pairing code, device redeems it
    const created = await http
      .post(`/parents/me/wards/${wardId}/devices`)
      .set(auth(parentToken))
      .send({ deviceLabel: 'Ward tablet' })
      .expect(201);
    const paired = await http
      .post('/ward-devices/pair')
      .send({ pairingCode: created.body.pairingCode })
      .expect(200);

    const session = await insertSession();
    await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(200);
    const arrive2 = await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(200);

    const opened = await http
      .post(`/sessions/${session.id}/ward-scan-open`)
      .send({
        nonce: arrive2.body.nonce,
        wardDeviceId: paired.body.wardDeviceId,
        deviceSecret: paired.body.deviceSecret,
      })
      .expect(200);
    expect(opened.body.status).toBe('open');

    const notes = await ds
      .getRepository(Notification)
      .find({ where: { userId: parentId, template: 'ward_opened_session' } });
    expect(notes.length).toBeGreaterThanOrEqual(1);

    // a bad device secret is rejected
    const another = await insertSession();
    await http.post(`/sessions/${another.id}/arrive`).set(auth(teacherToken)).expect(200);
    await http
      .post(`/sessions/${another.id}/ward-scan-open`)
      .send({ nonce: 'x', wardDeviceId: paired.body.wardDeviceId, deviceSecret: 'wrong' })
      .expect(401);
  }

  it('opens a virtual session by dual-tap and closes it', async () => {
    const session = await insertSession({ contractSubjectId: csVirtual, mode: 'virtual' });
    // The TUTOR supplies the room — it is theirs to provide, and since 0015 a
    // join-time link also becomes the contract's standing room. The parent joins
    // with nothing, which is what the parent app has always actually sent.
    const first = await http
      .post(`/sessions/${session.id}/join`)
      .set(auth(teacherToken))
      .send({ externalLink: 'https://zoom.us/j/12345678901' })
      .expect(200);
    expect(first.body.bothJoined).toBe(false);
    const second = await http.post(`/sessions/${session.id}/join`).set(auth(parentToken)).send({}).expect(200);
    expect(second.body.bothJoined).toBe(true);
    expect(second.body.externalLink).toBe('https://zoom.us/j/12345678901');
    expect(second.body.status).toBe('open');

    const closed = await http.post(`/sessions/${session.id}/virtual-close`).set(auth(teacherToken)).expect(200);
    expect(closed.body.status).toBe('closed');
  });

  describe('check-in window (opens 15 minutes before the start)', () => {
    const inAnHour = () => ({
      scheduledStart: new Date(Date.now() + 60 * 60_000),
      scheduledEnd: new Date(Date.now() + 120 * 60_000),
    });
    const intoWindow = (id: string) =>
      ds.getRepository(Session).update(id, {
        scheduledStart: new Date(Date.now() + 10 * 60_000),
        scheduledEnd: new Date(Date.now() + 70 * 60_000),
      });

    it('refuses an in-person arrival before the window, then accepts it inside', async () => {
      const session = await insertSession(inAnHour());
      const early = await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(400);
      expect(early.body.message).toMatch(/^Check-in opens (today|tomorrow) at .+, 15 minutes before the lesson starts\.$/);
      // Nothing happened: no transition, no code.
      expect((await ds.getRepository(Session).findOneByOrFail({ id: session.id })).status).toBe('scheduled');
      expect(await ds.getRepository(CheckinToken).count({ where: { sessionId: session.id } })).toBe(0);

      await intoWindow(session.id);
      const ok = await http.post(`/sessions/${session.id}/arrive`).set(auth(teacherToken)).expect(200);
      expect(ok.body.nonce).toBeTruthy();
    });

    it('refuses "nobody was home" before the window — it pays the tutor from escrow', async () => {
      const session = await insertSession(inAnHour());
      await http.post(`/sessions/${session.id}/no-access`).set(auth(teacherToken)).send({}).expect(400);
      expect((await ds.getRepository(Session).findOneByOrFail({ id: session.id })).status).toBe('scheduled');

      await intoWindow(session.id);
      const ok = await http.post(`/sessions/${session.id}/no-access`).set(auth(teacherToken)).send({}).expect(200);
      expect(ok.body.status).toBe('no_access');
    });

    it('refuses either side joining an online lesson early, but never a rejoin of an open one', async () => {
      const session = await insertSession({ ...inAnHour(), contractSubjectId: csVirtual, mode: 'virtual' });
      await http.post(`/sessions/${session.id}/join`).set(auth(teacherToken)).send({}).expect(400);
      await http.post(`/sessions/${session.id}/join`).set(auth(parentToken)).send({}).expect(400);

      // A lesson already open (a dropped call) can always be rejoined.
      await ds.getRepository(Session).update(session.id, { status: 'open', openedAt: new Date() });
      await http.post(`/sessions/${session.id}/join`).set(auth(parentToken)).send({}).expect(200);
    });

    it('keeps a child\'s join code usable when they tap it early', async () => {
      const session = await insertSession({ ...inAnHour(), contractSubjectId: csVirtual, mode: 'virtual' });
      const issued = await http
        .post(`/sessions/${session.id}/student-join-code`)
        .set(auth(parentToken))
        .expect(201);
      // It lives until the usual 30 minutes AFTER check-in opens (45 min from now),
      // not 30 minutes from now, which would be before the child could use it.
      const lifeMs = new Date(issued.body.expiresAt).getTime() - Date.now();
      expect(lifeMs).toBeGreaterThan(74 * 60_000);
      expect(lifeMs).toBeLessThan(76 * 60_000);

      const early = await http.post('/sessions/student-join').send({ code: issued.body.code }).expect(400);
      expect(early.body.message).toContain('Check-in opens');

      // The early tap did not spend the code.
      await intoWindow(session.id);
      const joined = await http.post('/sessions/student-join').send({ code: issued.body.code }).expect(200);
      expect(joined.body.bothJoined).toBe(false);
    });
  });

  it('enforces role-based access on session actions', async () => {
    const session = await insertSession();
    await http.post(`/sessions/${session.id}/arrive`).expect(401); // no token
    await http.post(`/sessions/${session.id}/arrive`).set(auth(parentToken)).expect(403); // parent can't arrive
    await http.post(`/sessions/${session.id}/scan-open`).set(auth(teacherToken)).send({ nonce: 'x' }).expect(403); // teacher can't scan-open
  });
});
