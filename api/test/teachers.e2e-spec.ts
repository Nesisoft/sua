import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Consent, LedgerAccount, Notification, Subject } from '../src/database/entities';
import { AppConfigService } from '../src/config/app-config.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp, RecordingOtpSender } from './utils/test-app';
import { startFakeS3, stopFakeS3 } from './utils/fake-s3';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('teacher onboarding & verification (Phase 1)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let subjectId: string;
  let adminToken: string;
  let adminRole: string;

  beforeAll(async () => {
    // Documents are encrypted and stored by the API now, so uploading one needs storage.
    await startFakeS3();
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    // Phase 1 has no subject seed (catalog management is Phase 2) — insert one SHS
    // subject (level 3, pricing band GHS 70–120) for the onboarding flow.
    const subject = await ds
      .getRepository(Subject)
      .save(ds.getRepository(Subject).create({ name: 'Mathematics', levelId: 3 }));
    subjectId = subject.id;

    // Admins are provisioned out-of-band, never via public OTP.
    await app.get(UsersService).provisionStaff('+233260000011', 'admin', 'Ops Admin');
    const login = await loginExisting('+233260000011');
    adminToken = login.accessToken;
    adminRole = login.user.role;
  });

  afterAll(async () => {
    await app.close();
    await stopFakeS3();
  });

  async function registerUser(phone: string, role: 'teacher' | 'parent') {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role, fullName: 'Test User', acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  async function loginExisting(phone: string) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    // No role / consent — an existing user simply logs in.
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code }).expect(200);
    return res.body;
  }

  async function completeGates(token: string, card: string, withGes = false) {
    await http
      .put('/teachers/me/profile')
      .set(auth(token))
      .send({
        capability: 'in_person',
        languages: ['English', 'Twi'],
        bio: 'Experienced SHS mathematics tutor.',
        yearsExperience: 5,
        serviceGeohash5: 'gbjk2',
        serviceRadiusKm: 10,
      })
      .expect(200);
    // Per-session model: a priced level is the pricing gate for submission, and a
    // subject is a strength AT one of those levels — so levels come first.
    await http
      .put('/teachers/me/levels')
      .set(auth(token))
      .send({ levels: [{ levelId: 3, hourlyRateMinor: 9000 }] })
      .expect(200);
    await http
      .post('/teachers/me/subjects')
      .set(auth(token))
      .send({ subjectId, mode: 'in_person' })
      .expect(200);
    await http.put('/teachers/me/ghana-card').set(auth(token)).send({ number: card }).expect(200);
    for (const docType of ['ghana_card_front', 'ghana_card_back', 'academic_certificate']) {
      await http
        .post(`/teachers/me/documents/${docType}`)
        .set(auth(token))
        .set('content-type', 'image/jpeg')
        .send(Buffer.from(`fake ${docType}`))
        .expect(201);
    }
    if (withGes) {
      await http
        .post('/teachers/me/documents/ges_licence')
        .set(auth(token))
        .set('content-type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4 fake licence'))
        .expect(201);
    }
    await http
      .post('/teachers/me/references')
      .set(auth(token))
      .send({ refName: 'Mr Head', refPhone: '+233200000010', relationship: 'School head' })
      .expect(200);
    await http
      .post('/teachers/me/references')
      .set(auth(token))
      .send({ refName: 'Ama Colleague', refPhone: '0241112222', relationship: 'Senior colleague' })
      .expect(200);
    await http
      .post('/teachers/me/safety-declaration')
      .set(auth(token))
      .send({ policyVersion: '2026-01-01' })
      .expect(200);
  }

  const adminGet = (path: string) => http.get(path).set(auth(adminToken));
  const adminPost = (path: string) => http.post(path).set(auth(adminToken));

  it('admin provisioned out-of-band logs in via OTP without a role (auth refinement)', () => {
    expect(adminRole).toBe('admin');
  });

  it('runs a teacher through all three gates, an admin approval, and into discovery', async () => {
    const teacher = await registerUser('+233260000010', 'teacher');

    // Cannot submit while incomplete.
    await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(400);

    await completeGates(teacher.token, 'GHA-123456789-0', true);

    const submitted = await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(200);
    expect(submitted.body.verificationStatus).toBe('documents_submitted');
    expect(submitted.body.checklist.canSubmit).toBe(true);

    // Not discoverable until approved.
    await http.get(`/teachers/${teacher.userId}`).expect(404);

    // Appears in the admin queue.
    const queue = await adminGet('/admin/verifications').expect(200);
    expect(queue.body.some((q: { teacherId: string }) => q.teacherId === teacher.userId)).toBe(true);

    // Claim → under_review.
    await adminPost(`/admin/verifications/${teacher.userId}/claim`).expect(200);

    // Detail exposes signed download URLs (no network needed to sign).
    const detail = await adminGet(`/admin/verifications/${teacher.userId}`).expect(200);
    expect(detail.body.documents.length).toBeGreaterThanOrEqual(4);
    expect(detail.body.documents[0].downloadUrl).toEqual(expect.any(String));
    expect(detail.body.hasGhanaCard).toBe(true);
    // The raw Ghana Card number is never serialised.
    expect(JSON.stringify(detail.body)).not.toContain('GHA-123456789-0');

    // Approving before documents are accepted is refused.
    await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'approved' })
      .expect(400);

    for (const doc of detail.body.documents) {
      await adminPost(`/admin/verifications/${teacher.userId}/documents/${doc.id}/review`)
        .send({ status: 'accepted' })
        .expect(200);
    }
    await adminPost(`/admin/verifications/${teacher.userId}/references/${detail.body.references[0].id}/contact`)
      .send({ outcome: 'Confirmed — strong recommendation' })
      .expect(200);

    const approved = await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'approved', note: 'All checks passed' })
      .expect(200);
    expect(approved.body.verificationStatus).toBe('approved');
    expect(approved.body.approvedAt).toEqual(expect.any(String));
    expect(approved.body.badges.map((b: { badge: string }) => b.badge).sort()).toEqual([
      'ges_licensed',
      'verified',
    ]);

    // The decision that gates whether someone can earn at all is now told to them.
    const decisionNotes = await ds
      .getRepository(Notification)
      .find({ where: { userId: teacher.userId } });
    expect(decisionNotes.map((n) => n.template)).toContain('verification_approved');

    // Post-approval: the teacher sets availability to become bookable/discoverable.
    await http.get(`/teachers/${teacher.userId}`).expect(404); // not yet (no windows)
    await http
      .put('/teachers/me/availability/windows')
      .set(auth(teacher.token))
      .send({ windows: [{ weekday: 1, startTime: '15:00', endTime: '18:00' }] })
      .expect(200);

    // Now discoverable by a search query.
    const one = await http.get(`/teachers/${teacher.userId}`).expect(200);
    expect(one.body.id).toBe(teacher.userId);
    expect(one.body.subjects[0].subjectName).toBe('Mathematics');
    const list = await http.get('/teachers').query({ subjectId }).expect(200);
    expect(list.body.some((t: { id: string }) => t.id === teacher.userId)).toBe(true);

    // --- badges an admin awards by hand, and can take back -------------------
    // `school_verified`/`community_referred` are documented as admin-granted and
    // had no console route at all; and `revoked_at` was honoured by every reader
    // while nothing could set it, so a badge once granted was permanent.
    const granted = await adminPost(`/admin/verifications/${teacher.userId}/badges`)
      .send({ badge: 'school_verified', detail: 'Confirmed by the head teacher' })
      .expect(200);
    expect(granted.body.map((b: { badge: string }) => b.badge)).toContain('school_verified');

    // It reaches the parent-facing view, which is the only place it matters.
    const publicBefore = await http.get(`/teachers/${teacher.userId}`).expect(200);
    expect(publicBefore.body.badges.map((b: { badge: string }) => b.badge)).toContain(
      'school_verified',
    );

    await adminPost(`/admin/verifications/${teacher.userId}/badges/school_verified/revoke`)
      .send({ reason: 'x' })
      .expect(400); // the reason is mandatory and must say something

    const revoked = await adminPost(
      `/admin/verifications/${teacher.userId}/badges/school_verified/revoke`,
    )
      .send({ reason: 'The school retracted their confirmation' })
      .expect(200);
    expect(revoked.body.map((b: { badge: string }) => b.badge)).not.toContain('school_verified');
    // Gone from discovery too — the badge a parent chooses on.
    const publicAfter = await http.get(`/teachers/${teacher.userId}`).expect(200);
    expect(publicAfter.body.badges.map((b: { badge: string }) => b.badge)).not.toContain(
      'school_verified',
    );
    // Idempotent: revoking again is a no-op, so a double-click cannot fail.
    await adminPost(`/admin/verifications/${teacher.userId}/badges/school_verified/revoke`)
      .send({ reason: 'The school retracted their confirmation' })
      .expect(200);
    // A badge they never held is 404, not a silent success.
    await adminPost(`/admin/verifications/${teacher.userId}/badges/community_referred/revoke`)
      .send({ reason: 'Never awarded' })
      .expect(404);

    // Zero-balance teacher wallet provisioned (no money moves until Phase 4).
    const wallet = await ds.getRepository(LedgerAccount).findOne({
      where: { accountType: 'teacher_wallet', ownerId: teacher.userId, currency: 'GHS' },
    });
    expect(wallet).toBeTruthy();
    expect(wallet?.balanceMinor).toBe(0);

    // An APPROVED tutor can still correct their own details. This is the property
    // the post-approval editor rests on: the onboarding wizard stops accepting
    // edits once approved, so if a status guard were ever added here a tutor who
    // moved house would be stuck being matched to their old neighbourhood with
    // nothing in the app to change it — and the Privacy Policy says "Correct it.
    // Edit your details in the app."
    const edited = await http
      .put('/teachers/me/profile')
      .set(auth(teacher.token))
      .send({ capability: 'virtual', serviceGeohash5: 'ebzze', languages: ['English', 'Twi'] })
      .expect(200);
    expect(edited.body.capability).toBe('virtual');
    expect(edited.body.serviceGeohash5).toBe('ebzze');
    expect(edited.body.verificationStatus).toBe('approved'); // editing does not un-verify
    // ...and the change is what discovery now reads.
    const afterEdit = await http.get(`/teachers/${teacher.userId}`).expect(200);
    expect(afterEdit.body.capability).toBe('virtual');

    // Approval-time KPI is recording.
    const kpi = await adminGet('/admin/verifications/kpi/approval-time').expect(200);
    expect(kpi.body.sampleSize).toBeGreaterThanOrEqual(1);
    expect(typeof kpi.body.averageSeconds).toBe('number');
    expect(kpi.body.averageSeconds).toBeGreaterThanOrEqual(0);
  });

  it('validates per-level session rates against the level pricing band', async () => {
    const teacher = await registerUser('+233260000002', 'teacher');
    // SHS band is GHS 70–120 (7000–12000 pesewas); 500 is below the floor.
    const rejected = await http
      .put('/teachers/me/levels')
      .set(auth(teacher.token))
      .send({ levels: [{ levelId: 3, hourlyRateMinor: 500 }] })
      .expect(400);
    // The message reads in Cedis, not pesewas jargon (teacher-facing copy).
    expect(rejected.body.message).toContain('GH₵');
    expect(rejected.body.message).toContain('per hour');
    expect(rejected.body.message).not.toContain('minor units');

    // A rate inside the band is accepted; a subject is a strength (no rate needed).
    const ok = await http
      .put('/teachers/me/levels')
      .set(auth(teacher.token))
      .send({ levels: [{ levelId: 3, hourlyRateMinor: 9000 }] })
      .expect(200);
    expect(ok.body.levels.some((l: { hourlyRateMinor: number }) => l.hourlyRateMinor === 9000)).toBe(true);
    await http
      .post('/teachers/me/subjects')
      .set(auth(teacher.token))
      .send({ subjectId, mode: 'in_person' })
      .expect(200);
  });

  it('only accepts a strength at a level the teacher prices', async () => {
    const teacher = await registerUser('+233260000006', 'teacher');
    // The catalog stores one subject row per level, so the same name recurs across
    // levels. A tutor who prices SHS must not end up listing the Primary row — their
    // profile would advertise a level they neither price nor appear in discovery for.
    // Seeded by migration 0003 — 'Mathematics' exists at Primary AND at SHS.
    const primaryMaths = await ds.getRepository(Subject).findOneByOrFail({ levelId: 1, name: 'Mathematics' });

    // No levels priced yet: nothing is listable.
    await http
      .post('/teachers/me/subjects')
      .set(auth(teacher.token))
      .send({ subjectId, mode: 'in_person' })
      .expect(400);

    await http
      .put('/teachers/me/levels')
      .set(auth(teacher.token))
      .send({ levels: [{ levelId: 3, hourlyRateMinor: 9000 }] })
      .expect(200);

    // SHS is priced, Primary is not.
    const rejected = await http
      .post('/teachers/me/subjects')
      .set(auth(teacher.token))
      .send({ subjectId: primaryMaths.id, mode: 'in_person' })
      .expect(400);
    expect(rejected.body.message).toContain('Primary');

    const ok = await http
      .post('/teachers/me/subjects')
      .set(auth(teacher.token))
      .send({ subjectId, mode: 'in_person' })
      .expect(200);
    expect(ok.body.subjects.map((s: { levelId: number }) => s.levelId)).toEqual([3]);
  });

  it('adds and removes referees', async () => {
    const teacher = await registerUser('+233260000003', 'teacher');
    await http
      .post('/teachers/me/references')
      .set(auth(teacher.token))
      .send({ refName: 'Ref One', refPhone: '+233200000021', relationship: 'Head teacher' })
      .expect(200);
    await http
      .post('/teachers/me/references')
      .set(auth(teacher.token))
      .send({ refName: 'Ref Two', refPhone: '+233200000022', relationship: 'Senior colleague' })
      .expect(200);

    const before = await http.get('/teachers/me').set(auth(teacher.token)).expect(200);
    expect(before.body.references).toHaveLength(2);
    const removeId = before.body.references[0].id;

    const after = await http
      .delete(`/teachers/me/references/${removeId}`)
      .set(auth(teacher.token))
      .expect(200);
    expect(after.body.references).toHaveLength(1);
    expect(after.body.references.some((r: { id: string }) => r.id === removeId)).toBe(false);

    // Removing an unknown/already-removed referee → 404.
    await http.delete(`/teachers/me/references/${removeId}`).set(auth(teacher.token)).expect(404);
  });

  it('enforces one Ghana Card per teacher (blind-index uniqueness)', async () => {
    const t1 = await registerUser('+233260000030', 'teacher');
    const t2 = await registerUser('+233260000031', 'teacher');
    await http.put('/teachers/me/ghana-card').set(auth(t1.token)).send({ number: 'GHA-987654321-1' }).expect(200);
    // A different teacher cannot claim the same card.
    await http.put('/teachers/me/ghana-card').set(auth(t2.token)).send({ number: 'GHA-987654321-1' }).expect(409);
    // The owner re-saving their own card is fine (idempotent).
    await http.put('/teachers/me/ghana-card').set(auth(t1.token)).send({ number: 'GHA-987654321-1' }).expect(200);
  });

  it('re-captures KYC consent when its policy version is bumped', async () => {
    // POLICY_VERSION_KYC_PROCESSING is the documented way to signal that what
    // Sua does with a Ghana Card has materially changed. It was a lever nobody
    // could pull: `hasKycConsent` matched on TYPE ALONE, and `setGhanaCard` only
    // records consent when that is false — so after a bump the stale row
    // suppressed the write and NO path anywhere could produce a current-version
    // row. The compliance report would go red permanently, which is the exact
    // failure the per-type version exists to avoid.
    const config = app.get(AppConfigService);
    const env = config.env as unknown as Record<string, string>;
    const original = env.POLICY_VERSION_KYC_PROCESSING;
    const t = await registerUser('+233260000040', 'teacher');
    const card = 'GHA-444555666-7';

    try {
      await http.put('/teachers/me/ghana-card').set(auth(t.token)).send({ number: card }).expect(200);
      const before = await http.get('/teachers/me/status').set(auth(t.token)).expect(200);
      expect(before.body.checklist.kycConsentGranted).toBe(true);

      // What Sua does with the card changes; ops bumps the version.
      env.POLICY_VERSION_KYC_PROCESSING = '2027-03-01';

      const stale = await http.get('/teachers/me/status').set(auth(t.token)).expect(200);
      expect(stale.body.checklist.kycConsentGranted).toBe(false);

      // The renewal path needs no new screen: the checklist routes the tutor
      // back to the Ghana Card step, and re-saving their own card re-captures.
      await http.put('/teachers/me/ghana-card').set(auth(t.token)).send({ number: card }).expect(200);
      const after = await http.get('/teachers/me/status').set(auth(t.token)).expect(200);
      expect(after.body.checklist.kycConsentGranted).toBe(true);

      // The old agreement is preserved beside the new one — consent rows are a
      // history of what was agreed and when, never overwritten.
      const rows = await ds
        .getRepository(Consent)
        .find({ where: { userId: t.userId, consentType: 'kyc_processing' } });
      expect(rows.map((r) => r.policyVersion).sort()).toEqual([original, '2027-03-01'].sort());
    } finally {
      env.POLICY_VERSION_KYC_PROCESSING = original;
    }
  });

  it('enforces role-based access on teacher and admin routes', async () => {
    const parent = await registerUser('+233260000020', 'parent');
    const teacher = await registerUser('+233260000021', 'teacher');

    await http.get('/teachers/me').set(auth(parent.token)).expect(403); // teacher-only
    await http.get('/admin/verifications').set(auth(teacher.token)).expect(403); // admin-only
    await http.get('/admin/verifications').expect(401); // unauthenticated
  });

  it('lets an admin undo a rejection instead of locking the tutor out for 30 days', async () => {
    const teacher = await registerUser('+233260000041', 'teacher');
    await completeGates(teacher.token, 'GHA-111111112-1', false);
    await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(200);
    await adminPost(`/admin/verifications/${teacher.userId}/claim`).expect(200);
    await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'rejected', note: 'Wrong person — reviewer error' })
      .expect(200);

    // The dead end: a rejected profile can reach neither claim nor decision,
    // and the tutor is barred from re-applying for TEACHER_REAPPLY_AFTER_DAYS.
    await adminPost(`/admin/verifications/${teacher.userId}/claim`).expect(400);
    await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'approved' })
      .expect(400);
    const blocked = await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(403);
    expect(blocked.body.message).toContain('re-apply');

    // A reason is required — an unexplained reversal is as hard to audit as the
    // mistake it corrects.
    await adminPost(`/admin/verifications/${teacher.userId}/reopen`).send({}).expect(400);

    const reopened = await adminPost(`/admin/verifications/${teacher.userId}/reopen`)
      .send({ note: 'Confused with another applicant' })
      .expect(200);
    expect(reopened.body.verificationStatus).toBe('under_review');

    // The tutor's screen stops showing a reason that no longer stands, and they
    // are told — they have no other way to find out.
    const status = await http.get('/teachers/me/status').set(auth(teacher.token)).expect(200);
    expect(status.body.verificationStatus).toBe('under_review');
    expect(status.body.rejectedReason).toBeNull();
    const notes = await ds
      .getRepository(Notification)
      .count({ where: { userId: teacher.userId, template: 'verification_reopened' } });
    expect(notes).toBe(1);

    // And the normal decision flow applies again, all the way to approval —
    // which is the whole point of undoing a rejection made in error.
    const detail = await adminGet(`/admin/verifications/${teacher.userId}`).expect(200);
    for (const doc of detail.body.documents) {
      if (doc.status !== 'accepted') {
        await adminPost(`/admin/verifications/${teacher.userId}/documents/${doc.id}/review`)
          .send({ status: 'accepted' })
          .expect(200);
      }
    }
    await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'approved' })
      .expect(200);

    // Only a rejection can be reopened.
    await adminPost(`/admin/verifications/${teacher.userId}/reopen`)
      .send({ note: 'not rejected' })
      .expect(400);
  });

  it('supports the more_info_required → resubmit → approve loop', async () => {
    const teacher = await registerUser('+233260000040', 'teacher');
    await completeGates(teacher.token, 'GHA-111111111-1', false);
    await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(200);

    await adminPost(`/admin/verifications/${teacher.userId}/claim`).expect(200);
    const detail = await adminGet(`/admin/verifications/${teacher.userId}`).expect(200);
    const front = detail.body.documents.find(
      (d: { docType: string }) => d.docType === 'ghana_card_front',
    );
    await adminPost(`/admin/verifications/${teacher.userId}/documents/${front.id}/review`)
      .send({ status: 'rejected', note: 'Photo is too blurry' })
      .expect(200);
    await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'more_info_required', note: 'Please re-upload a clear Ghana Card front' })
      .expect(200);

    // Teacher sees the status and the reviewer's note.
    const status = await http.get('/teachers/me/status').set(auth(teacher.token)).expect(200);
    expect(status.body.verificationStatus).toBe('more_info_required');
    expect(
      status.body.documentNotes.some((n: { reviewNote: string }) => n.reviewNote === 'Photo is too blurry'),
    ).toBe(true);
    // The DECISION note, which is what a more_info_required decision requires and
    // what actually tells the tutor what to do. It was recorded on the transition
    // and rendered nowhere: `rejectedReason` is only written on a rejection, so
    // this test's own name ("sees the reviewer's note") was previously untrue.
    expect(status.body.reviewerNote).toBe('Please re-upload a clear Ghana Card front');
    expect(status.body.checklist.canSubmit).toBe(false);

    // Re-upload and resubmit.
    await http
      .post('/teachers/me/documents/ghana_card_front')
      .set(auth(teacher.token))
      .set('content-type', 'image/jpeg')
      .send(Buffer.from('a clearer photo'))
      .expect(201);
    await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(200);

    // Admin re-reviews and approves.
    await adminPost(`/admin/verifications/${teacher.userId}/claim`).expect(200);
    const detail2 = await adminGet(`/admin/verifications/${teacher.userId}`).expect(200);
    for (const doc of detail2.body.documents) {
      if (doc.status !== 'accepted') {
        await adminPost(`/admin/verifications/${teacher.userId}/documents/${doc.id}/review`)
          .send({ status: 'accepted' })
          .expect(200);
      }
    }
    const approved = await adminPost(`/admin/verifications/${teacher.userId}/decision`)
      .send({ decision: 'approved', note: 'Resolved' })
      .expect(200);
    expect(approved.body.verificationStatus).toBe('approved');
  });

  // Families search by distance from their own area. A tutor approved without
  // one is not excluded from search, but they sort last with nothing beside
  // their name and drop out entirely of a "tutors near me" search — and nothing
  // anywhere tells them, so the gate has to be at submission.
  it('will not let an in-person tutor submit without a service area', async () => {
    const teacher = await registerUser('+233260000044', 'teacher');
    await completeGates(teacher.token, 'GHA-123456744-0');

    // Everything else is done — clearing ONLY the area must be enough to block it.
    await http
      .put('/teachers/me/profile')
      .set(auth(teacher.token))
      .send({ serviceGeohash5: '' })
      .expect(200);

    let status = await http.get('/teachers/me/status').set(auth(teacher.token)).expect(200);
    expect(status.body.checklist.hasServiceArea).toBe(false);
    expect(status.body.checklist.canSubmit).toBe(false);
    await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(400);

    // An online-only tutor is exempt: distance means nothing to them, and gating
    // on it would stop them ever submitting.
    await http
      .put('/teachers/me/profile')
      .set(auth(teacher.token))
      .send({ capability: 'virtual' })
      .expect(200);
    status = await http.get('/teachers/me/status').set(auth(teacher.token)).expect(200);
    expect(status.body.checklist.hasServiceArea).toBe(true);
    expect(status.body.checklist.canSubmit).toBe(true);

    // Back to in-person, with a real area this time — submits.
    await http
      .put('/teachers/me/profile')
      .set(auth(teacher.token))
      .send({ capability: 'both', serviceGeohash5: 'GBJK2' })
      .expect(200);
    const profile = await http.get('/teachers/me').set(auth(teacher.token)).expect(200);
    // Normalised on write, so two spellings of one cell can't look different.
    expect(profile.body.serviceGeohash5).toBe('gbjk2');
    const submitted = await http.post('/teachers/me/submit').set(auth(teacher.token)).expect(200);
    expect(submitted.body.checklist.canSubmit).toBe(true);
  });

  // A junk area is silent, not loud: `geohashDistanceKm` returns null for a cell
  // it can't decode, so a "tutors near me" search filters out EVERY tutor and
  // shows an empty list with no error to explain it.
  it('rejects an area code outside the geohash alphabet', async () => {
    const teacher = await registerUser('+233260000045', 'teacher');
    await http
      .put('/teachers/me/profile')
      .set(auth(teacher.token))
      .send({ serviceGeohash5: 'ailou' })
      .expect(400);
  });
});
