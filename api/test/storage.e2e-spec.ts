import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UPLOAD_MAX_BYTES } from '@sua/shared';
import { StorageService } from '../src/storage/storage.service';
import { UPLOAD_LINKS_PER_DAY } from '../src/storage/upload-quota.service';
import { resetAndMigrate } from './utils/reset-db';
import { startS3rver, stopS3rver } from './utils/s3rver';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

describe('storage (signed URLs)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let accessToken: string;

  beforeAll(async () => {
    await resetAndMigrate();
    await startS3rver();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());

    const phone = '+233265550000';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role: 'teacher', acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    accessToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
    await stopS3rver();
  });

  it('requires authentication to mint an upload URL', async () => {
    await http.post('/storage/uploads').send({ contentType: 'text/plain' }).expect(401);
  });

  it('mints a presigned URL and supports a PUT then GET round-trip', async () => {
    const payload = 'ghana-card-scan-bytes';
    const res = await http
      .post('/storage/uploads')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: Buffer.byteLength(payload) })
      .expect(201);

    expect(res.body.url).toEqual(expect.any(String));
    expect(res.body.key).toMatch(/^uploads\//);
    // The signed type comes back so the client can echo it rather than rebuild
    // it — a mis-cased header would otherwise be a 403 on a tutor's phone.
    expect(res.body.contentType).toBe('image/jpeg');
    expect(res.body.sizeBytes).toBe(Buffer.byteLength(payload));

    const put = await fetch(res.body.url, {
      method: 'PUT',
      body: payload,
      // Exactly what the real client does: send back the type the server
      // signed. NOTE this round-trip does not prove the binding — s3rver
      // verifies no signature at all, so a wrong type would succeed here too.
      // The binding is pinned in `src/storage/storage.service.spec.ts`, which
      // recomputes the signature the way a real S3 server does.
      headers: { 'content-type': res.body.contentType },
    });
    expect(put.ok).toBe(true);

    const storage = app.get(StorageService);
    const download = await storage.getSignedDownloadUrl(res.body.key);
    const got = await fetch(download.url);
    expect(got.ok).toBe(true);
    expect(await got.text()).toBe(payload);
  });

  /**
   * The stored-XSS gap, entrance half. `contentType` was `@IsOptional()
   * @IsString()` with no allowlist, so a teacher could declare `text/html`,
   * and an admin's browser would execute it when they opened the document from
   * the KYC review screen.
   *
   * Validating it here is necessary but not sufficient: it only constrains what
   * a client DECLARES. What makes the declaration binding is signing it into
   * the URL — see `src/storage/storage.service.spec.ts`.
   */
  describe('content-type allowlist', () => {
    const post = (body: object) =>
      http
        .post('/storage/uploads')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ sizeBytes: 1000, ...body });

    it.each([
      ['text/html', 'markup an admin browser would execute'],
      ['image/svg+xml', 'a document that can carry script'],
      ['application/xhtml+xml', 'markup by another name'],
      ['text/xml', 'markup by another name'],
    ])('refuses %s (%s)', async (contentType) => {
      const res = await post({ contentType }).expect(400);
      expect(JSON.stringify(res.body)).toMatch(/must be one of/i);
    });

    it('refuses an upload that declares no content type at all', async () => {
      // Omitting it would store the object as whatever default the store picks
      // — the same unknown-type problem one step removed.
      await post({ contentType: undefined }).expect(400);
    });

    it.each(['image/jpeg', 'image/png', 'image/heic', 'application/pdf', 'application/octet-stream'])(
      'still allows %s, which real KYC uploads and photos send',
      async (contentType) => {
        await post({ contentType }).expect(201);
      },
    );

    it('accepts an odd-cased MIME type and hands back the normalised one', async () => {
      // A device reporting IMAGE/JPEG is an upload, not an attack — refusing it
      // would block a tutor's verification over letter case. What it gets back
      // is the lower-cased type that was actually signed, which is what it must
      // put on the PUT.
      const res = await post({ contentType: 'IMAGE/JPEG' }).expect(201);
      expect(res.body.contentType).toBe('image/jpeg');
    });
  });

  /**
   * Upload links used to be open to ANY signed-in account, with no size limit
   * and no count — so a parent who registered a minute ago could mint links
   * with nothing they could ever be used for, and fill storage at Sua's cost.
   */
  describe('who may upload, how big, and how often', () => {
    const asTutor = (body: object) =>
      http.post('/storage/uploads').set('Authorization', `Bearer ${accessToken}`).send(body);

    async function signIn(phone: string, role: 'parent' | 'teacher'): Promise<string> {
      await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
      const res = await http
        .post('/auth/otp/verify')
        .send({ phoneE164: phone, code: otpSender.lastCodeFor(phone), role, acceptTerms: true, acceptPrivacy: true })
        .expect(200);
      return res.body.accessToken as string;
    }

    it('refuses a parent — every upload Sua takes is a tutor\'s', async () => {
      const parent = await signIn('+233265550001', 'parent');
      await http
        .post('/storage/uploads')
        .set('Authorization', `Bearer ${parent}`)
        .send({ contentType: 'image/jpeg', sizeBytes: 1000 })
        .expect(403);
    });

    it('refuses a link with no size, so the limit cannot be skipped by leaving it out', async () => {
      await asTutor({ contentType: 'image/jpeg' }).expect(400);
    });

    it('refuses a file over the limit, in words', async () => {
      const res = await asTutor({ contentType: 'application/pdf', sizeBytes: UPLOAD_MAX_BYTES + 1 }).expect(400);
      expect(res.body.message).toMatch(/limit is 10 MB/);
    });

    it('signs a file of exactly the limit', async () => {
      const res = await asTutor({ contentType: 'application/pdf', sizeBytes: UPLOAD_MAX_BYTES }).expect(201);
      expect(res.body.sizeBytes).toBe(UPLOAD_MAX_BYTES);
    });

    it(`stops a tutor after ${UPLOAD_LINKS_PER_DAY} links in a day`, async () => {
      // A fresh tutor, so the count starts at zero whatever ran before.
      const tutor = await signIn('+233265550002', 'teacher');
      const post = () =>
        http
          .post('/storage/uploads')
          .set('Authorization', `Bearer ${tutor}`)
          .send({ contentType: 'image/jpeg', sizeBytes: 1000 });
      // A refused request is not a link and must not use up the allowance.
      await http
        .post('/storage/uploads')
        .set('Authorization', `Bearer ${tutor}`)
        .send({ contentType: 'text/html', sizeBytes: 1000 })
        .expect(400);
      for (let i = 0; i < UPLOAD_LINKS_PER_DAY; i++) await post().expect(201);
      const res = await post().expect(429);
      expect(res.body.message).toMatch(/try again tomorrow/i);
    });
  });
});
