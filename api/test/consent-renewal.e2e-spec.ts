import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AuditLog, Consent, User, Ward } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { AppConfigService } from '../src/config/app-config.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** A version older than anything published, standing in for "before the revision". */
const OLD = '2025-01-01';

/**
 * Renewing children's-data consent (decision 3B).
 *
 * A parent consents once per child, when adding them. When the Children's Data
 * Notice is revised, a parent with children sees the same re-accept gate as for
 * the Terms, and one acceptance is recorded PER CHILD — because a consent row
 * names the child it was given for. A revision is simulated by moving a child's
 * consent row back to an older version, which is exactly the state a version
 * bump leaves it in.
 */
describe("renewing children's-data consent", () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let current: string;

  let parentId: string;
  let parentToken: string;
  let adminToken: string;
  let amaId: string;
  let kojoId: string;

  const mkUser = async (role: 'parent' | 'teacher' | 'admin', phone: string, name: string) => {
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role, phoneE164: phone, fullName: name, status: 'active', phoneVerifiedAt: new Date() }),
    );
    const token = (await app.get(TokenService).issuePair({ id: u.id, role })).accessToken;
    return { id: u.id, token };
  };

  /** Up-to-date Terms + Privacy, so only child_data can be outstanding. */
  const acceptTermsAndPrivacy = (userId: string) =>
    ds.getRepository(Consent).save(
      (['terms', 'privacy'] as const).map((consentType) =>
        ds.getRepository(Consent).create({
          userId,
          consentType,
          policyVersion: consentType === 'terms'
            ? app.get(AppConfigService).env.POLICY_VERSION_TERMS
            : app.get(AppConfigService).env.POLICY_VERSION_PRIVACY,
          granted: true,
        }),
      ),
    );

  const addChild = async (fullName: string) => {
    const res = await http
      .post('/parents/me/wards')
      .set(auth(parentToken))
      .send({ fullName, levelId: 3, acceptChildDataConsent: true })
      .expect(201);
    return res.body.id as string;
  };

  /** What a version bump does to a child's existing consent. */
  const ageConsent = (wardId: string) =>
    ds.getRepository(Consent).update({ onBehalfOfWard: wardId, consentType: 'child_data' }, { policyVersion: OLD });

  const status = async (token = parentToken) =>
    (await http.get('/me/consents/status').set(auth(token)).expect(200)).body;

  const childRows = (wardId: string) =>
    ds.getRepository(Consent).find({ where: { onBehalfOfWard: wardId, consentType: 'child_data' } });

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    current = app.get(AppConfigService).env.POLICY_VERSION_CHILD_DATA;

    const parent = await mkUser('parent', '+233297100001', 'Abena Mensah');
    parentId = parent.id;
    parentToken = parent.token;
    adminToken = (await mkUser('admin', '+233297100009', 'Ops Admin')).token;
    await acceptTermsAndPrivacy(parentId);

    amaId = await addChild('Ama Mensah');
    kojoId = await addChild('Kojo Mensah');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('asks nothing while every child is covered by the current notice', async () => {
    const res = await status();
    expect(res.upToDate).toBe(true);
    expect(res.outdated).toEqual([]);
  });

  it('asks again only for the child whose consent is behind, by first name', async () => {
    await ageConsent(amaId);

    const res = await status();
    expect(res.upToDate).toBe(false);
    expect(res.outdated).toHaveLength(1);
    const doc = res.outdated[0];
    expect(doc.type).toBe('child_data');
    expect(doc.title).toBe("Children's Data Notice");
    expect(doc.currentVersion).toBe(current);
    expect(doc.acceptedVersion).toBe(OLD);
    // Kojo was added after the "revision", so only Ama needs a new consent.
    expect(doc.wards).toEqual([{ wardId: amaId, firstName: 'Ama', acceptedVersion: OLD }]);
  });

  /**
   * The admin report used to take the parent's newest child_data consent across
   * ALL their children, so a parent with one child covered and one behind read
   * as fully covered. It is now judged per child: the weakest one decides.
   */
  it('reports the parent as outdated on the compliance screen while one child is behind', async () => {
    const res = await http.get('/admin/compliance/consent-coverage').set(auth(adminToken)).expect(200);
    const gap = res.body.gaps.find((g: { userId: string }) => g.userId === parentId);
    expect(gap).toBeTruthy();
    expect(gap.missing).toEqual([]);
    expect(gap.outdated).toEqual([{ type: 'child_data', acceptedVersion: OLD }]);
  });

  it('refuses an acceptance that leaves the children out', async () => {
    // A parent with both outstanding, so the request can name something else.
    await ds.getRepository(Consent).update({ userId: parentId, consentType: 'terms' }, { policyVersion: OLD });
    const res = await http.post('/me/consents/reaccept').set(auth(parentToken)).send({ types: ['terms'] }).expect(400);
    expect(res.body.message).toMatch(/Children's Data Notice/);
    expect(await childRows(amaId)).toHaveLength(1);
    await ds
      .getRepository(Consent)
      .update({ userId: parentId, consentType: 'terms' }, { policyVersion: app.get(AppConfigService).env.POLICY_VERSION_TERMS });
  });

  it('records one acceptance per child it covers, naming the child, and opens the app', async () => {
    const res = await http
      .post('/me/consents/reaccept')
      .set(auth(parentToken))
      .send({ types: ['child_data'] })
      .expect(200);
    expect(res.body.upToDate).toBe(true);

    const ama = await childRows(amaId);
    // The old agreement is kept; the new one sits beside it, for Ama alone.
    expect(ama.map((r) => r.policyVersion).sort()).toEqual([OLD, current].sort());
    const fresh = ama.find((r) => r.policyVersion === current)!;
    expect(fresh.userId).toBe(parentId);
    expect(fresh.granted).toBe(true);
    // Kojo was not behind, so nothing new was recorded for him.
    expect(await childRows(kojoId)).toHaveLength(1);

    const audit = await ds.getRepository(AuditLog).findOneByOrFail({ actorId: parentId, action: 'user.consents_reaccepted' });
    expect(audit.changes).toEqual({ accepted: [{ type: 'child_data', from: OLD, to: current, children: 1 }] });

    const coverage = await http.get('/admin/compliance/consent-coverage').set(auth(adminToken)).expect(200);
    expect(coverage.body.gaps.find((g: { userId: string }) => g.userId === parentId)).toBeUndefined();
  });

  it('covers every child behind in one acceptance', async () => {
    await ageConsent(amaId);
    await ageConsent(kojoId);
    const before = await status();
    expect(before.outdated[0].wards.map((w: { firstName: string }) => w.firstName)).toEqual(['Ama', 'Kojo']);

    await http.post('/me/consents/reaccept').set(auth(parentToken)).send({ types: ['child_data'] }).expect(200);
    for (const id of [amaId, kojoId]) {
      expect((await childRows(id)).filter((r) => r.policyVersion === current)).toHaveLength(1);
    }
    expect((await status()).upToDate).toBe(true);
  });

  /**
   * Declining for one child: a child with no bookings can simply be removed,
   * which ends their consent — and then nothing is outstanding.
   */
  it('lets a parent decline for a child by removing them', async () => {
    await ageConsent(kojoId);
    expect((await status()).upToDate).toBe(false);

    await http.delete(`/parents/me/wards/${kojoId}`).set(auth(parentToken)).expect(204);
    expect((await status()).upToDate).toBe(true);
    expect(await ds.getRepository(Ward).findOneBy({ id: kojoId })).toBeNull();
  });

  it('never asks a tutor about children', async () => {
    const tutor = await mkUser('teacher', '+233297100002', 'Yaw Tutor');
    await acceptTermsAndPrivacy(tutor.id);
    const res = await status(tutor.token);
    expect(res.upToDate).toBe(true);
  });
});
