import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('admin catalog CRUD (soft-delete)', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let adminToken: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    await app.get(UsersService).provisionStaff('+233200000900', 'admin', 'Cat Admin');
    adminToken = (await login('+233200000900')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(phone: string, reg?: Record<string, unknown>) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code, ...(reg ?? {}) }).expect(200);
    return res.body;
  }

  it('creates + updates + soft-deactivates a subject', async () => {
    const created = await http
      .post('/admin/catalog/subjects')
      .set(auth(adminToken))
      .send({ name: 'Robotics', levelId: 3 })
      .expect(201);
    expect(created.body).toMatchObject({ name: 'Robotics', levelId: 3, isActive: true });
    const id = created.body.id;

    // rename + deactivate (soft delete)
    const updated = await http
      .put(`/admin/catalog/subjects/${id}`)
      .set(auth(adminToken))
      .send({ name: 'Robotics & AI', isActive: false })
      .expect(200);
    expect(updated.body).toMatchObject({ name: 'Robotics & AI', isActive: false });

    // still present in the public catalog (soft, not hard, delete)
    const list = await http.get('/catalog/subjects').expect(200);
    expect(list.body.find((s: { id: string }) => s.id === id).isActive).toBe(false);

    // unknown level is rejected
    await http.post('/admin/catalog/subjects').set(auth(adminToken)).send({ name: 'X', levelId: 999 }).expect(400);
  });

  it('creates a level (auto-id) and deactivates it', async () => {
    const created = await http
      .post('/admin/catalog/levels')
      .set(auth(adminToken))
      .send({ code: 'ADULT', name: 'Adult learners' })
      .expect(201);
    expect(created.body.id).toEqual(expect.any(Number));
    expect(created.body).toMatchObject({ code: 'ADULT', isActive: true });

    await http.put(`/admin/catalog/levels/${created.body.id}`).set(auth(adminToken)).send({ isActive: false }).expect(200);
    // duplicate code rejected
    await http.post('/admin/catalog/levels').set(auth(adminToken)).send({ code: 'ADULT', name: 'dup' }).expect(409);
  });

  it('creates a pricing band (validates min<=max) and closes it', async () => {
    await http
      .post('/admin/catalog/pricing-bands')
      .set(auth(adminToken))
      .send({ levelId: 3, minRateMinor: 20000, maxRateMinor: 5000 })
      .expect(400); // min > max

    const band = await http
      .post('/admin/catalog/pricing-bands')
      .set(auth(adminToken))
      .send({ levelId: 3, currency: 'GHS', minRateMinor: 5000, maxRateMinor: 20000 })
      .expect(201);
    expect(band.body).toMatchObject({ levelId: 3, minRateMinor: 5000, maxRateMinor: 20000, effectiveTo: null });

    const closed = await http
      .put(`/admin/catalog/pricing-bands/${band.body.id}`)
      .set(auth(adminToken))
      .send({ effectiveTo: '2027-01-01' })
      .expect(200);
    expect(closed.body.effectiveTo).toContain('2027-01-01');
  });

  it('edits a fee rule and a currency', async () => {
    const rules = await http.get('/catalog/fee-rules').expect(200);
    const ruleId = rules.body[0].id;
    const updated = await http
      .put(`/admin/catalog/fee-rules/${ruleId}`)
      .set(auth(adminToken))
      .send({ commissionBps: 1200, bookingFeeMinMinor: 9000 })
      .expect(200);
    expect(updated.body).toMatchObject({ commissionBps: 1200, bookingFeeMinMinor: 9000 });

    // Settlement windows accept 0 → instant release for testing (was @Min(1)).
    const instant = await http
      .put(`/admin/catalog/fee-rules/${ruleId}`)
      .set(auth(adminToken))
      .send({ disputeWindowHours: 0, escrowAutoreleaseHours: 0 })
      .expect(200);
    expect(instant.body).toMatchObject({ disputeWindowHours: 0, escrowAutoreleaseHours: 0 });

    const cur = await http.put('/admin/catalog/currencies/GHS').set(auth(adminToken)).send({ symbol: 'GH₵' }).expect(200);
    expect(cur.body.symbol).toBe('GH₵');
  });

  it('blocks non-admins from mutating the catalog', async () => {
    const parent = await login('+233271000700', { role: 'parent', fullName: 'P', acceptTerms: true, acceptPrivacy: true });
    await http.post('/admin/catalog/subjects').set(auth(parent.accessToken)).send({ name: 'Nope', levelId: 3 }).expect(403);
    await http.post('/admin/catalog/subjects').send({ name: 'Nope', levelId: 3 }).expect(401);
  });
});
