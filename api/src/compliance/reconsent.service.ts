import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  POLICY_TITLES,
  RECONSENT_POLICY_TYPES,
  type ConsentStatusDto,
  type OutdatedConsentDto,
  type ReconsentPolicyType,
  type ReacceptConsentsRequest,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { Consent } from '../database/entities';
import { ConsentService } from './consent.service';

/**
 * Re-consent when a published legal document changes materially.
 *
 * The 2026-09-10 revision is why this exists. Sua now stores a lesson location
 * and shares phone numbers on a confirmed contract; the previous Privacy Policy
 * explicitly promised the opposite. Bumping the version alone would leave every
 * existing consent row pointing at text that no longer describes what happens to
 * that person's data — which is not consent in any meaningful sense, and not
 * defensible under Act 843.
 *
 * So the apps gate on this at launch: anyone whose accepted version is behind
 * the published one is shown what changed and must accept before continuing.
 *
 * A consent is stored per (type, version), never updated in place — the history
 * of what someone agreed to and when is the whole point of the record.
 */
@Injectable()
export class ReconsentService {
  constructor(
    @InjectRepository(Consent) private readonly consents: Repository<Consent>,
    private readonly consent: ConsentService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /** The published version a fresh acceptance is stamped with. */
  private currentVersion(type: ReconsentPolicyType): string {
    return type === 'terms'
      ? this.config.env.POLICY_VERSION_TERMS
      : this.config.env.POLICY_VERSION_PRIVACY;
  }

  async status(userId: string): Promise<ConsentStatusDto> {
    // Only live consents count. A withdrawn one is not an agreement, so a user
    // who withdrew privacy consent is treated as never having accepted it.
    const rows = await this.consents.find({
      where: { userId, withdrawnAt: IsNull(), granted: true },
    });

    const outdated: OutdatedConsentDto[] = [];
    for (const type of RECONSENT_POLICY_TYPES) {
      const current = this.currentVersion(type);
      const mine = rows
        .filter((r) => r.consentType === type)
        .map((r) => r.policyVersion)
        // Versions are ISO dates, so lexical ordering is chronological. Taking
        // the max rather than the newest row matters: consent rows are appended,
        // and an out-of-order backfill must not look like a downgrade.
        .sort()
        .pop();

      // Strictly OLDER than what is published — never merely different, and
      // `!mine` handles "never accepted" explicitly because `undefined < x` is
      // false in JS, not true. This MUST match `consentCoverage`'s test or the
      // gate and the admin report disagree about the same rows.
      //
      // An exact-equality test here was worse than a wrong report: `mine` is the
      // lexical MAX of accepted versions and `reaccept` stamps the CURRENT one,
      // so if an env var is ever rolled back or mistyped lower, accepting writes
      // an older row, the max does not move, the user is still outdated — and
      // this gate REPLACES THE ENTIRE APP. It could never be cleared.
      if (!mine || mine < current) {
        outdated.push({
          type,
          // The static title, not the loaded document's. Reading the file here
          // meant one that failed to load made this throw a 404 for exactly the
          // users who are outstanding — and the app's gate fails OPEN on an
          // error, so the people who had to re-accept were the ones let through.
          title: POLICY_TITLES[type],
          currentVersion: current,
          acceptedVersion: mine ?? null,
        });
      }
    }

    return { upToDate: outdated.length === 0, outdated };
  }

  /**
   * Accept the outstanding documents. Every outstanding type must be named:
   * agreeing to revised Terms but not the revised Privacy Policy is not a state
   * the product has, and silently accepting a subset would record consent the
   * user did not give.
   */
  async reaccept(
    userId: string,
    dto: ReacceptConsentsRequest,
    sourceIp?: string | null,
  ): Promise<ConsentStatusDto> {
    const { outdated } = await this.status(userId);
    if (outdated.length === 0) {
      // Idempotent: a double-tap or a retry after a dropped response is fine.
      return { upToDate: true, outdated: [] };
    }

    const asked = new Set(dto.types);
    const missing = outdated.filter((o) => !asked.has(o.type));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Please accept the updated ${missing.map((m) => m.title).join(' and ')} to continue.`,
      );
    }

    await this.consent.recordMany(
      outdated.map((o) => ({
        userId,
        consentType: o.type,
        policyVersion: o.currentVersion,
        sourceIp: sourceIp ?? null,
      })),
    );

    await this.audit.record({
      actorId: userId,
      action: 'user.consents_reaccepted',
      entityType: 'users',
      entityId: userId,
      changes: {
        accepted: outdated.map((o) => ({
          type: o.type,
          from: o.acceptedVersion,
          to: o.currentVersion,
        })),
      },
    });

    return this.status(userId);
  }
}
