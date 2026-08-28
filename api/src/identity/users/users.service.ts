import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
   */
  async upsertDevice(userId: string, device: DeviceInput): Promise<void> {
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
}
