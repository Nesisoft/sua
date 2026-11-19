import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { TeacherAvailability, TeacherProfile, User } from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { startFakeS3, stopFakeS3 } from './utils/fake-s3';
import { seedTeacherLevel } from './utils/seed';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/**
 * Tutor profile photos.
 *
 * The rule this suite exists to pin: a photo is reviewed before any family sees
 * it, AND the already-approved photo stays live the whole time a replacement is
 * being reviewed. Both halves matter — the first is the child-safety decision,
 * the second is what stops a tutor's card going blank because they changed
 * their picture.
 *
 * Several assertions compare the actual IMAGE BYTES fetched through the public
 * redirect rather than just checking a URL exists. A URL cannot tell you WHICH
 * photo is being served, and "which photo" is the entire question here.
 */
describe('teacher profile photos', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;

  let tutorToken: string;
  let tutorId: string;
  let otherToken: string;
  let otherId: string;
  let adminToken: string;
  let parentToken: string;

  beforeAll(async () => {
    await resetAndMigrate();
    await startFakeS3();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    const tutor = await register('+233265551001', 'teacher', 'Ama Tutor');
    tutorToken = tutor.token;
    tutorId = tutor.userId;
    const other = await register('+233265551002', 'teacher', 'Kofi Tutor');
    otherToken = other.token;
    otherId = other.userId;
    const parent = await register('+233265551003', 'parent', 'Esi Parent');
    parentToken = parent.token;

    await app.get(UsersService).provisionStaff('+233265551009', 'admin', 'Ops Admin');
    adminToken = (await loginExisting('+233265551009')).accessToken;

    // Make the tutor genuinely discoverable: discovery gates on approved +
    // active + accepting + a priced level + an availability window, so without
    // all of it GET /teachers/:id 404s and the public assertions prove nothing.
    await makeDiscoverable(tutorId, tutorToken);
  });

  afterAll(async () => {
    await app.close();
    await stopFakeS3();
  });

  async function register(phone: string, role: 'teacher' | 'parent', fullName: string) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role, fullName, acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  async function loginExisting(phone: string) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code }).expect(200);
    return res.body;
  }

  async function makeDiscoverable(teacherId: string, token: string) {
    // Creates the profile row via ensureProfile, exactly as the app's own first
    // load does — `update` below would silently affect nothing without it.
    await http.get('/teachers/me').set(auth(token)).expect(200);
    await ds.getRepository(TeacherProfile).update(
      { userId: teacherId },
      {
        verificationStatus: 'approved',
        approvedAt: new Date(),
        acceptingBookings: true,
        capability: 'in_person',
        serviceGeohash5: 'ebzze',
      },
    );
    await seedTeacherLevel(ds, teacherId, 3, 9000);
    const repo = ds.getRepository(TeacherAvailability);
    await repo.save(
      repo.create({ teacherId, weekday: 1, startTime: '09:00:00', endTime: '17:00:00' }),
    );
  }

  /** Upload distinct bytes so a later fetch can prove WHICH photo is served. */
  async function uploadPhoto(token: string, bytes: string): Promise<string> {
    const res = await http
      .post('/storage/uploads')
      .set(auth(token))
      .send({ contentType: 'image/jpeg', sizeBytes: Buffer.byteLength(bytes) })
      .expect(201);
    const put = await fetch(res.body.url as string, {
      method: 'PUT',
      body: bytes,
      headers: { 'content-type': 'image/jpeg' },
    });
    expect(put.ok).toBe(true);
    return res.body.key as string;
  }

  /** Follow the public redirect and return the bytes a family's device would get. */
  async function fetchPublicPhoto(teacherId: string): Promise<string> {
    const res = await http.get(`/teachers/${teacherId}/photo`).expect(302);
    const got = await fetch(res.headers.location as string);
    expect(got.ok).toBe(true);
    return got.text();
  }

  async function profileRow(teacherId: string) {
    return ds.getRepository(TeacherProfile).findOneOrFail({ where: { userId: teacherId } });
  }

  it('refuses a key that belongs to someone else', async () => {
    // The whole reason the server takes a KEY and not a URL would be undone if
    // any key were accepted: this one is a different tutor's upload, which
    // could just as easily be their Ghana Card.
    const foreignKey = await uploadPhoto(otherToken, 'kofi-bytes');
    const res = await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key: foreignKey, contentType: 'image/jpeg' })
      .expect(400);
    expect(res.body.message).toMatch(/does not belong to you/i);
  });

  it('refuses a content type that is not a raster image', async () => {
    const key = await uploadPhoto(tutorToken, 'not-really-an-image');
    // An SVG is a document that can carry script, and this one would be opened
    // in an admin's browser during review.
    await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key, contentType: 'image/svg+xml' })
      .expect(400);
  });

  it('shows nobody a photo that is still awaiting review', async () => {
    const key = await uploadPhoto(tutorToken, 'first-photo');
    const submitted = await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key, contentType: 'image/jpeg' })
      .expect(200);
    expect(submitted.body.status).toBe('pending');

    // Not on the public card...
    const pub = await http.get(`/teachers/${tutorId}`).expect(200);
    expect(pub.body.photoUrl).toBeNull();
    // ...and not reachable directly either.
    await http.get(`/teachers/${tutorId}/photo`).expect(404);
    // The tutor can see their own, so they know what is being reviewed.
    const mine = await http.get('/teachers/me').set(auth(tutorToken)).expect(200);
    expect(mine.body.photoReview.pendingPhotoUrl).toEqual(expect.any(String));
    expect(mine.body.photoUrl).toBeNull();
  });

  it('serves the photo publicly once an admin approves it', async () => {
    const queue = await http.get('/admin/teacher-photos').set(auth(adminToken)).expect(200);
    expect(queue.body).toHaveLength(1);
    expect(queue.body[0]).toMatchObject({ teacherId: tutorId, hasLivePhoto: false });

    await http
      .post(`/admin/teacher-photos/${tutorId}/approve`)
      .set(auth(adminToken))
      .expect(200);

    expect(await fetchPublicPhoto(tutorId)).toBe('first-photo');
    const pub = await http.get(`/teachers/${tutorId}`).expect(200);
    expect(pub.body.photoUrl).toMatch(new RegExp(`/teachers/${tutorId}/photo$`));
    // The storage key is an internal handle on a private bucket — publishing it
    // would hand out a reference to object storage.
    expect(JSON.stringify(pub.body)).not.toContain('uploads/');
  });

  it('keeps the approved photo live while a replacement is being reviewed', async () => {
    const key = await uploadPhoto(tutorToken, 'second-photo');
    await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key, contentType: 'image/jpeg' })
      .expect(200);

    // THE rule. Families keep seeing the approved photo, byte for byte.
    expect(await fetchPublicPhoto(tutorId)).toBe('first-photo');

    const queue = await http.get('/admin/teacher-photos').set(auth(adminToken)).expect(200);
    expect(queue.body[0]).toMatchObject({ teacherId: tutorId, hasLivePhoto: true });
  });

  it('declining a replacement leaves the live photo untouched and tells the tutor why', async () => {
    await http
      .post(`/admin/teacher-photos/${tutorId}/reject`)
      .set(auth(adminToken))
      .send({ note: 'The face is not clearly visible — please retake in good light.' })
      .expect(200);

    expect(await fetchPublicPhoto(tutorId)).toBe('first-photo');

    const mine = await http.get('/teachers/me').set(auth(tutorToken)).expect(200);
    expect(mine.body.photoReview).toMatchObject({
      status: 'rejected',
      pendingPhotoUrl: null,
      reviewNote: 'The face is not clearly visible — please retake in good light.',
    });
    // Still live for families.
    expect(mine.body.photoUrl).toMatch(new RegExp(`/teachers/${tutorId}/photo$`));

    const row = await profileRow(tutorId);
    expect(row.pendingPhotoKey).toBeNull();
    expect(row.photoKey).toEqual(expect.any(String));
  });

  it('a new submission clears the old rejection note', async () => {
    const key = await uploadPhoto(tutorToken, 'third-photo');
    const res = await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key, contentType: 'image/jpeg' })
      .expect(200);
    // Leaving it would tell the tutor their NEW photo was rejected before
    // anyone had looked at it.
    expect(res.body).toMatchObject({ status: 'pending', reviewNote: null });

    await http.post(`/admin/teacher-photos/${tutorId}/approve`).set(auth(adminToken)).expect(200);
    expect(await fetchPublicPhoto(tutorId)).toBe('third-photo');
  });

  it('declining a FIRST photo leaves the tutor with none', async () => {
    await makeDiscoverable(otherId, otherToken);
    const key = await uploadPhoto(otherToken, 'kofi-first');
    await http
      .put('/teachers/me/photo')
      .set(auth(otherToken))
      .send({ key, contentType: 'image/jpeg' })
      .expect(200);
    await http
      .post(`/admin/teacher-photos/${otherId}/reject`)
      .set(auth(adminToken))
      .send({ note: 'This is a photo of a document, not of you.' })
      .expect(200);

    await http.get(`/teachers/${otherId}/photo`).expect(404);
    const pub = await http.get(`/teachers/${otherId}`).expect(200);
    expect(pub.body.photoUrl).toBeNull();
  });

  it('requires a reason when declining, and refuses a tutor with nothing waiting', async () => {
    await http
      .post(`/admin/teacher-photos/${otherId}/reject`)
      .set(auth(adminToken))
      .send({ note: 'no' })
      .expect(400);
    // Nothing is pending for this tutor now — a silent success would leave the
    // second of two admins thinking they had decided it.
    await http
      .post(`/admin/teacher-photos/${otherId}/reject`)
      .set(auth(adminToken))
      .send({ note: 'A perfectly adequate reason.' })
      .expect(400);
    await http.post(`/admin/teacher-photos/${otherId}/approve`).set(auth(adminToken)).expect(400);
  });

  it('lets a browser on another origin actually render the photo', async () => {
    // helmet's global `cross-origin-resource-policy: same-origin` makes a
    // browser REFUSE the response as an <img> from the apps' web builds or the
    // website — every avatar silently falls back to initials. fetch() does not
    // police CORP, so without this assertion the suite stays green while the
    // feature is dead in a real browser, which is exactly how it was found.
    const res = await http.get(`/teachers/${tutorId}/photo`).expect(302);
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['cache-control']).toBe('private, max-age=60');
    // The type we validated on the way in is pinned on the signed URL, so a
    // file stored as image/svg+xml can never come back as a document.
    expect(res.headers.location).toContain('response-content-type=image%2Fjpeg');
  });

  it('keeps the review queue to admins', async () => {
    await http.get('/admin/teacher-photos').set(auth(tutorToken)).expect(403);
    await http.get('/admin/teacher-photos').set(auth(parentToken)).expect(403);
    await http.get('/admin/teacher-photos').expect(401);
    await http
      .post(`/admin/teacher-photos/${tutorId}/approve`)
      .set(auth(parentToken))
      .expect(403);
  });

  it('removing the photo takes it off every family card', async () => {
    await http.delete('/teachers/me/photo').set(auth(tutorToken)).expect(200);
    await http.get(`/teachers/${tutorId}/photo`).expect(404);
    const row = await profileRow(tutorId);
    expect(row.photoKey).toBeNull();
    expect(row.pendingPhotoKey).toBeNull();
  });

  it('erasure clears the photo as well as the row', async () => {
    const key = await uploadPhoto(tutorToken, 'to-be-erased');
    await http
      .put('/teachers/me/photo')
      .set(auth(tutorToken))
      .send({ key, contentType: 'image/jpeg' })
      .expect(200);
    await http.post(`/admin/teacher-photos/${tutorId}/approve`).set(auth(adminToken)).expect(200);

    await http
      .post(`/admin/compliance/users/${tutorId}/erase`)
      .set(auth(adminToken))
      .expect(200);

    // A profile photo is a picture of this person's face — erasure has to reach
    // it, the same way it reaches their KYC documents.
    const row = await profileRow(tutorId);
    expect(row.photoKey).toBeNull();
    expect(row.photoContentType).toBeNull();
    expect(row.pendingPhotoKey).toBeNull();
    const user = await ds.getRepository(User).findOneOrFail({ where: { id: tutorId } });
    expect(user.status).toBe('deactivated');
  });
});
