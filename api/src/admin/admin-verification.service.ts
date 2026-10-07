import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
  REQUIRED_TEACHER_DOCUMENTS,
  type ApprovalTimeKpiDto,
  type BadgeType,
  type TeacherBadgeDto,
  type TeacherDocumentDto,
  type TeacherReferenceDto,
  type TeacherVerifStatus,
  type VerificationDetailDto,
  type VerificationQueueItemDto,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import {
  LedgerAccount,
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import {
  toTeacherBadgeDto,
  toTeacherDocumentDto,
  toTeacherReferenceDto,
} from '../teachers/teacher-view';
import { TeachersService } from '../teachers/teachers.service';
import { GrantBadgeDto } from './dto/grant-badge.dto';
import { LogReferenceContactDto } from './dto/log-reference-contact.dto';
import { ReviewDocumentDto } from './dto/review-document.dto';
import { VerificationDecisionDto } from './dto/verification-decision.dto';
import { NotificationsService } from '../comms/notifications.service';

const DEFAULT_CURRENCY = 'GHS';
const ACTIVE_QUEUE_STATUSES: TeacherVerifStatus[] = [
  'documents_submitted',
  'under_review',
  'more_info_required',
];

@Injectable()
export class AdminVerificationService {
  private readonly logger = new Logger('VerificationKpi');

  constructor(
    @InjectRepository(TeacherProfile) private readonly profiles: Repository<TeacherProfile>,
    @InjectRepository(TeacherDocument) private readonly documents: Repository<TeacherDocument>,
    @InjectRepository(TeacherReference) private readonly references: Repository<TeacherReference>,
    @InjectRepository(TeacherSubject) private readonly subjects: Repository<TeacherSubject>,
    @InjectRepository(TeacherBadge) private readonly badges: Repository<TeacherBadge>,
    @InjectRepository(VerificationReview)
    private readonly reviews: Repository<VerificationReview>,
    @InjectRepository(LedgerAccount) private readonly ledgerAccounts: Repository<LedgerAccount>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly teachers: TeachersService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // --- queue + detail -------------------------------------------------------

  async listQueue(status?: TeacherVerifStatus): Promise<VerificationQueueItemDto[]> {
    const statuses = status ? [status] : ACTIVE_QUEUE_STATUSES;
    const profiles = await this.profiles.find({
      where: { verificationStatus: In(statuses) },
      order: { updatedAt: 'ASC' },
    });
    if (profiles.length === 0) {
      return [];
    }
    const ids = profiles.map((p) => p.userId);
    const [users, subjects, documents, references, submittedReviews] = await Promise.all([
      this.users.find({ where: { id: In(ids) } }),
      this.subjects.find({ where: { teacherId: In(ids) } }),
      this.documents.find({ where: { teacherId: In(ids) } }),
      this.references.find({ where: { teacherId: In(ids) } }),
      this.reviews.find({
        where: { teacherId: In(ids), toStatus: 'documents_submitted' },
        order: { createdAt: 'ASC' },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const subjectCount = countBy(subjects, (s) => s.teacherId);
    const docCount = countBy(documents, (d) => d.teacherId);
    const refCount = countBy(references, (r) => r.teacherId);
    const submittedAt = new Map<string, string>();
    for (const r of submittedReviews) {
      submittedAt.set(r.teacherId, r.createdAt.toISOString()); // ascending → latest wins
    }

    return profiles.map((p) => {
      const user = userMap.get(p.userId);
      return {
        teacherId: p.userId,
        fullName: user?.fullName ?? null,
        phoneE164: user?.phoneE164 ?? null,
        verificationStatus: p.verificationStatus,
        subjectCount: subjectCount.get(p.userId) ?? 0,
        documentCount: docCount.get(p.userId) ?? 0,
        referenceCount: refCount.get(p.userId) ?? 0,
        submittedAt: submittedAt.get(p.userId) ?? null,
        createdAt: p.createdAt.toISOString(),
      };
    });
  }

  getDetail(teacherId: string, origin?: string): Promise<VerificationDetailDto> {
    return this.teachers.getVerificationDetail(teacherId, origin);
  }

  // --- transitions ----------------------------------------------------------

  async claim(adminId: string, teacherId: string): Promise<VerificationDetailDto> {
    const profile = await this.mustGet(teacherId);
    if (profile.verificationStatus !== 'documents_submitted') {
      throw new BadRequestException('Only submitted applications can be claimed for review');
    }
    await this.recordTransition(profile, 'under_review', adminId, null);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.teacher_review_claimed',
      entityType: 'teacher_profiles',
      entityId: teacherId,
    });
    return this.getDetail(teacherId);
  }

  async reviewDocument(
    adminId: string,
    teacherId: string,
    documentId: string,
    dto: ReviewDocumentDto,
  ): Promise<TeacherDocumentDto> {
    const profile = await this.mustGet(teacherId);
    if (!['documents_submitted', 'under_review'].includes(profile.verificationStatus)) {
      throw new BadRequestException('Documents can only be reviewed while an application is in review');
    }
    const doc = await this.documents.findOne({ where: { id: documentId, teacherId } });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    doc.status = dto.status;
    doc.reviewedBy = adminId;
    doc.reviewNote = dto.note ?? null;
    doc.reviewedAt = new Date();
    await this.documents.save(doc);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.document_reviewed',
      entityType: 'teacher_documents',
      entityId: doc.id,
      changes: { status: dto.status },
    });
    return toTeacherDocumentDto(doc);
  }

  async logReferenceContact(
    adminId: string,
    teacherId: string,
    referenceId: string,
    dto: LogReferenceContactDto,
  ): Promise<TeacherReferenceDto> {
    const ref = await this.references.findOne({ where: { id: referenceId, teacherId } });
    if (!ref) {
      throw new NotFoundException('Reference not found');
    }
    ref.contactedAt = new Date();
    ref.outcome = dto.outcome;
    await this.references.save(ref);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.reference_contacted',
      entityType: 'teacher_references',
      entityId: ref.id,
    });
    return toTeacherReferenceDto(ref);
  }

  /**
   * Put a rejected application back under review.
   *
   * A rejection locks the tutor out of earning for TEACHER_REAPPLY_AFTER_DAYS
   * and there was no way back: `claim` requires `documents_submitted` and
   * `decide` requires `under_review`, so a `rejected` profile could reach
   * neither. A reviewer mistake — likeliest in the pilot, when reviewers are
   * least practised — could only be undone with raw SQL, and the tutor had no
   * appeal route at all.
   *
   * Deliberately scoped to `rejected`: `more_info_required` already lets the
   * tutor resubmit, so it is not a dead end. Requires a note, because an
   * un-explained reversal is as hard to audit as the mistake it corrects.
   */
  async reopen(adminId: string, teacherId: string, note: string): Promise<VerificationDetailDto> {
    const profile = await this.mustGet(teacherId);
    if (profile.verificationStatus !== 'rejected') {
      throw new BadRequestException('Only a rejected application can be reopened');
    }
    // Cleared so the tutor's screen stops showing a reason that no longer
    // stands; the rejection itself remains in verification_reviews.
    profile.rejectedReason = null;
    await this.recordTransition(profile, 'under_review', adminId, note);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.teacher_review_reopened',
      entityType: 'teacher_profiles',
      entityId: teacherId,
      changes: { note },
    });
    await this.notifications.record({
      userId: teacherId,
      template: 'verification_reopened',
      payload: { note },
    });
    return this.getDetail(teacherId);
  }

  async decide(
    adminId: string,
    teacherId: string,
    dto: VerificationDecisionDto,
  ): Promise<VerificationDetailDto> {
    const profile = await this.mustGet(teacherId);
    if (profile.verificationStatus !== 'under_review') {
      throw new BadRequestException('Claim the application for review before deciding');
    }
    if (dto.decision !== 'approved' && !dto.note) {
      throw new BadRequestException('A note explaining the decision is required');
    }

    if (dto.decision === 'approved') {
      return this.approve(adminId, profile, dto.note ?? null);
    }

    if (dto.decision === 'rejected') {
      profile.rejectedReason = dto.note ?? null;
    }
    await this.recordTransition(profile, dto.decision, adminId, dto.note ?? null);
    // A rejected or held application is the tutor's whole livelihood on the
    // platform; leaving them to guess is not acceptable.
    await this.notifications.record({
      userId: teacherId,
      template: dto.decision === 'rejected' ? 'verification_rejected' : 'verification_more_info',
      payload: { note: dto.note ?? null },
    });
    await this.audit.record({
      actorId: adminId,
      action: `admin.teacher_${dto.decision}`,
      entityType: 'teacher_profiles',
      entityId: teacherId,
    });
    return this.getDetail(teacherId);
  }

  private async approve(
    adminId: string,
    profile: TeacherProfile,
    note: string | null,
  ): Promise<VerificationDetailDto> {
    const teacherId = profile.userId;
    const docs = await this.documents.find({ where: { teacherId } });
    for (const docType of REQUIRED_TEACHER_DOCUMENTS) {
      const accepted = docs.some((d) => d.docType === docType && d.status === 'accepted');
      if (!accepted) {
        throw new BadRequestException(
          `All required documents must be accepted before approval (missing: ${docType})`,
        );
      }
    }

    profile.verificationStatus = 'approved';
    profile.approvedAt = new Date();
    profile.rejectedReason = null;
    await this.profiles.save(profile);
    await this.recordReview(teacherId, 'under_review', 'approved', adminId, note);
    await this.notifications.record({
      userId: teacherId,
      template: 'verification_approved',
      payload: {},
    });

    // Provision a zero-balance teacher wallet (no money moves until Phase 4).
    await this.provisionWallet(teacherId);

    // Trust badges: 'verified' always; 'ges_licensed' if a GES licence was accepted.
    await this.grantBadgeInternal(teacherId, 'verified', null, adminId);
    if (docs.some((d) => d.docType === 'ges_licence' && d.status === 'accepted')) {
      await this.grantBadgeInternal(teacherId, 'ges_licensed', null, adminId);
    }

    await this.emitApprovalKpi(teacherId);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.teacher_approved',
      entityType: 'teacher_profiles',
      entityId: teacherId,
    });
    return this.getDetail(teacherId);
  }

  // --- badges ---------------------------------------------------------------

  async grantBadge(
    adminId: string,
    teacherId: string,
    dto: GrantBadgeDto,
  ): Promise<TeacherBadgeDto[]> {
    await this.mustGet(teacherId);
    await this.grantBadgeInternal(teacherId, dto.badge, dto.detail ?? null, adminId);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.badge_granted',
      entityType: 'teacher_badges',
      entityId: teacherId,
      changes: { badge: dto.badge },
    });
    const badges = await this.badges.find({ where: { teacherId, revokedAt: IsNull() } });
    return badges.map(toTeacherBadgeDto);
  }

  /**
   * Withdraw a badge.
   *
   * `teacher_badges.revoked_at` has been in the schema since `0001` and **every
   * reader already honours it** — public discovery, the tutor's own profile and
   * the admin detail all filter `revokedAt IS NULL` — but nothing could ever
   * set it. A badge is the trust signal a parent picks a tutor on, so one
   * granted in error, or on a school's word that the school later retracts, was
   * permanent. Removing an unearned claim is the safe direction.
   *
   * Idempotent: revoking an already-revoked badge is a no-op, so a double-click
   * cannot fail. Re-granting un-revokes (see `grantBadgeInternal`), which is why
   * the row is kept rather than deleted — the history of who granted what stays.
   */
  async revokeBadge(
    adminId: string,
    teacherId: string,
    badge: BadgeType,
    reason: string,
  ): Promise<TeacherBadgeDto[]> {
    await this.mustGet(teacherId);
    const row = await this.badges.findOne({ where: { teacherId, badge } });
    if (!row) {
      throw new NotFoundException(`This tutor does not hold the '${badge}' badge`);
    }
    if (!row.revokedAt) {
      row.revokedAt = new Date();
      await this.badges.save(row);
    }
    await this.audit.record({
      actorId: adminId,
      action: 'admin.badge_revoked',
      entityType: 'teacher_badges',
      entityId: teacherId,
      changes: { badge, reason },
    });
    const badges = await this.badges.find({ where: { teacherId, revokedAt: IsNull() } });
    return badges.map(toTeacherBadgeDto);
  }

  // --- KPI ------------------------------------------------------------------

  /** Average admin turnaround from submission to approval (architecture §9). */
  async getApprovalTimeKpi(): Promise<ApprovalTimeKpiDto> {
    const [approved, submitted] = await Promise.all([
      this.reviews.find({ where: { toStatus: 'approved' }, order: { createdAt: 'ASC' } }),
      this.reviews.find({ where: { toStatus: 'documents_submitted' }, order: { createdAt: 'ASC' } }),
    ]);

    const approvedByTeacher = new Map<string, Date>();
    for (const r of approved) {
      approvedByTeacher.set(r.teacherId, r.createdAt); // ascending → latest approval wins
    }
    const submittedByTeacher = new Map<string, Date[]>();
    for (const r of submitted) {
      const list = submittedByTeacher.get(r.teacherId) ?? [];
      list.push(r.createdAt);
      submittedByTeacher.set(r.teacherId, list);
    }

    const samples: number[] = [];
    for (const [teacherId, approvedAt] of approvedByTeacher) {
      const subs = (submittedByTeacher.get(teacherId) ?? []).filter(
        (d) => d.getTime() <= approvedAt.getTime(),
      );
      const last = subs[subs.length - 1];
      if (last) {
        samples.push((approvedAt.getTime() - last.getTime()) / 1000);
      }
    }

    const sampleSize = samples.length;
    const averageSeconds = sampleSize
      ? samples.reduce((a, b) => a + b, 0) / sampleSize
      : 0;
    const maxSeconds = sampleSize ? Math.max(...samples) : 0;
    return { sampleSize, averageSeconds, maxSeconds };
  }

  private async emitApprovalKpi(teacherId: string): Promise<void> {
    const submitted = await this.reviews.findOne({
      where: { teacherId, toStatus: 'documents_submitted' },
      order: { createdAt: 'DESC' },
    });
    if (submitted) {
      const seconds = Math.max(0, (Date.now() - submitted.createdAt.getTime()) / 1000);
      // Structured KPI event so analytics never has to scrape transactional tables.
      this.logger.log(`kpi.teacher_approval_time teacher=${teacherId} seconds=${seconds.toFixed(1)}`);
    }
  }

  // --- internals ------------------------------------------------------------

  private async mustGet(teacherId: string): Promise<TeacherProfile> {
    const profile = await this.profiles.findOne({ where: { userId: teacherId } });
    if (!profile) {
      throw new NotFoundException('Teacher profile not found');
    }
    return profile;
  }

  private async recordTransition(
    profile: TeacherProfile,
    to: TeacherVerifStatus,
    reviewerId: string,
    note: string | null,
  ): Promise<void> {
    const from = profile.verificationStatus;
    profile.verificationStatus = to;
    await this.profiles.save(profile);
    await this.recordReview(profile.userId, from, to, reviewerId, note);
  }

  private async recordReview(
    teacherId: string,
    from: TeacherVerifStatus,
    to: TeacherVerifStatus,
    reviewerId: string,
    note: string | null,
  ): Promise<void> {
    await this.reviews.save(
      this.reviews.create({ teacherId, reviewerId, fromStatus: from, toStatus: to, note }),
    );
  }

  private async provisionWallet(teacherId: string): Promise<void> {
    const existing = await this.ledgerAccounts.findOne({
      where: { accountType: 'teacher_wallet', ownerId: teacherId, currency: DEFAULT_CURRENCY },
    });
    if (!existing) {
      await this.ledgerAccounts.save(
        this.ledgerAccounts.create({
          accountType: 'teacher_wallet',
          ownerId: teacherId,
          currency: DEFAULT_CURRENCY,
          balanceMinor: 0,
        }),
      );
    }
  }

  private async grantBadgeInternal(
    teacherId: string,
    badge: TeacherBadgeDto['badge'],
    detail: string | null,
    adminId: string,
  ): Promise<void> {
    const existing = await this.badges.findOne({ where: { teacherId, badge } });
    if (existing) {
      existing.revokedAt = null;
      existing.grantedBy = adminId;
      if (detail !== null) {
        existing.detail = detail;
      }
      await this.badges.save(existing);
    } else {
      await this.badges.save(
        this.badges.create({ teacherId, badge, detail, grantedBy: adminId }),
      );
    }
  }
}

function countBy<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}
