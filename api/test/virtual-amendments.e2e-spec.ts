import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
    Booking,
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
import { SessionSchedulingService } from '../src/sessions/session-scheduling.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('virtual sessions & amendments (Phase 7)', () => {
    let app: INestApplication;
    let http: ReturnType<typeof request>;
    let ds: DataSource;

    let parentToken: string;
    let teacherToken: string;
    let parentId: string;
    let teacherId: string;
    let contractId: string;
    let csId: string;
    let wardId: string;

    const futureStart = () => new Date(Date.now() + 3 * 86_400_000);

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
                phoneE164: '+233270000001',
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
                phoneE164: '+233270000002',
                fullName: 'Parent',
                status: 'active',
                phoneVerifiedAt: new Date(),
            }),
        );
        parentId = parent.id;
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
                confirmedBy: parent.id,
            }),
        );
        contractId = contract.id;
        const cs = await ds.getRepository(ContractSubject).save(
            ds.getRepository(ContractSubject).create({
                contractId,
                wardId: ward.id,
                subjectId: subject.id,
                mode: 'in_person',
                hourlyRateMinor: 10000,
                hoursPerSession: 1,
                sessionsPerWeek: 1,
            }),
        );
        csId = cs.id;
        await ds.getRepository(ContractSchedule).save(
            ds.getRepository(ContractSchedule).create({
                contractSubjectId: csId,
                weekday: 3,
                startTime: '16:00',
                durationMinutes: 60,
            }),
        );

        teacherToken = (await tokens.issuePair({ id: teacherId, role: 'teacher' })).accessToken;
        parentToken = (await tokens.issuePair({ id: parent.id, role: 'parent' })).accessToken;
    });

    afterAll(async () => {
        await app.close();
    });

    // A helper to (re)create a future in-person scheduled session for the subject.
    //
    // `checkinOpen` puts it 10 minutes ahead instead of days ahead: check-in (and
    // joining an online lesson) opens 15 minutes before the start, so a session
    // a test is about to join must sit inside that window.
    const makeFutureSession = async (
        mode: 'in_person' | 'virtual' = 'in_person',
        opts: { checkinOpen?: boolean } = {},
    ) => {
        const start = opts.checkinOpen ? new Date(Date.now() + 10 * 60_000) : futureStart();
        return ds.getRepository(Session).save(
            ds.getRepository(Session).create({
                contractId,
                contractSubjectId: csId,
                teacherId,
                wardId,
                mode,
                status: 'scheduled',
                scheduledStart: start,
                scheduledEnd: new Date(start.getTime() + 3_600_000),
                amountMinor: 10000,
                currency: 'GHS',
            }),
        );
    };

    describe('mutual amendment flow', () => {
        it('applies a mode change only after the counter-party approves', async () => {
            const session = await makeFutureSession('in_person');
            const propose = await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(teacherToken))
                .send({ amendmentType: 'mode_change', changePayload: { contractSubjectId: csId, mode: 'virtual' } })
                .expect(201);
            const amendmentId = propose.body.id;
            expect(propose.body.status).toBe('proposed');

            // Not yet applied — the contract subject is still in_person.
            let cs = await ds.getRepository(ContractSubject).findOneByOrFail({ id: csId });
            expect(cs.mode).toBe('in_person');

            // The proposer cannot approve their own amendment.
            await http
                .post(`/amendments/${amendmentId}/respond`)
                .set(auth(teacherToken))
                .send({ decision: 'approve' })
                .expect(403);

            // The counter-party (parent) approves → applied.
            const respond = await http
                .post(`/amendments/${amendmentId}/respond`)
                .set(auth(parentToken))
                .send({ decision: 'approve' })
                .expect(200);
            expect(respond.body.status).toBe('applied');

            cs = await ds.getRepository(ContractSubject).findOneByOrFail({ id: csId });
            expect(cs.mode).toBe('virtual');
            const flipped = await ds.getRepository(Session).findOneByOrFail({ id: session.id });
            expect(flipped.mode).toBe('virtual');

            // reset the subject back to in_person for later tests
            await ds.getRepository(ContractSubject).update({ id: csId }, { mode: 'in_person' });
        });

        it('rejects an amendment without applying it', async () => {
            const propose = await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(parentToken))
                .send({ amendmentType: 'mode_change', changePayload: { contractSubjectId: csId, mode: 'virtual' } })
                .expect(201);
            const respond = await http
                .post(`/amendments/${propose.body.id}/respond`)
                .set(auth(teacherToken))
                .send({ decision: 'reject' })
                .expect(200);
            expect(respond.body.status).toBe('rejected');
            const cs = await ds.getRepository(ContractSubject).findOneByOrFail({ id: csId });
            expect(cs.mode).toBe('in_person');
        });

        it('lets the proposer withdraw a pending amendment', async () => {
            const propose = await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(teacherToken))
                .send({ amendmentType: 'mode_change', changePayload: { contractSubjectId: csId, mode: 'virtual' } })
                .expect(201);
            const withdraw = await http
                .post(`/amendments/${propose.body.id}/withdraw`)
                .set(auth(teacherToken))
                .expect(200);
            expect(withdraw.body.status).toBe('cancelled');
        });

        it('applies a rate change to future rate only, leaving existing sessions', async () => {
            const session = await makeFutureSession('in_person');
            const propose = await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(teacherToken))
                .send({ amendmentType: 'rate_change', changePayload: { contractSubjectId: csId, hourlyRateMinor: 11000 } })
                .expect(201);
            await http
                .post(`/amendments/${propose.body.id}/respond`)
                .set(auth(parentToken))
                .send({ decision: 'approve' })
                .expect(200);

            const cs = await ds.getRepository(ContractSubject).findOneByOrFail({ id: csId });
            expect(Number(cs.hourlyRateMinor)).toBe(11000);
            // The already-generated session keeps its amount (future-only rule).
            const unchanged = await ds.getRepository(Session).findOneByOrFail({ id: session.id });
            expect(Number(unchanged.amountMinor)).toBe(10000);
        });

        it('rejects a rate outside the pricing band', async () => {
            await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(teacherToken))
                .send({ amendmentType: 'rate_change', changePayload: { contractSubjectId: csId, hourlyRateMinor: 20000 } })
                .expect(400);
        });

        it('rejects ward_add (deferred) at validation', async () => {
            await http
                .post(`/contracts/${contractId}/amendments`)
                .set(auth(teacherToken))
                .send({ amendmentType: 'ward_add', changePayload: { contractSubjectId: csId } })
                .expect(400);
        });
    });

    describe('account-free student join', () => {
        let virtualSessionId: string;

        beforeAll(async () => {
            const s = await makeFutureSession('virtual', { checkinOpen: true });
            virtualSessionId = s.id;
        });

        it('opens a virtual session when the teacher joins and the student redeems a code', async () => {
            const codeRes = await http
                .post(`/sessions/${virtualSessionId}/student-join-code`)
                .set(auth(parentToken))
                .expect(201);
            const code = codeRes.body.code as string;
            expect(code).toBeTruthy();

            // Teacher joins first (dual-tap).
            await http.post(`/sessions/${virtualSessionId}/join`).set(auth(teacherToken)).send({}).expect(200);

            // Student redeems the code (no auth) → both joined, session opens.
            const redeem = await http.post('/sessions/student-join').send({ code }).expect(200);
            expect(redeem.body.bothJoined).toBe(true);
            expect(redeem.body.status).toBe('open');

            const opened = await ds.getRepository(Session).findOneByOrFail({ id: virtualSessionId });
            expect(opened.status).toBe('open');

            const notes = await ds
                .getRepository(Notification)
                .find({ where: { userId: parentId, template: 'ward_joined_session' } });
            expect(notes.length).toBeGreaterThanOrEqual(1);
        });

        it('is single-use — a second redeem fails', async () => {
            const codeRes = await http
                .post(`/sessions/${virtualSessionId}/student-join-code`)
                .set(auth(parentToken))
                .expect(201);
            const code = codeRes.body.code as string;
            await http.post('/sessions/student-join').send({ code }).expect(200);
            await http.post('/sessions/student-join').send({ code }).expect(400);
        });

        it('rejects an invalid code', async () => {
            await http.post('/sessions/student-join').send({ code: 'deadbeef' }).expect(400);
        });

        it('points the join link at THIS deployment, and serves that page itself', async () => {
            // The link used to be a hardcoded https://sua.gh/join — a domain that does
            // not resolve, so every link handed to a child was dead. It is now built
            // from the request's own origin, and the API serves the page.
            const res = await http
                .post(`/sessions/${virtualSessionId}/student-join-code`)
                .set(auth(parentToken))
                .set('x-forwarded-proto', 'https')
                .set('x-forwarded-host', 'sua-api-poeu.onrender.com')
                .expect(201);
            expect(res.body.link).toBe(`https://sua-api-poeu.onrender.com/join/${res.body.code}`);

            const page = await http.get(`/join/${res.body.code}`).expect(200);
            expect(page.headers['content-type']).toMatch(/text\/html/);
            expect(page.text).toContain(res.body.code);

            // Rendering the page must NOT spend the single-use code: a link pasted into
            // a chat app gets fetched by its preview crawler before the child taps.
            await http.get(`/join/${res.body.code}`).expect(200);
            await http.post('/sessions/student-join').send({ code: res.body.code }).expect(200);
        });

        it('serves the page script separately, because helmet blocks inline <script>', async () => {
            // The API sets CSP `script-src 'self'`, so an inline script is silently
            // dropped and the Join button does nothing. Declared before `:code` so the
            // param route cannot swallow it and return HTML as JavaScript.
            const js = await http.get('/join/app.js').expect(200);
            expect(js.headers['content-type']).toMatch(/javascript/);
            expect(js.text).toContain('/sessions/student-join');
        });

        it('nudges the tutor when an online lesson has no room, and not once it has one', async () => {
            // Sua does not create meeting rooms — the tutor supplies the URL — so a
            // virtual lesson with no link simply cannot happen, and the family only
            // sees "your tutor has not shared one yet".
            const notes = ds.getRepository(Notification);
            const scheduling = app.get(SessionSchedulingService);

            // A brand-new contract has never opened a session, so it has no room.
            const fresh = await makeFutureSession('virtual');
            // Reminder lead is hours; put the session inside that window.
            await ds.getRepository(Session).update(fresh.id, {
                scheduledStart: new Date(Date.now() + 30 * 60_000),
                scheduledEnd: new Date(Date.now() + 90 * 60_000),
            });
            await scheduling.runDueReminders();

            const nudges = await notes.find({ where: { userId: teacherId, template: 'meeting_link_missing' } });
            expect(nudges.length).toBe(1);
            expect((nudges[0].payload as { sessionId?: string })?.sessionId).toBe(fresh.id);

            // The FAMILY still gets the ordinary reminder — the missing link is the
            // tutor's job, not an alarm for the parent.
            const parentReminders = await notes.find({
                where: { userId: parentId, template: 'session_reminder' },
            });
            expect(parentReminders.length).toBeGreaterThanOrEqual(1);
            expect(
                await notes.count({ where: { userId: parentId, template: 'meeting_link_missing' } }),
            ).toBe(0);

            // Once the contract HAS a room, later lessons inherit it — no nudge.
            const opened = await makeFutureSession('virtual', { checkinOpen: true });
            await http
                .post(`/sessions/${opened.id}/join`)
                .set(auth(teacherToken))
                .send({ externalLink: 'https://zoom.us/j/123456789' })
                .expect(200);
            await http.post(`/sessions/${opened.id}/join`).set(auth(parentToken)).send({}).expect(200);

            const inherits = await makeFutureSession('virtual');
            await ds.getRepository(Session).update(inherits.id, {
                scheduledStart: new Date(Date.now() + 30 * 60_000),
                scheduledEnd: new Date(Date.now() + 90 * 60_000),
            });
            await scheduling.runDueReminders();

            const after = await notes.find({ where: { userId: teacherId, template: 'meeting_link_missing' } });
            expect(after.map((n) => (n.payload as { sessionId?: string })?.sessionId)).not.toContain(
                inherits.id,
            );
            // The tutor gets the ordinary reminder for that one instead.
            const teacherReminders = await notes.find({
                where: { userId: teacherId, template: 'session_reminder' },
            });
            expect(teacherReminders.map((n) => (n.payload as { sessionId?: string })?.sessionId)).toContain(
                inherits.id,
            );
        });

        it('queues reminders carrying the time, the names and a route to act on', async () => {
            // The reported bug: the renderer threw the payload away, so a reminder
            // read "You have a Sua session coming up soon" with no time, no child and
            // no tutor. The facts were always here — this pins that they arrive.
            const notes = ds.getRepository(Notification);
            const scheduling = app.get(SessionSchedulingService);
            const soon = await makeFutureSession('in_person');
            await ds.getRepository(Session).update(soon.id, {
                scheduledStart: new Date(Date.now() + 30 * 60_000),
                scheduledEnd: new Date(Date.now() + 90 * 60_000),
            });
            await scheduling.runDueReminders();

            const forParent = (
                await notes.find({ where: { userId: parentId }, order: { createdAt: 'DESC' } })
            ).find((n) => (n.payload as { sessionId?: string })?.sessionId === soon.id);
            expect(forParent).toBeDefined();
            const parentPayload = forParent!.payload as Record<string, unknown>;
            expect(typeof parentPayload.scheduledStart).toBe('string');
            // contractId as well as sessionId: the actionable nudges point at
            // CONTRACT-keyed screens, so without it the parent is told to add a
            // lesson pin and handed no route to the picker.
            expect(parentPayload.contractId).toBe(soon.contractId);
            expect(parentPayload.wardName).toBeTruthy();

            const forTeacher = (
                await notes.find({ where: { userId: teacherId }, order: { createdAt: 'DESC' } })
            ).find((n) => (n.payload as { sessionId?: string })?.sessionId === soon.id);
            expect(forTeacher).toBeDefined();
            const teacherPayload = forTeacher!.payload as Record<string, unknown>;
            // counterpartName is per-recipient — the OTHER party — so ONE copy string
            // reads correctly to both. The two must therefore differ.
            expect(teacherPayload.counterpartName).toBeTruthy();
            expect(parentPayload.counterpartName).toBeTruthy();
            expect(teacherPayload.counterpartName).not.toBe(parentPayload.counterpartName);

            // And the rendered text a phone actually receives carries them.
            const dto = (await http.get('/me/notifications').set(auth(parentToken)).expect(200)).body as Array<{
                template: string;
                payload: { sessionId?: string };
                body?: string;
            }>;
            const rendered = dto.find((n) => n.payload?.sessionId === soon.id);
            expect(rendered?.body).toBeTruthy();
            expect(rendered!.body).toMatch(/\d(am|pm)/); // a real clock time, not "soon"

            // How and how long: the mode decides whether a family needs to be at
            // home or at a screen, and it can change after booking. The END is
            // the scheduled one — the row's own length is only written at close.
            const stored = await ds.getRepository(Session).findOneByOrFail({ id: soon.id });
            for (const payload of [parentPayload, teacherPayload]) {
                expect(payload.mode).toBe('in_person');
                expect(payload.scheduledEnd).toBe(stored.scheduledEnd.toISOString());
            }
            // This contract has no lesson pin, so the parent is sent the pin nudge
            // instead; the tutor gets the reminder itself.
            const tutorInbox = (await http.get('/me/notifications').set(auth(teacherToken)).expect(200))
                .body as Array<{ template: string; payload: { sessionId?: string }; body?: string }>;
            const reminder = tutorInbox.find(
                (n) => n.template === 'session_reminder' && n.payload?.sessionId === soon.id,
            );
            expect(reminder?.body).toContain('in-person lesson');
            expect(reminder?.body).toContain('for 1 hour');
        });

        it('hands the student the meeting room when the tutor has shared one', async () => {
            // Without this the child is marked present and then left on a dead end.
            const s = await makeFutureSession('virtual', { checkinOpen: true });
            await http
                .post(`/sessions/${s.id}/join`)
                .set(auth(teacherToken))
                .send({ externalLink: 'https://meet.google.com/abc-defg-hij' })
                .expect(200);
            const codeRes = await http
                .post(`/sessions/${s.id}/student-join-code`)
                .set(auth(parentToken))
                .expect(201);
            const redeem = await http
                .post('/sessions/student-join')
                .send({ code: codeRes.body.code })
                .expect(200);
            expect(redeem.body.externalLink).toBe('https://meet.google.com/abc-defg-hij');
        });
    });

    describe('age-based device strategy', () => {
    });

    // --- meeting links -------------------------------------------------------

    describe('virtual meeting link', () => {
        it('carries the tutor’s link through the dual tap and shows it to both sides', async () => {
            // The gap this closes: virtual was discoverable, priced, booked, billed and
            // settled — and delivered no call. applyVirtualJoin accepted a link and
            // both clients passed nothing, and the payload was only written on OPEN, so
            // a tutor who joined first lost their link when the parent's join opened it.
            const session = await makeFutureSession('virtual', { checkinOpen: true });
            const link = 'https://zoom.us/j/98765432101';

            await http
                .post(`/sessions/${session.id}/join`)
                .set(auth(teacherToken))
                .send({ externalLink: link })
                .expect(200);
            // Parent joins WITHOUT a link — the tutor's must survive.
            await http.post(`/sessions/${session.id}/join`).set(auth(parentToken)).send({}).expect(200);

            for (const token of [teacherToken, parentToken]) {
                const res = await http.get(`/sessions/${session.id}`).set(auth(token)).expect(200);
                expect(res.body.status).toBe('open');
                expect(res.body.externalLink).toBe(link);
            }
        });

        it('a later session on the same contract inherits the room before it opens', async () => {
            // Recurring lessons reuse one room, so the family can see where to go
            // before the tutor taps join, and the tutor never re-types it.
            const next = await makeFutureSession('virtual');
            const res = await http.get(`/sessions/${next.id}`).set(auth(parentToken)).expect(200);
            expect(res.body.status).toBe('scheduled'); // not opened yet
            expect(res.body.externalLink).toBe('https://zoom.us/j/98765432101');
        });

        it('rejects a link that is not an openable URL', async () => {
            const session = await makeFutureSession('virtual', { checkinOpen: true });
            await http
                .post(`/sessions/${session.id}/join`)
                .set(auth(teacherToken))
                .send({ externalLink: 'zoom room 4' })
                .expect(400);
        });

        it('lets the tutor set the room WITHOUT joining, before any lesson opens', async () => {
            // THE BUG (migration 0015): the link existed only on a `session_opened`
            // payload, so a tutor acting on the 24h-ahead "add your meeting link"
            // reminder had nowhere to put one — and every contract's FIRST virtual
            // lesson showed the family "your tutor has not shared one yet", which is
            // the one thing they need in order to attend.
            const contracts = ds.getRepository(Contract);
            await contracts.update(
                { id: contractId },
                { meetingLink: null, meetingLinkSetAt: null },
            );
            const fresh = await makeFutureSession('virtual');

            const before = await http.get(`/sessions/${fresh.id}`).set(auth(parentToken)).expect(200);
            expect(before.body.externalLink).toBeUndefined();

            const room = 'https://meet.google.com/set-in-advance';
            const set = await http
                .put(`/contracts/${contractId}/meeting-link`)
                .set(auth(teacherToken))
                .send({ externalLink: room })
                .expect(200);
            expect(set.body.meetingLink).toBe(room);
            expect(set.body.setAt).toBeTruthy();

            // The family can see where to go, with nobody having joined anything.
            const after = await http.get(`/sessions/${fresh.id}`).set(auth(parentToken)).expect(200);
            expect(after.body.externalLink).toBe(room);
        });

        it('refuses a parent — the room is the tutor’s to provide', async () => {
            await http
                .put(`/contracts/${contractId}/meeting-link`)
                .set(auth(parentToken))
                .send({ externalLink: 'https://zoom.us/j/11111111111' })
                .expect(403);

            // …and cannot smuggle one in through the join route, which admits both
            // parties. A join-time link becomes the standing room, so without this a
            // family could redirect every later lesson to a room they control.
            const session = await makeFutureSession('virtual', { checkinOpen: true });
            await http
                .post(`/sessions/${session.id}/join`)
                .set(auth(parentToken))
                .send({ externalLink: 'https://zoom.us/j/22222222222' })
                .expect(403);
        });

        it('a lesson that already opened keeps the room it actually used', async () => {
            const session = await makeFutureSession('virtual', { checkinOpen: true });
            const used = 'https://zoom.us/j/33333333333';
            await http.post(`/sessions/${session.id}/join`).set(auth(teacherToken)).send({ externalLink: used }).expect(200);
            await http.post(`/sessions/${session.id}/join`).set(auth(parentToken)).send({}).expect(200);

            // A link supplied at join time also becomes the standing room — the
            // pre-0015 behaviour (the last link used is what later lessons inherit),
            // now durable instead of re-derived from session_events on every read.
            const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
            expect(contract.meetingLink).toBe(used);

            // The tutor now moves the standing room. The lesson that already happened
            // keeps its own record — changing where FUTURE lessons are must not
            // rewrite where a past one was.
            const moved = 'https://meet.google.com/moved-room';
            await http
                .put(`/contracts/${contractId}/meeting-link`)
                .set(auth(teacherToken))
                .send({ externalLink: moved })
                .expect(200);

            const opened = await http.get(`/sessions/${session.id}`).set(auth(parentToken)).expect(200);
            expect(opened.body.externalLink).toBe(used);

            const upcoming = await makeFutureSession('virtual');
            const next = await http.get(`/sessions/${upcoming.id}`).set(auth(parentToken)).expect(200);
            expect(next.body.externalLink).toBe(moved);
        });

        it('refuses an EMPTY body rather than silently clearing the room', async () => {
            // `@IsOptional()` skips validation on undefined, so an empty body used to
            // pass and then `dto.externalLink ?? null` wiped the family's room — a
            // request that looks like a no-op quietly destroying the one thing they
            // need in order to attend. Clearing has to be said out loud.
            await http.put(`/contracts/${contractId}/meeting-link`).set(auth(teacherToken)).send({}).expect(400);

            const upcoming = await makeFutureSession('virtual');
            const still = await http.get(`/sessions/${upcoming.id}`).set(auth(parentToken)).expect(200);
            expect(still.body.externalLink).toBe('https://meet.google.com/moved-room');
        });

        it('clears the room when asked explicitly', async () => {
            const cleared = await http
                .put(`/contracts/${contractId}/meeting-link`)
                .set(auth(teacherToken))
                .send({ externalLink: null })
                .expect(200);
            expect(cleared.body.meetingLink).toBeNull();
            expect(cleared.body.setAt).toBeNull();

            const upcoming = await makeFutureSession('virtual');
            const res = await http.get(`/sessions/${upcoming.id}`).set(auth(parentToken)).expect(200);
            expect(res.body.externalLink).toBeUndefined();
        });
    });

    describe('ward device strategy', () => {
        it('surfaces the ward device strategy from the level', async () => {
            const res = await http.get('/parents/me/wards').set(auth(parentToken)).expect(200);
            const shsWard = res.body.find((w: { id: string }) => w.id === wardId);
            expect(shsWard.deviceStrategy).toBe('own_device'); // SHS

            // Add a Primary ward and confirm the parent-device default.
            const created = await http
                .post('/parents/me/wards')
                .set(auth(parentToken))
                .send({ fullName: 'Kofi', levelId: 1, acceptChildDataConsent: true })
                .expect(201);
            expect(created.body.deviceStrategy).toBe('parent_device');
        });
    });
});
