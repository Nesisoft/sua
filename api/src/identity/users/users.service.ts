import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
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
