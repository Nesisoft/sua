import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Booking, Contract, User } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/**
 * Time-driven contract lifecycle (architecture §5.2): confirm → trial (tested in
 * booking.e2e); the scheduler then advances trial → active once trial_ends_on
 * passes, and active → completed once end_date passes.
 */
describe('contract lifecycle advance (§5.2)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let adminToken: string;
  let parentId: string;
  let teacherId: string;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);

    const parent = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'parent', phoneE164: '+233294000001', status: 'active', phoneVerifiedAt: new Date() }),
    );
    parentId = parent.id;
    const teacher = await ds.getRepository(User).save(
      ds.getRepository(User).create({ role: 'teacher', phoneE164: '+233294000002', status: 'active', phoneVerifiedAt: new Date() }),
    );
    teacherId = teacher.id;
    const admin = await app.get(UsersService).provisionStaff('+233294000099', 'admin', 'Admin L');
    adminToken = (await app.get(TokenService).issuePair({ id: admin.user.id, role: 'admin' })).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  async function makeContract(fields: Partial<Contract>): Promise<string> {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId,
        teacherId,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 8000,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId,
        teacherId,
        currency: 'GHS',
        commissionBps: 1500,
        confirmedBy: null,
        ...fields,
      }),
    );
    return contract.id;
  }

  const statusOf = async (id: string) => (await ds.getRepository(Contract).findOneByOrFail({ id })).status;

  it('advances pending→trial (confirmed), trial→active, active→completed; leaves others', async () => {
    // a confirmed contract stuck at pending self-heals to trial
    const pendingConfirmed = await makeContract({ status: 'pending', confirmedBy: teacherId, startDate: day(-1), trialEndsOn: day(6), endDate: day(90) });
    // an unconfirmed pending scaffold (no match yet) is left alone
    const pendingScaffold = await makeContract({ status: 'pending', confirmedBy: null, trialEndsOn: null, endDate: null });
    const activeDue = await makeContract({ status: 'trial', confirmedBy: teacherId, startDate: day(-30), trialEndsOn: day(-1), endDate: day(60) });
    const stillTrial = await makeContract({ status: 'trial', confirmedBy: teacherId, startDate: day(-2), trialEndsOn: day(3), endDate: day(90) });
    const completedDue = await makeContract({ status: 'active', confirmedBy: teacherId, startDate: day(-120), trialEndsOn: day(-100), endDate: day(-1) });
    const stillActive = await makeContract({ status: 'active', confirmedBy: teacherId, startDate: day(-30), trialEndsOn: day(-16), endDate: day(30) });
    // a trial whose trial_ends_on passed but with NO confirmedBy is skipped (defensive guard)
    const unconfirmed = await makeContract({ status: 'trial', confirmedBy: null, trialEndsOn: day(-1), endDate: day(60) });

    const res = await http.post('/admin/scheduler/advance-contracts').set(auth(adminToken)).expect(200);
    expect(res.body).toEqual({ toTrial: 1, toActive: 1, toCompleted: 1 });

    expect(await statusOf(pendingConfirmed)).toBe('trial');
    expect(await statusOf(pendingScaffold)).toBe('pending');
    expect(await statusOf(activeDue)).toBe('active');
    expect(await statusOf(stillTrial)).toBe('trial');
    expect(await statusOf(completedDue)).toBe('completed');
    expect(await statusOf(stillActive)).toBe('active');
    expect(await statusOf(unconfirmed)).toBe('trial');

    // Idempotent: a second sweep advances nothing new.
    const again = await http.post('/admin/scheduler/advance-contracts').set(auth(adminToken)).expect(200);
    expect(again.body).toEqual({ toTrial: 0, toActive: 0, toCompleted: 0 });
  });
});
