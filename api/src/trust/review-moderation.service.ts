import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  REVIEW_REPORT_REASONS,
  type AdminReviewDecisionDto,
  type AdminReviewDto,
  type AdminReviewFilter,
  type AdminReviewReportDto,
  type ReportReviewResponse,
  type ReviewModerationAction,
  type ReviewReportReason,
} from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import { AuditLog, Review, User } from '../database/entities';
import { ReviewsService } from './reviews.service';

/** `audit_log.entity_type` for a review — the table name, as `review.submitted` already uses. */
export const REVIEW_ENTITY = 'reviews';
export const REVIEW_REPORTED = 'review.reported';
export const REVIEW_DECISION_ACTIONS: Record<ReviewModerationAction, string> = {
  keep: 'review.reports_dismissed',
  hide: 'review.hidden',
  unhide: 'review.unhidden',
};
const ACTION_OF_DECISION = new Map<string, ReviewModerationAction>(
  Object.entries(REVIEW_DECISION_ACTIONS).map(([k, v]) => [v, k as ReviewModerationAction]),
);

/** How many reviews one console list returns. */
const LIST_LIMIT = 200;

interface OpenReport {
  reporterId: string;
  reason: ReviewReportReason;
  at: Date;
}

interface ReviewHistory {
  open: OpenReport[];
  last: { action: ReviewModerationAction; reason: string | null; by: string | null; at: Date } | null;
}

/**
 * Reporting and hiding reviews (Apple guideline 1.2).
 *
 * NO SCHEMA CHANGE: a report and a decision are rows in `audit_log`, which every
 * one of them has to be anyway, so the queue and its history can never disagree.
 * `reviews.is_published` (in the schema since 0001, and already honoured by every
 * reader) is the only state that changes. A report made after the latest
 * decision on a review is "open"; a decision closes every report before it.
 *
 * Reports never hide anything on their own. The tutor is the subject of every
 * review, so letting a report take one down would let a tutor remove every
 * critical review of themselves. A person decides.
 */
@Injectable()
export class ReviewModerationService {
  private readonly logger = new Logger('Reviews');

  constructor(
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(AuditLog) private readonly auditLog: Repository<AuditLog>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly reviewsService: ReviewsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Report a review that is showing on a tutor's profile.
   *
   * A tutor may report reviews about themselves (the only ones their app shows);
   * a parent may report any review they can see, but not their own.
   */
  async report(user: AuthUser, reviewId: string, reason: ReviewReportReason): Promise<ReportReviewResponse> {
    const review = await this.reviews.findOne({ where: { id: reviewId } });
    // A hidden review is not shown anywhere, so there is nothing to report.
    if (!review || !review.isPublished) {
      throw new NotFoundException('Review not found');
    }
    if (user.role === 'teacher' && review.teacherId !== user.userId) {
      throw new ForbiddenException('You can report reviews about you');
    }
    if (review.parentId === user.userId) {
      throw new BadRequestException('This is your own review');
    }

    const history = (await this.histories([reviewId])).get(reviewId) ?? { open: [], last: null };
    // Reporting the same review twice before Sua decides adds nothing: the
    // first report is still waiting.
    if (history.open.some((r) => r.reporterId === user.userId)) {
      return { reported: false };
    }

    await this.audit.record({
      actorId: user.userId,
      action: REVIEW_REPORTED,
      entityType: REVIEW_ENTITY,
      entityId: reviewId,
      changes: { reason },
    });

    // One alert per review until it is decided, however many people report it.
    if (history.open.length === 0) {
      const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
      await this.notifications.recordMany(
        admins.map((a) => ({ userId: a.id, template: 'ops_review_reported' as const, payload: { reviewId } })),
      );
      this.logger.warn(`alert.review_reported review=${reviewId} reason=${reason}`);
    }
    return { reported: true };
  }

  /**
   * Keep a review up and close the reports against it, take it down, or put a
   * taken-down review back. The review row is locked so two admins cannot decide
   * the same review at once, and the rating is recomputed in the same
   * transaction so it can never disagree with what is showing.
   */
  async moderate(
    adminId: string,
    reviewId: string,
    action: ReviewModerationAction,
    reason: string,
  ): Promise<AdminReviewDto> {
    const outcome = await this.dataSource.transaction(async (manager) => {
      const review = await manager
        .getRepository(Review)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.id = :id', { id: reviewId })
        .getOne();
      if (!review) {
        throw new NotFoundException('Review not found');
      }
      const history = (await this.histories([reviewId], manager.getRepository(AuditLog))).get(reviewId) ?? {
        open: [],
        last: null,
      };

      if (action === 'hide' && !review.isPublished) {
        throw new BadRequestException('This review is already taken down');
      }
      if (action === 'unhide' && review.isPublished) {
        throw new BadRequestException('This review is showing already');
      }
      if (action === 'keep') {
        if (!review.isPublished) {
          throw new BadRequestException('This review is taken down. Put it back up instead.');
        }
        if (history.open.length === 0) {
          throw new BadRequestException('Nobody has reported this review since it was last looked at');
        }
      }

      if (action !== 'keep') {
        await manager.getRepository(Review).update({ id: reviewId }, { isPublished: action === 'unhide' });
        await this.reviewsService.recomputeRating(review.teacherId, manager);
      }
      await this.audit.record(
        {
          actorId: adminId,
          action: REVIEW_DECISION_ACTIONS[action],
          entityType: REVIEW_ENTITY,
          entityId: reviewId,
          changes: { reason, openReports: history.open.length },
        },
        manager,
      );
      return { review, reporters: [...new Set(history.open.map((r) => r.reporterId))] };
    });

    // Told after the decision is committed, so a notification can never roll it back.
    const { review, reporters } = outcome;
    if (action === 'hide') {
      await this.notifications.record({
        userId: review.parentId,
        template: 'review_removed',
        payload: { reviewId, teacherId: review.teacherId },
      });
    }
    if (action === 'unhide') {
      await this.notifications.record({
        userId: review.parentId,
        template: 'review_restored',
        payload: { reviewId, teacherId: review.teacherId },
      });
    }
    if (action !== 'unhide' && reporters.length > 0) {
      await this.notifications.recordMany(
        reporters.map((userId) => ({
          userId,
          template: 'review_report_decided' as const,
          payload: { reviewId, teacherId: review.teacherId, outcome: action === 'hide' ? 'removed' : 'kept' },
        })),
      );
    }

    const [dto] = await this.toAdminDtos([await this.reviews.findOneOrFail({ where: { id: reviewId } })]);
    return dto;
  }

  /**
   * The console's list. `reported` = reviews with a report still waiting on a
   * decision, oldest report first; `hidden` = taken-down reviews; `all` = the
   * newest reviews.
   */
  async list(filter: AdminReviewFilter = 'reported'): Promise<AdminReviewDto[]> {
    if (filter === 'reported') {
      const ids = await this.auditLog
        .createQueryBuilder('a')
        .select('DISTINCT a.entity_id', 'id')
        .where('a.entity_type = :t AND a.action = :a', { t: REVIEW_ENTITY, a: REVIEW_REPORTED })
        .getRawMany<{ id: string }>();
      if (ids.length === 0) return [];
      const histories = await this.histories(ids.map((r) => r.id));
      const waiting = [...histories.entries()]
        .filter(([, h]) => h.open.length > 0)
        .sort(([, a], [, b]) => a.open[0].at.getTime() - b.open[0].at.getTime())
        .slice(0, LIST_LIMIT)
        .map(([id]) => id);
      if (waiting.length === 0) return [];
      const rows = await this.reviews.find({ where: { id: In(waiting) } });
      const order = new Map(waiting.map((id, i) => [id, i]));
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return this.toAdminDtos(rows, histories);
    }
    const rows = await this.reviews.find({
      where: filter === 'hidden' ? { isPublished: false } : {},
      order: { createdAt: 'DESC' },
      take: LIST_LIMIT,
    });
    return this.toAdminDtos(rows);
  }

  /** Reports and decisions per review, read in order, in one query. */
  private async histories(
    reviewIds: string[],
    repo: Repository<AuditLog> = this.auditLog,
  ): Promise<Map<string, ReviewHistory>> {
    const out = new Map<string, ReviewHistory>(reviewIds.map((id) => [id, { open: [], last: null }]));
    if (reviewIds.length === 0) return out;
    const rows = await repo.find({
      where: {
        entityType: REVIEW_ENTITY,
        entityId: In(reviewIds),
        action: In([REVIEW_REPORTED, ...Object.values(REVIEW_DECISION_ACTIONS)]),
      },
      order: { createdAt: 'ASC' },
    });
    for (const row of rows) {
      const h = out.get(row.entityId as string);
      if (!h) continue;
      const decision = ACTION_OF_DECISION.get(row.action);
      if (decision) {
        h.open = [];
        h.last = {
          action: decision,
          reason: typeof row.changes?.reason === 'string' ? row.changes.reason : null,
          by: row.actorId,
          at: row.createdAt,
        };
        continue;
      }
      const reason = row.changes?.reason;
      if (!row.actorId || !REVIEW_REPORT_REASONS.includes(reason as ReviewReportReason)) continue;
      h.open.push({ reporterId: row.actorId, reason: reason as ReviewReportReason, at: row.createdAt });
    }
    return out;
  }

  private async toAdminDtos(rows: Review[], known?: Map<string, ReviewHistory>): Promise<AdminReviewDto[]> {
    if (rows.length === 0) return [];
    const histories = known ?? (await this.histories(rows.map((r) => r.id)));
    const userIds = new Set<string>();
    for (const r of rows) {
      userIds.add(r.teacherId);
      userIds.add(r.parentId);
      const h = histories.get(r.id);
      h?.open.forEach((o) => userIds.add(o.reporterId));
      if (h?.last?.by) userIds.add(h.last.by);
    }
    const people = await this.users.find({ where: { id: In([...userIds]) }, select: ['id', 'fullName', 'role'] });
    const byId = new Map(people.map((u) => [u.id, u]));
    const nameOf = (id: string | null) => (id ? byId.get(id)?.fullName ?? null : null);

    return rows.map((r) => {
      const h = histories.get(r.id) ?? { open: [], last: null };
      const openReports: AdminReviewReportDto[] = h.open.map((o) => {
        const role = byId.get(o.reporterId)?.role;
        return {
          reporterId: o.reporterId,
          reporterName: nameOf(o.reporterId),
          reporterRole: role === 'parent' || role === 'teacher' ? role : null,
          reason: o.reason,
          reportedAt: o.at.toISOString(),
        };
      });
      const lastDecision: AdminReviewDecisionDto | null = h.last
        ? { action: h.last.action, reason: h.last.reason, byName: nameOf(h.last.by), at: h.last.at.toISOString() }
        : null;
      return {
        id: r.id,
        contractId: r.contractId,
        rating: r.rating,
        // The text as stored: an operator deciding on it needs to see what was written.
        comment: r.comment,
        isPublished: r.isPublished,
        createdAt: r.createdAt.toISOString(),
        teacherId: r.teacherId,
        teacherName: nameOf(r.teacherId),
        parentId: r.parentId,
        parentName: nameOf(r.parentId),
        openReports,
        lastDecision,
      };
    });
  }
}
