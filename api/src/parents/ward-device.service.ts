import { AppConfigService } from '../config/app-config.service';
import { assertWardDeviceCheckin } from './ward-device-switch';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import type {
  CreateWardDeviceResponse,
  PairWardDeviceResponse,
  WardDeviceDto,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../compliance/crypto.service';
import { Ward, WardDevice } from '../database/entities';
import { CreateWardDeviceDto } from './dto/create-ward-device.dto';
import { PairWardDeviceDto } from './dto/pair-ward-device.dto';

@Injectable()
export class WardDeviceService {
  constructor(
    @InjectRepository(WardDevice) private readonly devices: Repository<WardDevice>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  /** Parent issues a pairing code for a ward's device (returned once). */
  async create(
    parentId: string,
    wardId: string,
    dto: CreateWardDeviceDto,
  ): Promise<CreateWardDeviceResponse> {
    assertWardDeviceCheckin(this.config.env.WARD_DEVICE_CHECKIN_ENABLED);
    await this.mustOwnWard(parentId, wardId);
    const pairingCode = randomBytes(5).toString('hex'); // 10 hex chars, human-shareable
    const device = await this.devices.save(
      this.devices.create({
        wardId,
        authorisedBy: parentId,
        deviceLabel: dto.deviceLabel ?? null,
        pairingToken: this.crypto.blindIndex(pairingCode), // hashed; activated on pair
        isActive: false,
      }),
    );
    await this.audit.record({
      actorId: parentId,
      action: 'parent.ward_device_issued',
      entityType: 'ward_devices',
      entityId: device.id,
    });
    return { ...this.toDto(device), pairingCode };
  }

  async list(parentId: string, wardId: string): Promise<WardDeviceDto[]> {
    await this.mustOwnWard(parentId, wardId);
    const rows = await this.devices.find({ where: { wardId }, order: { authorisedAt: 'ASC' } });
    return rows.map((d) => this.toDto(d));
  }

  async revoke(parentId: string, wardId: string, deviceId: string): Promise<void> {
    await this.mustOwnWard(parentId, wardId);
    const device = await this.devices.findOne({ where: { id: deviceId, wardId } });
    if (!device) {
      throw new NotFoundException('Ward device not found');
    }
    device.isActive = false;
    device.revokedAt = new Date();
    await this.devices.save(device);
    await this.audit.record({
      actorId: parentId,
      action: 'parent.ward_device_revoked',
      entityType: 'ward_devices',
      entityId: deviceId,
    });
  }

  /** A ward device redeems its pairing code for a standing device secret. */
  async pair(dto: PairWardDeviceDto): Promise<PairWardDeviceResponse> {
    assertWardDeviceCheckin(this.config.env.WARD_DEVICE_CHECKIN_ENABLED);
    const device = await this.devices.findOne({
      where: { pairingToken: this.crypto.blindIndex(dto.pairingCode), revokedAt: IsNull() },
    });
    if (!device || device.isActive) {
      throw new BadRequestException('Invalid or already-used pairing code');
    }
    const deviceSecret = randomBytes(24).toString('hex');
    device.pairingToken = this.crypto.blindIndex(deviceSecret); // replace code-hash with secret-hash
    device.isActive = true;
    if (dto.deviceLabel) device.deviceLabel = dto.deviceLabel;
    if (dto.pushToken) device.pushToken = dto.pushToken;
    await this.devices.save(device);
    return { wardDeviceId: device.id, wardId: device.wardId, deviceSecret };
  }

  /** Validate a paired device's scan credential; returns the device or null. */
  async validateScanCredential(
    wardDeviceId: string,
    deviceSecret: string,
  ): Promise<WardDevice | null> {
    const device = await this.devices.findOne({
      where: { id: wardDeviceId, isActive: true, revokedAt: IsNull() },
    });
    if (!device || device.pairingToken !== this.crypto.blindIndex(deviceSecret)) {
      return null;
    }
    return device;
  }

  private async mustOwnWard(parentId: string, wardId: string): Promise<Ward> {
    const ward = await this.wards.findOne({ where: { id: wardId, parentId } });
    if (!ward) {
      throw new NotFoundException('Ward not found');
    }
    return ward;
  }

  private toDto(d: WardDevice): WardDeviceDto {
    return {
      id: d.id,
      wardId: d.wardId,
      deviceLabel: d.deviceLabel,
      isActive: d.isActive,
      authorisedAt: d.authorisedAt.toISOString(),
      revokedAt: d.revokedAt ? d.revokedAt.toISOString() : null,
    };
  }
}
