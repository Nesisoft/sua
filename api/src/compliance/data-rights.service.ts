import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import type {
  AccountDeletionBlocker,
  AccountDeletionCheckDto,
  ConsentCoverageDto,
  ConsentGapDto,
  ConsentRecordDto,
  ConsentType,
  DataExportDto,
  EraseUserResponse,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import {
  Consent,
  Contract,
  Dispute,
  LedgerAccount,
  ParentProfile,
  Payment,
  Payout,
  Review,
  Session,
  TeacherDocument,
  TeacherProfile,
  TeacherReference,
  User,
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
    };
  }

  // --- right to erasure (anonymize, preserve ledger) ---

  async eraseUser(userId: string, actorId: string): Promise<EraseUserResponse> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const documents = await this.documents.find({ where: { teacherId: userId } });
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
        await m.update(
          TeacherProfile,
          { userId },
          {
            ghanaCardNumber: null,
            ghanaCardBlindIndex: null,
            bio: null,
            photoUrl: null,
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
      // KYC document rows (objects deleted after commit)
      if (documents.length > 0) {
        await m.delete(TeacherDocument, { teacherId: userId });
        anonymized.push('teacher_documents');
      }
      // withdraw any live consents
      await m.update(
        Consent,
        { userId, withdrawnAt: IsNull() },
        { withdrawnAt: new Date() },
      );
    });

    // Best-effort delete of the KYC objects (outside the DB transaction).
    for (const doc of documents) {
      try {
        await this.storage.deleteObject(doc.fileUrl);
      } catch (err) {
        this.logger.warn(`failed to delete KYC object ${doc.fileUrl}: ${(err as Error).message}`);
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
        count: pendingPayouts,
        message: 'A withdrawal is still being processed. Try again once it completes.',
      });
    }

    const contractIds = contracts.map((c) => c.id);
    const openDisputes = contractIds.length
      ? await this.disputes.count({
          where: {
            contractId: In(contractIds),
            status: In(DataRightsService.OPEN_DISPUTE_STATUSES),
          },
        })
      : 0;
    if (openDisputes > 0) {
      blockers.push({
        code: 'open_disputes',
        count: openDisputes,
        message: 'You have an unresolved dispute. It must be settled before your account can be deleted.',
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

  async consentCoverage(): Promise<ConsentCoverageDto> {
    const users = (await this.users.find()).filter(
      (u) => u.role === 'parent' || u.role === 'teacher',
    );
    const allConsents = await this.consents.find();
    const grantedByUser = new Map<string, Set<string>>();
    for (const c of allConsents) {
      if (!c.granted || c.withdrawnAt) continue;
      const set = grantedByUser.get(c.userId) ?? new Set<string>();
      set.add(c.consentType);
      grantedByUser.set(c.userId, set);
    }
    const parentWardCounts = new Map<string, number>();
    for (const w of await this.wards.find()) {
      parentWardCounts.set(w.parentId, (parentWardCounts.get(w.parentId) ?? 0) + 1);
    }

    const gaps: ConsentGapDto[] = [];
    for (const u of users) {
      const has = grantedByUser.get(u.id) ?? new Set<string>();
      const missing: ConsentType[] = [];
      if (!has.has('terms')) missing.push('terms');
      if (!has.has('privacy')) missing.push('privacy');
      if (u.role === 'teacher' && !has.has('kyc_processing')) missing.push('kyc_processing');
      if (u.role === 'parent' && (parentWardCounts.get(u.id) ?? 0) > 0 && !has.has('child_data')) {
        missing.push('child_data');
      }
      if (missing.length) gaps.push({ userId: u.id, role: u.role, missing });
    }
    return { totalChecked: users.length, gaps };
  }

  async withdrawConsent(userId: string, type: ConsentType): Promise<{ withdrawn: number }> {
    const res = await this.consents.update(
      { userId, consentType: type, withdrawnAt: IsNull() },
      { withdrawnAt: new Date() },
    );
    await this.audit.record({
      actorId: userId,
      action: 'compliance.consent_withdrawn',
      entityType: 'consents',
      entityId: userId,
      changes: { consentType: type },
    });
    return { withdrawn: res.affected ?? 0 };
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
