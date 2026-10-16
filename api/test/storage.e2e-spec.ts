import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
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
    const res = await http
      .post('/storage/uploads')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ contentType: 'image/jpeg' })
      .expect(201);

    expect(res.body.url).toEqual(expect.any(String));
    expect(res.body.key).toMatch(/^uploads\//);
    // The signed type comes back so the client can echo it rather than rebuild
    // it — a mis-cased header would otherwise be a 403 on a tutor's phone.
    expect(res.body.contentType).toBe('image/jpeg');

    const payload = 'ghana-card-scan-bytes';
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
      http.post('/storage/uploads').set('Authorization', `Bearer ${accessToken}`).send(body);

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
      await post({}).expect(400);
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
});
