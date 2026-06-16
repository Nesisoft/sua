import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
  MIN_TEACHER_REFERENCES,
  REQUIRED_TEACHER_DOCUMENTS,
  SYSTEM_SENTINEL_USER_ID,
  TEACHER_REAPPLY_AFTER_DAYS,
  type PublicTeacherDto,
  type TeacherDocumentDto,
  type TeacherProfileDto,
  type TeacherVerificationStatusDto,
  type VerificationDetailDto,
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
  TeacherBadge,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  TeacherSubject,
  User,
  VerificationReview,
} from '../database/entities';
import { StorageService } from '../storage/storage.service';
import { AddTeacherDocumentDto } from './dto/add-teacher-document.dto';
import { AddTeacherReferenceDto } from './dto/add-teacher-reference.dto';
import { AddTeacherSubjectDto } from './dto/add-teacher-subject.dto';
import { ListTeachersQueryDto } from './dto/list-teachers.query.dto';
import { SetGhanaCardDto } from './dto/set-ghana-card.dto';
import { SignSafetyDeclarationDto } from './dto/sign-safety-declaration.dto';
import { UpdateTeacherProfileDto } from './dto/update-teacher-profile.dto';
import {
  buildPublicTeacherDto,
  buildTeacherProfileDto,
  toTeacherBadgeDto,
  toTeacherDocumentDto,
  toTeacherReferenceDto,
  toTeacherSubjectDto,
  toVerificationReviewDto,
  type ProfileParts,
  type SubjectMeta,
} from './teacher-view';

const DEFAULT_CURRENCY = 'GHS';

@Injectable()
export class TeachersService {
  constructor(
    @InjectRepository(TeacherProfile) private readonly profiles: Repository<TeacherProfile>,
    @InjectRepository(TeacherSubject) private readonly subjects: Repository<TeacherSubject>,
    @InjectRepository(TeacherDocument) private readonly documents: Repository<TeacherDocument>,
    @InjectRepository(TeacherReference) private readonly references: Repository<TeacherReference>,
    @InjectRepository(SafetyDeclaration)
    private readonly safetyDeclarations: Repository<SafetyDeclaration>,
    @InjectRepository(TeacherBadge) private readonly badges: Repository<TeacherBadge>,
    @InjectRepository(VerificationReview)
    private readonly reviews: Repository<VerificationReview>,
    @InjectRepository(Subject) private readonly catalogSubjects: Repository<Subject>,
    @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
    @InjectRepository(PricingBand) private readonly pricingBands: Repository<PricingBand>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly consents: ConsentService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
  ) {}

  // --- profile lifecycle ----------------------------------------------------

  /** Get the teacher's profile row, creating a fresh `registered` one on first touch. */
  async ensureProfile(userId: string): Promise<TeacherProfile> {
    const existing = await this.profiles.findOne({ where: { userId } });
    if (existing) {
      return existing;
    }
    // Set the defaulted columns explicitly: the row is created here only, and
    // relying on entity-level defaults at runtime is fragile (TypeORM uses them
    // for schema generation, which we don't run).
    const created = this.profiles.create({
      userId,
      capability: 'in_person',
      serviceRadiusKm: 10,
      languages: [],
      verificationStatus: 'registered',
      ratingAvg: 0,
      completedSessions: 0,
    });
    return this.profiles.save(created);
  }

  async getProfileDto(userId: string): Promise<TeacherProfileDto> {
    const profile = await this.ensureProfile(userId);
    return buildTeacherProfileDto(await this.collectParts(profile, false));
  }

  // --- Gate 1: profile + subjects ------------------------------------------

  async updateProfile(userId: string, dto: UpdateTeacherProfileDto): Promise<TeacherProfileDto> {
    const profile = await this.ensureProfile(userId);

    if (dto.capability !== undefined) profile.capability = dto.capability;
    if (dto.languages !== undefined) profile.languages = dto.languages;
    if (dto.bio !== undefined) profile.bio = dto.bio;
    if (dto.yearsExperience !== undefined) profile.yearsExperience = dto.yearsExperience;
    if (dto.serviceGeohash5 !== undefined) profile.serviceGeohash5 = dto.serviceGeohash5;
    if (dto.serviceRadiusKm !== undefined) profile.serviceRadiusKm = dto.serviceRadiusKm;
    if (dto.photoUrl !== undefined) profile.photoUrl = dto.photoUrl;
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

  async addSubject(userId: string, dto: AddTeacherSubjectDto): Promise<TeacherProfileDto> {
    await this.ensureProfile(userId);
    const currency = (dto.currency ?? DEFAULT_CURRENCY).toUpperCase();
    await this.validateRate(dto.subjectId, dto.hourlyRateMinor, currency);

    const existing = await this.subjects.findOne({
      where: { teacherId: userId, subjectId: dto.subjectId },
    });
    if (existing) {
      existing.mode = dto.mode;
      existing.hourlyRateMinor = dto.hourlyRateMinor;
      existing.currency = currency;
      await this.subjects.save(existing);
    } else {
      await this.subjects.save(
        this.subjects.create({
          teacherId: userId,
          subjectId: dto.subjectId,
          mode: dto.mode,
          hourlyRateMinor: dto.hourlyRateMinor,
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

  /** A teacher-subject rate must sit inside the active pricing band for its level. */
  private async validateRate(
    subjectId: string,
    hourlyRateMinor: number,
    currency: string,
  ): Promise<void> {
    const subject = await this.catalogSubjects.findOne({ where: { id: subjectId } });
    if (!subject || !subject.isActive) {
      throw new BadRequestException('Unknown or inactive subject');
    }
    const today = new Date().toISOString().slice(0, 10);
    const bands = await this.pricingBands.find({
      where: { levelId: subject.levelId, currency },
    });
    const active = bands
      .filter((b) => !b.effectiveTo || b.effectiveTo >= today)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (!active) {
      throw new BadRequestException(
        `No pricing band configured for this subject's level in ${currency}`,
      );
    }
    if (hourlyRateMinor < active.minRateMinor || hourlyRateMinor > active.maxRateMinor) {
      throw new BadRequestException(
        `Rate must be between ${active.minRateMinor} and ${active.maxRateMinor} ` +
          `${currency} minor units for this level`,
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
    await this.profiles.save(profile);

    // Act 843: capturing the Ghana Card is KYC processing — record consent once.
    if (!(await this.hasKycConsent(userId))) {
      await this.consents.record({
        userId,
        consentType: 'kyc_processing',
        policyVersion: this.config.env.POLICY_VERSION_PRIVACY,
        sourceIp,
      });
    }
    await this.audit.record({
      actorId: userId,
      action: 'teacher.ghana_card_set',
      entityType: 'teacher_profiles',
      entityId: userId,
    });
    return { hasGhanaCard: true };
  }

  async addDocument(userId: string, dto: AddTeacherDocumentDto): Promise<TeacherDocumentDto> {
    await this.ensureProfile(userId);
    // Re-uploading a still-pending document of the same type supersedes it; a new
    // upload after an accept/reject keeps history as a fresh row.
    const pending = await this.documents.findOne({
      where: { teacherId: userId, docType: dto.docType, status: 'pending' },
    });
    let doc: TeacherDocument;
    if (pending) {
      pending.fileUrl = dto.fileKey;
      pending.reviewNote = null;
      pending.reviewedBy = null;
      pending.reviewedAt = null;
      doc = await this.documents.save(pending);
    } else {
      doc = await this.documents.save(
        this.documents.create({ teacherId: userId, docType: dto.docType, fileUrl: dto.fileKey }),
      );
    }
    await this.audit.record({
      actorId: userId,
      action: 'teacher.document_added',
      entityType: 'teacher_documents',
      entityId: doc.id,
      changes: { docType: dto.docType },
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
    const [subjects, docs, refs, safety, kyc] = await Promise.all([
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
    const hasSubjects = subjects > 0;
    const allRequiredDocs = requiredDocuments.every((d) => d.uploaded);
    const canSubmit =
      hasSubjects &&
      hasGhanaCard &&
      allRequiredDocs &&
      refs >= MIN_TEACHER_REFERENCES &&
      safety !== null &&
      kyc;

    const documentNotes = docs
      .filter((d) => d.status === 'rejected')
      .map((d) => ({ docType: d.docType, status: d.status, reviewNote: d.reviewNote }));

    return {
      verificationStatus: profile.verificationStatus,
      rejectedReason: profile.rejectedReason,
      checklist: {
        hasProfile: true,
        hasSubjects,
        hasGhanaCard,
        requiredDocuments,
        referencesProvided: refs,
        safetyDeclarationSigned: safety !== null,
        kycConsentGranted: kyc,
        canSubmit,
      },
      documentNotes,
    };
  }

  // --- admin-facing detail (reused by AdminVerificationService) -------------

  async getVerificationDetail(userId: string): Promise<VerificationDetailDto> {
    const profile = await this.profiles.findOne({ where: { userId } });
    if (!profile) {
      throw new NotFoundException('Teacher profile not found');
    }
    const parts = await this.collectParts(profile, true);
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

  async listPublic(query: ListTeachersQueryDto): Promise<PublicTeacherDto[]> {
    let teacherIds: string[] | undefined;
    if (query.subjectId) {
      const rows = await this.subjects.find({ where: { subjectId: query.subjectId } });
      teacherIds = [...new Set(rows.map((r) => r.teacherId))];
      if (teacherIds.length === 0) {
        return [];
      }
    }

    const profiles = await this.profiles.find({
      where: teacherIds
        ? { verificationStatus: 'approved', userId: In(teacherIds) }
        : { verificationStatus: 'approved' },
      order: { ratingAvg: 'DESC' },
      take: 100,
    });

    let filtered = profiles;
    if (query.capability) {
      filtered = filtered.filter(
        (p) => p.capability === query.capability || p.capability === 'both',
      );
    }

    let result = await this.enrichPublic(filtered);
    if (query.q) {
      const needle = query.q.toLowerCase();
      result = result.filter((t) => (t.fullName ?? '').toLowerCase().includes(needle));
    }
    return result;
  }

  async getPublic(id: string): Promise<PublicTeacherDto> {
    const profile = await this.profiles.findOne({
      where: { userId: id, verificationStatus: 'approved' },
    });
    if (!profile) {
      throw new NotFoundException('Teacher not found');
    }
    const [dto] = await this.enrichPublic([profile]);
    if (!dto) {
      throw new NotFoundException('Teacher not found');
    }
    return dto;
  }

  // --- internals ------------------------------------------------------------

  private async collectParts(
    profile: TeacherProfile,
    withDownloadUrls: boolean,
  ): Promise<ProfileParts> {
    const userId = profile.userId;
    const [subjectsRaw, docs, refs, badges, safety, kyc, user] = await Promise.all([
      this.subjects.find({ where: { teacherId: userId } }),
      this.documents.find({ where: { teacherId: userId }, order: { uploadedAt: 'ASC' } }),
      this.references.find({ where: { teacherId: userId }, order: { createdAt: 'ASC' } }),
      this.badges.find({ where: { teacherId: userId, revokedAt: IsNull() } }),
      this.currentSafetyDeclaration(userId),
      this.hasKycConsent(userId),
      this.users.findOne({ where: { id: userId } }),
    ]);

    const meta = await this.loadSubjectMeta(subjectsRaw.map((s) => s.subjectId));
    const subjects = subjectsRaw.map((s) => toTeacherSubjectDto(s, meta.get(s.subjectId)));

    let documents: TeacherDocumentDto[];
    if (withDownloadUrls) {
      documents = await Promise.all(
        docs.map(async (d) =>
          toTeacherDocumentDto(d, (await this.storage.getSignedDownloadUrl(d.fileUrl)).url),
        ),
      );
    } else {
      documents = docs.map((d) => toTeacherDocumentDto(d));
    }

    return {
      profile,
      user,
      subjects,
      documents,
      references: refs.map(toTeacherReferenceDto),
      badges: badges.map(toTeacherBadgeDto),
      safetyDeclaration: safety,
      kycConsentGranted: kyc,
    };
  }

  private async enrichPublic(profiles: TeacherProfile[]): Promise<PublicTeacherDto[]> {
    if (profiles.length === 0) {
      return [];
    }
    const ids = profiles.map((p) => p.userId);
    const [allSubjects, allBadges, users] = await Promise.all([
      this.subjects.find({ where: { teacherId: In(ids) } }),
      this.badges.find({ where: { teacherId: In(ids), revokedAt: IsNull() } }),
      this.users.find({ where: { id: In(ids) } }),
    ]);
    const meta = await this.loadSubjectMeta(allSubjects.map((s) => s.subjectId));
    const userMap = new Map(users.map((u) => [u.id, u]));
    const subjectsByTeacher = groupBy(allSubjects, (s) => s.teacherId);
    const badgesByTeacher = groupBy(allBadges, (b) => b.teacherId);

    const result: PublicTeacherDto[] = [];
    for (const profile of profiles) {
      const user = userMap.get(profile.userId);
      // Suspended / deactivated teachers drop out of discovery.
      if (!user || user.status !== 'active') {
        continue;
      }
      const subjects = (subjectsByTeacher.get(profile.userId) ?? []).map((s) =>
        toTeacherSubjectDto(s, meta.get(s.subjectId)),
      );
      const badges = (badgesByTeacher.get(profile.userId) ?? []).map(toTeacherBadgeDto);
      result.push(buildPublicTeacherDto(profile, user, subjects, badges));
    }
    return result;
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

  private async hasKycConsent(userId: string): Promise<boolean> {
    const consents = await this.consents.findForUser(userId);
    return consents.some(
      (c) => c.consentType === 'kyc_processing' && c.granted && !c.withdrawnAt,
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
