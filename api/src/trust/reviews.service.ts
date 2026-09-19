import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, IsNull, Repository } from 'typeorm';
import type { ContractReviewResponse, ReviewDto, TeacherReviewsResponse } from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AuditService } from '../common/audit.service';
import { Contract, Review, Session, TeacherProfile } from '../database/entities';
import { SubmitReviewDto } from './dto/submit-review.dto';
import { toReviewDto } from './trust-view';

/**
 * Verified reviews (Phase 5). A parent may review a contract once it has at
 * least one verified session; one review per contract. Published reviews drive
 * the teacher's denormalised `rating_avg` used by discovery.
 */
@Injectable()
export class ReviewsService {
  constructor(
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(TeacherProfile) private readonly teacherProfiles: Repository<TeacherProfile>,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async submit(userId: string, contractId: string, dto: SubmitReviewDto): Promise<ReviewDto> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) {
      throw new NotFoundException('Contract not found');
    }
    if (contract.parentId !== userId) {
      throw new ForbiddenException('Only the contract parent can leave a review');
    }
    // Eligibility: at least one session on this contract has been verified
    // (verifiedAt is set only on genuine verification, never on no_access).
    const delivered = await this.sessions.count({
      where: { contractId, verifiedAt: Not(IsNull()) },
    });
    if (delivered === 0) {
      throw new BadRequestException(
        'You can review once at least one session on this contract has been verified',
      );
    }
    const existing = await this.reviews.findOne({ where: { contractId, parentId: userId } });
    if (existing) {
      throw new BadRequestException('You have already reviewed this contract');
    }
    const review = await this.reviews.save(
      this.reviews.create({
        contractId,
        parentId: userId,
        teacherId: contract.teacherId,
        rating: dto.rating,
        comment: dto.comment ?? null,
        isPublished: true,
      }),
    );
    await this.recomputeRating(contract.teacherId);
    await this.notifications.record({
      userId: contract.teacherId,
      template: 'review_received',
      payload: { contractId, rating: dto.rating },
    });
    await this.audit.record({
      actorId: userId,
      action: 'review.submitted',
      entityType: 'reviews',
      entityId: review.id,
      changes: { rating: dto.rating },
    });
    return toReviewDto(review);
  }

  /**
   * Wrapped, not a bare `ReviewDto | null` — returning `null` from a Nest
   * handler sends a 200 with an EMPTY body, which both Sua clients throw on
   * (`res.json()` runs for any non-204). See `ContractReviewResponse`.
   */
  async getForContract(userId: string, contractId: string): Promise<ContractReviewResponse> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) {
      throw new NotFoundException('Contract not found');
    }
    if (contract.parentId !== userId) {
      throw new ForbiddenException('Not your contract');
    }
    const review = await this.reviews.findOne({ where: { contractId, parentId: userId } });
    return { review: review ? toReviewDto(review) : null };
  }

  async listPublicForTeacher(teacherId: string): Promise<TeacherReviewsResponse> {
    const rows = await this.reviews.find({
      where: { teacherId, isPublished: true },
      order: { createdAt: 'DESC' },
    });
    const profile = await this.teacherProfiles.findOne({ where: { userId: teacherId } });
    return {
      teacherId,
      ratingAvg: profile?.ratingAvg ?? null,
      count: rows.length,
      reviews: rows.map(toReviewDto),
    };
  }

  /** Recompute the denormalised rating from published reviews (2 dp). */
  private async recomputeRating(teacherId: string): Promise<void> {
    const rows = await this.reviews.find({ where: { teacherId, isPublished: true } });
    const avg = rows.length
      ? Math.round((rows.reduce((sum, r) => sum + r.rating, 0) / rows.length) * 100) / 100
      : 0;
    await this.teacherProfiles.update({ userId: teacherId }, { ratingAvg: avg });
  }
}
