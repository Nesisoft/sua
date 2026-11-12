import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Booking, Contract, ContractSubject, User, Ward } from '../src/database/entities';
import { TokenService } from '../src/identity/token/token.service';
import { UsersService } from '../src/identity/users/users.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/**
 * The console's directory: find a person or an arrangement by what an operator
 * actually knows, so no admin action needs a typed UUID. These cases are the
 * searches an operator really runs — a family's name, a number written the
 * Ghanaian way, a child's name — and the people it must never return.
 */
describe('admin directory', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let adminToken: string;
  let parentToken: string;
  let parentId: string;
  let teacherId: string;
  let contractId: string;
  let otherContractId: string;
  let adminId: string;

  const person = (role: 'parent' | 'teacher', phoneE164: string, fullName: string) =>
    ds.getRepository(User).save(
      ds.getRepository(User).create({ role, phoneE164, fullName, status: 'active', phoneVerifiedAt: new Date() }),
    );

  const arrangement = async (parent: string, teacher: string, childName: string, confirmed: boolean) => {
    const booking = await ds.getRepository(Booking).save(
      ds.getRepository(Booking).create({
        parentId: parent,
        teacherId: teacher,
        status: 'contract_created',
        currency: 'GHS',
        durationMonths: 3,
        estimatedTotalMinor: 0,
        bookingFeeMinor: 0,
      }),
    );
    const contract = await ds.getRepository(Contract).save(
      ds.getRepository(Contract).create({
        bookingId: booking.id,
        parentId: parent,
        teacherId: teacher,
        status: confirmed ? 'trial' : 'pending',
        currency: 'GHS',
        commissionBps: 1500,
        startDate: '2026-11-01',
        confirmedBy: confirmed ? adminId : null,
      }),
    );
    const ward = await ds
      .getRepository(Ward)
      .save(ds.getRepository(Ward).create({ parentId: parent, fullName: childName, levelId: 3 }));
    await ds.getRepository(ContractSubject).save(
      ds.getRepository(ContractSubject).create({
        contractId: contract.id,
        wardId: ward.id,
        levelId: 3,
        mode: 'in_person',
        hourlyRateMinor: 9000,
        hoursPerSession: 2,
        sessionsPerWeek: 2,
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
    const tokens = app.get(TokenService);

    const admin = await app.get(UsersService).provisionStaff('+233297000099', 'admin', 'Abena Operator');
    adminId = admin.user.id;
    adminToken = (await tokens.issuePair({ id: adminId, role: 'admin' })).accessToken;

    const parent = await person('parent', '+233244556677', 'Ama Mensah');
    parentId = parent.id;
    parentToken = (await tokens.issuePair({ id: parentId, role: 'parent' })).accessToken;
    teacherId = (await person('teacher', '+233207000001', 'Kofi Boateng')).id;
    const otherParent = await person('parent', '+233207000002', 'Yaw Darko');

    contractId = await arrangement(parentId, teacherId, 'Esi Mensah', true);
    otherContractId = await arrangement(otherParent.id, teacherId, 'Kojo Darko', false);
  });

  afterAll(async () => {
    await app?.close();
  });

  const users = (q: string, role?: string) =>
    http
      .get('/admin/directory/users')
      .query(role ? { q, role } : { q })
      .set(auth(adminToken))
      .expect(200)
      .then((r) => r.body as { id: string; fullName: string; role: string; phoneE164: string }[]);

  const contracts = (q: string) =>
    http
      .get('/admin/directory/contracts')
      .query({ q })
      .set(auth(adminToken))
      .expect(200)
      .then(
        (r) =>
          r.body as {
            id: string;
            parentName: string;
            teacherName: string;
            wardNames: string[];
            confirmed: boolean;
          }[],
      );

  it('finds a person by name in either word order, ignoring case', async () => {
    expect((await users('mensah ama')).map((u) => u.fullName)).toEqual(['Ama Mensah']);
  });

  it('finds a person by a number written the local way', async () => {
    const found = await users('024 455 6677');
    expect(found.map((u) => u.id)).toEqual([parentId]);
    expect(found[0].phoneE164).toBe('+233244556677');
  });

  it('narrows to the roles asked for', async () => {
    // Assigning a safeguarding case must only ever offer staff.
    expect((await users('a', 'admin,super_admin')).length).toBe(0); // too short to search
    expect((await users('Abena', 'admin,super_admin')).map((u) => u.role)).toEqual(['admin']);
    expect(await users('Ama', 'admin,super_admin')).toEqual([]);
  });

  it('treats a typed wildcard as a literal, not as "everyone"', async () => {
    // Inside a NAME, which is the only place a wildcard reaches the LIKE match
    // (a string with no letter is read as a phone number and loses them). Read
    // as wildcards, both of these would match "Ama Mensah".
    expect(await users('%ma')).toEqual([]);
    expect(await users('A_a')).toEqual([]);
  });

  it('finds an arrangement by the family, the tutor or the child', async () => {
    const byParent = await contracts('Ama Mensah');
    expect(byParent.map((c) => c.id)).toEqual([contractId]);
    expect(byParent[0]).toMatchObject({
      parentName: 'Ama Mensah',
      teacherName: 'Kofi Boateng',
      wardNames: ['Esi'],
      confirmed: true,
    });

    // A tutor's name brings back every family they teach, newest first.
    expect((await contracts('Boateng')).map((c) => c.id)).toEqual([otherContractId, contractId]);

    // The child's name is how a family usually describes the arrangement.
    expect((await contracts('Kojo')).map((c) => c.id)).toEqual([otherContractId]);
    // First names only, the same as every other surface.
    expect((await contracts('Kojo'))[0].wardNames).toEqual(['Kojo']);
  });

  it('finds an arrangement by a phone number', async () => {
    expect((await contracts('0244556677')).map((c) => c.id)).toEqual([contractId]);
  });

  it('opens straight to an arrangement from a pasted id', async () => {
    // How a deep link (?contractId=) shows who the arrangement is between.
    expect((await contracts(contractId)).map((c) => c.id)).toEqual([contractId]);
  });

  it('is for staff only', async () => {
    await http.get('/admin/directory/users').query({ q: 'Ama' }).set(auth(parentToken)).expect(403);
    await http.get('/admin/directory/contracts').query({ q: 'Ama' }).expect(401);
  });
});
