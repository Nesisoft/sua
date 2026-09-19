import { BadRequestException, NotFoundException } from '@nestjs/common';
import { User } from '../../database/entities';
import { UsersService } from './users.service';

/**
 * Guards on moving a parent↔teacher account to the other role.
 *
 * Sua ships as two apps over one account table, and registration 409s on a role
 * conflict — so someone who signed up in the wrong app could only escape by
 * deleting the account, losing a tutor's KYC uploads and referees with it. This
 * tool fixes a wrong-app signup and nothing else: the moment the account has
 * used Sua under its current role, moving it would orphan that history, so it
 * refuses. Refusing is the recoverable direction.
 */
describe('UsersService.changeRole', () => {
  const user = (over: Partial<User> = {}): User =>
    ({
      id: 'u1',
      role: 'parent',
      status: 'active',
      phoneE164: '+233553140807',
      fullName: 'Ama',
      ...over,
    }) as User;

  /**
   * `counts` maps a table name to the row count the guard should see, and
   * `profile` stands in for the teacher_profiles lookup. The fake reads the SQL
   * rather than returning a fixed row, so a guard that queries the WRONG table
   * is visible — a stub that always answered 0 would pass with the guard gone.
   */
  const build = (rows: User[], counts: Record<string, number> = {}, profile?: { status: string; has_card: boolean }) => {
    const saved: User[] = [];
    const queries: string[] = [];
    const repo = {
      findOne: jest.fn(async ({ where }: { where: { id?: string; phoneE164?: string } }) =>
        rows.find((r) => (where.id ? r.id === where.id : r.phoneE164 === where.phoneE164)) ?? null,
      ),
      save: jest.fn(async (u: User) => {
        saved.push(u);
        return u;
      }),
      manager: {
        query: jest.fn(async (sql: string) => {
          queries.push(sql);
          if (sql.startsWith('DELETE')) return [];
          if (sql.includes('teacher_profiles') && sql.includes('verification_status')) {
            return profile ? [profile] : [];
          }
          const table = /FROM (\w+)/.exec(sql)?.[1] ?? '';
          return [{ n: counts[table] ?? 0 }];
        }),
      },
    };
    const service = new UsersService(repo as never, {} as never);
    return { service, saved, queries };
  };

  it('moves an untouched account and drops the old role’s empty scaffold', async () => {
    const { service, saved, queries } = build([user()]);
    const res = await service.changeRole({ phoneE164: '+233553140807' }, 'teacher');
    expect(res.previousRole).toBe('parent');
    expect(res.unchanged).toBe(false);
    expect(saved[0].role).toBe('teacher');
    // The parent scaffold goes: a stale parent_profiles row on a tutor is the
    // kind of thing a checklist later reads and reports wrongly.
    expect(queries.some((q) => q.startsWith('DELETE FROM parent_profiles'))).toBe(true);
  });

  it('refuses once the account has used Sua under that role', async () => {
    // A parent with a child: moving them would orphan the ward and the Act 843
    // consent recorded on that child's behalf.
    const { service, saved } = build([user()], { wards: 1 });
    await expect(service.changeRole({ phoneE164: '+233553140807' }, 'teacher')).rejects.toThrow(
      BadRequestException,
    );
    expect(saved).toHaveLength(0);
  });

  it('names what is in the way, so support can explain it', async () => {
    const { service } = build([user({ role: 'teacher' })], { contracts: 2, sessions: 5 });
    await expect(service.changeRole({ userId: 'u1' }, 'parent')).rejects.toThrow(/2 contracts; 5 sessions/);
  });

  it('refuses a tutor who has started verification, even with nothing else', async () => {
    // Documents can be rejected and removed, but the review history stays — and
    // a saved Ghana Card is encrypted PII that must not be stranded on a parent.
    const submitted = build([user({ role: 'teacher' })], {}, { status: 'documents_submitted', has_card: false });
    await expect(submitted.service.changeRole({ userId: 'u1' }, 'parent')).rejects.toThrow(
      /verification documents_submitted/,
    );

    const carded = build([user({ role: 'teacher' })], {}, { status: 'registered', has_card: true });
    await expect(carded.service.changeRole({ userId: 'u1' }, 'parent')).rejects.toThrow(/Ghana Card/);
  });

  it('lets a blank tutor go back to parent', async () => {
    const { service, saved } = build([user({ role: 'teacher' })], {}, { status: 'registered', has_card: false });
    await service.changeRole({ userId: 'u1' }, 'parent');
    expect(saved[0].role).toBe('parent');
  });

  it('never touches a staff account', async () => {
    // admin/super_admin are provisioned out-of-band by admin:create; reaching
    // them from here would be a privilege path through an ops convenience tool.
    const { service, saved } = build([user({ role: 'admin' })]);
    await expect(service.changeRole({ userId: 'u1' }, 'teacher')).rejects.toThrow(/staff roles/);
    expect(saved).toHaveLength(0);
  });

  it('reports a no-op rather than rewriting the row', async () => {
    const { service, saved } = build([user()]);
    const res = await service.changeRole({ userId: 'u1' }, 'parent');
    expect(res.unchanged).toBe(true);
    expect(saved).toHaveLength(0);
  });

  it('404s an unknown account', async () => {
    const { service } = build([]);
    await expect(service.changeRole({ phoneE164: '+233550000000' }, 'teacher')).rejects.toThrow(
      NotFoundException,
    );
  });
});
