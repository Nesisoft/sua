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
      .send({ contentType: 'text/plain' })
      .expect(201);

    expect(res.body.url).toEqual(expect.any(String));
    expect(res.body.key).toMatch(/^uploads\//);

    const payload = 'ghana-card-scan-bytes';
    const put = await fetch(res.body.url, {
      method: 'PUT',
      body: payload,
      headers: { 'content-type': 'text/plain' },
    });
    expect(put.ok).toBe(true);

    const storage = app.get(StorageService);
    const download = await storage.getSignedDownloadUrl(res.body.key);
    const got = await fetch(download.url);
    expect(got.ok).toBe(true);
    expect(await got.text()).toBe(payload);
  });
});
