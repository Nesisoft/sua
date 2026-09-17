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

  it('signs a suspended account out instead of letting it rotate forever', async () => {
    // Rotation never checked user status, while the access guard always did. So
    // a suspended user's client refreshed successfully, 401'd on the next call,
    // refreshed again — bricked, never signed out, and never returned to the
    // login screen (the one place that offers a way to contact us).
    const phone = '+233200000055';
    const tokens = await register(phone, 'teacher');

    // Still fine while the account is active.
    const rotated = await http
      .post('/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(200);

    const ds = app.get(DataSource);
    await ds.getRepository(User).update({ phoneE164: phone }, { status: 'suspended' });

    // The refresh now fails, which is what drives the client to log out.
    await http.post('/auth/refresh').send({ refreshToken: rotated.body.refreshToken }).expect(401);

    // And the jti is spent, so a retry cannot resurrect the session either.
    await http.post('/auth/refresh').send({ refreshToken: rotated.body.refreshToken }).expect(401);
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
  // --- cross-app sign-in (a tutor must not get a session for the Parent app) ---

  /**
   * The rejection must issue no tokens AND say nothing about the account. The
   * refusal itself already implies "not a <this app> account"; naming the actual
   * role on top would be a free account-type oracle for anyone holding the SIM,
   * and would mark out staff numbers in particular.
   */
  function expectGenericRejection(body: { message?: string; accessToken?: string }): void {
    expect(body.accessToken).toBeUndefined();
    expect(body.message).toMatch(/right Sua app/i);
    expect(body.message).not.toMatch(/tutor|teacher|parent|admin|super_admin|console/i);
  }

  it('refuses a tutor signing in to the Parent app, and a parent to the Teacher app', async () => {
    const tutor = '+233200000021';
    const parent = '+233200000022';
    await register(tutor, 'teacher');
    await register(parent, 'parent');

    // tutor -> Parent app
    await http.post('/auth/otp/request').send({ phoneE164: tutor }).expect(202);
    let res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: tutor, code: otpSender.lastCodeFor(tutor), app: 'parent' })
      .expect(403);
    expectGenericRejection(res.body);

    // parent -> Teacher app
    await http.post('/auth/otp/request').send({ phoneE164: parent }).expect(202);
    res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: parent, code: otpSender.lastCodeFor(parent), app: 'teacher' })
      .expect(403);
    expectGenericRejection(res.body);
  });

  it('lets each account sign in to its OWN app', async () => {
    const tutor = '+233200000023';
    const parent = '+233200000024';
    await register(tutor, 'teacher');
    await register(parent, 'parent');

    await http.post('/auth/otp/request').send({ phoneE164: tutor }).expect(202);
    let res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: tutor, code: otpSender.lastCodeFor(tutor), app: 'teacher' })
      .expect(200);
    expect(res.body.user).toMatchObject({ role: 'teacher' });

    await http.post('/auth/otp/request').send({ phoneE164: parent }).expect(202);
    res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: parent, code: otpSender.lastCodeFor(parent), app: 'parent' })
      .expect(200);
    expect(res.body.user).toMatchObject({ role: 'parent' });
  });

  it('does not consume the code when the app is wrong, so the right app can reuse it', async () => {
    const tutor = '+233200000025';
    await register(tutor, 'teacher');

    await http.post('/auth/otp/request').send({ phoneE164: tutor }).expect(202);
    const code = otpSender.lastCodeFor(tutor);

    await http.post('/auth/otp/verify').send({ phoneE164: tutor, code, app: 'parent' }).expect(403);

    // Same code, correct app -> succeeds. Consuming on rejection would strand the
    // user behind the resend cooldown for a mistake that costs them nothing.
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: tutor, code, app: 'teacher' })
      .expect(200);
    expect(res.body.user).toMatchObject({ role: 'teacher' });
  });

  it('keeps staff out of the mobile apps and non-staff out of the console', async () => {
    const ds = app.get(DataSource);
    const staffPhone = '+233200000026';
    await ds.getRepository(User).save(
      ds.getRepository(User).create({
        role: 'admin',
        phoneE164: staffPhone,
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );

    // an admin's number in the Parent app -> refused
    await http.post('/auth/otp/request').send({ phoneE164: staffPhone }).expect(202);
    const staffCode = otpSender.lastCodeFor(staffPhone);
    const refused = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: staffPhone, code: staffCode, app: 'parent' })
      .expect(403);
    expectGenericRejection(refused.body);

    // ...and the same unspent code signs them in to the console
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: staffPhone, code: staffCode, app: 'admin' })
      .expect(200);

    // a parent's number in the console -> refused
    const parent = '+233200000027';
    await register(parent, 'parent');
    await http.post('/auth/otp/request').send({ phoneE164: parent }).expect(202);
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: parent, code: otpSender.lastCodeFor(parent), app: 'admin' })
      .expect(403);
  });

  it('still signs in when the client sends no app (older installed clients)', async () => {
    const tutor = '+233200000028';
    await register(tutor, 'teacher');
    await http.post('/auth/otp/request').send({ phoneE164: tutor }).expect(202);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: tutor, code: otpSender.lastCodeFor(tutor) })
      .expect(200);
    expect(res.body.user).toMatchObject({ role: 'teacher' });
  });

  it('rejects a registration whose role contradicts the app it came from', async () => {
    const phone = '+233200000029';
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    await http
      .post('/auth/otp/verify')
      .send({
        phoneE164: phone,
        code: otpSender.lastCodeFor(phone),
        app: 'parent',
        role: 'teacher',
        acceptTerms: true,
        acceptPrivacy: true,
      })
      .expect(400);
    // nothing was created
    const ds = app.get(DataSource);
    expect(await ds.getRepository(User).findOneBy({ phoneE164: phone })).toBeNull();
  });

  it('refuses OTP sign-in for a suspended account, and for a closed one', async () => {
    // Safeguarding suspends by setting users.status. The access guard and the
    // refresh rotation both reject a non-active user, so issuing tokens here
    // does not let anyone in — it just moves the refusal one request later and
    // loops the client back through the OTP cap and the shared SMS budget.
    const ds = app.get(DataSource);
    const suspended = '+233200000041';
    const closed = '+233200000042';
    await register(suspended, 'teacher');
    await register(closed, 'parent');
    await ds.getRepository(User).update({ phoneE164: suspended }, { status: 'suspended' });
    await ds.getRepository(User).update({ phoneE164: closed }, { status: 'deactivated' });

    await http.post('/auth/otp/request').send({ phoneE164: suspended }).expect(202);
    const refused = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: suspended, code: otpSender.lastCodeFor(suspended), app: 'teacher' })
      .expect(403);
    expect(refused.body.accessToken).toBeUndefined();
    expect(refused.body.message).toMatch(/not active/i);

    await http.post('/auth/otp/request').send({ phoneE164: closed }).expect(202);
    const gone = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: closed, code: otpSender.lastCodeFor(closed), app: 'parent' })
      .expect(403);
    expect(gone.body.accessToken).toBeUndefined();
    expect(gone.body.message).toMatch(/closed/i);

    // Reinstated by an admin → the same number signs straight back in.
    await ds.getRepository(User).update({ phoneE164: suspended }, { status: 'active' });
    await http.post('/auth/otp/request').send({ phoneE164: suspended }).expect(202);
    await http
      .post('/auth/otp/verify')
      .send({ phoneE164: suspended, code: otpSender.lastCodeFor(suspended), app: 'teacher' })
      .expect(200);
  });
});
