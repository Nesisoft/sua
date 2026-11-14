import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { deviceStrategyForLevel, type ParentProfileDto, type WardDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { ConsentService } from '../compliance/consent.service';
import {
  Consent,
  ContractSubject,
  ContractWard,
  CurriculumLevel,
  ParentProfile,
  ProgressSummary,
  Session,
  User,
  Ward,
} from '../database/entities';
import { CreateWardDto } from './dto/create-ward.dto';
import { UpdateParentProfileDto } from './dto/update-parent-profile.dto';
import { UpdateWardDto } from './dto/update-ward.dto';

@Injectable()
export class ParentsService {
  constructor(
    @InjectRepository(ParentProfile) private readonly profiles: Repository<ParentProfile>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
    @InjectRepository(ContractWard) private readonly contractWards: Repository<ContractWard>,
    @InjectRepository(ContractSubject)
    private readonly contractSubjects: Repository<ContractSubject>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(ProgressSummary)
    private readonly progressSummaries: Repository<ProgressSummary>,
    @InjectRepository(Consent) private readonly consentRows: Repository<Consent>,
    private readonly consents: ConsentService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The parent's profile row, created on first touch. Same insert-or-ignore as
   * the teacher side and for the same reason: the app issues several parallel
   * requests on first load, and a plain find-then-save made every one of them
   * try to insert, so all but one 500'd on the primary key.
   */
  async ensureProfile(userId: string): Promise<ParentProfile> {
    const existing = await this.profiles.findOne({ where: { userId } });
    if (existing) {
      return existing;
    }
    await this.profiles.createQueryBuilder().insert().values({ userId }).orIgnore().execute();
    return this.profiles.findOneOrFail({ where: { userId } });
  }

  async getProfileDto(userId: string): Promise<ParentProfileDto> {
    const profile = await this.ensureProfile(userId);
    const user = await this.users.findOne({ where: { id: userId } });
    return {
      userId: profile.userId,
      fullName: user?.fullName ?? null,
      phoneE164: user?.phoneE164 ?? null,
      addressLine: profile.addressLine,
      city: profile.city,
      region: profile.region,
      addressGeohash5: profile.addressGeohash5,
      addressVerifiedAt: profile.addressVerifiedAt ? profile.addressVerifiedAt.toISOString() : null,
      bookingFeeCreditMinor: profile.bookingFeeCreditMinor ?? 0,
    };
  }

  async updateProfile(userId: string, dto: UpdateParentProfileDto): Promise<ParentProfileDto> {
    const profile = await this.ensureProfile(userId);
    if (dto.addressLine !== undefined) profile.addressLine = dto.addressLine;
    if (dto.city !== undefined) profile.city = dto.city;
    if (dto.region !== undefined) profile.region = dto.region;
    // Normalised on write: the encoder emits lowercase, but a hand-typed one
    // may not, and `decodeGeohash` lowercases anyway — storing the raw string
    // would make two spellings of the same cell look different everywhere else.
    // An empty string means "clear it", which is null, not ''.
    if (dto.addressGeohash5 !== undefined) {
      profile.addressGeohash5 = dto.addressGeohash5.trim().toLowerCase() || null;
    }
    await this.profiles.save(profile);

    if (dto.fullName !== undefined) {
      await this.users.update({ id: userId }, { fullName: dto.fullName });
    }
    await this.audit.record({
      actorId: userId,
      action: 'parent.profile_updated',
      entityType: 'parent_profiles',
      entityId: userId,
    });
    return this.getProfileDto(userId);
  }

  // --- wards ---

  async listWards(userId: string): Promise<WardDto[]> {
    const wards = await this.wards.find({
      where: { parentId: userId },
      order: { createdAt: 'ASC' },
    });
    const levelCodes = await this.levelCodeMap(wards.map((w) => w.levelId));
    return wards.map((w) => this.toWardDto(w, levelCodes));
  }

  async createWard(userId: string, dto: CreateWardDto, sourceIp?: string | null): Promise<WardDto> {
    // Act 843: a minor's data may not be captured without the parent's consent.
    if (dto.acceptChildDataConsent !== true) {
      throw new BadRequestException('Child-data consent (Act 843) is required to add a ward');
    }
    await this.ensureProfile(userId);

    // One transaction: a child's details must never be stored without the
    // consent that authorises storing them (Act 843). Saved separately, a
    // failure after the ward row left a minor's data with no consent behind it.
    const ward = await this.wards.manager.transaction(async (m) => {
      const saved = await m.getRepository(Ward).save(
        m.getRepository(Ward).create({
          parentId: userId,
          fullName: dto.fullName,
          age: dto.age ?? null,
          levelId: dto.levelId ?? null,
          classLabel: dto.classLabel ?? null,
          schoolName: dto.schoolName ?? null,
        }),
      );
      await this.consents.record(
        {
          userId,
          consentType: 'child_data',
          policyVersion: this.config.env.POLICY_VERSION_CHILD_DATA,
          onBehalfOfWard: saved.id,
          sourceIp,
        },
        m,
      );
      await this.audit.record(
        { actorId: userId, action: 'parent.ward_added', entityType: 'wards', entityId: saved.id },
        m,
      );
      return saved;
    });

    const levelCodes = await this.levelCodeMap([ward.levelId]);
    return this.toWardDto(ward, levelCodes);
  }

  async updateWard(userId: string, wardId: string, dto: UpdateWardDto): Promise<WardDto> {
    const ward = await this.wards.findOne({ where: { id: wardId, parentId: userId } });
    if (!ward) {
      throw new NotFoundException('Ward not found');
    }
    // Which fields actually change — an edit that re-sends the same values is not
    // an edit, and must not leave a record claiming one.
    const changed: Array<keyof UpdateWardDto> = [];
    const levelFrom = ward.levelId;
    if (dto.fullName !== undefined && dto.fullName !== ward.fullName) {
      ward.fullName = dto.fullName;
      changed.push('fullName');
    }
    if (dto.age !== undefined && dto.age !== ward.age) {
      ward.age = dto.age;
      changed.push('age');
    }
    if (dto.levelId !== undefined && dto.levelId !== ward.levelId) {
      ward.levelId = dto.levelId;
      changed.push('levelId');
    }
    if (dto.classLabel !== undefined && dto.classLabel !== ward.classLabel) {
      ward.classLabel = dto.classLabel;
      changed.push('classLabel');
    }
    if (dto.schoolName !== undefined && dto.schoolName !== ward.schoolName) {
      ward.schoolName = dto.schoolName;
      changed.push('schoolName');
    }

    if (changed.length) {
      // One transaction, so a child's details never change without the record of
      // it. The record names WHICH fields changed, never their values: copying a
      // child's name or school into audit_log would make a second copy of a
      // minor's personal data — one the erasure of `wards` does not reach. The
      // class level is the exception: it is a catalogue id, not personal data, and
      // a level change re-prices the child's future bookings, which ops may have
      // to explain.
      await this.wards.manager.transaction(async (m) => {
        await m.getRepository(Ward).save(ward);
        await this.audit.record(
          {
            actorId: userId,
            action: 'parent.ward_updated',
            entityType: 'wards',
            entityId: ward.id,
            changes: {
              fields: changed,
              ...(changed.includes('levelId') ? { levelFrom, levelTo: ward.levelId } : {}),
            },
          },
          m,
        );
      });
    }

    const levelCodes = await this.levelCodeMap([ward.levelId]);
    return this.toWardDto(ward, levelCodes);
  }

  async removeWard(userId: string, wardId: string): Promise<void> {
    const ward = await this.wards.findOne({ where: { id: wardId, parentId: userId } });
    if (!ward) {
      throw new NotFoundException('Ward not found');
    }
    // Everything that would be orphaned by the delete. `sessions` and
    // `progress_summaries` were missing here, so a child with lesson history
    // reached the DELETE and failed as a 500 on the foreign key instead of a
    // clean 409.
    const referenced =
      (await this.contractWards.count({ where: { wardId } })) > 0 ||
      (await this.contractSubjects.count({ where: { wardId } })) > 0 ||
      (await this.sessions.count({ where: { wardId } })) > 0 ||
      (await this.progressSummaries.count({ where: { wardId } })) > 0;
    if (referenced) {
      throw new ConflictException(
        'This child has bookings or lessons on record and cannot be removed. Cancel the arrangement first.',
      );
    }

    // The child-data consent is recorded against the ward the moment it is
    // added, and the FK has no ON DELETE — so without this EVERY delete failed
    // on a constraint violation, which is why this endpoint had no callers.
    // The consent record itself is kept as proof it was given and then ended;
    // only the pointer to the deleted child is cleared.
    await this.consentRows.update(
      { onBehalfOfWard: wardId },
      { onBehalfOfWard: null, withdrawnAt: new Date() },
    );
    await this.wards.delete({ id: wardId, parentId: userId });
    await this.audit.record({
      actorId: userId,
      action: 'parent.ward_removed',
      entityType: 'wards',
      entityId: wardId,
    });
  }

  /** Get a parent's ward, scoped to ownership (used by the booking module). */
  async getOwnedWard(userId: string, wardId: string): Promise<Ward | null> {
    return this.wards.findOne({ where: { id: wardId, parentId: userId } });
  }

  private async levelCodeMap(levelIds: (number | null)[]): Promise<Map<number, string>> {
    const ids = [...new Set(levelIds.filter((id): id is number => id !== null))];
    if (ids.length === 0) {
      return new Map();
    }
    const levels = await this.levels.find({ where: { id: In(ids) } });
    return new Map(levels.map((l) => [l.id, l.code]));
  }

  private toWardDto(ward: Ward, levelCodes: Map<number, string>): WardDto {
    return {
      id: ward.id,
      fullName: ward.fullName,
      age: ward.age,
      levelId: ward.levelId,
      levelCode: ward.levelId !== null ? (levelCodes.get(ward.levelId) ?? null) : null,
      classLabel: ward.classLabel,
      schoolName: ward.schoolName,
      deviceStrategy: deviceStrategyForLevel(ward.levelId),
      createdAt: ward.createdAt.toISOString(),
    };
  }
}
