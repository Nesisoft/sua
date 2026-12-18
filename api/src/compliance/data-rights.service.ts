import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import type {
  AccountDeletionBlocker,
  AccountDeletionCheckDto,
  ConsentCoverageDto,
  ConsentGapDto,
  ConsentRecordDto,
  ConsentType,
  DataExportDto,
  EraseUserResponse,
  LessonLocationExportDto,
  OutdatedConsentGapDto,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import {
  Consent,
  Contract,
  Dispute,
  LedgerAccount,
  ParentProfile,
  Payment,
  Payout,
  PayoutPreference,
  Review,
  Session,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  User,
  UserDevice,
  Ward,
} from '../database/entities';
import { StorageService } from '../storage/storage.service';

/**
 * Act 843 data-subject rights (Phase 8): export (DSAR), right-to-erasure
 * (anonymize PII while preserving ledger/session/payment rows for financial
 * audit + safeguarding integrity), and consent coverage/withdrawal.
 */
@Injectable()
export class DataRightsService {
  private readonly logger = new Logger('DataRights');

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(TeacherProfile) private readonly teacherProfiles: Repository<TeacherProfile>,
    @InjectRepository(ParentProfile) private readonly parentProfiles: Repository<ParentProfile>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(Consent) private readonly consents: Repository<Consent>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(TeacherDocument) private readonly documents: Repository<TeacherDocument>,
    // Read-only, for the account-deletion guards. Registered directly rather than
    // importing WalletModule, which would close a cycle
    // (compliance → wallet → sessions → parents → compliance).
    @InjectRepository(LedgerAccount) private readonly ledgerAccounts: Repository<LedgerAccount>,
    @InjectRepository(Payout) private readonly payouts: Repository<Payout>,
    @InjectRepository(Dispute) private readonly disputes: Repository<Dispute>,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly dataSource: DataSource,
  ) {}

  // --- DSAR export ---

  async exportForUser(userId: string): Promise<DataExportDto> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const [teacherProfile, parentProfile, wards, consents, contracts, reviews] = await Promise.all([
      this.teacherProfiles.findOne({ where: { userId } }),
      this.parentProfiles.findOne({ where: { userId } }),
      this.wards.find({ where: { parentId: userId } }),
      this.consents.find({ where: { userId } }),
      this.contracts.find({ where: [{ parentId: userId }, { teacherId: userId }] }),
      this.reviews.find({ where: [{ parentId: userId }, { teacherId: userId }] }),
    ]);
    const contractIds = contracts.map((c) => c.id);
    const [sessions, payments] = await Promise.all([
      contractIds.length ? this.sessions.find({ where: { contractId: In(contractIds) } }) : Promise.resolve([]),
      contractIds.length ? this.payments.find({ where: { contractId: In(contractIds) } }) : Promise.resolve([]),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      user: {
        id: user.id,
        role: user.role,
        phoneE164: user.phoneE164,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        createdAt: user.createdAt.toISOString(),
      },
      // Never expose the Ghana Card ciphertext or blind index.
      teacherProfile: teacherProfile ? this.safeTeacherProfile(teacherProfile) : null,
      parentProfile: parentProfile ? { ...parentProfile } : null,
      wards: wards.map((w) => ({ ...w })),
      consents: consents.map(toConsentDto),
      sessions: sessions.map((s) => ({ id: s.id, status: s.status, scheduledStart: s.scheduledStart })),
      payments: payments.map((p) => ({ id: p.id, type: p.paymentType, status: p.status, amountMinor: p.amountMinor })),
      reviews: reviews.map((r) => ({ id: r.id, rating: r.rating, comment: r.comment })),
      // Scoped to contracts where this user is the PARENT: the coordinates are
      // the family's, so a tutor's export must never carry them even though
      // they are a party to the same contract.
      lessonLocations: contracts
        .filter(
          (c) =>
            c.parentId === userId &&
            (c.locationLat !== null || c.locationLabel || c.suggestedLocationLat !== null),
        )
        .map(
          (c): LessonLocationExportDto => ({
            contractId: c.id,
            latitude: c.locationLat,
            longitude: c.locationLng,
            label: c.locationLabel,
            // An outstanding tutor correction is a coordinate for this family's
            // home that Sua is holding, so it is theirs to see even though the
            // tutor wrote it.
            suggested:
              c.suggestedLocationLat !== null &&
              c.suggestedLocationLng !== null &&
              c.suggestedLocationAt !== null
                ? {
                    latitude: c.suggestedLocationLat,
                    longitude: c.suggestedLocationLng,
                    label: c.suggestedLocationLabel,
                    at: c.suggestedLocationAt.toISOString(),
                  }
                : null,
          }),
        ),
    };
  }

  // --- right to erasure (anonymize, preserve ledger) ---

  async eraseUser(userId: string, actorId: string): Promise<EraseUserResponse> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const documents = await this.documents.find({ where: { teacherId: userId } });
    // Collected inside the transaction, deleted after it commits — same shape
    // as the KYC objects above.
    const photoKeys: string[] = [];
    const anonymized: string[] = [];

    await this.dataSource.transaction(async (m) => {
      // users: keep a non-PII tombstone in phone (UNIQUE + the table's not-null check).
      await m.update(
        User,
        { id: userId },
        { fullName: null, email: null, phoneE164: `erased:${userId}`, status: 'deactivated' },
      );
      anonymized.push('user');

      const tp = await m.findOne(TeacherProfile, { where: { userId } });
      if (tp) {
        // A profile photo is a picture of this person's face, so erasure has to
        // reach the OBJECT as well as the column — the same gap that was closed
        // for KYC documents below, and for contracts.location_* and
        // meeting_link before that. Both keys go: the approved one families saw
        // and any still waiting on a reviewer.
        if (tp.photoKey) photoKeys.push(tp.photoKey);
        if (tp.pendingPhotoKey) photoKeys.push(tp.pendingPhotoKey);
        await m.update(
          TeacherProfile,
          { userId },
          {
            ghanaCardNumber: null,
            ghanaCardBlindIndex: null,
            bio: null,
            photoKey: null,
            photoContentType: null,
            pendingPhotoKey: null,
            pendingPhotoContentType: null,
            pendingPhotoAt: null,
            photoReviewNote: null,
            serviceGeohash5: null,
          },
        );
        anonymized.push('teacher_profile');
      }
      const pp = await m.findOne(ParentProfile, { where: { userId } });
      if (pp) {
        await m.update(
          ParentProfile,
          { userId },
          { addressLine: null, city: null, region: null, addressGeohash5: null },
        );
        anonymized.push('parent_profile');
      }
      // wards (minors' PII)
      const wardCount = await m.count(Ward, { where: { parentId: userId } });
      if (wardCount > 0) {
        await m.update(Ward, { parentId: userId }, { fullName: '[erased]', schoolName: null, classLabel: null, age: null });
        anonymized.push('wards');
      }
      // third-party referee PII
      const refCount = await m.count(TeacherReference, { where: { teacherId: userId } });
      if (refCount > 0) {
        await m.update(TeacherReference, { teacherId: userId }, { refName: '[erased]', refPhone: '[erased]' });
        anonymized.push('teacher_references');
      }
      // The lesson location is a precise home coordinate — the most sensitive
      // thing a parent gives us, and the Privacy Policy promises it is deleted
      // when they delete their account. Scrubbing the address on their profile
      // is not enough: the pin lives on every contract they booked.
      const located = await m.count(Contract, {
        where: [
          { parentId: userId, locationLat: Not(IsNull()) },
          { parentId: userId, locationLabel: Not(IsNull()) },
          // An outstanding tutor correction is a second precise coordinate for
          // the same home. Leaving it behind would delete the pin and keep a
          // copy of it one column over.
          { parentId: userId, suggestedLocationLat: Not(IsNull()) },
        ],
      });
      if (located > 0) {
        await m.update(
          Contract,
          { parentId: userId },
          {
            locationLat: null,
            locationLng: null,
            locationLabel: null,
            suggestedLocationLat: null,
            suggestedLocationLng: null,
            suggestedLocationLabel: null,
            suggestedLocationBy: null,
            suggestedLocationAt: null,
          },
        );
        anonymized.push('contract_locations');
      }
      // A tutor's standing meeting room is very often their PERSONAL room
      // (a named Zoom/Meet URL), so it is their data on someone else's contract
      // — the mirror image of the lesson location above, one column over.
      // Scoped by teacherId for the same reason that one is scoped by parentId.
      // A room SUA created (migration 0020) keeps its `meeting_space`: with no
      // link left the room sweep closes it at Google within 15 minutes, so the
      // erased tutor's families stop being able to meet in it.
      const rooms = await m.count(Contract, {
        where: { teacherId: userId, meetingLink: Not(IsNull()) },
      });
      if (rooms > 0) {
        await m.update(
          Contract,
          { teacherId: userId },
          { meetingLink: null, meetingLinkSetAt: null },
        );
        anonymized.push('contract_meeting_links');
      }
      // A correction this tutor proposed, still awaiting the family's answer.
      // It is their action on someone else's contract — the same mirror-image
      // case as the meeting room above — and it must go for two reasons: it
      // records something they did, and a pending suggestion from a deleted
      // account must not stay actionable in a family's app.
      //
      // The WHOLE suggestion is cleared, not just the author. That is forced by
      // `contracts_suggested_location_attributed`: coordinates without an author
      // violate the CHECK, so nulling only `by` would fail the update. The
      // constraint and the right answer happen to coincide.
      const suggestions = await m.count(Contract, {
        where: { teacherId: userId, suggestedLocationLat: Not(IsNull()) },
      });
      if (suggestions > 0) {
        await m.update(
          Contract,
          { teacherId: userId },
          {
            suggestedLocationLat: null,
            suggestedLocationLng: null,
            suggestedLocationLabel: null,
            suggestedLocationBy: null,
            suggestedLocationAt: null,
          },
        );
        anonymized.push('contract_location_suggestions');
      }
      // The tutor's saved mobile money number. Each payout row keeps the number
      // it was sent to (an accounting record), but the saved preference is just
      // their number, and nothing needs it once the account is gone.
      const prefs = await m.update(
        PayoutPreference,
        { teacherId: userId, momoNumber: Not(IsNull()) },
        { momoNumber: null, autoWithdraw: false },
      );
      if ((prefs.affected ?? 0) > 0) anonymized.push('payout_preferences');
      // KYC document rows (objects deleted after commit)
      if (documents.length > 0) {
        await m.delete(TeacherDocument, { teacherId: userId });
        anonymized.push('teacher_documents');
      }
      // The account's phones. A push token identifies the person's device, and
      // keeping it leaves that phone registered to an account that no longer
      // exists. The users row is anonymised rather than deleted, so ON DELETE
      // CASCADE never fires: this has to be said out loud.
      const devices = await m.delete(UserDevice, { userId });
      if ((devices.affected ?? 0) > 0) anonymized.push('user_devices');
      // withdraw any live consents
      await m.update(
        Consent,
        { userId, withdrawnAt: IsNull() },
        { withdrawnAt: new Date() },
      );
    });

    // Best-effort delete of the KYC and profile-photo objects (outside the DB
    // transaction).
    for (const doc of documents) {
      try {
        await this.storage.deleteObject(doc.fileUrl);
      } catch (err) {
        this.logger.warn(`failed to delete KYC object ${doc.fileUrl}: ${(err as Error).message}`);
      }
    }
    for (const key of photoKeys) {
      try {
        await this.storage.deleteObject(key);
      } catch (err) {
        this.logger.warn(`failed to delete photo object ${key}: ${(err as Error).message}`);
      }
    }

    await this.audit.record({
      actorId,
      action: 'compliance.user_erased',
      entityType: 'users',
      entityId: userId,
      changes: { anonymized },
    });
    return { userId, erased: true, anonymized, anonymizedAt: new Date().toISOString() };
  }

  // --- self-serve account deletion (Apple 5.1.1(v) / Play data-deletion) ---

  /** Contract states that still bind the parties (a live obligation). */
  private static readonly LIVE_CONTRACT_STATUSES = ['pending', 'trial', 'active', 'suspended'];
  private static readonly OPEN_DISPUTE_STATUSES = ['open', 'evidence_gathering', 'under_review'];

  /** 404 for an id that names no account. */
  async assertUserExists(userId: string): Promise<void> {
    if (!(await this.users.existsBy({ id: userId }))) {
      throw new NotFoundException('User not found');
    }
  }

  /**
   * Pre-flight: can this user delete their account right now? Blockers are
   * outstanding obligations (live contracts, unwithdrawn earnings, in-flight
   * payouts, open disputes) — refusing is always the safe direction, since
   * erasure is irreversible and must never strand money.
   */
  async checkAccountDeletion(userId: string): Promise<AccountDeletionCheckDto> {
    const blockers: AccountDeletionBlocker[] = [];

    const contracts = await this.contracts.find({
      where: [{ parentId: userId }, { teacherId: userId }],
      select: { id: true, status: true },
    });
    const liveContracts = contracts.filter((c) =>
      DataRightsService.LIVE_CONTRACT_STATUSES.includes(c.status),
    );
    if (liveContracts.length > 0) {
      blockers.push({
        code: 'live_contracts',
        resolution: 'you',
        count: liveContracts.length,
        message:
          liveContracts.length === 1
            ? 'You have 1 active tutoring contract. End it before deleting your account.'
            : `You have ${liveContracts.length} active tutoring contracts. End them before deleting your account.`,
      });
    }

    const wallet = await this.ledgerAccounts.findOne({
      where: { accountType: 'teacher_wallet', ownerId: userId },
    });
    if (wallet && wallet.balanceMinor > 0) {
      blockers.push({
        code: 'wallet_balance',
        resolution: 'you',
        amountMinor: wallet.balanceMinor,
        message: 'You still have earnings in your wallet. Withdraw them before deleting your account.',
      });
    }

    const pendingPayouts = await this.payouts.count({
      where: { teacherId: userId, status: In(['requested', 'processing']) },
    });
    if (pendingPayouts > 0) {
      blockers.push({
        code: 'pending_payouts',
        // Nothing to do but wait — a transfer settles or fails on its own.
        resolution: 'waiting',
        count: pendingPayouts,
        message: 'A withdrawal is still being processed. Try again once it completes.',
      });
    }

    const contractIds = contracts.map((c) => c.id);
    const open = contractIds.length
      ? await this.disputes.find({
          where: {
            contractId: In(contractIds),
            status: In(DataRightsService.OPEN_DISPUTE_STATUSES),
          },
        })
      : [];
    if (open.length > 0) {
      // Withdrawing is raiser-only (`DisputesService.withdraw` 403s anyone else)
      // and nothing times a dispute out, so one the OTHER party opened is not
      // something this person can clear at all — only an admin ruling or an
      // admin erasure ends it. Saying "resolve this" to them would be a lie.
      const mine = open.filter((d) => d.raisedBy === userId).length;
      const theirs = open.length - mine;
      blockers.push({
        code: 'open_disputes',
        resolution: theirs > 0 ? 'support' : 'you',
        count: open.length,
        message:
          theirs > 0
            ? 'There is an unresolved dispute on one of your arrangements. Only Sua can close it, so get in touch and we will finish deleting your account for you.'
            : 'You have an unresolved dispute. Withdraw it, or wait for it to be settled, before deleting your account.',
      });
    }

    return { canDelete: blockers.length === 0, blockers };
  }

  /**
   * Delete my own account = the same anonymize-and-preserve-ledger erasure the
   * admin path runs, gated on {@link checkAccountDeletion}. The user is the
   * actor in the audit trail. `status='deactivated'` means the JWT guard
   * rejects every existing token immediately, so this also signs them out.
   */
  async deleteOwnAccount(userId: string): Promise<EraseUserResponse> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'admin' || user.role === 'super_admin') {
      // Admins are provisioned out-of-band; removing one is another admin's job.
      throw new ForbiddenException('Admin accounts cannot be self-deleted');
    }

    const check = await this.checkAccountDeletion(userId);
    if (!check.canDelete) {
      throw new ConflictException({
        message: 'Account cannot be deleted yet',
        blockers: check.blockers,
      });
    }
    return this.eraseUser(userId, userId);
  }

  // --- consent coverage + withdrawal ---

  /**
   * The published version each versioned consent is measured against.
   *
   * Mirrors what the capture sites stamp — EVERY consent type against its own
   * env var. Keep this in lock-step with those call sites, or coverage measures
   * against text nobody was ever shown.
   *
   * `kyc_processing` has its own version rather than borrowing the Privacy
   * Policy's. It used to borrow it, so the 2026-09-10 revision — which changed
   * the lesson-location disclosure and said nothing about Ghana Cards — marked
   * every existing tutor's KYC consent superseded, with no flow anywhere to
   * renew it. Act 843 consent is specific to a PURPOSE; "you may process my
   * national ID to verify who I am" does not lapse because an unrelated section
   * of the notice was rewritten. See POLICY_VERSION_KYC_PROCESSING.
   */
  private currentConsentVersions(): Partial<Record<ConsentType, string>> {
    return {
      terms: this.config.env.POLICY_VERSION_TERMS,
      privacy: this.config.env.POLICY_VERSION_PRIVACY,
      kyc_processing: this.config.env.POLICY_VERSION_KYC_PROCESSING,
      child_data: this.config.env.POLICY_VERSION_CHILD_DATA,
    };
  }

  /**
   * Who is covered by the CURRENT policy — not merely who once ticked a box.
   *
   * A consent row is stamped with the version of the document it was given
   * against, so after a material revision (the 2026-09-10 one, say) an old row
   * is a record of agreement to text that no longer describes what we do. Under
   * Act 843 that is not live consent, and a coverage report that ignores the
   * version reports full coverage at exactly the moment nobody is covered.
   */
  async consentCoverage(): Promise<ConsentCoverageDto> {
    const users = (await this.users.find()).filter(
      (u) => u.role === 'parent' || u.role === 'teacher',
    );
    const allConsents = await this.consents.find();
    // Per user, per type: the newest version they actually agreed to. Versions
    // are ISO dates, so the lexical max is the latest — taken rather than the
    // newest ROW, since consent rows are appended and a backfill inserted out
    // of order must not read as a downgrade (same rule as ReconsentService).
    const acceptedByUser = new Map<string, Map<string, string>>();
    // `child_data` is judged PER CHILD, not per parent: a consent row names the
    // child it was given for. Taking the parent's max across all their children
    // reported a parent who added one child before a revision and one after as
    // fully covered, while the first child had no current consent behind it.
    const acceptedByWard = new Map<string, string>();
    for (const c of allConsents) {
      if (!c.granted || c.withdrawnAt) continue;
      if (c.consentType === 'child_data') {
        if (!c.onBehalfOfWard) continue;
        const seen = acceptedByWard.get(c.onBehalfOfWard);
        if (!seen || c.policyVersion > seen) acceptedByWard.set(c.onBehalfOfWard, c.policyVersion);
        continue;
      }
      const byType = acceptedByUser.get(c.userId) ?? new Map<string, string>();
      const seen = byType.get(c.consentType);
      if (!seen || c.policyVersion > seen) byType.set(c.consentType, c.policyVersion);
      acceptedByUser.set(c.userId, byType);
    }
    const wardIdsByParent = new Map<string, string[]>();
    for (const w of await this.wards.find()) {
      wardIdsByParent.set(w.parentId, [...(wardIdsByParent.get(w.parentId) ?? []), w.id]);
    }

    const currentVersions = this.currentConsentVersions();
    const gaps: ConsentGapDto[] = [];
    for (const u of users) {
      const accepted = acceptedByUser.get(u.id) ?? new Map<string, string>();
      const required: ConsentType[] = ['terms', 'privacy'];
      if (u.role === 'teacher') required.push('kyc_processing');
      const wardIds = u.role === 'parent' ? (wardIdsByParent.get(u.id) ?? []) : [];
      if (wardIds.length > 0) {
        required.push('child_data');
        // The parent's child_data standing is their WEAKEST child's: missing if
        // any child has none, otherwise the oldest version across their children.
        const perChild = wardIds.map((id) => acceptedByWard.get(id));
        if (perChild.every((v): v is string => v !== undefined)) {
          accepted.set('child_data', [...perChild].sort()[0]!);
        } else {
          accepted.delete('child_data');
        }
      }

      const missing: ConsentType[] = [];
      const outdated: OutdatedConsentGapDto[] = [];
      for (const type of required) {
        const acceptedVersion = accepted.get(type);
        if (!acceptedVersion) {
          missing.push(type);
          continue;
        }
        const current = currentVersions[type];
        // Strictly OLDER than what is published, not merely different. Versions
        // are ISO dates and sort lexicographically (the convention used above
        // and in ReconsentService), so `<` is "superseded". An exact-equality
        // test reported a consent given against a NEWER version as outdated —
        // which happens whenever a version is rolled back, and happened to every
        // tutor onboarded after 2026-09-10 the moment kyc_processing got its own
        // (older) version. Being ahead of the published text is not a gap.
        if (current && acceptedVersion < current) outdated.push({ type, acceptedVersion });
      }
      if (missing.length || outdated.length) {
        gaps.push({ userId: u.id, role: u.role, missing, outdated });
      }
    }
    return { totalChecked: users.length, currentVersions, gaps };
  }

  async withdrawConsent(userId: string, type: ConsentType): Promise<{ withdrawn: number }> {
    const res = await this.consents.update(
      { userId, consentType: type, withdrawnAt: IsNull() },
      { withdrawnAt: new Date() },
    );
    const withdrawn = res.affected ?? 0;
    // Only a withdrawal that happened is recorded. A second tap, or a type this
    // user never consented to, changes nothing — and an audit row saying it was
    // withdrawn would be a record of something that did not occur.
    if (withdrawn > 0) {
      await this.audit.record({
        actorId: userId,
        action: 'compliance.consent_withdrawn',
        entityType: 'consents',
        entityId: userId,
        changes: { consentType: type, rows: withdrawn },
      });
    }
    return { withdrawn };
  }

  private safeTeacherProfile(tp: TeacherProfile): Record<string, unknown> {
    const { ghanaCardNumber, ghanaCardBlindIndex, ...safe } = tp;
    void ghanaCardNumber;
    void ghanaCardBlindIndex;
    return safe;
  }
}

function toConsentDto(c: Consent): ConsentRecordDto {
  return {
    consentType: c.consentType,
    policyVersion: c.policyVersion,
    granted: c.granted,
    onBehalfOfWard: c.onBehalfOfWard,
    grantedAt: c.grantedAt.toISOString(),
    withdrawnAt: c.withdrawnAt ? c.withdrawnAt.toISOString() : null,
  };
}
