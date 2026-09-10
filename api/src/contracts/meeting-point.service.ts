import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  isPlausibleCoordinate,
  type MeetingContactDto,
  type MeetingPointAuditDto,
  type MeetingPointDto,
  type SetLessonLocationRequest,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AuditLog, Contract, ContractSubject, User } from '../database/entities';

/**
 * The meeting point — where an in-person lesson happens, and the two parties'
 * numbers.
 *
 * This service is the ONLY place either is disclosed, deliberately: it is the
 * single spot where Sua hands over personal contact detail, so the rule lives in
 * one readable place rather than being re-derived per screen. Anything that
 * needs the location or a phone number goes through `get()`.
 *
 * The rule, in full:
 *   * both parties of a CONFIRMED contract see it — the parent needs to reach a
 *     tutor standing at a locked gate as much as the tutor needs directions;
 *   * `confirmed_by` is the gate, not merely "a contract row exists": an
 *     unconfirmed booking is a scaffold the parent can abandon, and nobody has
 *     agreed to meet yet;
 *   * a terminal or safeguarding-suspended contract discloses NOTHING;
 *   * every tutor read is audited, and the parent is told once — at confirmation
 *     — that their location and number are now visible.
 *
 * Discovery is untouched: a tutor browsing families still sees only the coarse
 * ~5km geohash. Nothing here is reachable before an admin has matched them.
 */
@Injectable()
export class MeetingPointService {
  /**
   * Statuses where the two parties are actively arranged to meet. `pending` is
   * included ONLY alongside a non-null `confirmed_by` — the lifecycle sweep
   * advances a confirmed contract to `trial`, but a contract confirmed moments
   * ago is legitimately still `pending`, and a tutor should not be blind for
   * that window.
   *
   * `suspended` is excluded on purpose: that is the safeguarding freeze, and a
   * tutor under review must stop seeing where the child lives immediately.
   */
  private static readonly LIVE = ['pending', 'trial', 'active'] as const;

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractSubject) private readonly lines: Repository<ContractSubject>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(AuditLog) private readonly auditLog: Repository<AuditLog>,
    private readonly audit: AuditService,
  ) {}

  /**
   * The parent drops (or moves) the pin. Only the parent — a tutor must never be
   * able to write the place they are told to go.
   */
  async setLocation(
    userId: string,
    contractId: string,
    dto: SetLessonLocationRequest,
  ): Promise<MeetingPointDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId !== userId) {
      // 404, not 403: a non-party must not learn that this contract exists.
      throw new NotFoundException('Contract not found');
    }
    if (!this.isLive(contract)) {
      throw new BadRequestException('This arrangement has ended, so its location can no longer be changed.');
    }
    if (!isPlausibleCoordinate(dto.latitude, dto.longitude)) {
      // The common causes are a swapped lat/lng pair and a device that returned
      // 0,0 because it never got a fix — both look like a real place on a map.
      throw new BadRequestException('That location does not look right. Please pick the spot again.');
    }

    const label = dto.label?.trim() || null;
    const isFirst = contract.locationLat === null;

    contract.locationLat = dto.latitude;
    contract.locationLng = dto.longitude;
    contract.locationLabel = label;
    contract.locationSetAt = new Date();
    contract.locationSetBy = userId;
    await this.contracts.save(contract);

    await this.audit.record({
      actorId: userId,
      action: isFirst ? 'contract.location_set' : 'contract.location_updated',
      entityType: 'contract',
      entityId: contract.id,
      // Never the coordinates themselves — an audit trail of who *did* what must
      // not become a second copy of the very data it is protecting.
      changes: { hasLabel: label !== null },
    });

    // Deliberately no notification here. The parent is told once, at
    // confirmation (`BookingMatchService.confirm` → `contact_shared`), which is
    // the moment disclosure actually begins. Firing again on their own pin-drop
    // would double-notify them about a thing they just did themselves.
    return this.toDto(contract, userId);
  }

  /** Either party's view. Returns a shaped "not yet / no longer" DTO rather than throwing. */
  async get(userId: string, contractId: string): Promise<MeetingPointDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId !== userId && contract.teacherId !== userId) {
      throw new ForbiddenException('You are not a party to this contract.');
    }
    return this.toDto(contract, userId);
  }

  /**
   * Contracts whose in-person lessons have no pin yet — what the nudge and the
   * ops queue are built from. Batched: one query, never one per contract.
   */
  async contractsMissingLocation(contractIds: string[]): Promise<Set<string>> {
    if (contractIds.length === 0) return new Set();
    const rows = await this.contracts.find({
      where: { id: In(contractIds) },
      select: ['id', 'locationLat'],
    });
    const withoutPin = rows.filter((c) => c.locationLat === null).map((c) => c.id);
    if (withoutPin.length === 0) return new Set();
    const inPerson = await this.lines.find({
      where: { contractId: In(withoutPin), mode: 'in_person' },
      select: ['contractId'],
    });
    return new Set(inPerson.map((l) => l.contractId));
  }

  /**
   * The operator's view: who had this family's details, and from when.
   *
   * Carries NO coordinates and NO phone number, on purpose. The published
   * Privacy Policy (§3a) says the location goes to "the matched tutor only";
   * putting it on a console screen would make that sentence untrue. What §3a
   * does promise is that Sua can name who looked and when — which is what this
   * returns, and it is enough to investigate a dispute or a safeguarding case.
   *
   * Reading it is not itself audited: nothing personal is disclosed, and an
   * audit trail of reads of the audit trail helps nobody.
   */
  async auditTrail(contractId: string): Promise<MeetingPointAuditDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');

    const rows = await this.auditLog.find({
      where: { entityType: 'contract', entityId: contractId, action: 'contract.meeting_point_read' },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((v): v is string => !!v))];
    const names = new Map(
      actorIds.length
        ? (await this.users.find({ where: { id: In(actorIds) } })).map((u) => [u.id, u.fullName])
        : [],
    );

    return {
      contractId,
      needsLocation: await this.hasInPersonLine(contractId),
      hasLocation: contract.locationLat !== null,
      hasLabel: !!contract.locationLabel,
      locationSetAt: contract.locationSetAt?.toISOString() ?? null,
      disclosed: this.isDisclosed(contract),
      reads: rows.map((r) => ({
        actorId: r.actorId,
        actorName: r.actorId ? (names.get(r.actorId) ?? null) : null,
        at: r.createdAt.toISOString(),
      })),
    };
  }

  private isLive(contract: Contract): boolean {
    return (MeetingPointService.LIVE as readonly string[]).includes(contract.status);
  }

  /** Confirmed by an admin AND still live — the whole disclosure gate. */
  private isDisclosed(contract: Contract): boolean {
    return contract.confirmedBy !== null && this.isLive(contract);
  }

  private async toDto(contract: Contract, viewerId: string): Promise<MeetingPointDto> {
    const disclosed = this.isDisclosed(contract);
    const needsLocation = await this.hasInPersonLine(contract.id);

    if (!disclosed) {
      return { contractId: contract.id, needsLocation, location: null, contact: null, disclosed: false };
    }

    const viewerIsParent = contract.parentId === viewerId;
    const counterpartId = viewerIsParent ? contract.teacherId : contract.parentId;
    const counterpart = await this.users.findOne({ where: { id: counterpartId } });

    const contact: MeetingContactDto = {
      userId: counterpartId,
      fullName: counterpart?.fullName ?? null,
      phoneE164: counterpart?.phoneE164 ?? null,
      role: viewerIsParent ? 'teacher' : 'parent',
    };

    // Audit the tutor's reads, not the parent's: the parent is looking at their
    // own home and their tutor's number, which is not a disclosure to record.
    if (!viewerIsParent) {
      await this.recordTeacherRead(contract, viewerId);
    }

    return {
      contractId: contract.id,
      needsLocation,
      location:
        contract.locationLat !== null && contract.locationLng !== null
          ? {
              latitude: contract.locationLat,
              longitude: contract.locationLng,
              label: contract.locationLabel,
              setAt: contract.locationSetAt?.toISOString() ?? null,
            }
          : null,
      contact,
      disclosed: true,
    };
  }

  private async hasInPersonLine(contractId: string): Promise<boolean> {
    const count = await this.lines.count({ where: { contractId, mode: 'in_person' } });
    return count > 0;
  }

  private async recordTeacherRead(contract: Contract, teacherId: string): Promise<void> {
    await this.audit.record({
      actorId: teacherId,
      action: 'contract.meeting_point_read',
      entityType: 'contract',
      entityId: contract.id,
      changes: { hadLocation: contract.locationLat !== null },
    });
  }
}
