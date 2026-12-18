import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  Booking,
  Contract,
  ContractSubject,
  Notification,
  Review,
  Session,
  Subject,
  TeacherProfile,
  User,
  Ward,
} from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { TokenService } from '../src/identity/token/token.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * Reporting and hiding reviews (Apple guideline 1.2). A review appears on the
 * tutor's public profile the moment it is written; until now nobody could
 * report one and the only way to take one down was editing the database.
 */
describe('review reporting and moderation', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let tokens: TokenService;

  let adminId: string;
  let adminToken: string;
  let teacherId: string;
  let teacherToken: string;
  let otherTeacherToken: string;
  let authorId: string;
  let authorToken: string;
  let browserId: string;
  let browserToken: string;
  let wardId: string;
  let subjectId: string;

  /** A 1-star review (the one reported) and a 5-star one, both about the tutor. */
  let harshId: string;
  let kindId: string;

  const notes = (userId: string, template: string) =>
    ds.getRepository(Notification).find({ where: { userId, template } });
  const rating = async () =>
    (await ds.getRepository(TeacherProfile).findOneByOrFail({ userId: teacherId })).ratingAvg;
  const publicIds = async () =>
    ((await http.get(`/teachers/${teacherId}/reviews`).expect(200)).body.reviews as Array<{ id: string }>).map(
      (r) => r.id,
    );

  const person = async (role: 'parent' | 'teacher', phone: string, name: string) => {
    const users = ds.getRepository(User);
    const u = await users.save(
      users.create({ role, phoneE164: phone, fullName: name, status: 'active', phoneVerifiedAt: new Date() }),
    );
    return { id: u.id, token: (await tokens.issuePair({ id: u.id, role })).accessToken };
  };

  /** A contract between a parent and the tutor, with one verified lesson. */
  const contractFor = async (parentId: string) => {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 1,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 0,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        status: 'active',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: new Date().toISOString().slice(0, 10),
        confirmedBy: adminId,
      }),
    );
    const cs = await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId,
        subjectId,
        mode: 'in_person',
        hourlyRateMinor: 10000,
        hoursPerSession: 1,
        sessionsPerWeek: 1,
      }),
    );
    await ds.getRepository(Session).save(
      ds.getRepository(Session).create({
        contractId: contract.id,
        contractSubjectId: cs.id,
        teacherId,
        wardId,
        mode: 'in_person',
        status: 'verified',
        scheduledStart: new Date(Date.now() - 86_400_000),
        scheduledEnd: new Date(Date.now() - 82_800_000),
        amountMinor: 10000,
        currency: 'GHS',
        verifiedAt: new Date(),
      }),
    );
    return contract.id;
  };

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    tokens = app.get(TokenService);

    const admin = await app.get(UsersService).provisionStaff('+233295000099', 'admin', 'Adjoa Admin');
    adminId = admin.user.id;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;

    const teacher = await person('teacher', '+233295000001', 'Kofi Tutor');
    teacherId = teacher.id;
    teacherToken = teacher.token;
    await ds.getRepository(TeacherProfile).save(
      ds.getRepository(TeacherProfile).create({
        userId: teacherId,
        capability: 'in_person',
        verificationStatus: 'approved',
        approvedAt: new Date(),
        ratingAvg: 0,
        completedSessions: 0,
        serviceRadiusKm: 10,
        languages: ['English'],
      }),
    );
    otherTeacherToken = (await person('teacher', '+233295000002', 'Yaw Other')).token;
    const author = await person('parent', '+233295000003', 'Ama Author');
    authorId = author.id;
    authorToken = author.token;
    const browser = await person('parent', '+233295000004', 'Esi Browser');
    browserId = browser.id;
    browserToken = browser.token;

    wardId = (
      await ds.getRepository(Ward).save(ds.getRepository(Ward).create({ parentId: authorId, fullName: 'Kojo', levelId: 3 }))
    ).id;
    subjectId = (await ds.getRepository(Subject).findOneOrFail({ where: { levelId: 3 } })).id;

    // The harsh review goes through the real endpoint, so masking on write is tested.
    const harshContract = await contractFor(authorId);
    const res = await http
      .post(`/contracts/${harshContract}/review`)
      .set(auth(authorToken))
      .send({ rating: 1, comment: 'Awful. Call his wife on 0244 556 677 or kofi@example.com' })
      .expect(201);
    harshId = res.body.id;

    // A review written before masking existed: stored raw, so only read-side
    // masking stands between it and the public profile.
    const kindContract = await contractFor(browserId);
    kindId = (
      await ds.getRepository(Review).save(
        ds.getRepository(Review).create({
          contractId: kindContract,
          parentId: browserId,
          teacherId,
          rating: 5,
          comment: 'Brilliant. Reach me on +233201234567',
          isPublished: true,
        }),
      )
    ).id;
    await app.get(DataSource).query('UPDATE teacher_profiles SET rating_avg = 3 WHERE user_id = $1', [teacherId]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('keeps phone numbers and email addresses off the public profile', async () => {
    const stored = await ds.getRepository(Review).findOneByOrFail({ id: harshId });
    expect(stored.comment).not.toContain('556');
    expect(stored.comment).not.toContain('kofi@example.com');

    const res = await http.get(`/teachers/${teacherId}/reviews`).expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('0244');
    expect(text).not.toContain('kofi@example.com');
    // The legacy row was never masked when stored; it is masked on the way out.
    expect(text).not.toContain('201234567');
  });

  it('lets the tutor report a review about them, and pages staff once', async () => {
    const res = await http
      .post(`/reviews/${harshId}/report`)
      .set(auth(teacherToken))
      .send({ reason: 'abusive' })
      .expect(200);
    expect(res.body).toEqual({ reported: true });

    // A report never takes a review down by itself: the tutor is its subject.
    expect(await publicIds()).toContain(harshId);
    expect(await notes(adminId, 'ops_review_reported')).toHaveLength(1);

    // Reporting it again before Sua decides adds nothing.
    const again = await http
      .post(`/reviews/${harshId}/report`)
      .set(auth(teacherToken))
      .send({ reason: 'not_genuine' })
      .expect(200);
    expect(again.body).toEqual({ reported: false });
  });

  it('lets another parent report it too, without paging staff a second time', async () => {
    await http.post(`/reviews/${harshId}/report`).set(auth(browserToken)).send({ reason: 'personal_details' }).expect(200);
    expect(await notes(adminId, 'ops_review_reported')).toHaveLength(1);
  });

  it('refuses reports that make no sense', async () => {
    // Another tutor's reviews are not theirs to report.
    await http.post(`/reviews/${harshId}/report`).set(auth(otherTeacherToken)).send({ reason: 'abusive' }).expect(403);
    // Nobody reports their own review.
    await http.post(`/reviews/${harshId}/report`).set(auth(authorToken)).send({ reason: 'abusive' }).expect(400);
    await http.post(`/reviews/${harshId}/report`).set(auth(browserToken)).send({ reason: 'rude' }).expect(400);
    await http
      .post('/reviews/00000000-0000-4000-8000-000000000000/report')
      .set(auth(browserToken))
      .send({ reason: 'spam' })
      .expect(404);
    await http.post(`/reviews/${harshId}/report`).set(auth(adminToken)).send({ reason: 'spam' }).expect(403);
    await http.post(`/reviews/${harshId}/report`).send({ reason: 'spam' }).expect(401);
  });

  it('shows staff the reported review with who reported it and why', async () => {
    const res = await http.get('/admin/reviews').set(auth(adminToken)).expect(200);
    expect(res.body).toHaveLength(1);
    const row = res.body[0];
    expect(row.id).toBe(harshId);
    expect(row.teacherName).toBe('Kofi Tutor');
    expect(row.parentName).toBe('Ama Author');
    expect(row.openReports.map((r: { reporterName: string; reporterRole: string; reason: string }) => [r.reporterName, r.reporterRole, r.reason])).toEqual([
      ['Kofi Tutor', 'teacher', 'abusive'],
      ['Esi Browser', 'parent', 'personal_details'],
    ]);
    await http.get('/admin/reviews').set(auth(browserToken)).expect(403);
  });

  it('takes a review down, recomputes the rating and tells everyone involved', async () => {
    await http.post(`/admin/reviews/${harshId}/hide`).set(auth(adminToken)).send({ reason: 'short' }).expect(400);
    const res = await http
      .post(`/admin/reviews/${harshId}/hide`)
      .set(auth(adminToken))
      .send({ reason: 'Abusive, and names a family member' })
      .expect(200);
    expect(res.body.isPublished).toBe(false);
    expect(res.body.openReports).toEqual([]);
    expect(res.body.lastDecision).toMatchObject({ action: 'hide', byName: 'Adjoa Admin' });

    expect(await publicIds()).not.toContain(harshId);
    // Only the 5-star review is left.
    expect(Number(await rating())).toBe(5);

    expect(await notes(authorId, 'review_removed')).toHaveLength(1);
    const decided = [
      ...(await notes(teacherId, 'review_report_decided')),
      ...(await notes(browserId, 'review_report_decided')),
    ];
    expect(decided).toHaveLength(2);
    expect(decided.every((n) => n.payload?.outcome === 'removed')).toBe(true);

    const audit = await ds.getRepository(AuditLog).findOneByOrFail({ action: 'review.hidden', entityId: harshId });
    expect(audit.actorId).toBe(adminId);
    expect(audit.changes).toMatchObject({ reason: 'Abusive, and names a family member', openReports: 2 });

    expect((await http.get('/admin/reviews').set(auth(adminToken)).expect(200)).body).toEqual([]);
    const hidden = await http.get('/admin/reviews?filter=hidden').set(auth(adminToken)).expect(200);
    expect(hidden.body.map((r: { id: string }) => r.id)).toEqual([harshId]);

    // A taken-down review is shown nowhere, so it cannot be reported.
    await http.post(`/reviews/${harshId}/report`).set(auth(browserToken)).send({ reason: 'spam' }).expect(404);
    // The author still sees it is theirs, marked as not showing.
    const mine = await http.get(`/contracts/${res.body.contractId}/review`).set(auth(authorToken)).expect(200);
    expect(mine.body.review.isPublished).toBe(false);
  });

  it('puts a taken-down review back', async () => {
    await http
      .post(`/admin/reviews/${harshId}/keep`)
      .set(auth(adminToken))
      .send({ reason: 'Trying to keep a hidden one' })
      .expect(400);
    await http
      .post(`/admin/reviews/${harshId}/unhide`)
      .set(auth(adminToken))
      .send({ reason: 'The family member named is the author' })
      .expect(200);
    expect(await publicIds()).toContain(harshId);
    expect(Number(await rating())).toBe(3);
    expect(await notes(authorId, 'review_restored')).toHaveLength(1);
    await http
      .post(`/admin/reviews/${harshId}/unhide`)
      .set(auth(adminToken))
      .send({ reason: 'Putting it back twice' })
      .expect(400);
  });

  it('keeps a reported review up and closes the report; a later report starts again', async () => {
    await http.post(`/reviews/${kindId}/report`).set(auth(teacherToken)).send({ reason: 'not_genuine' }).expect(200);
    expect(await notes(adminId, 'ops_review_reported')).toHaveLength(2);

    const res = await http
      .post(`/admin/reviews/${kindId}/keep`)
      .set(auth(adminToken))
      .send({ reason: 'A real lesson, an honest review' })
      .expect(200);
    expect(res.body.isPublished).toBe(true);
    expect(res.body.openReports).toEqual([]);
    expect(await publicIds()).toContain(kindId);
    const told = await notes(teacherId, 'review_report_decided');
    expect(told.filter((n) => n.payload?.reviewId === kindId).map((n) => n.payload?.outcome)).toEqual(['kept']);

    // Nothing left to decide.
    await http
      .post(`/admin/reviews/${kindId}/keep`)
      .set(auth(adminToken))
      .send({ reason: 'Keeping it twice over' })
      .expect(400);

    // The same tutor can report it again after a decision, and staff hear about it.
    const again = await http.post(`/reviews/${kindId}/report`).set(auth(teacherToken)).send({ reason: 'spam' }).expect(200);
    expect(again.body).toEqual({ reported: true });
    expect(await notes(adminId, 'ops_review_reported')).toHaveLength(3);
  });
});
