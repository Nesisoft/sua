import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import type { PublicRegistrationRole } from '@sua/shared';
import { User, UserDevice } from '../../database/entities';

export interface PublicUser {
  id: string;
  role: string;
  status: string;
  phoneE164: string | null;
  fullName: string | null;
  phoneVerifiedAt: Date | null;
  createdAt: Date;
}

export interface DeviceInput {
  platform: string;
  pushToken?: string;
  label?: string;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    phoneE164: user.phoneE164,
    fullName: user.fullName,
    phoneVerifiedAt: user.phoneVerifiedAt,
    createdAt: user.createdAt,
  };
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(UserDevice)
    private readonly devices: Repository<UserDevice>,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.users.findOne({ where: { id } });
  }

  findByPhone(phoneE164: string): Promise<User | null> {
    return this.users.findOne({ where: { phoneE164 } });
  }

  /**
   * Create the user on first verified registration, or mark an existing user as
   * verified / logged-in. A phone maps to exactly one role.
   *
   * `role` is required to create a NEW account (public registration is
   * parent/teacher only). For an EXISTING user it is optional — the stored role
   * is used — but if a conflicting role is supplied we reject it, so a parent
   * phone can never silently become a teacher (or vice-versa).
   */
  async registerOrVerify(
    phoneE164: string,
    role: PublicRegistrationRole | undefined,
    fullName?: string,
  ): Promise<{ user: User; created: boolean }> {
    const existing = await this.findByPhone(phoneE164);
    const now = new Date();

    if (!existing) {
      if (!role) {
        throw new BadRequestException('Registration requires a role (parent or teacher)');
      }
      const user = this.users.create({
        phoneE164,
        role,
        fullName: fullName ?? null,
        status: 'active',
        phoneVerifiedAt: now,
        lastLoginAt: now,
      });
      return { user: await this.users.save(user), created: true };
    }

    if (role && existing.role !== role) {
      throw new ConflictException('This phone is already registered with a different role');
    }

    existing.phoneVerifiedAt = existing.phoneVerifiedAt ?? now;
    existing.lastLoginAt = now;
    if (fullName && !existing.fullName) {
      existing.fullName = fullName;
    }
    return { user: await this.users.save(existing), created: false };
  }

  /**
   * Provision a staff account (admin / super_admin) out-of-band — these roles
   * are never mintable via public OTP registration. Used by the `admin:create`
   * CLI. Idempotent: re-running promotes/activates an existing phone.
   */
  async provisionStaff(
    phoneE164: string,
    role: 'admin' | 'super_admin',
    fullName?: string,
  ): Promise<{ user: User; created: boolean }> {
    const existing = await this.findByPhone(phoneE164);
    if (existing) {
      existing.role = role;
      existing.status = 'active';
      if (fullName) {
        existing.fullName = fullName;
      }
      return { user: await this.users.save(existing), created: false };
    }
    const user = this.users.create({
      phoneE164,
      role,
      fullName: fullName ?? null,
      status: 'active',
    });
    return { user: await this.users.save(user), created: true };
  }

  /**
   * Move a STAFF account to a new phone number, keeping the same user id — so
   * every `verification_reviews.reviewer_id`, `contracts.confirmed_by`,
   * `safeguarding_cases.assigned_to` and `audit_log` row still points at the same
   * person. Provisioning a second admin at the new number would instead split one
   * operator's history across two ids.
   *
   * Staff only: a parent's or teacher's number is tied to consents and to the
   * MSISDN the USSD tier identifies them by, so that is a separate decision.
   */
  async changeStaffPhone(
    target: { phoneE164?: string; userId?: string },
    newPhoneE164: string,
  ): Promise<{ user: User; previousPhone: string | null; unchanged: boolean }> {
    const user = target.userId
      ? await this.users.findOne({ where: { id: target.userId } })
      : await this.findByPhone(target.phoneE164 as string);
    if (!user) {
      throw new NotFoundException('No user found for that phone number or id');
    }
    if (user.role !== 'admin' && user.role !== 'super_admin') {
      throw new BadRequestException(
        `${user.id} is a ${user.role}, not staff — this tool only moves admin accounts`,
      );
    }

    const previousPhone = user.phoneE164;
    if (previousPhone === newPhoneE164) {
      return { user, previousPhone, unchanged: true };
    }

    // phone_e164 is UNIQUE; catch the clash here so the operator gets a readable
    // reason instead of a driver-level constraint error.
    const taken = await this.findByPhone(newPhoneE164);
    if (taken) {
      throw new BadRequestException(
        `${newPhoneE164} already belongs to ${taken.role} ${taken.id}`,
      );
    }

    user.phoneE164 = newPhoneE164;
    // The new number has not proved ownership yet; the next OTP login re-stamps it.
    user.phoneVerifiedAt = null;
    return { user: await this.users.save(user), previousPhone, unchanged: false };
  }

  /**
   * Switch a parent↔teacher account to the other role, KEEPING the user id.
   *
   * Sua ships as two apps over one account table, and `registerOrVerify` 409s on
   * a role conflict — so someone who signed up in the wrong app had exactly one
   * escape: delete the account. That is undocumented and destructive (a tutor
   * mid-verification loses every KYC upload and referee), and ops had no tool at
   * all, so a support call ended in hand-written SQL.
   *
   * DELIBERATELY REFUSES unless the account has no footprint under its current
   * role. A role change is not a column write: a parent carries wards, consents
   * given on a child's behalf and contracts; a tutor carries an encrypted Ghana
   * Card, a verification history and a wallet. Moving an account with any of
   * that would orphan it, so the tool only serves the case that actually
   * happens — someone who signed up minutes ago in the wrong app. Anything else
   * is a real support decision, not a rename.
   *
   * Staff are excluded in both directions: those roles are provisioned
   * out-of-band by `admin:create` and must never be reachable from here.
   */
  async changeRole(
    target: { phoneE164?: string; userId?: string },
    newRole: PublicRegistrationRole,
  ): Promise<{ user: User; previousRole: string; unchanged: boolean }> {
    const user = target.userId
      ? await this.users.findOne({ where: { id: target.userId } })
      : await this.findByPhone(target.phoneE164 as string);
    if (!user) {
      throw new NotFoundException('No user found for that phone number or id');
    }
    if (user.role !== 'parent' && user.role !== 'teacher') {
      throw new BadRequestException(
        `${user.id} is an account of role '${user.role}' — staff roles are provisioned by ` +
          'admin:create, not moved here',
      );
    }
    const previousRole = user.role;
    if (previousRole === newRole) {
      return { user, previousRole, unchanged: true };
    }

    const blockers = await this.roleChangeBlockers(user.id, previousRole);
    if (blockers.length > 0) {
      throw new BadRequestException(
        `${user.id} has already used Sua as a ${previousRole} (${blockers.join('; ')}). ` +
          'Moving it would orphan that history — this tool only fixes an account that signed up ' +
          'in the wrong app and has not been used yet.',
      );
    }

    // The empty profile row for the old role is dropped: it is the role's own
    // scaffold, and leaving a teacher_profiles row on a parent makes them look
    // like an unverified tutor to every checklist that reads it.
    await this.dropEmptyProfile(user.id, previousRole);
    user.role = newRole;
    return { user: await this.users.save(user), previousRole, unchanged: false };
  }

  /**
   * What the account has done under its current role. Empty means the role is
   * still a blank scaffold and safe to swap; anything here refuses the change.
   * Counting broadly is deliberate — refusing is the recoverable direction.
   */
  private async roleChangeBlockers(userId: string, role: 'parent' | 'teacher'): Promise<string[]> {
    const counts: Array<[string, string, string]> =
      role === 'teacher'
        ? [
            ['contracts', 'contracts', 'teacher_id'],
            ['bookings', 'bookings', 'teacher_id'],
            ['sessions', 'sessions', 'teacher_id'],
            ['KYC documents', 'teacher_documents', 'teacher_id'],
            ['referees', 'teacher_references', 'teacher_id'],
            ['subjects', 'teacher_subjects', 'teacher_id'],
            ['priced levels', 'teacher_levels', 'teacher_id'],
            ['reviews', 'reviews', 'teacher_id'],
            ['payouts', 'payouts', 'teacher_id'],
          ]
        : [
            ['contracts', 'contracts', 'parent_id'],
            ['bookings', 'bookings', 'parent_id'],
            ['children', 'wards', 'parent_id'],
            ['payments', 'payments', 'parent_id'],
            ['reviews', 'reviews', 'parent_id'],
          ];

    const found: string[] = [];
    for (const [label, table, column] of counts) {
      const rows = (await this.users.manager.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
        [userId],
      )) as Array<{ n: number }>;
      const n = rows[0]?.n ?? 0;
      if (n > 0) found.push(`${n} ${label}`);
    }

    if (role === 'teacher') {
      // A submitted or decided verification is history even with no documents
      // left attached, and a saved Ghana Card is encrypted PII we must not strand.
      const rows = (await this.users.manager.query(
        `SELECT verification_status AS status, (ghana_card_number IS NOT NULL) AS has_card
           FROM teacher_profiles WHERE user_id = $1`,
        [userId],
      )) as Array<{ status: string; has_card: boolean }>;
      const profile = rows[0];
      if (profile && profile.status !== 'registered') found.push(`verification ${profile.status}`);
      if (profile?.has_card) found.push('a saved Ghana Card');
    }
    return found;
  }

  /** Remove the old role's empty profile scaffold. No-op if it was never created. */
  private async dropEmptyProfile(userId: string, role: 'parent' | 'teacher'): Promise<void> {
    const table = role === 'teacher' ? 'teacher_profiles' : 'parent_profiles';
    await this.users.manager.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
  }

  /** Parent/teacher accounts matching a phone fragment, for the CLI's --find. */
  async findPublicUsers(fragment: string): Promise<User[]> {
    return this.users
      .createQueryBuilder('u')
      .where('u.role IN (:...roles)', { roles: ['parent', 'teacher'] })
      .andWhere('u.phone_e164 LIKE :q', { q: `%${fragment}%` })
      .orderBy('u.created_at', 'ASC')
      .limit(20)
      .getMany();
  }

  /** Staff accounts, for the admin CLI's --list. */
  async listStaff(): Promise<User[]> {
    return this.users.find({
      where: [{ role: 'admin' }, { role: 'super_admin' }],
      order: { createdAt: 'ASC' },
    });
  }

  async addDevice(userId: string, device?: DeviceInput): Promise<void> {
    if (!device) {
      return;
    }
    const row = this.devices.create({
      userId,
      platform: device.platform,
      pushToken: device.pushToken ?? null,
      deviceLabel: device.label ?? null,
      lastSeenAt: new Date(),
    });
    await this.devices.save(row);
  }

  /**
   * Register or refresh the caller's device push token (Phase 6). FCM tokens
   * rotate on the client; upsert by token so refreshing does not accumulate rows.
   *
   * Registering a phone also TAKES IT OVER. A push token identifies one install
   * of one app, and an install is signed in to one account at a time, so the
   * same token held by anyone else is stale: that account signed out of this
   * phone, or its sign-out never reached us (offline, or a build too old to say
   * which phone it was). Left in place, the phone keeps receiving the other
   * account's notifications, a child's name and a lesson time among them, on
   * whoever's lock screen it now is.
   */
  async upsertDevice(userId: string, device: DeviceInput): Promise<void> {
    if (device.pushToken) {
      await this.devices.delete({ pushToken: device.pushToken, userId: Not(userId) });
    }
    const existing = device.pushToken
      ? await this.devices.findOne({ where: { userId, pushToken: device.pushToken } })
      : null;
    if (existing) {
      existing.platform = device.platform;
      existing.deviceLabel = device.label ?? existing.deviceLabel;
      existing.lastSeenAt = new Date();
      await this.devices.save(existing);
      return;
    }
    await this.addDevice(userId, device);
  }

  /**
   * Forget this push token for the user, at sign-out, so the phone stops
   * receiving their notifications. Scoped to the user as well as the token:
   * removing another account's registration is upsertDevice's job, and only
   * when that account's phone is being signed in to by someone else.
   */
  async removeDevice(userId: string, pushToken: string): Promise<number> {
    const result = await this.devices.delete({ userId, pushToken });
    return result.affected ?? 0;
  }
}
