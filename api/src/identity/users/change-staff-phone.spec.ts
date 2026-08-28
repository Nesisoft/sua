import { BadRequestException, NotFoundException } from '@nestjs/common';
import { User } from '../../database/entities';
import { UsersService } from './users.service';

/**
 * Guards on moving a staff account to a new number. The point of this operation
 * is that the user id survives — provisioning a second admin instead would split
 * one operator's review history and case assignments across two ids.
 */
describe('UsersService.changeStaffPhone', () => {
  const admin = (over: Partial<User> = {}): User =>
    ({
      id: 'a1',
      role: 'admin',
      status: 'active',
      phoneE164: '+233241234567',
      fullName: 'Ops',
      phoneVerifiedAt: new Date(),
      ...over,
    }) as User;

  const build = (rows: User[]) => {
    const saved: User[] = [];
    const repo = {
      findOne: jest.fn(async ({ where }: { where: { id?: string; phoneE164?: string } }) => {
        return (
          rows.find((r) =>
            where.id ? r.id === where.id : r.phoneE164 === where.phoneE164,
          ) ?? null
        );
      }),
      save: jest.fn(async (u: User) => {
        saved.push(u);
        return u;
      }),
      find: jest.fn(async () => rows),
    };
    const service = new UsersService(repo as never, {} as never);
    return { service, repo, saved };
  };

  it('moves the number and keeps the same user id', async () => {
    const { service, saved } = build([admin()]);
    const res = await service.changeStaffPhone({ phoneE164: '+233241234567' }, '+233553140807');

    expect(res.unchanged).toBe(false);
    expect(res.previousPhone).toBe('+233241234567');
    expect(res.user.id).toBe('a1'); // the whole point — history stays attached
    expect(saved[0].phoneE164).toBe('+233553140807');
    // The new number has not proved ownership; the next OTP login re-stamps it.
    expect(saved[0].phoneVerifiedAt).toBeNull();
  });

  it('finds the account by id as well as by current number', async () => {
    const { service } = build([admin()]);
    const res = await service.changeStaffPhone({ userId: 'a1' }, '+233553140807');
    expect(res.user.phoneE164).toBe('+233553140807');
  });

  it('is a no-op when the account is already on that number', async () => {
    const { service, saved } = build([admin({ phoneE164: '+233553140807' })]);
    const res = await service.changeStaffPhone({ phoneE164: '+233553140807' }, '+233553140807');
    expect(res.unchanged).toBe(true);
    expect(saved).toHaveLength(0);
  });

  it('refuses a number another user already holds, rather than hitting the UNIQUE constraint', async () => {
    const { service, saved } = build([
      admin(),
      admin({ id: 'p9', role: 'parent', phoneE164: '+233553140807' }),
    ]);
    await expect(
      service.changeStaffPhone({ phoneE164: '+233241234567' }, '+233553140807'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saved).toHaveLength(0);
  });

  it('refuses a non-staff account — a parent number is tied to consents and USSD identity', async () => {
    const { service } = build([admin({ id: 'p1', role: 'parent' })]);
    await expect(
      service.changeStaffPhone({ userId: 'p1' }, '+233553140807'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports a missing account instead of silently doing nothing', async () => {
    const { service } = build([]);
    await expect(
      service.changeStaffPhone({ phoneE164: '+233200000000' }, '+233553140807'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
