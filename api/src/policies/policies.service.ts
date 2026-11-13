import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { PolicyDocumentDto, PolicySummaryDto, PolicyType } from '@sua/shared';
import { POLICY_FILES, POLICY_TYPES, parsePolicyFile } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';

interface LoadedPolicy {
  title: string;
  /** The version the text itself declares, from its front matter. */
  declaredVersion: string;
  body: string;
}

/** The env var that sets each document's published version (named in the drift warning). */
const ENV_VAR: Record<PolicyType, string> = {
  terms: 'POLICY_VERSION_TERMS',
  privacy: 'POLICY_VERSION_PRIVACY',
  child_safety: 'POLICY_VERSION_CHILD_SAFETY',
};

/**
 * The name the privacy policy's processor table must use for each SMS gateway.
 *
 * `SMS_SENDER` is the one processor a deployment can swap by env — the gateway
 * receives a user's mobile number and the message text, so switching it makes
 * the published "Who we share data with" table untrue, silently. `log` sends
 * nothing and reaches no third party.
 */
const SMS_PROCESSOR_NAME: Record<string, string | null> = {
  log: null,
  hubtel: 'Hubtel',
  arkesel: 'Arkesel',
};

/**
 * Serves the legal documents users are asked to agree to.
 *
 * Two things were wrong before this existed: POLICY_VERSION_TERMS and
 * POLICY_VERSION_PRIVACY were stamped onto every consent record while the
 * documents they name did not exist anywhere, and both app stores reject an
 * "I agree to the Terms" flow with no way to read them. Consent recorded against
 * an unreadable document is not informed consent under Act 843.
 *
 * The text lives in docs/legal/*.md — plain files a lawyer can review and diff —
 * and is read at boot the same way the SQL schema is.
 */
@Injectable()
export class PoliciesService implements OnModuleInit {
  private readonly logger = new Logger('Policies');
  private readonly cache = new Map<PolicyType, LoadedPolicy>();

  constructor(private readonly config: AppConfigService) {}

  onModuleInit(): void {
    for (const type of POLICY_TYPES) {
      try {
        this.cache.set(type, this.load(type));
      } catch (err) {
        // Never block boot on this — an unreadable policy file must not take the
        // API down — but make it loud, because registration is quietly claiming
        // consent to a document nobody can read.
        this.logger.error(
          `could not load the ${type} policy: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    this.warnOnVersionDrift();
    this.warnOnUndisclosedProcessor();
  }

  /**
   * A deployment that sends SMS through a gateway the privacy policy does not
   * name is disclosing a user's number to an undisclosed processor — an Act 843
   * problem that no test can catch, because the code is correct and only the
   * CONFIG is out of step with the published text. Warn rather than refuse to
   * boot: taking the platform down would strand every user over a wording gap,
   * and the remedy (amend the table, bump the version, re-consent) is a
   * deliberate legal step, not something to force at 3am.
   */
  private warnOnUndisclosedProcessor(): void {
    const privacy = this.cache.get('privacy');
    if (!privacy) return;
    const amend =
      'amend the "Who we share data with" table and bump POLICY_VERSION_PRIVACY before ' +
      'running this in production';

    const gateway = this.config.env.SMS_SENDER;
    const name = SMS_PROCESSOR_NAME[gateway];
    if (name && !privacy.body.includes(name)) {
      this.logger.warn(
        `SMS_SENDER=${gateway} sends phone numbers to ${name}, which the published privacy ` +
          `policy does not name as a processor — ${amend}`,
      );
    }

    // Error reports are scrubbed of request headers, cookies, query strings and
    // IPs (observability/sentry.ts), but an exception message and stack trace
    // still leave the platform — and the policy does not name Sentry.
    if (this.config.env.SENTRY_DSN && !privacy.body.includes('Sentry')) {
      this.logger.warn(
        `SENTRY_DSN is set, so error reports go to Sentry, which the published privacy policy ` +
          `does not name as a processor — ${amend}`,
      );
    }
  }

  /**
   * The version stamped on consent records is the env var; the version in the
   * document's front matter is what the text says it is. If they disagree,
   * someone edited the wording without bumping the version — which means
   * consents point at the wrong text. That is an Act 843 problem, so say so.
   */
  private warnOnVersionDrift(): void {
    for (const type of POLICY_TYPES) {
      const doc = this.cache.get(type);
      if (!doc) continue;
      const stamped = this.versionFor(type);
      if (doc.declaredVersion && doc.declaredVersion !== stamped) {
        this.logger.warn(
          `${type} policy text declares version ${doc.declaredVersion} but records are stamped ${stamped} — bump ${ENV_VAR[type]} or fix the front matter`,
        );
      }
    }
  }

  private versionFor(type: PolicyType): string {
    switch (type) {
      case 'terms':
        return this.config.env.POLICY_VERSION_TERMS;
      case 'privacy':
        return this.config.env.POLICY_VERSION_PRIVACY;
      case 'child_safety':
        return this.config.env.POLICY_VERSION_CHILD_SAFETY;
    }
  }

  private load(type: PolicyType): LoadedPolicy {
    // __dirname: <repo>/api/src/policies (ts-node) or <repo>/api/dist/policies (built)
    const path = resolve(__dirname, '../../../docs/legal', POLICY_FILES[type]);
    // Same filename map and same front-matter parser the site builds from, so
    // the two can never publish different titles or versions of one document.
    return parsePolicyFile(readFileSync(path, 'utf8'), type);
  }

  list(): PolicySummaryDto[] {
    return POLICY_TYPES.filter((t) => this.cache.has(t)).map((type) => ({
      type,
      title: (this.cache.get(type) as LoadedPolicy).title,
      version: this.versionFor(type),
    }));
  }

  get(type: PolicyType): PolicyDocumentDto {
    const doc = this.cache.get(type);
    if (!doc) throw new NotFoundException('Policy not available');
    return { type, title: doc.title, version: this.versionFor(type), body: doc.body };
  }
}
