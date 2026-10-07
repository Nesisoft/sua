import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, IsNull, Repository } from 'typeorm';
import {
  isProfilePhotoContentType,
  PROFILE_PHOTO_CONTENT_TYPES,
  type TeacherPhotoQueueItemDto,
  type TeacherPhotoReviewDto,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import { TeacherProfile } from '../database/entities/teacher.entities';
import { User } from '../database/entities/identity.entities';
import { StorageService } from '../storage/storage.service';
import { SetTeacherPhotoDto } from './dto/set-teacher-photo.dto';

/** What a resolved photo points at: the key plus the type we validated on the way in. */
export interface PhotoObject {
  key: string;
  contentType: string;
}

/**
 * A tutor's profile photo: capture, review, and the only path by which one is
 * ever served.
 *
 * Two rules shape everything here.
 *
 * ONE — a photo is reviewed before any family sees it (user decision,
 * 2026-10). This is imagery shown to parents on a child-safety product, so an
 * unreviewed image is not something to put in front of them.
 *
 * TWO — and the one that drove the column layout: the already-approved photo
 * STAYS LIVE while a replacement waits. A tutor changing their photo is never
 * punished with a blank card, and a rejected change leaves them exactly as they
 * were. `photoKey` is approved and public; `pendingPhotoKey` is neither.
 */
@Injectable()
export class TeacherPhotoService {
  private readonly logger = new Logger(TeacherPhotoService.name);

  constructor(
    @InjectRepository(TeacherProfile) private readonly profiles: Repository<TeacherProfile>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Does this key belong to this user?
   *
   * `POST /storage/uploads` namespaces every key as `uploads/<userId>/<uuid>`,
   * so the prefix is the whole check — without it a tutor could submit another
   * user's key and publish, say, a stranger's Ghana Card photo to every
   * searching parent. The traversal guard is belt-and-braces: object storage
   * has no path semantics, but this string is also the thing we sign.
   */
  static ownsKey(userId: string, key: string): boolean {
    if (!key || key.includes('..') || key.includes('\\')) return false;
    return key.startsWith(`uploads/${userId}/`) && key.length > `uploads/${userId}/`.length;
  }

  /** Submit a photo for review. The live photo, if any, is untouched. */
  async submit(userId: string, dto: SetTeacherPhotoDto): Promise<TeacherPhotoReviewDto> {
    const key = dto.key.trim();
    if (!TeacherPhotoService.ownsKey(userId, key)) {
      throw new BadRequestException('That upload does not belong to you. Upload the photo again.');
    }
    const contentType = dto.contentType.trim().toLowerCase();
    if (!isProfilePhotoContentType(contentType)) {
      throw new BadRequestException(
        `A profile photo must be one of: ${PROFILE_PHOTO_CONTENT_TYPES.join(', ')}.`,
      );
    }

    const profile = await this.profiles.findOne({ where: { userId } });
    if (!profile) throw new NotFoundException('Teacher profile not found');

    // A re-send replaces the one waiting rather than queueing a second. What a
    // reviewer needs is "is there one waiting?", not a history of drafts — and
    // the superseded object is deleted so an unreviewed image does not linger.
    const superseded = profile.pendingPhotoKey;

    profile.pendingPhotoKey = key;
    profile.pendingPhotoContentType = contentType;
    profile.pendingPhotoAt = new Date();
    // The old note described the old photo; leaving it would tell a tutor their
    // new photo was rejected before anyone has looked at it.
    profile.photoReviewNote = null;
    await this.profiles.save(profile);

    if (superseded && superseded !== key) {
      await this.deleteObject(superseded);
    }

    await this.audit.record({
      actorId: userId,
      action: 'teacher.photo_submitted',
      entityType: 'teacher_profiles',
      entityId: userId,
      changes: { replacedPending: Boolean(superseded), hasLivePhoto: profile.photoKey !== null },
    });

    await this.notifyAdmins(userId);
    return this.reviewDto(profile);
  }

  /** The tutor withdraws their photo entirely — live and pending both go. */
  async remove(userId: string): Promise<TeacherPhotoReviewDto> {
    const profile = await this.profiles.findOne({ where: { userId } });
    if (!profile) throw new NotFoundException('Teacher profile not found');

    const keys = [profile.photoKey, profile.pendingPhotoKey].filter(
      (k): k is string => k !== null,
    );
    profile.photoKey = null;
    profile.photoContentType = null;
    profile.pendingPhotoKey = null;
    profile.pendingPhotoContentType = null;
    profile.pendingPhotoAt = null;
    profile.photoReviewNote = null;
    await this.profiles.save(profile);
    for (const key of keys) await this.deleteObject(key);

    await this.audit.record({
      actorId: userId,
      action: 'teacher.photo_removed',
      entityType: 'teacher_profiles',
      entityId: userId,
    });
    return this.reviewDto(profile);
  }

  // --- review ---------------------------------------------------------------

  /** Photos waiting on a human. Nobody outside this queue has seen them. */
  async queue(): Promise<TeacherPhotoQueueItemDto[]> {
    const rows = await this.profiles.find({
      where: { pendingPhotoKey: Not(IsNull()) },
      order: { pendingPhotoAt: 'ASC' },
      take: 200,
    });
    if (rows.length === 0) return [];

    const users = await this.users.find({ where: rows.map((r) => ({ id: r.userId })) });
    const byId = new Map(users.map((u) => [u.id, u]));

    return Promise.all(
      rows.map(async (r) => ({
        teacherId: r.userId,
        fullName: byId.get(r.userId)?.fullName ?? null,
        phoneE164: byId.get(r.userId)?.phoneE164 ?? null,
        verificationStatus: r.verificationStatus,
        pendingPhotoUrl: await this.signed(this.pendingObject(r)),
        pendingSince: r.pendingPhotoAt?.toISOString() ?? null,
        hasLivePhoto: r.photoKey !== null,
        livePhotoUrl: await this.signed(this.liveObject(r)),
      })),
    );
  }

  /** Approve: the pending photo becomes the live one families see. */
  async approve(adminId: string, teacherId: string): Promise<TeacherPhotoQueueItemDto[]> {
    const profile = await this.pendingProfile(teacherId);
    const superseded = profile.photoKey;

    profile.photoKey = profile.pendingPhotoKey;
    profile.photoContentType = profile.pendingPhotoContentType;
    profile.pendingPhotoKey = null;
    profile.pendingPhotoContentType = null;
    profile.pendingPhotoAt = null;
    profile.photoReviewNote = null;
    await this.profiles.save(profile);

    // Only once the replacement is safely live.
    if (superseded) await this.deleteObject(superseded);

    await this.audit.record({
      actorId: adminId,
      action: 'teacher.photo_approved',
      entityType: 'teacher_profiles',
      entityId: teacherId,
      changes: { replacedExisting: Boolean(superseded) },
    });
    await this.notifications.record({ userId: teacherId, template: 'photo_approved' });
    return this.queue();
  }

  /**
   * Decline: the pending photo goes, the live one stays exactly as it was.
   *
   * The note is required — a tutor who is told no without being told why just
   * sends the same photo again, and the reviewer looks at it twice.
   */
  async reject(adminId: string, teacherId: string, note: string): Promise<TeacherPhotoQueueItemDto[]> {
    const profile = await this.pendingProfile(teacherId);
    const rejected = profile.pendingPhotoKey;

    profile.pendingPhotoKey = null;
    profile.pendingPhotoContentType = null;
    profile.pendingPhotoAt = null;
    profile.photoReviewNote = note.trim();
    await this.profiles.save(profile);
    if (rejected) await this.deleteObject(rejected);

    await this.audit.record({
      actorId: adminId,
      action: 'teacher.photo_rejected',
      entityType: 'teacher_profiles',
      entityId: teacherId,
      // The note is the tutor's to read; the audit row records that a decision
      // was taken and whether it left them with a working photo.
      changes: { keptLivePhoto: profile.photoKey !== null },
    });
    await this.notifications.record({ userId: teacherId, template: 'photo_rejected' });
    return this.queue();
  }

  // --- serving --------------------------------------------------------------

  /**
   * The APPROVED photo only.
   *
   * `GET /teachers/:id/photo` is public, so this must never reach for
   * `pendingPhotoKey`: that is the one thing in this file nobody outside the
   * review queue may see.
   */
  async liveObjectFor(teacherId: string): Promise<PhotoObject | null> {
    const profile = await this.profiles.findOne({ where: { userId: teacherId } });
    return profile ? this.liveObject(profile) : null;
  }

  async signedLiveUrl(teacherId: string): Promise<string | null> {
    return this.signed(await this.liveObjectFor(teacherId));
  }

  /** What the tutor (or a reviewing admin) sees about anything outstanding. */
  async reviewDto(profile: TeacherProfile): Promise<TeacherPhotoReviewDto> {
    return {
      status: profile.pendingPhotoKey
        ? 'pending'
        : profile.photoReviewNote
          ? 'rejected'
          : 'none',
      pendingPhotoUrl: await this.signed(this.pendingObject(profile)),
      pendingSince: profile.pendingPhotoAt?.toISOString() ?? null,
      reviewNote: profile.photoReviewNote,
    };
  }

  // --- internals ------------------------------------------------------------

  private liveObject(p: TeacherProfile): PhotoObject | null {
    return p.photoKey && p.photoContentType
      ? { key: p.photoKey, contentType: p.photoContentType }
      : null;
  }

  private pendingObject(p: TeacherProfile): PhotoObject | null {
    return p.pendingPhotoKey && p.pendingPhotoContentType
      ? { key: p.pendingPhotoKey, contentType: p.pendingPhotoContentType }
      : null;
  }

  private async signed(object: PhotoObject | null): Promise<string | null> {
    if (!object) return null;
    const { url } = await this.storage.getSignedDownloadUrl(object.key, object.contentType);
    return url;
  }

  private async pendingProfile(teacherId: string): Promise<TeacherProfile> {
    const profile = await this.profiles.findOne({ where: { userId: teacherId } });
    if (!profile) throw new NotFoundException('Teacher profile not found');
    if (!profile.pendingPhotoKey) {
      // Two admins opening the same queue is ordinary; saying so plainly beats
      // a silent success that leaves the second one thinking they decided it.
      throw new BadRequestException('That tutor has no photo waiting for review.');
    }
    return profile;
  }

  /**
   * Best-effort: the row is already saved, and failing the request because the
   * old object could not be deleted would leave the tutor unable to proceed
   * over a file nobody can reach any more.
   */
  private async deleteObject(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch (err) {
      this.logger.warn(`photo.delete_failed key=${key} err=${(err as Error).message}`);
    }
  }

  private async notifyAdmins(teacherId: string): Promise<void> {
    const admins = await this.users.find({
      where: [{ role: 'admin' as const }, { role: 'super_admin' as const }],
    });
    await this.notifications.recordMany(
      admins.map((a) => ({
        userId: a.id,
        template: 'ops_teacher_photo_pending' as const,
        payload: { teacherId },
      })),
    );
  }
}
