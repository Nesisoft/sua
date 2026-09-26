import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  haversineKm,
  isPlausibleCoordinate,
  type LessonLocationSuggestionDto,
  type MeetingContactDto,
  type MeetingPointAuditDto,
  type MeetingPointDto,
  type SetLessonLocationRequest,
  type SuggestLessonLocationRequest,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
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
    private readonly notifications: NotificationsService,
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

  /**
   * The TUTOR proposes a correction after actually going there.
   *
   * They write only `suggested*`; nothing here touches `location*`. That split
   * is the whole design: the published Privacy Policy says in three places that
   * the parent chooses the spot, so a tutor who could write it directly would
   * make the published text false and force a second re-consent days after the
   * 2026-09-10 one. It is also simply right — the family decides where a
   * stranger is sent, even when the stranger is better informed.
   *
   * Gated by `isDisclosed`, not merely `isLive`: a tutor who cannot see the
   * location must not be able to propose one either, which in particular means a
   * safeguarding-suspended tutor is silent here the moment they are frozen.
   */
  async suggestLocation(
    userId: string,
    contractId: string,
    dto: SuggestLessonLocationRequest,
  ): Promise<MeetingPointDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.teacherId !== userId) {
      // 404 for everyone else, including the parent: same reasoning as
      // setLocation's mirror image — a non-party must not learn this contract
      // exists, and a parent has their own route (setLocation) anyway.
      throw new NotFoundException('Contract not found');
    }
    if (!this.isDisclosed(contract)) {
      throw new BadRequestException(
        'You can only suggest a correction while this arrangement is live.',
      );
    }
    if (!isPlausibleCoordinate(dto.latitude, dto.longitude)) {
      throw new BadRequestException('That location does not look right. Please pick the spot again.');
    }

    const label = dto.label?.trim() || null;
    contract.suggestedLocationLat = dto.latitude;
    contract.suggestedLocationLng = dto.longitude;
    contract.suggestedLocationLabel = label;
    contract.suggestedLocationBy = userId;
    contract.suggestedLocationAt = new Date();
    await this.contracts.save(contract);

    await this.audit.record({
      actorId: userId,
      action: 'contract.location_suggested',
      entityType: 'contract',
      entityId: contract.id,
      // Never the coordinates: the same rule the read audit follows.
      changes: { hasLabel: label !== null, hadLocation: contract.locationLat !== null },
    });

    // Critical: an unfindable house is what becomes `no_access`, which pays the
    // tutor a share of a lesson nobody taught out of this family's escrow. A
    // parent who never sees this keeps paying for that.
    await this.notifications.record({
      userId: contract.parentId,
      template: 'lesson_location_suggested',
      payload: { contractId: contract.id },
    });

    return this.toDto(contract, userId);
  }

  /**
   * The parent accepts the tutor's correction. THIS is the only path by which a
   * tutor-authored coordinate ever becomes the real location, and it is an act
   * of the parent's — which is what keeps "you choose the spot" true.
   */
  async approveSuggestion(userId: string, contractId: string): Promise<MeetingPointDto> {
    const contract = await this.loadForSuggestionResponse(userId, contractId);

    const lat = contract.suggestedLocationLat;
    const lng = contract.suggestedLocationLng;
    /* istanbul ignore next -- loadForSuggestionResponse guarantees both */
    if (lat === null || lng === null) throw new BadRequestException('There is no correction to approve.');

    contract.locationLat = lat;
    contract.locationLng = lng;
    // The tutor's note replaces the parent's only when they actually wrote one:
    // it is the directions that were WRONG, so an empty suggestion note must not
    // silently wipe the parent's own "blue gate opposite the Shell station".
    if (contract.suggestedLocationLabel !== null) {
      contract.locationLabel = contract.suggestedLocationLabel;
    }
    contract.locationSetAt = new Date();
    // The PARENT is recorded as having set it, because they did — they approved
    // it. `suggested_location_by` is not carried across; the audit row below is
    // where the tutor's authorship lives.
    contract.locationSetBy = userId;
    this.clearSuggestion(contract);
    await this.contracts.save(contract);

    await this.audit.record({
      actorId: userId,
      action: 'contract.location_suggestion_approved',
      entityType: 'contract',
      entityId: contract.id,
      changes: { suggestedBy: contract.teacherId },
    });

    await this.notifications.record({
      userId: contract.teacherId,
      template: 'lesson_location_suggestion_approved',
      payload: { contractId: contract.id },
    });

    return this.toDto(contract, userId);
  }

  /**
   * The parent declines it. Nothing moves; the suggestion is cleared.
   *
   * The tutor IS told. A correction that silently vanishes leaves them unable to
   * tell "pending" from "refused", and they are the one who has to find the door
   * again next week — the same close-the-loop rule the welfare-report flow
   * follows.
   */
  async rejectSuggestion(userId: string, contractId: string): Promise<MeetingPointDto> {
    const contract = await this.loadForSuggestionResponse(userId, contractId);
    this.clearSuggestion(contract);
    await this.contracts.save(contract);

    await this.audit.record({
      actorId: userId,
      action: 'contract.location_suggestion_rejected',
      entityType: 'contract',
      entityId: contract.id,
      changes: { suggestedBy: contract.teacherId },
    });

    await this.notifications.record({
      userId: contract.teacherId,
      template: 'lesson_location_suggestion_rejected',
      payload: { contractId: contract.id },
    });

    return this.toDto(contract, userId);
  }

  /** Shared guard for approve/reject: the parent, a live contract, a real suggestion. */
  private async loadForSuggestionResponse(userId: string, contractId: string): Promise<Contract> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId !== userId) throw new NotFoundException('Contract not found');
    if (!this.isLive(contract)) {
      throw new BadRequestException('This arrangement has ended.');
    }
    if (contract.suggestedLocationLat === null || contract.suggestedLocationLng === null) {
      throw new BadRequestException('There is no correction to respond to.');
    }
    return contract;
  }

  private clearSuggestion(contract: Contract): void {
    contract.suggestedLocationLat = null;
    contract.suggestedLocationLng = null;
    contract.suggestedLocationLabel = null;
    contract.suggestedLocationBy = null;
    contract.suggestedLocationAt = null;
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
      return {
        contractId: contract.id,
        needsLocation,
        location: null,
        suggestion: null,
        contact: null,
        disclosed: false,
      };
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
      suggestion: this.suggestionDto(contract, viewerIsParent ? counterpart?.fullName ?? null : null),
      contact,
      disclosed: true,
    };
  }

  /**
   * The outstanding correction, shaped for whoever is looking.
   *
   * `counterpartName` is passed in rather than looked up: for a PARENT viewer
   * the suggester is the counterpart `toDto` has already fetched, so resolving
   * it again would be a second query for a name we are holding. A tutor viewing
   * their own suggestion gets null and the client renders "your correction" —
   * telling someone their own name would be noise.
   */
  private suggestionDto(contract: Contract, byName: string | null): LessonLocationSuggestionDto | null {
    const lat = contract.suggestedLocationLat;
    const lng = contract.suggestedLocationLng;
    if (lat === null || lng === null || contract.suggestedLocationAt === null) return null;

    // How far the correction moves the pin. This is what the parent actually
    // decides on: a 15m nudge round the back of the house is obviously right,
    // a 4km jump means the tutor went somewhere else entirely and the family
    // should look properly before accepting it.
    const metresFromCurrent =
      contract.locationLat !== null && contract.locationLng !== null
        ? Math.round(
            haversineKm(
              { lat: contract.locationLat, lng: contract.locationLng },
              { lat, lng },
            ) * 1000,
          )
        : null;

    return {
      latitude: lat,
      longitude: lng,
      label: contract.suggestedLocationLabel,
      byName,
      at: contract.suggestedLocationAt.toISOString(),
      metresFromCurrent,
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
