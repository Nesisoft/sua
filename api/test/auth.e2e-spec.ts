import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Consent, User } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const PHONE = '+233241234567';

describe('auth (phone OTP -> JWT)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  async function register(phone: string, role: 'parent' | 'teacher' = 'parent') {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role, fullName: 'Test User', acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    return res.body;
  }

  it('registers, verifies the phone and returns a JWT pair', async () => {
    await http.post('/auth/otp/request').send({ phoneE164: PHONE }).expect(202);
    const code = otpSender.lastCodeFor(PHONE);
    expect(code).toMatch(/^\d{6}$/);

    const res = await http
      .post('/auth/otp/verify')
      .send({
        phoneE164: PHONE,
        code,
        role: 'parent',
        fullName: 'Ama Mensah',
        acceptTerms: true,
        acceptPrivacy: true,
      })
      .expect(200);

    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    expect(res.body.tokenType).toBe('Bearer');
    expect(res.body.created).toBe(true);
    expect(res.body.user).toMatchObject({ role: 'parent', phoneE164: PHONE });

    // /auth/me works with the access token
    const me = await http
      .get('/auth/me')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .expect(200);
    expect(me.body.id).toBe(res.body.user.id);

    // user is active + phone verified, and Act 843 consents were recorded
    const ds = app.get(DataSource);
    const user = await ds.getRepository(User).findOneByOrFail({ id: res.body.user.id });
    expect(user.status).toBe('active');
    expect(user.phoneVerifiedAt).not.toBeNull();

    const consents = await ds.getRepository(Consent).find({ where: { userId: user.id } });
    const types = consents.map((c) => c.consentType).sort();
    expect(types).toEqual(['privacy', 'terms']);
    expect(consents.every((c) => c.granted)).toBe(true);
  });

  it('rejects registration without accepting terms/privacy', async () => {
    const phone = '+233200000001';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role: 'parent', acceptTerms: false, acceptPrivacy: true })
      .expect(400);
  });

  it('lets a new user reuse the login code after the registration bounce (no second OTP)', async () => {
    const phone = '+233200000008';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone) as string;

    // A wrong code fails as "invalid" regardless of whether the number exists
    // (verification happens before the new-user check — no account enumeration).
    await http.post('/auth/otp/verify').send({ phoneE164: phone, code: '000000' }).expect(401);

    // Valid code but no role → bounced to registration, and the code is NOT consumed.
    await http.post('/auth/otp/verify').send({ phoneE164: phone, code }).expect(400);

    // The SAME code now completes registration (would 401 if it had been consumed).
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role: 'parent', fullName: 'Kofi', acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    expect(res.body.created).toBe(true);

    // …and now it really is single-use.
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role: 'parent', acceptTerms: true, acceptPrivacy: true })
      .expect(401);
  });

  it('rejects a wrong code, and a verify with no outstanding challenge', async () => {
    const phone = '+233200000002';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code: '000000', role: 'parent', acceptTerms: true, acceptPrivacy: true })
      .expect(401);

    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: '+233200000003', code: '123456', role: 'parent', acceptTerms: true, acceptPrivacy: true })
      .expect(401);
  });

  it('locks out after too many incorrect attempts', async () => {
    const phone = '+233200000004';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const realCode = otpSender.lastCodeFor(phone) as string;

    for (let i = 0; i < 6; i++) {
      await http
        .post('/auth/otp/verify')
        .send({ phoneE164: phone, code: '999999', role: 'parent', acceptTerms: true, acceptPrivacy: true })
        .expect(401);
    }

    // challenge is now consumed; even the correct code fails
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code: realCode, role: 'parent', acceptTerms: true, acceptPrivacy: true })
      .expect(401);
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const tokens = await register('+233200000005', 'teacher');

    const rotated = await http
      .post('/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(200);
    expect(rotated.body.refreshToken).toEqual(expect.any(String));
    expect(rotated.body.refreshToken).not.toBe(tokens.refreshToken);

    // reusing the original (now rotated) refresh token is rejected
    await http.post('/auth/refresh').send({ refreshToken: tokens.refreshToken }).expect(401);

    // the new refresh token still works
    await http.post('/auth/refresh').send({ refreshToken: rotated.body.refreshToken }).expect(200);
  });

  it('enforces role-based access control', async () => {
    const parent = await register('+233200000006', 'parent');

    // wrong role -> 403
    await http
      .get('/auth/admin/ping')
      .set('Authorization', `Bearer ${parent.accessToken}`)
      .expect(403);

    // no token -> 401
    await http.get('/auth/admin/ping').expect(401);

    // an admin (provisioned out-of-band, never via public OTP) -> 200
    const ds = app.get(DataSource);
    const admin = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'admin',
        phoneE164: '+233200000099',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );
    const adminTokens = await app.get(TokenService).issuePair({ id: admin.id, role: 'admin' });
    const ok = await http
      .get('/auth/admin/ping')
      .set('Authorization', `Bearer ${adminTokens.accessToken}`)
      .expect(200);
    expect(ok.body).toMatchObject({ ok: true, role: 'admin' });
  });

  it('refuses to register the same phone under a different role', async () => {
    const phone = '+233200000007';
    await register(phone, 'parent');
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role: 'teacher', acceptTerms: true, acceptPrivacy: true })
      .expect(409);
  });
});
