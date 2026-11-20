import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  POLICY_TITLES,
  RECONSENT_POLICY_TYPES,
  type ConsentStatusDto,
  type OutdatedConsentDto,
  type OutdatedConsentWardDto,
  type ReconsentPolicyType,
  type ReacceptConsentsRequest,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { Consent, Ward } from '../database/entities';
import { ConsentService, type RecordConsentInput } from './consent.service';

/** Versions are ISO dates, so the lexical max is the latest. */
function latest(versions: string[]): string | null {
  return versions.length ? [...versions].sort().pop()! : null;
}

/**
 * Strictly OLDER than what is published — never merely different. `!accepted`
 * is load-bearing: `null < x` is not "behind" in JS, so swapping the test for a
 * bare `<` would mark everyone who never consented as up to date.
 */
function isBehind(accepted: string | null, current: string): boolean {
  return !accepted || accepted < current;
}

function firstName(full: string | null): string {
  return (full ?? '').trim().split(/\s+/)[0] || 'Your child';
}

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
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    private readonly consent: ConsentService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /** The published version a fresh acceptance is stamped with. */
  private currentVersion(type: ReconsentPolicyType): string {
    const env = this.config.env;
    switch (type) {
      case 'terms':
        return env.POLICY_VERSION_TERMS;
      case 'privacy':
        return env.POLICY_VERSION_PRIVACY;
      case 'child_data':
        return env.POLICY_VERSION_CHILD_DATA;
    }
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

      if (type === 'child_data') {
        const children = await this.childrenBehind(userId, rows, current);
        if (children.length > 0) {
          const accepted = children
            .map((c) => c.acceptedVersion)
            .filter((v): v is string => v !== null);
          outdated.push({
            type,
            title: POLICY_TITLES[type],
            currentVersion: current,
            // The newest text this parent agreed to for any of these children, so
            // "read the version you agreed to" has something to compare against.
            acceptedVersion: latest(accepted),
            wards: children,
          });
        }
        continue;
      }

      // Taking the max rather than the newest row matters: consent rows are
      // appended, and an out-of-order backfill must not look like a downgrade.
      const mine = latest(rows.filter((r) => r.consentType === type).map((r) => r.policyVersion));

      // This MUST match `consentCoverage`'s test or the gate and the admin report
      // disagree about the same rows. An exact-equality test here was worse than
      // a wrong report: `mine` is the lexical MAX of accepted versions and
      // `reaccept` stamps the CURRENT one, so if an env var is ever rolled back
      // or mistyped lower, accepting writes an older row, the max does not move,
      // the user is still outdated — and this gate REPLACES THE ENTIRE APP. It
      // could never be cleared.
      if (isBehind(mine, current)) {
        outdated.push({
          type,
          // The static title, not the loaded document's. Reading the file here
          // meant one that failed to load made this throw a 404 for exactly the
          // users who are outstanding — and the app's gate fails OPEN on an
          // error, so the people who had to re-accept were the ones let through.
          title: POLICY_TITLES[type],
          currentVersion: current,
          acceptedVersion: mine,
        });
      }
    }

    return { upToDate: outdated.length === 0, outdated };
  }

  /**
   * The children whose `child_data` consent is behind `current`, oldest child
   * first. Consent is judged PER CHILD: a consent row names the child it was
   * given for, so a parent who added one child before a revision and one after
   * is outstanding for the first child only. Only parents have children, so for
   * anyone else this is one indexed query that returns nothing.
   */
  private async childrenBehind(
    userId: string,
    rows: Consent[],
    current: string,
  ): Promise<OutdatedConsentWardDto[]> {
    const children = await this.wards.find({
      where: { parentId: userId },
      order: { createdAt: 'ASC' },
    });
    const behind: OutdatedConsentWardDto[] = [];
    for (const child of children) {
      const accepted = latest(
        rows
          .filter((r) => r.consentType === 'child_data' && r.onBehalfOfWard === child.id)
          .map((r) => r.policyVersion),
      );
      if (isBehind(accepted, current)) {
        behind.push({ wardId: child.id, firstName: firstName(child.fullName), acceptedVersion: accepted });
      }
    }
    return behind;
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

    // One row per document — and for `child_data`, one row per child it covers,
    // naming that child. A single parent-level row would say nothing about which
    // child the agreement was for, which is the whole point of the column.
    const inputs: RecordConsentInput[] = outdated.flatMap((o): RecordConsentInput[] =>
      o.type === 'child_data'
        ? (o.wards ?? []).map((w) => ({
            userId,
            consentType: o.type,
            policyVersion: o.currentVersion,
            sourceIp: sourceIp ?? null,
            onBehalfOfWard: w.wardId,
          }))
        : [{ userId, consentType: o.type, policyVersion: o.currentVersion, sourceIp: sourceIp ?? null }],
    );

    // The acceptance and its audit row commit together, so a failure part-way
    // cannot leave some children covered and the record saying none were.
    await this.consents.manager.transaction(async (manager) => {
      await this.consent.recordMany(inputs, manager);
      await this.audit.record(
        {
          actorId: userId,
          action: 'user.consents_reaccepted',
          entityType: 'users',
          entityId: userId,
          changes: {
            accepted: outdated.map((o) => ({
              type: o.type,
              from: o.acceptedVersion,
              to: o.currentVersion,
              ...(o.wards ? { children: o.wards.length } : {}),
            })),
          },
        },
        manager,
      );
    });

    return this.status(userId);
  }
}
