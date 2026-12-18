import { ReviewAccountsService } from '../identity/review/review-accounts.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
  activePricingBand,
  describeFileSize,
  formatMinor,
  isUploadContentType,
  UPLOAD_CONTENT_TYPES,
  UPLOAD_MAX_BYTES,
  MIN_TEACHER_REFERENCES,
  serviceAreaSatisfied,
  REQUIRED_TEACHER_DOCUMENTS,
  SYSTEM_SENTINEL_USER_ID,
  TEACHER_REAPPLY_AFTER_DAYS,
  validateAvailabilityWindows,
  type PublicTeacherDto,
  type SetAvailabilityWindowsRequest,
  type SetTeacherLevelsRequest,
  type TeacherAvailabilityWindow,
  type TeacherDocumentDto,
  type TeacherLevelDto,
  type TeacherProfileDto,
  type TeacherSort,
  type TeacherVerificationStatusDto,
  type VerificationDetailDto,
  geohashDistanceKm,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { ConsentService } from '../compliance/consent.service';
import { CryptoService } from '../compliance/crypto.service';
import {
  CurriculumLevel,
  SafetyDeclaration,
  Subject,
  PricingBand,
  TeacherAvailability,
  TeacherBadge,
  TeacherDocument,
  TeacherLevel,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import { UploadQuotaService } from '../storage/upload-quota.service';
import { AddTeacherDocumentDto } from './dto/add-teacher-document.dto';
import { AddTeacherReferenceDto } from './dto/add-teacher-reference.dto';
import { AddTeacherSubjectDto } from './dto/add-teacher-subject.dto';
import { ListTeachersQueryDto } from './dto/list-teachers.query.dto';
import { SetGhanaCardDto } from './dto/set-ghana-card.dto';
import { SignSafetyDeclarationDto } from './dto/sign-safety-declaration.dto';
import { UpdateTeacherProfileDto } from './dto/update-teacher-profile.dto';
import { ChildSafetyRenewalService } from './child-safety-renewal.service';
import { DocumentFilesService } from './document-files.service';
import { TeacherPhotoService } from './teacher-photo.service';
import {
  buildPublicTeacherDto,
  buildTeacherProfileDto,
  toAvailabilityWindow,
  toTeacherBadgeDto,
  toTeacherDocumentDto,
  toTeacherLevelDto,
  toTeacherReferenceDto,
  toTeacherSubjectDto,
  toVerificationReviewDto,
  type LevelMeta,
  type ProfileParts,
  type SubjectMeta,
} from './teacher-view';

const DEFAULT_CURRENCY = 'GHS';

@Injectable()
export class TeachersService {
  constructor(
    @InjectRepository(TeacherProfile) private readonly profiles: Repository<TeacherProfile>,
    @InjectRepository(TeacherSubject) private readonly subjects: Repository<TeacherSubject>,
    @InjectRepository(TeacherLevel) private readonly teacherLevels: Repository<TeacherLevel>,
    @InjectRepository(TeacherDocument) private readonly documents: Repository<TeacherDocument>,
    @InjectRepository(TeacherReference) private readonly references: Repository<TeacherReference>,
    @InjectRepository(SafetyDeclaration)
    private readonly safetyDeclarations: Repository<SafetyDeclaration>,
    @InjectRepository(TeacherBadge) private readonly badges: Repository<TeacherBadge>,
    @InjectRepository(TeacherAvailability)
    private readonly availability: Repository<TeacherAvailability>,
    @InjectRepository(VerificationReview)
    private readonly reviews: Repository<VerificationReview>,
    @InjectRepository(Subject) private readonly catalogSubjects: Repository<Subject>,
    @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
    @InjectRepository(PricingBand) private readonly pricingBands: Repository<PricingBand>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly consents: ConsentService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly photos: TeacherPhotoService,
    private readonly childSafety: ChildSafetyRenewalService,
    private readonly reviewAccounts: ReviewAccountsService,
    private readonly files: DocumentFilesService,
    private readonly uploadQuota: UploadQuotaService,
  ) {}

  // --- profile lifecycle ----------------------------------------------------

  /** Get the teacher's profile row, creating a fresh `registered` one on first touch. */
  /**
   * The tutor's profile row, created on first touch.
   *
   * INSERT ... ON CONFLICT DO NOTHING, then read back — NOT find-then-save. The
   * app fires several `/teachers/*` queries in parallel on load, so for a tutor
   * who has no row yet (their very first launch, the one moment this path
   * actually inserts) every one of them saw null and every one of them inserted:
   * one won and the rest 500'd with `duplicate key ... teacher_profiles_pkey`.
   * It self-heals on the next load, which is exactly why it went unnoticed.
   *
   * The re-read after the insert is load-bearing: `DO NOTHING` returns no row
   * when someone else won the race, so the insert's own result cannot be
   * trusted to contain one.
   */
  async ensureProfile(userId: string): Promise<TeacherProfile> {
    const existing = await this.profiles.findOne({ where: { userId } });
    if (existing) {
      return existing;
    }
    // Set the defaulted columns explicitly: the row is created here only, and
    // relying on entity-level defaults at runtime is fragile (TypeORM uses them
    // for schema generation, which we don't run).
    await this.profiles
      .createQueryBuilder()
      .insert()
      .values({
        userId,
        capability: 'in_person',
        serviceRadiusKm: 10,
        languages: [],
        acceptingBookings: true,
        verificationStatus: 'registered',
        ratingAvg: 0,
        completedSessions: 0,
      })
      .orIgnore()
      .execute();
    return this.profiles.findOneOrFail({ where: { userId } });
  }

  async getProfileDto(userId: string, origin?: string): Promise<TeacherProfileDto> {
    const profile = await this.ensureProfile(userId);
    return buildTeacherProfileDto(await this.collectParts(profile, undefined, origin));
  }

  // --- Gate 1: profile + subjects ------------------------------------------

  async updateProfile(userId: string, dto: UpdateTeacherProfileDto): Promise<TeacherProfileDto> {
    const profile = await this.ensureProfile(userId);

    if (dto.capability !== undefined) profile.capability = dto.capability;
    if (dto.languages !== undefined) profile.languages = dto.languages;
    if (dto.bio !== undefined) profile.bio = dto.bio;
    if (dto.yearsExperience !== undefined) profile.yearsExperience = dto.yearsExperience;
    // Normalised on write: the encoder emits lowercase, but a hand-typed one
    // may not, and `decodeGeohash` lowercases anyway — storing the raw string
    // would make two spellings of the same cell look different everywhere else.
    // An empty string means "clear it", which is null, not ''.
    if (dto.serviceGeohash5 !== undefined) {
      profile.serviceGeohash5 = dto.serviceGeohash5.trim().toLowerCase() || null;
    }
    if (dto.serviceRadiusKm !== undefined) profile.serviceRadiusKm = dto.serviceRadiusKm;
    await this.profiles.save(profile);

    if (dto.fullName !== undefined) {
      await this.users.update({ id: userId }, { fullName: dto.fullName });
    }

    await this.audit.record({
      actorId: userId,
      action: 'teacher.profile_updated',
      entityType: 'teacher_profiles',
      entityId: userId,
    });
    return this.getProfileDto(userId);
  }

  /** Teacher pauses/resumes new bookings (hides from discovery + blocks new bookings). */
  async setAvailability(userId: string, acceptingBookings: boolean): Promise<TeacherProfileDto> {
    const profile = await this.ensureProfile(userId);
    profile.acceptingBookings = acceptingBookings;
    await this.profiles.save(profile);
    await this.audit.record({
      actorId: userId,
      action: acceptingBookings ? 'teacher.bookings_resumed' : 'teacher.bookings_paused',
      entityType: 'teacher_profiles',
      entityId: userId,
    });
    return this.getProfileDto(userId);
  }

  /** The teacher's recurring weekly availability windows. */
  async getAvailabilityWindows(userId: string): Promise<TeacherAvailabilityWindow[]> {
    const rows = await this.availability.find({
      where: { teacherId: userId },
      order: { weekday: 'ASC', startTime: 'ASC' },
    });
    return rows.map(toAvailabilityWindow);
  }

  /**
   * Replace the teacher's weekly availability windows (validated: HH:MM, end>start,
   * no same-day overlap). Setting ≥1 window is what makes an approved teacher
   * bookable — with none they stay out of discovery.
   */
  async setAvailabilityWindows(
    userId: string,
    req: SetAvailabilityWindowsRequest,
  ): Promise<TeacherAvailabilityWindow[]> {
    await this.ensureProfile(userId);
    const windows = req.windows ?? [];
    const error = validateAvailabilityWindows(windows);
    if (error) {
      throw new BadRequestException(error);
    }
    await this.availability.manager.transaction(async (m) => {
      await m.delete(TeacherAvailability, { teacherId: userId });
      if (windows.length) {
        await m.insert(
          TeacherAvailability,
          windows.map((w) => ({
            teacherId: userId,
            weekday: w.weekday,
            startTime: w.startTime,
            endTime: w.endTime,
          })),
        );
      }
    });
    await this.audit.record({
      actorId: userId,
      action: 'teacher.availability_set',
      entityType: 'teacher_availability',
      entityId: userId,
      changes: { count: windows.length },
    });
    return this.getAvailabilityWindows(userId);
  }

  /**
   * Add a subject the tutor teaches as a *strength* (per-session model). Pricing
   * lives on the level (setLevels), so a per-subject rate is optional and no
   * longer band-validated; the subject must exist and match a level the tutor
   * teaches. Kept as `addSubject` so the onboarding flow is unchanged.
   */
  async addSubject(userId: string, dto: AddTeacherSubjectDto): Promise<TeacherProfileDto> {
    await this.ensureProfile(userId);
    const currency = (dto.currency ?? DEFAULT_CURRENCY).toUpperCase();
    const subject = await this.catalogSubjects.findOne({ where: { id: dto.subjectId } });
    if (!subject || !subject.isActive) {
      throw new BadRequestException('Unknown or inactive subject');
    }
    // A strength must sit at a level the teacher actually prices. The catalog stores
    // one subject row per level, so the same name recurs across levels — without this
    // an SHS tutor can end up listing the Primary 'English Language' row, and their
    // public profile advertises a level they neither price nor appear in discovery for.
    const pricesLevel = await this.teacherLevels.findOne({
      where: { teacherId: userId, levelId: subject.levelId },
    });
    if (!pricesLevel) {
      const level = await this.levels.findOne({ where: { id: subject.levelId } });
      throw new BadRequestException(
        `Set a rate for ${level?.name ?? 'that class level'} before listing a subject there`,
      );
    }
    const rateMinor = dto.hourlyRateMinor ?? 0;

    const existing = await this.subjects.findOne({
      where: { teacherId: userId, subjectId: dto.subjectId },
    });
    if (existing) {
      existing.mode = dto.mode;
      existing.hourlyRateMinor = rateMinor;
      existing.currency = currency;
      await this.subjects.save(existing);
    } else {
      await this.subjects.save(
        this.subjects.create({
          teacherId: userId,
          subjectId: dto.subjectId,
          mode: dto.mode,
          hourlyRateMinor: rateMinor,
          currency,
        }),
      );
    }
    await this.audit.record({
      actorId: userId,
      action: 'teacher.subject_added',
      entityType: 'teacher_subjects',
      entityId: dto.subjectId,
    });
    return this.getProfileDto(userId);
  }

  async removeSubject(userId: string, teacherSubjectId: string): Promise<TeacherProfileDto> {
    const res = await this.subjects.delete({ id: teacherSubjectId, teacherId: userId });
    if (!res.affected) {
      throw new NotFoundException('Subject not found on your profile');
    }
    return this.getProfileDto(userId);
  }

  // --- Gate 1b: per-level session rates (per-session model) -----------------

  async getLevels(userId: string): Promise<TeacherLevelDto[]> {
    const rows = await this.teacherLevels.find({
      where: { teacherId: userId },
      order: { levelId: 'ASC' },
    });
    const meta = await this.loadLevelMeta(rows.map((r) => r.levelId));
    return rows.map((r) => toTeacherLevelDto(r, meta.get(r.levelId)));
  }

  /**
   * Replace-all of the teacher's per-level session rates. Each rate is validated
   * against its level's active pricing band. Setting ≥1 level is what prices the
   * tutor under the per-session model (and, with availability, makes them
   * discoverable for that level).
   */
  async setLevels(userId: string, req: SetTeacherLevelsRequest): Promise<TeacherProfileDto> {
    await this.ensureProfile(userId);
    const rows = req.levels ?? [];
    const seen = new Set<number>();
    const resolved: { teacherId: string; levelId: number; hourlyRateMinor: number; currency: string }[] = [];
    for (const r of rows) {
      if (seen.has(r.levelId)) {
        throw new BadRequestException('Duplicate level in request');
      }
      seen.add(r.levelId);
      const currency = (r.currency ?? DEFAULT_CURRENCY).toUpperCase();
      await this.validateLevelRate(r.levelId, r.hourlyRateMinor, currency);
      resolved.push({ teacherId: userId, levelId: r.levelId, hourlyRateMinor: r.hourlyRateMinor, currency });
    }
    await this.teacherLevels.manager.transaction(async (m) => {
      await m.delete(TeacherLevel, { teacherId: userId });
      if (resolved.length) {
        await m.insert(TeacherLevel, resolved);
      }
    });
    await this.audit.record({
      actorId: userId,
      action: 'teacher.levels_set',
      entityType: 'teacher_levels',
      entityId: userId,
      changes: { count: resolved.length },
    });
    return this.getProfileDto(userId);
  }

  /** A per-level session rate must sit inside the active pricing band for that level. */
  private async validateLevelRate(
    levelId: number,
    hourlyRateMinor: number,
    currency: string,
  ): Promise<void> {
    const level = await this.levels.findOne({ where: { id: levelId } });
    if (!level || !level.isActive) {
      throw new BadRequestException('Unknown or inactive level');
    }
    // Same selector the teacher app pre-validates with, so a rate the client
    // shows as in-band is never rejected here (and vice versa).
    const active = activePricingBand(
      await this.pricingBands.find({ where: { levelId, currency } }),
      levelId,
      currency,
    );
    if (!active) {
      throw new BadRequestException(`No pricing band configured for this level in ${currency}`);
    }
    if (hourlyRateMinor < active.minRateMinor || hourlyRateMinor > active.maxRateMinor) {
      throw new BadRequestException(
        `Rate must be between ${formatMinor(active.minRateMinor, currency)} and ` +
          `${formatMinor(active.maxRateMinor, currency)} per hour for ${level.name}`,
      );
    }
  }

  // --- Gate 2: KYC, documents, references, declaration ----------------------

  async setGhanaCard(
    userId: string,
    dto: SetGhanaCardDto,
    sourceIp?: string | null,
  ): Promise<{ hasGhanaCard: true }> {
    const profile = await this.ensureProfile(userId);
    const normalized = dto.number.trim().toUpperCase();
    const blindIndex = this.crypto.blindIndex(normalized);

    const clash = await this.profiles.findOne({ where: { ghanaCardBlindIndex: blindIndex } });
    if (clash && clash.userId !== userId) {
      throw new ConflictException('This Ghana Card is already registered to another teacher');
    }

    profile.ghanaCardNumber = this.crypto.encryptField(normalized);
    profile.ghanaCardBlindIndex = blindIndex;

    // Act 843: capturing the Ghana Card is KYC processing — record consent once,
    // for the version in force. The card and its consent commit together: saved
    // separately, a failure in between left a national ID stored with no consent
    // behind it, which is the state the consent exists to rule out.
    const needsConsent = !(await this.hasKycConsent(userId));
    await this.profiles.manager.transaction(async (m) => {
      await m.getRepository(TeacherProfile).save(profile);
      if (needsConsent) {
        await this.consents.record(
          {
            userId,
            consentType: 'kyc_processing',
            policyVersion: this.config.env.POLICY_VERSION_KYC_PROCESSING,
            sourceIp,
          },
          m,
        );
      }
      await this.audit.record(
        { actorId: userId, action: 'teacher.ghana_card_set', entityType: 'teacher_profiles', entityId: userId },
        m,
      );
    });
    return { hasGhanaCard: true };
  }

  /**
   * The old two-step upload: a presigned link straight to storage, then this
   * call with the key. Refused now, because the file it registers reached
   * storage UNENCRYPTED — that path never passed through the API, so nothing
   * could encrypt it. Builds of the tutor app from before this change call it,
   * and the message tells the tutor what to do.
   */
  addDocument(_userId: string, _dto: AddTeacherDocumentDto): Promise<TeacherDocumentDto> {
    return Promise.reject(
      new GoneException(
        'Please update the Sua Tutor app to upload documents. This version uploads them in a way Sua no longer accepts.',
      ),
    );
  }

  /**
   * A verification document, sent to the API itself so it can be encrypted
   * before it is stored (see `DocumentFilesService`).
   *
   * The same rules as an upload link: an allowlisted type, at most
   * `UPLOAD_MAX_BYTES`, and one use of the tutor's daily upload allowance —
   * counted only once the file has passed the checks, so a refused file costs
   * nothing.
   */
  async uploadDocument(
    userId: string,
    docType: TeacherDocument['docType'],
    contentType: string,
    bytes: Buffer,
  ): Promise<TeacherDocumentDto> {
    const type = contentType.trim().toLowerCase();
    if (!isUploadContentType(type)) {
      throw new BadRequestException(
        `Sua does not accept ${contentType || 'that kind of'} file here. Allowed: ${UPLOAD_CONTENT_TYPES.join(', ')}.`,
      );
    }
    if (bytes.length < 1) {
      throw new BadRequestException('The file was empty. Please choose it again.');
    }
    if (bytes.length > UPLOAD_MAX_BYTES) {
      throw new BadRequestException(
        `This file is ${describeFileSize(bytes.length)}; the limit is ${describeFileSize(UPLOAD_MAX_BYTES)}.`,
      );
    }
    await this.ensureProfile(userId);
    await this.uploadQuota.consume(userId);

    const key = await this.files.store(userId, type, bytes);
    let doc: TeacherDocument;
    let superseded: string | null = null;
    try {
      // Re-uploading a still-pending document of the same type supersedes it; a
      // new upload after an accept/reject keeps history as a fresh row.
      const pending = await this.documents.findOne({
        where: { teacherId: userId, docType, status: 'pending' },
      });
      if (pending) {
        superseded = pending.fileUrl;
        pending.fileUrl = key;
        pending.reviewNote = null;
        pending.reviewedBy = null;
        pending.reviewedAt = null;
        doc = await this.documents.save(pending);
      } else {
        doc = await this.documents.save(this.documents.create({ teacherId: userId, docType, fileUrl: key }));
      }
    } catch (err) {
      // Nothing points at the file now; don't leave a tutor's ID in storage for nobody.
      await this.files.remove(key);
      throw err;
    }
    // The file it replaced is referenced by nothing any more. It used to stay in
    // storage indefinitely — a superseded photo of someone's national ID.
    if (superseded && superseded !== key) await this.files.remove(superseded);

    await this.audit.record({
      actorId: userId,
      action: 'teacher.document_added',
      entityType: 'teacher_documents',
      entityId: doc.id,
      changes: { docType, encrypted: true },
    });
    return toTeacherDocumentDto(doc);
  }

  async addReference(userId: string, dto: AddTeacherReferenceDto): Promise<TeacherProfileDto> {
    await this.ensureProfile(userId);
    await this.references.save(
      this.references.create({
        teacherId: userId,
        refName: dto.refName,
        refPhone: dto.refPhone,
        relationship: dto.relationship,
      }),
    );
    await this.audit.record({
      actorId: userId,
      action: 'teacher.reference_added',
      entityType: 'teacher_references',
      entityId: userId,
    });
    return this.getProfileDto(userId);
  }

  async removeReference(userId: string, referenceId: string): Promise<TeacherProfileDto> {
    const res = await this.references.delete({ id: referenceId, teacherId: userId });
    if (!res.affected) {
      throw new NotFoundException('Reference not found on your profile');
    }
    return this.getProfileDto(userId);
  }

  async signSafetyDeclaration(
    userId: string,
    dto: SignSafetyDeclarationDto,
    sourceIp?: string | null,
  ): Promise<{ signed: true; policyVersion: string }> {
    const current = this.config.env.POLICY_VERSION_CHILD_SAFETY;
    if (dto.policyVersion !== current) {
      throw new BadRequestException(
        `The current Child Safety policy version is ${current}`,
      );
    }
    await this.ensureProfile(userId);
    const existing = await this.safetyDeclarations.findOne({
      where: { teacherId: userId, policyVersion: current },
    });
    if (!existing) {
      await this.safetyDeclarations.save(
        this.safetyDeclarations.create({
          teacherId: userId,
          policyVersion: current,
          signatureIp: sourceIp ?? null,
        }),
      );
      await this.audit.record({
        actorId: userId,
        action: 'teacher.safety_declaration_signed',
        entityType: 'safety_declarations',
        entityId: userId,
        changes: { policyVersion: current },
      });
    }
    return { signed: true, policyVersion: current };
  }

  // --- submit for review ----------------------------------------------------

  async submitForReview(userId: string): Promise<TeacherVerificationStatusDto> {
    const profile = await this.ensureProfile(userId);

    if (!['registered', 'more_info_required', 'rejected'].includes(profile.verificationStatus)) {
      throw new BadRequestException(
        `Cannot submit for review from status '${profile.verificationStatus}'`,
      );
    }

    if (profile.verificationStatus === 'rejected') {
      const lastRejected = await this.reviews.findOne({
        where: { teacherId: userId, toStatus: 'rejected' },
        order: { createdAt: 'DESC' },
      });
      if (lastRejected) {
        const days = (Date.now() - lastRejected.createdAt.getTime()) / 86_400_000;
        if (days < TEACHER_REAPPLY_AFTER_DAYS) {
          throw new ForbiddenException(
            `You may re-apply ${TEACHER_REAPPLY_AFTER_DAYS} days after a rejection`,
          );
        }
      }
    }

    const status = await this.getVerificationStatus(userId);
    if (!status.checklist.canSubmit) {
      throw new BadRequestException({
        message: 'Onboarding is incomplete — finish every required step before submitting',
        checklist: status.checklist,
      });
    }

    const fromStatus = profile.verificationStatus;
    profile.verificationStatus = 'documents_submitted';
    await this.profiles.save(profile);

    // Record the transition (system-sentinel as actor — it is teacher-initiated,
    // not an admin decision) so the queue/KPI have a reliable submission time.
    await this.reviews.save(
      this.reviews.create({
        teacherId: userId,
        reviewerId: SYSTEM_SENTINEL_USER_ID,
        fromStatus,
        toStatus: 'documents_submitted',
      }),
    );
    await this.audit.record({
      actorId: userId,
      action: 'teacher.submitted_for_review',
      entityType: 'teacher_profiles',
      entityId: userId,
    });
    return this.getVerificationStatus(userId);
  }

  async getVerificationStatus(userId: string): Promise<TeacherVerificationStatusDto> {
    const profile = await this.ensureProfile(userId);
    const [levels, subjects, docs, refs, safety, kyc] = await Promise.all([
      this.teacherLevels.count({ where: { teacherId: userId } }),
      this.subjects.count({ where: { teacherId: userId } }),
      this.documents.find({ where: { teacherId: userId }, order: { uploadedAt: 'ASC' } }),
      this.references.count({ where: { teacherId: userId } }),
      this.currentSafetyDeclaration(userId),
      this.hasKycConsent(userId),
    ]);

    const requiredDocuments = REQUIRED_TEACHER_DOCUMENTS.map((docType) => {
      const ofType = docs.filter((d) => d.docType === docType);
      const latest = ofType[ofType.length - 1];
      return {
        docType,
        uploaded: !!latest && latest.status !== 'rejected',
        status: latest ? latest.status : null,
      };
    });

    const hasGhanaCard = profile.ghanaCardBlindIndex !== null;
    const hasLevels = levels > 0;
    const hasSubjects = subjects > 0;
    // Families search by distance from their own area. A tutor approved without
    // one is discoverable but sorts last with no distance, and drops out of a
    // "tutors near me" search entirely — invisible to them, since nothing
    // anywhere reports it. Virtual-only tutors are exempt (see the helper).
    const hasServiceArea = serviceAreaSatisfied(profile.capability, profile.serviceGeohash5);
    const allRequiredDocs = requiredDocuments.every((d) => d.uploaded);
    // Per-session model: ≥1 priced level is the pricing gate (subjects are
    // optional strengths).
    const canSubmit =
      hasLevels &&
      hasServiceArea &&
      hasGhanaCard &&
      allRequiredDocs &&
      refs >= MIN_TEACHER_REFERENCES &&
      safety !== null &&
      kyc;

    const documentNotes = docs
      .filter((d) => d.status === 'rejected')
      .map((d) => ({ docType: d.docType, status: d.status, reviewNote: d.reviewNote }));

    // The decision note is already recorded on every transition — it just had no
    // reader. Scoped to the CURRENT status so a stale note from an earlier round
    // can't be shown as if it explained this one.
    const lastReview = await this.reviews.findOne({
      where: { teacherId: userId, toStatus: profile.verificationStatus },
      order: { createdAt: 'DESC' },
    });

    return {
      verificationStatus: profile.verificationStatus,
      rejectedReason: profile.rejectedReason,
      checklist: {
        hasProfile: true,
        hasLevels,
        hasSubjects,
        hasServiceArea,
        hasGhanaCard,
        requiredDocuments,
        referencesProvided: refs,
        safetyDeclarationSigned: safety !== null,
        kycConsentGranted: kyc,
        canSubmit,
      },
      documentNotes,
      reviewerNote: lastReview?.note ?? null,
    };
  }

  // --- admin-facing detail (reused by AdminVerificationService) -------------

  /**
   * `viewerId` is the admin asking: each document gets a link made out to them,
   * and opening it records that they looked. Without a viewer and an origin (the
   * detail returned after an action, which the console refetches anyway) there
   * are no links at all.
   */
  async getVerificationDetail(
    userId: string,
    origin?: string,
    viewerId?: string,
  ): Promise<VerificationDetailDto> {
    const profile = await this.profiles.findOne({ where: { userId } });
    if (!profile) {
      throw new NotFoundException('Teacher profile not found');
    }
    const links = origin && viewerId ? { origin, viewerId } : undefined;
    const parts = await this.collectParts(profile, links, origin);
    const reviews = await this.reviews.find({
      where: { teacherId: userId },
      order: { createdAt: 'ASC' },
    });
    return {
      ...buildTeacherProfileDto(parts),
      reviews: reviews.map(toVerificationReviewDto),
    };
  }

  // --- public discovery -----------------------------------------------------

  /**
   * `viewerId` is the signed-in caller, if any. Store-review demo accounts are
   * walled off from real ones (decision 2026-12): a demo parent sees only demo
   * tutors, and every other caller, signed in or not, never sees one.
   */
  async listPublic(
    query: ListTeachersQueryDto,
    origin?: string,
    viewerId?: string,
  ): Promise<PublicTeacherDto[]> {
    // Phase 2 discovery: load approved teachers and filter in-app over the
    // enriched view (subjects/badges). Fine at pilot scale; a dedicated search
    // index (pg_trgm/PostGIS) is a later optimisation.
    const profiles = await this.profiles.find({
      where: { verificationStatus: 'approved', acceptingBookings: true },
      take: 500,
    });
    let result = await this.enrichPublic(await this.onViewersSide(profiles, viewerId), origin);

    // Per-session model: discovery matches on LEVEL (the child's class), not
    // subject. A tutor is a match if they teach (have a priced row for) the level.
    // `query.subjectId` is intentionally ignored here — subjects are the session's
    // content the parent picks, not a hard tutor filter.
    if (query.levelId != null) {
      result = result.filter((t) => t.levels.some((l) => l.levelId === query.levelId));
    }
    if (query.minRateMinor != null) {
      result = result.filter((t) => t.levels.some((l) => l.hourlyRateMinor >= query.minRateMinor!));
    }
    if (query.maxRateMinor != null) {
      result = result.filter((t) => t.levels.some((l) => l.hourlyRateMinor <= query.maxRateMinor!));
    }
    if (query.capability) {
      result = result.filter((t) => t.capability === query.capability || t.capability === 'both');
    }
    if (query.minRating != null) {
      result = result.filter((t) => t.ratingAvg >= query.minRating!);
    }
    if (query.near) {
      const near = query.near;
      result = result.map((t) => {
        const d = t.serviceGeohash5 ? geohashDistanceKm(near, t.serviceGeohash5) : null;
        return d === null ? t : { ...t, distanceKm: Math.round(d * 10) / 10 };
      });
      if (query.radiusKm != null) {
        result = result.filter((t) => t.distanceKm != null && t.distanceKm <= query.radiusKm!);
      }
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      result = result.filter((t) => (t.fullName ?? '').toLowerCase().includes(needle));
    }
    return sortDiscovery(result, query.sort);
  }

  async getPublic(id: string, origin?: string, viewerId?: string): Promise<PublicTeacherDto> {
    const profile = await this.profiles.findOne({
      where: { userId: id, verificationStatus: 'approved', acceptingBookings: true },
    });
    if (!profile) {
      throw new NotFoundException('Teacher not found');
    }
    // Across the review wall a tutor does not exist, so the answer is the same
    // 404 as for any other tutor who is not in search.
    const [dto] = await this.enrichPublic(await this.onViewersSide([profile], viewerId), origin);
    if (!dto) {
      throw new NotFoundException('Teacher not found');
    }
    return dto;
  }

  // --- internals ------------------------------------------------------------

  /** Only the tutors on the viewer's side of the store-review wall. */
  private async onViewersSide(profiles: TeacherProfile[], viewerId?: string): Promise<TeacherProfile[]> {
    const review = await this.reviewAccounts.ids();
    const viewerIsReview = !!viewerId && review.has(viewerId);
    return profiles.filter((p) => review.has(p.userId) === viewerIsReview);
  }

  private async collectParts(
    profile: TeacherProfile,
    documentLinks: { origin: string; viewerId: string } | undefined,
    origin?: string,
  ): Promise<ProfileParts> {
    const userId = profile.userId;
    const [levelsRaw, subjectsRaw, docs, refs, badges, safety, kyc, user, windows] = await Promise.all([
      this.teacherLevels.find({ where: { teacherId: userId }, order: { levelId: 'ASC' } }),
      this.subjects.find({ where: { teacherId: userId } }),
      this.documents.find({ where: { teacherId: userId }, order: { uploadedAt: 'ASC' } }),
      this.references.find({ where: { teacherId: userId }, order: { createdAt: 'ASC' } }),
      this.badges.find({ where: { teacherId: userId, revokedAt: IsNull() } }),
      this.currentSafetyDeclaration(userId),
      this.hasKycConsent(userId),
      this.users.findOne({ where: { id: userId } }),
      this.availability.find({ where: { teacherId: userId }, order: { weekday: 'ASC', startTime: 'ASC' } }),
    ]);

    const meta = await this.loadSubjectMeta(subjectsRaw.map((s) => s.subjectId));
    const subjects = subjectsRaw.map((s) => toTeacherSubjectDto(s, meta.get(s.subjectId)));
    const levelMeta = await this.loadLevelMeta(levelsRaw.map((l) => l.levelId));
    const levels = levelsRaw.map((l) => toTeacherLevelDto(l, levelMeta.get(l.levelId)));

    // Only an admin's detail carries links, and each goes through the API, which
    // decrypts the file for that admin and records that they opened it.
    const documents: TeacherDocumentDto[] = docs.map((d) =>
      toTeacherDocumentDto(
        d,
        documentLinks
          ? this.files.viewUrl(documentLinks.origin, d.id, documentLinks.viewerId)
          : undefined,
      ),
    );

    return {
      profile,
      user,
      levels,
      subjects,
      documents,
      references: refs.map(toTeacherReferenceDto),
      badges: badges.map(toTeacherBadgeDto),
      safetyDeclaration: safety,
      kycConsentGranted: kyc,
      // A revised Child Safety policy an approved tutor has not signed yet:
      // tells the app to ask, and by when (decision 6B).
      childSafetyRenewal: await this.childSafety.renewalFor(userId, profile.verificationStatus, safety !== null),
      availabilityWindows: windows.map(toAvailabilityWindow),
      // Signed on every read: a pending photo is shown only to the tutor who
      // sent it and to an admin reviewing it, so there is no cached-URL problem
      // to solve here (unlike the public one) and a short-lived link is right.
      photoReview: await this.photos.reviewDto(profile),
      origin,
    };
  }

  private async enrichPublic(
    profiles: TeacherProfile[],
    origin?: string,
  ): Promise<PublicTeacherDto[]> {
    if (profiles.length === 0) {
      return [];
    }
    const ids = profiles.map((p) => p.userId);
    const [allLevels, allSubjects, allBadges, users, allWindows] = await Promise.all([
      this.teacherLevels.find({ where: { teacherId: In(ids) }, order: { levelId: 'ASC' } }),
      this.subjects.find({ where: { teacherId: In(ids) } }),
      this.badges.find({ where: { teacherId: In(ids), revokedAt: IsNull() } }),
      this.users.find({ where: { id: In(ids) } }),
      this.availability.find({ where: { teacherId: In(ids) }, order: { weekday: 'ASC', startTime: 'ASC' } }),
    ]);
    const meta = await this.loadSubjectMeta(allSubjects.map((s) => s.subjectId));
    const levelMeta = await this.loadLevelMeta(allLevels.map((l) => l.levelId));
    const userMap = new Map(users.map((u) => [u.id, u]));
    const levelsByTeacher = groupBy(allLevels, (l) => l.teacherId);
    const subjectsByTeacher = groupBy(allSubjects, (s) => s.teacherId);
    const badgesByTeacher = groupBy(allBadges, (b) => b.teacherId);
    const windowsByTeacher = groupBy(allWindows, (w) => w.teacherId);

    // A tutor who has not re-signed a revised Child Safety policy by the end of
    // the grace drops out of search until they do (decision 6B). One query for
    // the whole page.
    const hiddenForSafety = await this.childSafety.hiddenAmong(ids);

    const result: PublicTeacherDto[] = [];
    for (const profile of profiles) {
      if (hiddenForSafety.has(profile.userId)) {
        continue;
      }
      const user = userMap.get(profile.userId);
      // Suspended / deactivated teachers drop out of discovery.
      if (!user || user.status !== 'active') {
        continue;
      }
      // Not bookable until the teacher has set at least one availability window.
      const windows = (windowsByTeacher.get(profile.userId) ?? []).map(toAvailabilityWindow);
      if (windows.length === 0) {
        continue;
      }
      // Per-session model: a tutor with no priced level has no bookable price yet.
      const levels = (levelsByTeacher.get(profile.userId) ?? []).map((l) =>
        toTeacherLevelDto(l, levelMeta.get(l.levelId)),
      );
      if (levels.length === 0) {
        continue;
      }
      const subjects = (subjectsByTeacher.get(profile.userId) ?? []).map((s) =>
        toTeacherSubjectDto(s, meta.get(s.subjectId)),
      );
      const badges = (badgesByTeacher.get(profile.userId) ?? []).map(toTeacherBadgeDto);
      result.push(
        buildPublicTeacherDto(profile, user, levels, subjects, badges, windows, origin),
      );
    }
    return result;
  }

  private async loadLevelMeta(levelIds: number[]): Promise<Map<number, LevelMeta>> {
    const map = new Map<number, LevelMeta>();
    const unique = [...new Set(levelIds)];
    if (unique.length === 0) {
      return map;
    }
    const levels = await this.levels.find({ where: { id: In(unique) } });
    for (const l of levels) {
      map.set(l.id, { code: l.code, name: l.name });
    }
    return map;
  }

  private async loadSubjectMeta(subjectIds: string[]): Promise<Map<string, SubjectMeta>> {
    const map = new Map<string, SubjectMeta>();
    const unique = [...new Set(subjectIds)];
    if (unique.length === 0) {
      return map;
    }
    const subjects = await this.catalogSubjects.find({ where: { id: In(unique) } });
    const levelIds = [...new Set(subjects.map((s) => s.levelId))];
    const levels = await this.levels.find({ where: { id: In(levelIds) } });
    const levelCode = new Map(levels.map((l) => [l.id, l.code]));
    for (const s of subjects) {
      map.set(s.id, {
        name: s.name,
        levelId: s.levelId,
        levelCode: levelCode.get(s.levelId) ?? '',
      });
    }
    return map;
  }

  private currentSafetyDeclaration(userId: string): Promise<SafetyDeclaration | null> {
    return this.safetyDeclarations.findOne({
      where: { teacherId: userId, policyVersion: this.config.env.POLICY_VERSION_CHILD_SAFETY },
    });
  }

  /**
   * Scoped to the CURRENT version, exactly like `currentSafetyDeclaration` above.
   *
   * It used to match on type alone, which quietly made POLICY_VERSION_KYC_PROCESSING
   * a lever nobody could pull: `setGhanaCard` only records consent when this is
   * false, so after a bump the stale row suppressed the write and NO code path
   * anywhere could produce a current-version row — the coverage report would go
   * red permanently, which is the exact failure the per-type version exists to
   * avoid.
   *
   * Version-scoped, the renewal path already exists and needs no new screen:
   * `firstIncompleteStep` routes a tutor to the Ghana Card step whenever this is
   * false, and re-saving their own card re-captures consent (the blind-index
   * clash check only rejects ANOTHER teacher's card).
   */
  private async hasKycConsent(userId: string): Promise<boolean> {
    const consents = await this.consents.findForUser(userId);
    return consents.some(
      (c) =>
        c.consentType === 'kyc_processing' &&
        c.granted &&
        !c.withdrawnAt &&
        c.policyVersion === this.config.env.POLICY_VERSION_KYC_PROCESSING,
    );
  }
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = map.get(k);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(k, [item]);
    }
  }
  return map;
}

function minSubjectRate(t: PublicTeacherDto): number {
  return t.subjects.length
    ? Math.min(...t.subjects.map((s) => s.hourlyRateMinor))
    : Number.MAX_SAFE_INTEGER;
}

function sortDiscovery(list: PublicTeacherDto[], sort?: TeacherSort): PublicTeacherDto[] {
  const out = [...list];
  switch (sort) {
    case 'distance':
      out.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
      break;
    case 'rate_asc':
      out.sort((a, b) => minSubjectRate(a) - minSubjectRate(b));
      break;
    case 'rate_desc':
      out.sort((a, b) => minSubjectRate(b) - minSubjectRate(a));
      break;
    case 'rating':
    default:
      out.sort((a, b) => b.ratingAvg - a.ratingAvg);
  }
  return out;
}
