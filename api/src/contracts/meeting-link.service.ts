import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { MeetingLinkDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { Contract } from '../database/entities';

/**
 * The standing video room for a contract's virtual lessons (migration 0015).
 *
 * Sua provisions no rooms — the tutor supplies a URL. Before this it could only
 * be attached to a session at the moment of joining, so there was no way to set
 * one in advance and a tutor who joined alone lost it when the join window
 * expired. This is the durable place.
 */
@Injectable()
export class MeetingLinkService {
  /**
   * A tutor can set the room from the moment the match is confirmed until the
   * arrangement ends. `suspended` is excluded for the same reason the meeting
   * point excludes it: a tutor under safeguarding review should not be steering
   * a family anywhere.
   */
  private static readonly SETTABLE = ['pending', 'trial', 'active'] as const;

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    private readonly audit: AuditService,
  ) {}

  /**
   * Set (or clear, with null) the contract's standing room.
   *
   * Tutor-only. The room is the tutor's to provide: they are the one who holds
   * the Zoom/Meet account, and a family being able to redirect a lesson to a
   * room they control is not a capability this product should hand out.
   */
  async set(teacherId: string, contractId: string, link: string | null): Promise<MeetingLinkDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    // A tutor who is not on this contract must not learn it exists, hence 404
    // rather than 403 — the same rule `MeetingPointService.setLocation` follows.
    if (!contract || contract.teacherId !== teacherId) {
      throw new NotFoundException('Contract not found');
    }
    if (!contract.confirmedBy) {
      throw new BadRequestException('This booking has not been matched yet.');
    }
    if (!(MeetingLinkService.SETTABLE as readonly string[]).includes(contract.status)) {
      throw new ForbiddenException('This arrangement is not active.');
    }

    const previous = contract.meetingLink;
    contract.meetingLink = link;
    contract.meetingLinkSetAt = link ? new Date() : null;
    await this.contracts.save(contract);

    await this.audit.record({
      actorId: teacherId,
      action: 'contract.meeting_link_set',
      entityType: 'contracts',
      entityId: contractId,
      // The link itself is not a secret from either party, but an audit row is
      // not the place to keep a second copy of it — `changed` is what an
      // operator answering "who moved our room?" actually needs.
      changes: { changed: previous !== link, cleared: link === null },
    });

    return this.toDto(contract);
  }

  private toDto(contract: Contract): MeetingLinkDto {
    return {
      contractId: contract.id,
      meetingLink: contract.meetingLink,
      setAt: contract.meetingLinkSetAt ? contract.meetingLinkSetAt.toISOString() : null,
    };
  }
}
