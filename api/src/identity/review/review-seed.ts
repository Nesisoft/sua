import type { INestApplicationContext } from '@nestjs/common';
import { DataSource, In, type EntityManager } from 'typeorm';
import {
  activeFeeRule,
  activePricingBand,
  encodeGeohash,
  SYSTEM_SENTINEL_USER_ID,
  type TeacherAvailabilityWindow,
} from '@sua/shared';
import { DataRightsService } from '../../compliance/data-rights.service';
import { AppConfigService } from '../../config/app-config.service';
import {
  Consent,
  CurriculumLevel,
  FeeRule,
  ParentProfile,
  PricingBand,
  TeacherBadge,
  TeacherProfile,
  User,
  VerificationReview,
  Ward,
} from '../../database/entities';
import { ParentsService } from '../../parents/parents.service';
import { TeachersService } from '../../teachers/teachers.service';
import { LedgerService } from '../../wallet/ledger.service';
import { GHANA_E164 } from '../dto/request-otp.dto';
import { ReviewAccountsService } from './review-accounts.service';

/**
 * Creates and refreshes the store-review demo accounts (decision 2026-12).
 *
 * The data is plainly made up, with "Demo" as every surname, because reviewers read it
 * (and Home titles itself after the surname: "The Demo home").
 * The tutor is approved without documents on purpose: nobody real ever sees this
 * account (ReviewAccountsService walls it off), and a reviewer has to be able to
 * use the tutor app the way an approved tutor does.
 *
 * Re-runnable: it creates what is missing and tops up what a reviewer used up
 * (the booking credit, a deleted child), and never touches anything else.
 */

export const DEMO_TUTOR_NAME = 'Kofi Demo';
export const DEMO_PARENT_NAME = 'Akua Demo';
export const DEMO_CHILD_NAME = 'Esi Demo';

/** Independence Square, Accra: a real area, so distances show in search. */
const ACCRA = encodeGeohash(5.5466, -0.1919);

/** The levels the demo tutor teaches, by catalogue code, in order of preference. */
const DEMO_LEVEL_CODES = ['JHS', 'SHS'];

/** Monday to Saturday, 8am to 8pm, so a reviewer can book almost any slot. */
const DEMO_WINDOWS: TeacherAvailabilityWindow[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  startTime: '08:00',
  endTime: '20:00',
}));

/** Enough booking credit for this many bookings at the highest booking fee. */
const CREDIT_BOOKINGS = 5;

export type ReviewRole = 'parent' | 'teacher';

export interface SeededAccount {
  role: ReviewRole;
  phoneE164: string;
  userId: string;
  created: boolean;
}

export class ReviewSeedError extends Error {}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export class ReviewAccountsSeeder {
  private readonly ds: DataSource;
  private readonly review: ReviewAccountsService;
  private readonly teachers: TeachersService;
  private readonly parents: ParentsService;
  private readonly ledger: LedgerService;
  private readonly config: AppConfigService;
  private readonly dataRights: DataRightsService;

  constructor(app: INestApplicationContext) {
    this.ds = app.get(DataSource);
    this.review = app.get(ReviewAccountsService);
    this.teachers = app.get(TeachersService);
    this.parents = app.get(ParentsService);
    this.ledger = app.get(LedgerService);
    this.config = app.get(AppConfigService);
    this.dataRights = app.get(DataRightsService);
  }

  /** Create or refresh the demo tutor and/or demo parent. Tutor first: the child's class depends on it. */
  async seed(opts: { tutorPhone?: string; parentPhone?: string }): Promise<SeededAccount[]> {
    const out: SeededAccount[] = [];
    let levelIds: number[] = [];
    if (opts.tutorPhone) {
      const tutor = await this.account(opts.tutorPhone, 'teacher', DEMO_TUTOR_NAME);
      await this.currentConsents(tutor.userId);
      levelIds = await this.seedTutor(tutor.userId);
      out.push(tutor);
    }
    if (opts.parentPhone) {
      const parent = await this.account(opts.parentPhone, 'parent', DEMO_PARENT_NAME);
      await this.currentConsents(parent.userId);
      if (levelIds.length === 0) levelIds = await this.demoLevelIds();
      await this.seedParent(parent.userId, levelIds[0]);
      out.push(parent);
    }
    return out;
  }

  /** Every demo account, for `--list`. */
  async list(): Promise<User[]> {
    const ids = [...(await this.review.ids())];
    if (ids.length === 0) return [];
    return this.ds.getRepository(User).find({ where: { id: In(ids) }, order: { createdAt: 'ASC' } });
  }

  /**
   * Close a demo account: erase it, exactly as a user's own deletion would. It
   * stays marked, so it can never surface in real families' search, and its
   * number is free for the next run to create a fresh one.
   */
  async remove(phoneE164: string): Promise<User> {
    const user = await this.ds.getRepository(User).findOne({ where: { phoneE164 } });
    if (!user) throw new ReviewSeedError(`No account uses ${phoneE164}.`);
    if (!(await this.review.isReviewAccount(user.id))) {
      throw new ReviewSeedError(`${phoneE164} is a real account, not a demo one. Nothing was changed.`);
    }
    await this.dataRights.eraseUser(user.id, SYSTEM_SENTINEL_USER_ID);
    return user;
  }

  // --- internals ------------------------------------------------------------

  /**
   * The demo account for a number: an existing demo account, or a new one created
   * and marked in ONE transaction, so a crash can never leave an unmarked account
   * behind for a later run to mistake for a real person's.
   */
  private async account(phoneE164: string, role: ReviewRole, fullName: string): Promise<SeededAccount> {
    if (!GHANA_E164.test(phoneE164)) {
      throw new ReviewSeedError(`${phoneE164} is not a Ghana number in the form +233XXXXXXXXX.`);
    }
    const existing = await this.ds.getRepository(User).findOne({ where: { phoneE164 } });
    if (existing) {
      if (!(await this.review.isReviewAccount(existing.id))) {
        throw new ReviewSeedError(
          `${phoneE164} already belongs to a real account. Use a number Nesisoft owns that nobody has signed up with.`,
        );
      }
      if (existing.role !== role) {
        throw new ReviewSeedError(`${phoneE164} is the demo ${existing.role}, not a ${role}.`);
      }
      if (existing.status !== 'active') {
        throw new ReviewSeedError(
          `The demo ${role} on ${phoneE164} is ${existing.status}. If a reviewer reported it, resolve the case in the admin console first.`,
        );
      }
      return { role, phoneE164, userId: existing.id, created: false };
    }
    const userId = await this.ds.transaction(async (m) => {
      const now = new Date();
      const user = await m.getRepository(User).save(
        m.getRepository(User).create({
          phoneE164,
          role,
          fullName,
          status: 'active',
          phoneVerifiedAt: now,
        }),
      );
      await this.review.mark(user.id, m);
      return user.id;
    });
    return { role, phoneE164, userId, created: true };
  }

  /**
   * Terms and Privacy at the versions in force, so a reviewer is not stopped by
   * the re-accept screen on a later run after a policy revision. Nobody real ever
   * holds this account, so there is no person whose consent this stands in for.
   */
  private async currentConsents(userId: string): Promise<void> {
    const m = this.ds.manager;
    await this.consentIfMissing(m, userId, 'terms', this.config.env.POLICY_VERSION_TERMS);
    await this.consentIfMissing(m, userId, 'privacy', this.config.env.POLICY_VERSION_PRIVACY);
  }

  private async consentIfMissing(
    m: EntityManager,
    userId: string,
    consentType: 'terms' | 'privacy',
    policyVersion: string,
  ): Promise<void> {
    const repo = m.getRepository(Consent);
    if (await repo.findOne({ where: { userId, consentType, policyVersion } })) return;
    await repo.save(repo.create({ userId, consentType, policyVersion }));
  }

  /** The demo levels that have a price band today, as catalogue ids. */
  private async demoLevelIds(): Promise<number[]> {
    const levels = await this.ds.getRepository(CurriculumLevel).find({ where: { code: In(DEMO_LEVEL_CODES) } });
    const bands = await this.ds.getRepository(PricingBand).find();
    const ids = DEMO_LEVEL_CODES.map((code) => levels.find((l) => l.code === code)?.id)
      .filter((id): id is number => id != null)
      .filter((id) => activePricingBand(bands, id, 'GHS', iso(new Date())));
    if (ids.length === 0) {
      throw new ReviewSeedError('No JHS or SHS level has a price band today. Set one up in the admin Catalog first.');
    }
    return ids;
  }

  private async seedTutor(userId: string): Promise<number[]> {
    const profile = await this.teachers.ensureProfile(userId);
    const profiles = this.ds.getRepository(TeacherProfile);
    await profiles.update(userId, {
      bio: 'A demo tutor for app review. Families never see this account.',
      capability: 'both',
      languages: ['English', 'Twi'],
      yearsExperience: 5,
      serviceGeohash5: ACCRA,
      acceptingBookings: true,
    });

    // Levels and rates: the middle of today's price band, rounded to GH₵5.
    const levelIds = await this.demoLevelIds();
    const bands = await this.ds.getRepository(PricingBand).find();
    await this.teachers.setLevels(userId, {
      levels: levelIds.map((levelId) => {
        const band = activePricingBand(bands, levelId, 'GHS', iso(new Date()))!;
        const mid = Math.round((band.minRateMinor + band.maxRateMinor) / 2 / 500) * 500;
        return { levelId, hourlyRateMinor: Math.min(band.maxRateMinor, Math.max(band.minRateMinor, mid)) };
      }),
    });
    await this.teachers.setAvailabilityWindows(userId, { windows: DEMO_WINDOWS });
    await this.teachers.signSafetyDeclaration(userId, {
      policyVersion: this.config.env.POLICY_VERSION_CHILD_SAFETY,
    });

    if (profile.verificationStatus !== 'approved') {
      await this.ds.transaction(async (m) => {
        await m.getRepository(TeacherProfile).update(userId, {
          verificationStatus: 'approved',
          approvedAt: new Date(),
          rejectedReason: null,
        });
        await m.getRepository(VerificationReview).save(
          m.getRepository(VerificationReview).create({
            teacherId: userId,
            reviewerId: SYSTEM_SENTINEL_USER_ID,
            fromStatus: profile.verificationStatus,
            toStatus: 'approved',
            note: 'Store-review demo account, approved by review:accounts without documents.',
          }),
        );
      });
    }
    const badges = this.ds.getRepository(TeacherBadge);
    const badge = await badges.findOne({ where: { teacherId: userId, badge: 'verified' } });
    if (!badge) {
      await badges.save(badges.create({ teacherId: userId, badge: 'verified', grantedBy: SYSTEM_SENTINEL_USER_ID }));
    } else if (badge.revokedAt) {
      await badges.update(badge.id, { revokedAt: null });
    }
    await this.ledger.ensureAccount('teacher_wallet', userId, 'GHS');
    return levelIds;
  }

  private async seedParent(userId: string, levelId: number): Promise<void> {
    await this.parents.ensureProfile(userId);
    // Booking credit pays the booking fee inside Sua, so a reviewer who books
    // never reaches a live card payment. It is the existing booking-credit
    // mechanism: no money moves and nothing is posted to the ledger.
    const rules = await this.ds.getRepository(FeeRule).find();
    const rule = activeFeeRule(rules, 'GHS');
    const credit = (rule?.bookingFeeMaxMinor ?? 20000) * CREDIT_BOOKINGS;
    const profiles = this.ds.getRepository(ParentProfile);
    const profile = await profiles.findOneOrFail({ where: { userId } });
    await profiles.update(userId, {
      addressGeohash5: ACCRA,
      city: profile.city ?? 'Accra',
      region: profile.region ?? 'Greater Accra',
      bookingFeeCreditMinor: Math.max(profile.bookingFeeCreditMinor, credit),
    });
    if ((await this.ds.getRepository(Ward).count({ where: { parentId: userId } })) === 0) {
      await this.parents.createWard(userId, {
        fullName: DEMO_CHILD_NAME,
        age: 13,
        levelId,
        schoolName: 'Demo School',
        acceptChildDataConsent: true,
      });
    }
  }
}
