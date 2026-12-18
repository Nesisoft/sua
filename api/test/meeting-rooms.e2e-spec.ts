import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import { MEETING_LINK_REFUSED } from '@sua/shared';
import { AppConfigService } from '../src/config/app-config.service';
import { ROOM_CONFIG } from '../src/contracts/meeting-rooms/google-meet.provider';
import {
  MEETING_ROOM_PROVIDER,
  type MeetingRoom,
  type MeetingRoomProvider,
} from '../src/contracts/meeting-rooms/meeting-room-provider';
import { MeetingRoomService } from '../src/contracts/meeting-rooms/meeting-room.service';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  Notification,
  SafeguardingCase,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { TokenService } from '../src/identity/token/token.service';
import { SafeguardingService } from '../src/trust/safeguarding.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * A stand-in for Google that remembers every room it made and whether each is
 * open, so a test can ask Google's side of the story — not just what Sua stored.
 */
class FakeMeet implements MeetingRoomProvider {
  readonly rooms = new Map<string, { uri: string; open: boolean }>();
  readonly ended: string[] = [];
  readonly createdWith: unknown[] = [];
  failCreates = 0;
  failLocks = false;
  /** When set, create() waits for this before answering (to force a race). */
  gate: Promise<void> | null = null;
  private n = 0;

  async create(): Promise<MeetingRoom> {
    this.createdWith.push(ROOM_CONFIG);
    if (this.failCreates > 0) {
      this.failCreates--;
      throw new Error('Google Meet could not create a room (503: backend error)');
    }
    if (this.gate) await this.gate;
    this.n++;
    const code = String.fromCharCode(96 + ((this.n - 1) % 26) + 1).repeat(3);
    const room = { space: `spaces/test${this.n}`, uri: `https://meet.google.com/${code}-room-${code}` };
    this.rooms.set(room.space, { uri: room.uri, open: true });
    return room;
  }

  async setOpen(space: string, open: boolean): Promise<void> {
    if (!open && this.failLocks) throw new Error('Google Meet could not lock (503)');
    const room = this.rooms.get(space);
    if (!room) throw new Error(`no such room ${space}`);
    room.open = open;
  }

  async endCall(space: string): Promise<void> {
    this.ended.push(space);
  }
}

describe('lesson rooms (migration 0020)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let env: Record<string, unknown>;
  const meet = new FakeMeet();

  let adminId: string;
  let adminToken: string;
  let parentId: string;
  let parentToken: string;
  let teacherId: string;
  let teacherToken: string;
  let wardId: string;
  let subjectId: string;
  let phones = 0;

  const newPhone = () => `+2332740${String(++phones).padStart(5, '0')}`;

  async function makeTeacher(): Promise<{ id: string; token: string }> {
    const user = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'teacher',
        phoneE164: newPhone(),
        fullName: 'Kofi Tutor',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: user.id,
        capability: 'both',
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
        serviceRadiusKm: 10,
        languages: ['English'],
      }),
    );
    const token = (await app.get(TokenService).issuePair({ id: user.id, role: 'teacher' })).accessToken;
    return { id: user.id, token };
  }

  /** A booking awaiting a match, with its contract scaffold and one lesson line. */
  async function makeBooking(mode: 'virtual' | 'in_person', tutor = teacherId) {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId: tutor,
        status: 'matching',
        currency: 'GHS',
        durationMonths: 1,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 8000,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId: tutor,
        status: 'pending',
        currency: 'GHS',
        commissionBps: 1500,
      }),
    );
    const line = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId,
        subjectId,
        mode,
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    await ds.getRepository(ContractSchedule).save(
      ds.getRepository(ContractSchedule).create({
        contractSubjectId: line.id,
        weekday: 2,
        startTime: '16:00',
        durationMinutes: 60,
      }),
    );
    return { bookingId: booking.id, contractId: contract.id, lineId: line.id };
  }

  const confirm = (bookingId: string) =>
    http.post(`/admin/bookings/${bookingId}/confirm`).set(auth(adminToken)).send({}).expect(200);

  // `checkinOpen` starts it 10 minutes ahead, inside the check-in window, for a
  // lesson a test is about to join; otherwise two days ahead.
  async function makeSession(
    contractId: string,
    lineId: string,
    tutor = teacherId,
    opts: { checkinOpen?: boolean } = {},
  ) {
    const start = new Date(Date.now() + (opts.checkinOpen ? 10 * 60_000 : 2 * 86_400_000));
    return ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId: lineId,
        teacherId: tutor,
        wardId,
        mode: 'virtual',
        status: 'scheduled',
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3_600_000),
        amountMinor: 10000,
        currency: 'GHS',
      }),
    );
  }

  async function sessionAs(token: string, sessionId: string) {
    const res = await http.get(`/sessions/${sessionId}`).set(auth(token)).expect(200);
    return res.body as { externalLink?: string; meetingRoomBy?: string };
  }

  const contract = (id: string) => ds.getRepository(Contract).findOneByOrFail({ id });
  const notes = (userId: string, template: string) =>
    ds.getRepository(Notification).find({ where: { userId, template } });

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp([{ provide: MEETING_ROOM_PROVIDER, useValue: meet }]);
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    env = app.get(AppConfigService).env as unknown as Record<string, unknown>;
    const tokens = app.get(TokenService);

    const admin = await app.get(UsersService).provisionStaff('+233274099999', 'admin', 'Admin Rooms');
    adminId = admin.user.id;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;

    const tutor = await makeTeacher();
    teacherId = tutor.id;
    teacherToken = tutor.token;

    const parent = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'parent',
        phoneE164: newPhone(),
        fullName: 'Ama Mensah',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    parentId = parent.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Esi Mensah', levelId: 3 }));
    wardId = ward.id;
    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;
  });

  afterAll(async () => {
    env.MEETING_ROOM_PROVIDER = 'tutor';
    await app.close();
  });

  describe('tutor setting (the default)', () => {
    it('accepts only a Google Meet, Zoom or Teams link', async () => {
      const { bookingId, contractId, lineId } = await makeBooking('virtual');
      await confirm(bookingId);
      // No Sua room under the tutor setting, even with Google reachable.
      expect((await contract(contractId)).meetingSpace).toBeNull();
      expect(meet.rooms.size).toBe(0);

      const refused = await http
        .put(`/contracts/${contractId}/meeting-link`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://chat.whatsapp.com/abc' })
        .expect(400);
      expect(refused.body.message).toBe(MEETING_LINK_REFUSED);

      await http
        .put(`/contracts/${contractId}/meeting-link`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://us02web.zoom.us/j/98765432101' })
        .expect(200);
      const session = await makeSession(contractId, lineId, teacherId, { checkinOpen: true });
      const seen = await sessionAs(parentToken, session.id);
      expect(seen.externalLink).toBe('https://us02web.zoom.us/j/98765432101');
      expect(seen.meetingRoomBy).toBe('tutor');

      // A join with an unaccepted link is refused too, not silently stored.
      const badJoin = await http
        .post(`/sessions/${session.id}/join`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://example.com/room' })
        .expect(400);
      expect(badJoin.body.message).not.toContain('Check-in opens');
    });

    it('stops showing a link once the arrangement is not live, and never shows an unaccepted one', async () => {
      const { bookingId, contractId, lineId } = await makeBooking('virtual');
      await confirm(bookingId);
      const session = await makeSession(contractId, lineId);

      // Stored before the rule existed: never shown.
      await ds.getRepository(Contract).update(
        { id: contractId },
        { meetingLink: 'https://evil.example/room', meetingLinkSetAt: new Date() },
      );
      expect((await sessionAs(parentToken, session.id)).externalLink).toBeUndefined();

      await ds.getRepository(Contract).update(
        { id: contractId },
        { meetingLink: 'https://meet.google.com/abc-defg-hij', meetingLinkSetAt: new Date() },
      );
      expect((await sessionAs(parentToken, session.id)).externalLink).toBe('https://meet.google.com/abc-defg-hij');

      // A tutor suspended under safeguarding: the family is no longer sent there.
      await ds.getRepository(Contract).update({ id: contractId }, { status: 'suspended' });
      expect((await sessionAs(parentToken, session.id)).externalLink).toBeUndefined();
      await ds.getRepository(Contract).update({ id: contractId }, { status: 'active' });
    });

    it('lets an admin clear a tutor link, telling both sides, and records why', async () => {
      const { bookingId, contractId } = await makeBooking('virtual');
      await confirm(bookingId);
      await http
        .put(`/contracts/${contractId}/meeting-link`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://meet.google.com/xyz-abcd-efg' })
        .expect(200);

      await http
        .post(`/admin/contracts/${contractId}/meeting-room/reset`)
        .set(auth(adminToken))
        .send({ reason: 'short' })
        .expect(400);
      await http
        .post(`/admin/contracts/${contractId}/meeting-room/reset`)
        .set(auth(parentToken))
        .send({ reason: 'The link was posted in a class group chat.' })
        .expect(403);
      const res = await http
        .post(`/admin/contracts/${contractId}/meeting-room/reset`)
        .set(auth(adminToken))
        .send({ reason: 'The link was posted in a class group chat.' })
        .expect(200);
      expect(res.body).toMatchObject({ by: 'tutor', status: 'missing' });
      expect((await contract(contractId)).meetingLink).toBeNull();

      const told = await ds.getRepository(Notification).find({
        where: { template: 'lesson_room_changed', userId: In([parentId, teacherId]) },
      });
      const forThis = told.filter((n) => n.payload.contractId === contractId);
      expect(forThis).toHaveLength(2);
      expect(forThis.every((n) => n.payload.byTutor === true)).toBe(true);

      const audit = await ds.getRepository(AuditLog).findOneByOrFail({
        action: 'contract.meeting_room_reset',
        entityId: contractId,
      });
      expect(audit.actorId).toBe(adminId);
      expect(audit.changes).toMatchObject({ reason: 'The link was posted in a class group chat.', by: 'tutor' });
      expect(JSON.stringify(audit.changes)).not.toContain('meet.google.com');
    });
  });

  describe('Google setting', () => {
    beforeAll(async () => {
      // The tutor-setting arrangements above have no Sua room; switched on, the
      // sweep would give them one (which a later test covers on its own). End
      // them here so each test below is the only thing the sweep acts on.
      await ds.getRepository(Contract).update({ status: 'active' }, { status: 'completed' });
      env.MEETING_ROOM_PROVIDER = 'google';
    });

    it('creates an open room when an online match is confirmed, and tells both sides', async () => {
      const before = meet.rooms.size;
      const { bookingId, contractId, lineId } = await makeBooking('virtual');
      await confirm(bookingId);

      const c = await contract(contractId);
      expect(c.meetingSpace).toMatch(/^spaces\/test\d+$/);
      expect(c.meetingLink).toBe(meet.rooms.get(c.meetingSpace!)!.uri);
      expect(c.meetingSpaceLockedAt).toBeNull();
      expect(meet.rooms.size).toBe(before + 1);
      expect(meet.rooms.get(c.meetingSpace!)!.open).toBe(true);
      // Recording, transcripts and notes off; anyone with the link joins.
      expect(meet.createdWith.at(-1)).toMatchObject({
        accessType: 'OPEN',
        artifactConfig: { recordingConfig: { autoRecordingGeneration: 'OFF' } },
      });

      for (const userId of [parentId, teacherId]) {
        const n = (await notes(userId, 'lesson_room_ready')).filter((x) => x.payload.contractId === contractId);
        expect(n).toHaveLength(1);
        // The link is never in a notification.
        expect(JSON.stringify(n[0].payload)).not.toContain('meet.google.com');
      }

      const session = await makeSession(contractId, lineId);
      for (const token of [parentToken, teacherToken]) {
        const seen = await sessionAs(token, session.id);
        expect(seen.externalLink).toBe(c.meetingLink);
        expect(seen.meetingRoomBy).toBe('sua');
      }

      // Ops see whether it works — never the link.
      const status = await http
        .get(`/admin/contracts/${contractId}/meeting-room`)
        .set(auth(adminToken))
        .expect(200);
      expect(status.body).toMatchObject({ by: 'sua', online: true, status: 'ready' });
      expect(JSON.stringify(status.body)).not.toContain('meet.google.com');
    });

    it('creates no room for an in-person arrangement', async () => {
      const before = meet.rooms.size;
      const { bookingId, contractId } = await makeBooking('in_person');
      await confirm(bookingId);
      expect((await contract(contractId)).meetingSpace).toBeNull();
      expect(meet.rooms.size).toBe(before);
      const status = await http.get(`/admin/contracts/${contractId}/meeting-room`).set(auth(adminToken)).expect(200);
      expect(status.body.status).toBe('none');
    });

    it('tells old tutor builds the link is gone, and ignores a link sent with a join', async () => {
      const { bookingId, contractId, lineId } = await makeBooking('virtual');
      await confirm(bookingId);
      const room = (await contract(contractId)).meetingLink;

      const gone = await http
        .put(`/contracts/${contractId}/meeting-link`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://zoom.us/j/1' })
        .expect(410);
      expect(gone.body.message).toContain('update the Sua Tutor app');

      const session = await makeSession(contractId, lineId, teacherId, { checkinOpen: true });
      // Ignored, not refused: an old build still sends what it had on screen,
      // and refusing would stop the lesson opening.
      const joined = await http
        .post(`/sessions/${session.id}/join`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://zoom.us/j/22222' })
        .expect(200);
      expect(joined.body.externalLink).toBe(room);
      expect((await contract(contractId)).meetingLink).toBe(room);
    });

    it('confirms the match even when Google fails, retries, and pages ops on the second failure', async () => {
      meet.failCreates = 2;
      const { bookingId, contractId } = await makeBooking('virtual');
      await confirm(bookingId);
      expect((await contract(contractId)).meetingSpace).toBeNull();
      const pending = await http.get(`/admin/contracts/${contractId}/meeting-room`).set(auth(adminToken)).expect(200);
      expect(pending.body.status).toBe('pending');
      // One failure is not worth a page: the sweep tries again in 15 minutes.
      expect((await notes(adminId, 'ops_meeting_room_failed')).filter((n) => n.payload.contractId === contractId))
        .toHaveLength(0);

      const second = await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
      expect(second.body.failed).toBeGreaterThanOrEqual(1);
      const paged = (await notes(adminId, 'ops_meeting_room_failed')).filter((n) => n.payload.contractId === contractId);
      expect(paged).toHaveLength(1);
      expect(paged[0].payload.action).toBe('create');

      const third = await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
      expect(third.body.created).toBeGreaterThanOrEqual(1);
      expect((await contract(contractId)).meetingSpace).toMatch(/^spaces\//);
    });

    it('keeps exactly one room when two runs race to create it, and closes the spare', async () => {
      const { bookingId, contractId } = await makeBooking('virtual');
      // Confirm without a room so the two runs below are the ones that race.
      meet.failCreates = 1;
      await confirm(bookingId);

      let release!: () => void;
      meet.gate = new Promise<void>((r) => (release = r));
      const rooms = app.get(MeetingRoomService);
      const a = rooms.reconcile(contractId);
      const b = rooms.reconcile(contractId);
      // Both are inside create() now; let them answer.
      await new Promise((r) => setTimeout(r, 50));
      meet.gate = null;
      release();
      await Promise.all([a, b]);

      const c = await contract(contractId);
      const made = [...meet.rooms.entries()].filter(([space]) => space !== c.meetingSpace).slice(-1)[0];
      expect(meet.rooms.get(c.meetingSpace!)!.open).toBe(true);
      // The room that lost the race was never given to anyone, and is closed.
      expect(made[1].open).toBe(false);
      const ready = (await notes(parentId, 'lesson_room_ready')).filter((n) => n.payload.contractId === contractId);
      expect(ready).toHaveLength(1);
    });

    it('closes the room the moment a tutor is suspended, and reopens it on reinstatement', async () => {
      const tutor = await makeTeacher();
      const { bookingId, contractId } = await makeBooking('virtual', tutor.id);
      await confirm(bookingId);
      const space = (await contract(contractId)).meetingSpace!;

      await app.get(SafeguardingService).evaluate(tutor.id, { welfare: true });
      const frozen = await contract(contractId);
      expect(frozen.status).toBe('suspended');
      expect(frozen.meetingSpaceLockedAt).not.toBeNull();
      expect(meet.rooms.get(space)!.open).toBe(false);
      // Anyone in a call at that moment is removed from it.
      expect(meet.ended).toContain(space);

      const kase = await ds.getRepository(SafeguardingCase).findOneByOrFail({ teacherId: tutor.id });
      await app.get(SafeguardingService).resolve(adminId, kase.id, { outcome: 'reinstated' });
      const back = await contract(contractId);
      expect(back.meetingSpaceLockedAt).toBeNull();
      expect(back.meetingSpace).toBe(space);
      expect(meet.rooms.get(space)!.open).toBe(true);
    });

    it('pages ops at once when a room that should close will not', async () => {
      const tutor = await makeTeacher();
      const { bookingId, contractId } = await makeBooking('virtual', tutor.id);
      await confirm(bookingId);
      const space = (await contract(contractId)).meetingSpace!;
      meet.failLocks = true;
      try {
        await ds.getRepository(Contract).update({ id: contractId }, { status: 'cancelled' });
        await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
        expect(meet.rooms.get(space)!.open).toBe(true);
        const paged = (await notes(adminId, 'ops_meeting_room_failed')).filter((n) => n.payload.contractId === contractId);
        expect(paged).toHaveLength(1);
        expect(paged[0].payload.action).toBe('lock');
      } finally {
        meet.failLocks = false;
      }
      await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
      expect(meet.rooms.get(space)!.open).toBe(false);
    });

    it('closes the room of an arrangement that ended, and of one whose link was erased', async () => {
      const ended = await makeBooking('virtual');
      await confirm(ended.bookingId);
      const erased = await makeBooking('virtual');
      await confirm(erased.bookingId);
      const endedSpace = (await contract(ended.contractId)).meetingSpace!;
      const erasedSpace = (await contract(erased.contractId)).meetingSpace!;
      const session = await makeSession(ended.contractId, ended.lineId);

      await ds.getRepository(Contract).update({ id: ended.contractId }, { status: 'completed' });
      // What erasing the tutor's account leaves behind: a Sua room with no link.
      await ds.getRepository(Contract).update(
        { id: erased.contractId },
        { meetingLink: null, meetingLinkSetAt: null },
      );
      await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);

      expect(meet.rooms.get(endedSpace)!.open).toBe(false);
      expect(meet.rooms.get(erasedSpace)!.open).toBe(false);
      expect((await contract(ended.contractId)).meetingSpaceLockedAt).not.toBeNull();
      expect((await sessionAs(parentToken, session.id)).externalLink).toBeUndefined();

      // Nothing left to do: the next sweep looks at nothing.
      const idle = await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
      expect(idle.body).toEqual({ checked: 0, created: 0, opened: 0, locked: 0, failed: 0 });
    });

    it('replaces a room on an admin reset, closing the old one', async () => {
      const { bookingId, contractId } = await makeBooking('virtual');
      await confirm(bookingId);
      const old = await contract(contractId);

      const res = await http
        .post(`/admin/contracts/${contractId}/meeting-room/reset`)
        .set(auth(adminToken))
        .send({ reason: 'The family says the link was shared on Facebook.' })
        .expect(200);
      expect(res.body).toMatchObject({ by: 'sua', status: 'ready' });

      const now = await contract(contractId);
      expect(now.meetingSpace).not.toBe(old.meetingSpace);
      expect(now.meetingLink).not.toBe(old.meetingLink);
      expect(meet.rooms.get(old.meetingSpace!)!.open).toBe(false);
      expect(meet.rooms.get(now.meetingSpace!)!.open).toBe(true);
      const changed = await ds.getRepository(Notification).find({
        where: { template: 'lesson_room_changed', userId: In([parentId, teacherId]) },
      });
      expect(changed.filter((n) => n.payload.contractId === contractId && n.payload.byTutor === false)).toHaveLength(2);
    });

    it('replaces a link a tutor added before the switch, telling both sides', async () => {
      env.MEETING_ROOM_PROVIDER = 'tutor';
      const { bookingId, contractId } = await makeBooking('virtual');
      await confirm(bookingId);
      await http
        .put(`/contracts/${contractId}/meeting-link`)
        .set(auth(teacherToken))
        .send({ externalLink: 'https://zoom.us/j/55555555555' })
        .expect(200);
      env.MEETING_ROOM_PROVIDER = 'google';

      await http.post('/admin/scheduler/meeting-rooms').set(auth(adminToken)).expect(200);
      const c = await contract(contractId);
      expect(c.meetingSpace).toMatch(/^spaces\//);
      expect(c.meetingLink).toMatch(/^https:\/\/meet\.google\.com\//);
      const changed = (await notes(parentId, 'lesson_room_changed')).filter((n) => n.payload.contractId === contractId);
      expect(changed).toHaveLength(1);
      expect(changed[0].payload.byTutor).toBe(false);
    });

    it('creates the room when an arrangement switches to online lessons', async () => {
      const { bookingId, contractId, lineId } = await makeBooking('in_person');
      await confirm(bookingId);
      expect((await contract(contractId)).meetingSpace).toBeNull();

      const propose = await http
        .post(`/contracts/${contractId}/amendments`)
        .set(auth(teacherToken))
        .send({ amendmentType: 'mode_change', changePayload: { contractSubjectId: lineId, mode: 'virtual' } })
        .expect(201);
      await http
        .post(`/amendments/${propose.body.id}/respond`)
        .set(auth(parentToken))
        .send({ decision: 'approve' })
        .expect(200);
      const c = await contract(contractId);
      expect(c.meetingSpace).toMatch(/^spaces\//);
      expect(meet.rooms.get(c.meetingSpace!)!.open).toBe(true);
    });
  });
});
