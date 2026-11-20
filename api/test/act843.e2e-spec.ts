import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Consent,
  Contract,
  ContractSubject,
  Dispute,
  DisputeEvidence,
  Session,
  SessionEvent,
  Subject,
  User,
  Ward,
} from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const DAY = 86_400_000;

/**
 * The three Act 843 promises the code used to break, each stated plainly in the
 * published Privacy Policy:
 *
 *  - "Check-in location: deleted automatically after 90 days."
 *  - "Lesson location: ... deleted when you delete ... your account."
 *  - consent measured against the CURRENT document, not merely ever given.
 */
describe('Act 843 — retention, erasure and consent currency', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let parentId: string;
  let teacherId: string;
  let parentToken: string;
  let adminToken: string;
  let contractId: string;
  let staleSessionId: string;
  let recentSessionId: string;
  let closedDisputeEvidenceId: string;
  let liveDisputeEvidenceId: string;

  /** A session that ended in a non-settled state, with a check-in fix recorded. */
  const seedSession = async (
    contractSubjectId: string,
    wardId: string,
    status: string,
    scheduledStart: Date,
  ): Promise<Session> => {
    const session = await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId,
        contractSubjectId,
        teacherId,
        wardId,
        mode: 'in_person',
        status: status as Session['status'],
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 3_600_000),
        openLat: 5.6037,
        openLng: -0.187,
        amountMinor: 10000,
        currency: 'GHS',
      }),
    );
    await ds.getRepository(SessionEvent).save(
      ds.getRepository(SessionEvent).create({
        sessionId: session.id,
        eventType: 'session_opened',
        actorId: parentId,
        payload: { scanner: 'parent', deviceId: 'dev-1', lat: 5.6037, lng: -0.187 },
      }),
    );
    return session;
  };

  /** Back-date a row's created_at past the retention window (it is @CreateDateColumn). */
  const backdate = async (table: string, id: string, days: number): Promise<void> => {
    await ds.query(`UPDATE ${table} SET created_at = NOW() - INTERVAL '${days} days' WHERE id = $1`, [
      id,
    ]);
  };

  const seedDispute = async (sessionId: string, status: string): Promise<string> => {
    const dispute = await ds.getRepository(Dispute).save(
      ds.getRepository(Dispute).create({
        contractId,
        sessionId,
        raisedBy: parentId,
        raisedRole: 'parent',
        reason: 'Tutor was not there',
        status: status as Dispute['status'],
      }),
    );
    const evidence = await ds.getRepository(DisputeEvidence).save(
      ds.getRepository(DisputeEvidence).create({
        disputeId: dispute.id,
        evidenceType: 'checkin',
        refId: sessionId,
        snapshot: {
          statusAtDispute: 'logged',
          openLat: 5.6037,
          openLng: -0.187,
          events: [
            {
              eventType: 'session_opened',
              actorId: parentId,
              payload: { scanner: 'parent', deviceId: 'dev-1', lat: 5.6037, lng: -0.187 },
              createdAt: new Date().toISOString(),
            },
          ],
        },
      }),
    );
    await backdate('dispute_evidence', evidence.id, 200);
    return evidence.id;
  };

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
    const parent = await mk('parent', '+233281000001', 'Ama Parent');
    const teacher = await mk('teacher', '+233281000002', 'Tutor');
    const admin = await app.get(UsersService).provisionStaff('+233281000099', 'admin', 'Admin');
    parentId = parent.id;
    teacherId = teacher.id;

    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId, fullName: 'Kofi', levelId: 3 }));
    const subject = await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } });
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
    // A finished arrangement, so the account is deletable — but one that still
    // carries the family's precise home coordinates.
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        status: 'completed',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date(Date.now() - 200 * DAY).toISOString().slice(0, 10),
        locationLat: 5.6037,
        locationLng: -0.187,
        locationLabel: 'Blue gate, second house',
      }),
    );
    contractId = contract.id;
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId,
        wardId: ward.id,
        subjectId: subject.id,
        levelId: 3,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );

    // The case the old settled-only filter missed entirely: a cancelled lesson,
    // long past the window, that still holds a check-in fix.
    const stale = await seedSession(cs.id, ward.id, 'cancelled', new Date(Date.now() - 200 * DAY));
    staleSessionId = stale.id;
    await backdate('session_events', (await lastEventId(ds, stale.id)), 200);

    // Inside the window — must survive.
    const recent = await seedSession(cs.id, ward.id, 'logged', new Date(Date.now() - 2 * DAY));
    recentSessionId = recent.id;

    closedDisputeEvidenceId = await seedDispute(stale.id, 'resolved');
    liveDisputeEvidenceId = await seedDispute(recent.id, 'under_review');
    // Age the live dispute's evidence too: only its status should protect it.
    await backdate('dispute_evidence', liveDisputeEvidenceId, 200);

    // Consent given against the PREVIOUS revision of both documents.
    for (const consentType of ['terms', 'privacy']) {
      await ds.getRepository(Consent).save(
        ds.getRepository(Consent).create({
          userId: parentId,
          consentType,
          policyVersion: '2026-01-01',
          granted: true,
        }),
      );
    }

    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    adminToken = (await tokens.issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('consent coverage measures against the published version', () => {
    it('reports a user on superseded text as outdated, not covered', async () => {
      const res = await http
        .get('/admin/compliance/consent-coverage')
        .set(auth(adminToken))
        .expect(200);

      // The report must say what it is judging by, or "covered" is unfalsifiable.
      expect(res.body.currentVersions.privacy).toBeTruthy();
      expect(res.body.currentVersions.privacy).not.toBe('2026-01-01');

      const gap = res.body.gaps.find((g: { userId: string }) => g.userId === parentId);
      expect(gap).toBeTruthy();
      // They DID consent — so this is not a "missing" gap.
      expect(gap.missing).not.toEqual(expect.arrayContaining(['terms', 'privacy']));
      expect(gap.outdated.map((o: { type: string }) => o.type).sort()).toEqual(['privacy', 'terms']);
      expect(gap.outdated[0].acceptedVersion).toBe('2026-01-01');
    });

    it('clears the outdated flag once they accept the current documents', async () => {
      // This parent's child has no consent on record at all, so the re-consent
      // gate asks for the Children's Data Notice too (decision 3B) — accepting
      // only the Terms and Privacy Policy is refused, naming what is missing.
      const partial = await http
        .post('/me/consents/reaccept')
        .set(auth(parentToken))
        .send({ types: ['terms', 'privacy'] })
        .expect(400);
      expect(partial.body.message).toMatch(/Children's Data Notice/);

      await http
        .post('/me/consents/reaccept')
        .set(auth(parentToken))
        .send({ types: ['terms', 'privacy', 'child_data'] })
        .expect(200);

      const res = await http
        .get('/admin/compliance/consent-coverage')
        .set(auth(adminToken))
        .expect(200);
      // Fully covered now, the child included: no gap reported for this parent.
      expect(res.body.gaps.find((g: { userId: string }) => g.userId === parentId)).toBeUndefined();
    });

    /**
     * A purpose-specific consent is measured against ITS OWN document version.
     *
     * `kyc_processing` used to borrow POLICY_VERSION_PRIVACY, so the 2026-09-10
     * revision — which rewrote the lesson-location disclosure and said nothing
     * about Ghana Cards — marked every existing tutor's KYC consent superseded,
     * with no flow anywhere to renew it. A report that is permanently red for a
     * reason nobody can act on is how a real gap gets lost in the noise.
     */
    async function seedTutorWithConsents(
      phone: string,
      versions: { terms: string; privacy: string; kyc: string },
    ): Promise<string> {
      const tutor = await ds.getRepository(User).save(
        ds.getRepository(User).create({
          role: 'teacher',
          phoneE164: phone,
          fullName: 'Consent Tutor',
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );
      const rows: Array<[string, string]> = [
        ['terms', versions.terms],
        ['privacy', versions.privacy],
        ['kyc_processing', versions.kyc],
      ];
      for (const [consentType, policyVersion] of rows) {
        await ds.getRepository(Consent).save(
          ds.getRepository(Consent).create({
            userId: tutor.id,
            consentType,
            policyVersion,
            granted: true,
          }),
        );
      }
      return tutor.id;
    }

    const coverage = async () =>
      (await http.get('/admin/compliance/consent-coverage').set(auth(adminToken)).expect(200)).body;

    it('judges KYC consent against its own version, not the Privacy Policy revision', async () => {
      const body = await coverage();
      // The report states what it judges by — and KYC is no longer the privacy version.
      expect(body.currentVersions.kyc_processing).toBe('2026-01-01');
      expect(body.currentVersions.privacy).not.toBe(body.currentVersions.kyc_processing);

      const tutorId = await seedTutorWithConsents('+233297000001', {
        terms: body.currentVersions.terms,
        privacy: body.currentVersions.privacy,
        kyc: '2026-01-01', // the KYC version in force — untouched by the privacy bump
      });

      const after = await coverage();
      // Fully covered, so they must not appear in the gap list at all.
      expect(after.gaps.find((g: { userId: string }) => g.userId === tutorId)).toBeUndefined();
    });

    it('does not report a consent given against a NEWER version as outdated', async () => {
      const body = await coverage();
      // Real shape: a tutor onboarded after 2026-09-10 has a kyc row stamped with
      // the privacy version of the day, which is NEWER than the KYC version now in
      // force. Being ahead of the published text is not a gap — but an
      // exact-equality test called it one.
      const tutorId = await seedTutorWithConsents('+233297000002', {
        terms: body.currentVersions.terms,
        privacy: body.currentVersions.privacy,
        kyc: '2026-09-10',
      });

      const after = await coverage();
      expect(after.gaps.find((g: { userId: string }) => g.userId === tutorId)).toBeUndefined();
    });
  });

  describe('the 90-day check-in GPS scrub', () => {
    it('clears every copy of an old fix, and leaves a live dispute alone', async () => {
      const res = await http.post('/admin/scheduler/retention').set(auth(adminToken)).expect(200);
      expect(res.body.sessions).toBeGreaterThanOrEqual(1);
      expect(res.body.events).toBeGreaterThanOrEqual(1);
      expect(res.body.disputeEvidence).toBe(1);

      // 1. the session columns — on a CANCELLED session, which never settles
      const stale = await ds.getRepository(Session).findOneByOrFail({ id: staleSessionId });
      expect(stale.openLat).toBeNull();
      expect(stale.openLng).toBeNull();

      // 2. the event payload — the same coordinates, written on the transition
      const events = await ds.getRepository(SessionEvent).find({ where: { sessionId: staleSessionId } });
      for (const e of events) {
        expect(e.payload).not.toHaveProperty('lat');
        expect(e.payload).not.toHaveProperty('lng');
        // Everything else on the event is untouched.
        expect(e.payload.deviceId).toBe('dev-1');
      }

      // 3. the dispute snapshot, for a dispute that is closed
      const closed = await ds
        .getRepository(DisputeEvidence)
        .findOneByOrFail({ id: closedDisputeEvidenceId });
      expect(closed.snapshot).not.toHaveProperty('openLat');
      expect(closed.snapshot).not.toHaveProperty('openLng');
      const closedEvents = closed.snapshot.events as { payload: Record<string, unknown> }[];
      expect(closedEvents[0].payload).not.toHaveProperty('lat');
      expect(closedEvents[0].payload.scanner).toBe('parent');
      expect(closed.snapshot.statusAtDispute).toBe('logged');

      // A dispute still under review is arguing about exactly these coordinates.
      const live = await ds
        .getRepository(DisputeEvidence)
        .findOneByOrFail({ id: liveDisputeEvidenceId });
      expect(live.snapshot.openLat).toBe(5.6037);
    });

    it('leaves a recent lesson inside the window untouched', async () => {
      const recent = await ds.getRepository(Session).findOneByOrFail({ id: recentSessionId });
      expect(recent.openLat).toBe(5.6037);
    });

    it('is idempotent — a second sweep finds nothing left to scrub', async () => {
      const res = await http.post('/admin/scheduler/retention').set(auth(adminToken)).expect(200);
      expect(res.body).toEqual({ sessions: 0, events: 0, disputeEvidence: 0 });
    });
  });

  describe('the lesson location', () => {
    it('is in the parent’s own export', async () => {
      const res = await http.get('/me/data-export').set(auth(parentToken)).expect(200);
      expect(res.body.lessonLocations).toEqual([
        {
          contractId,
          latitude: 5.6037,
          longitude: -0.187,
          label: 'Blue gate, second house',
          // No tutor correction outstanding on this contract. Asserted rather
          // than omitted: the export is the family's whole location record, and
          // a silently-absent field is how one goes missing.
          suggested: null,
        },
      ]);
    });

    it('is never in the tutor’s export — the coordinates are the family’s', async () => {
      const teacherToken = (await app.get(TokenService).issuePair({ id: teacherId, role: 'teacher' }))
        .accessToken;
      const res = await http.get('/me/data-export').set(auth(teacherToken)).expect(200);
      expect(res.body.lessonLocations).toEqual([]);
    });

    it('is deleted when the parent deletes their account', async () => {
      // The open dispute seeded above is an outstanding obligation, so deletion
      // is refused until it is settled — the guard doing its job.
      await http.post('/me/account/delete').set(auth(parentToken)).expect(409);
      await ds.getRepository(Dispute).update({ contractId }, { status: 'resolved' });

      const res = await http.post('/me/account/delete').set(auth(parentToken)).expect(200);
      expect(res.body.anonymized).toEqual(expect.arrayContaining(['contract_locations']));

      const contract = await ds.getRepository(Contract).findOneByOrFail({ id: contractId });
      expect(contract.locationLat).toBeNull();
      expect(contract.locationLng).toBeNull();
      expect(contract.locationLabel).toBeNull();
      // The arrangement itself survives — erasure anonymises, it does not delete.
      expect(contract.status).toBe('completed');
    });

    it('and the tutor’s standing meeting room goes when THEY are erased', async () => {
      // A tutor's room is very often their personal Zoom/Meet URL, so it is
      // their data sitting on someone else's contract — the mirror image of the
      // lesson location above, one column over. Erasure fixed the location and
      // would have walked straight past this.
      const contracts = ds.getRepository(Contract);
      await contracts.update(
        { id: contractId },
        { meetingLink: 'https://us05web.zoom.us/j/personal-room', meetingLinkSetAt: new Date() },
      );

      const res = await http
        .post(`/admin/compliance/users/${teacherId}/erase`)
        .set(auth(adminToken))
        .expect(200);
      expect(res.body.anonymized).toContain('contract_meeting_links');

      const after = await contracts.findOneByOrFail({ id: contractId });
      expect(after.meetingLink).toBeNull();
      expect(after.meetingLinkSetAt).toBeNull();
    });
  });

  describe('withdrawing a consent', () => {
    let userId: string;
    let token: string;
    const withdrawals = () =>
      ds.getRepository(AuditLog).count({ where: { action: 'compliance.consent_withdrawn', actorId: userId } });

    beforeAll(async () => {
      const u = await ds.getRepository(User).save(
        ds.getRepository(User).create({
          role: 'parent',
          phoneE164: '+233291000843',
          fullName: 'Withdrawing Parent',
          status: 'active',
          phoneVerifiedAt: new Date(),
        }),
      );
      userId = u.id;
      token = (await app.get(TokenService).issuePair({ id: userId, role: 'parent' })).accessToken;
      await ds.getRepository(Consent).save([
        ds.getRepository(Consent).create({ userId, consentType: 'privacy', policyVersion: '2026-09-10', granted: true }),
        ds.getRepository(Consent).create({ userId, consentType: 'kyc_processing', policyVersion: '2026-01-01', granted: true }),
      ]);
    });

    it('refuses to "withdraw" marketing consent, which Sua never asks for', async () => {
      const res = await http.post('/me/consents/marketing/withdraw').set(auth(token)).expect(400);
      expect(res.body.message).toMatch(/doesn't ask for marketing/);
      await http.post('/me/consents/nonsense/withdraw').set(auth(token)).expect(400);
      expect(await withdrawals()).toBe(0);
    });

    it('records a withdrawal only when one happened', async () => {
      const real = await http.post('/me/consents/kyc_processing/withdraw').set(auth(token)).expect(200);
      expect(real.body).toEqual({ withdrawn: 1 });
      expect(await withdrawals()).toBe(1);

      // A second tap changes nothing, and is not recorded as a second withdrawal.
      const again = await http.post('/me/consents/kyc_processing/withdraw').set(auth(token)).expect(200);
      expect(again.body).toEqual({ withdrawn: 0 });
      expect(await withdrawals()).toBe(1);
    });

    /**
     * Decision 4B. Sua can't run an account without the Terms and Privacy Policy,
     * so a bare withdrawal only locked the app behind the re-consent gate, whose
     * one exit was to accept again. The API now refuses it and names the route
     * that IS the withdrawal: closing the account. Decision 3B does the same for
     * a child's data, whose route is removing the child.
     */
    it('refuses a bare withdrawal of the Terms, Privacy Policy or a child’s data, naming the route', async () => {
      for (const type of ['terms', 'privacy'] as const) {
        const res = await http.post(`/me/consents/${type}/withdraw`).set(auth(token)).expect(409);
        expect(res.body.route).toBe('close_account');
        expect(res.body.message).toMatch(/close your account/);
      }
      const child = await http.post('/me/consents/child_data/withdraw').set(auth(token)).expect(409);
      expect(child.body.route).toBe('remove_child');

      // Nothing was withdrawn: the privacy consent is still live.
      const privacy = await ds.getRepository(Consent).findOneByOrFail({ userId, consentType: 'privacy' });
      expect(privacy.withdrawnAt).toBeNull();
      expect(await withdrawals()).toBe(1);
    });
  });
});

async function lastEventId(ds: DataSource, sessionId: string): Promise<string> {
  const row = await ds
    .getRepository(SessionEvent)
    .findOneOrFail({ where: { sessionId }, order: { createdAt: 'DESC' } });
  return row.id;
}
