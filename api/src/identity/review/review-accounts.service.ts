import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import { SYSTEM_SENTINEL_USER_ID } from '@sua/shared';
import { AuditService } from '../../common/audit.service';
import { AppConfigService } from '../../config/app-config.service';
import { AuditLog, User } from '../../database/entities';
import { reviewCodeIssue } from './review-code';

/** The audit-log entity type that marks a store-review demo account. */
export const REVIEW_ACCOUNT_ENTITY = 'review_account';
export const REVIEW_ACCOUNT_MARKED = 'review.account_marked';

/** How long the set of review accounts is cached in memory. */
const CACHE_MS = 30_000;

/**
 * Store-review demo accounts (decision 2026-12).
 *
 * Apple and Google test from abroad and cannot receive an SMS sent to a Ghanaian
 * number, so a demo account signs in with a fixed code instead (APP_REVIEW_CODE).
 *
 * WHICH accounts are demo accounts is recorded in `audit_log`, one row per
 * account, written only by the `review:accounts` command. The schema has no
 * column for it, and an audit row is also the record of who set it up and when
 * (the same pattern as the payout switch). Being marked does two things:
 *
 *  - the fixed code works for that account, and for no other. Listing a real
 *    person's number by mistake therefore cannot open their account: the code
 *    only ever applies to an account the command itself created.
 *  - the account is walled off from real users. A demo tutor never appears in a
 *    real family's search and cannot be booked by one; a demo parent sees only
 *    demo tutors and cannot book a real one (TeachersService, BookingService).
 *
 * There is deliberately no "unmark": a demo tutor that lost its mark would drop
 * straight into real families' search. The command closes a demo account by
 * erasing it instead.
 */
@Injectable()
export class ReviewAccountsService implements OnModuleInit {
  private readonly logger = new Logger(ReviewAccountsService.name);
  private cache: { ids: Set<string>; at: number } | null = null;

  constructor(
    @InjectRepository(AuditLog) private readonly auditRows: Repository<AuditLog>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    const issue = reviewCodeIssue(this.rawCode(), this.config.env.OTP_LENGTH);
    if (issue) {
      this.logger.warn(`Store-review sign-in is OFF: ${issue}`);
    } else if (this.code()) {
      this.logger.log('Store-review sign-in is on for the accounts review:accounts created.');
    }
  }

  private rawCode(): string {
    return (this.config.env.APP_REVIEW_CODE ?? '').trim();
  }

  /** The usable review code, or null when review sign-in is off. */
  private code(): string | null {
    const code = this.rawCode();
    if (!code || reviewCodeIssue(code, this.config.env.OTP_LENGTH)) return null;
    return code;
  }

  /** Every account ever marked as a demo account. Small, and cached briefly. */
  async ids(): Promise<Set<string>> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.ids;
    const rows = await this.auditRows.find({
      select: { entityId: true },
      where: { entityType: REVIEW_ACCOUNT_ENTITY, action: REVIEW_ACCOUNT_MARKED },
    });
    const ids = new Set(rows.map((r) => r.entityId).filter((id): id is string => !!id));
    this.cache = { ids, at: Date.now() };
    return ids;
  }

  async isReviewAccount(userId: string): Promise<boolean> {
    return (await this.ids()).has(userId);
  }

  /**
   * The fixed code to issue instead of an SMS, or null to send a real one.
   *
   * Null unless review sign-in is configured AND the number belongs to a marked
   * account, so a real person's number always gets a real SMS.
   */
  async signInCodeFor(phoneE164: string): Promise<string | null> {
    const code = this.code();
    if (!code) return null;
    const user = await this.users.findOne({ where: { phoneE164 }, select: { id: true } });
    if (!user) return null;
    return (await this.isReviewAccount(user.id)) ? code : null;
  }

  /** Mark an account as a demo account. Idempotent. */
  async mark(userId: string, manager?: EntityManager): Promise<void> {
    if (await this.isReviewAccount(userId)) return;
    await this.audit.record(
      {
        actorId: SYSTEM_SENTINEL_USER_ID,
        action: REVIEW_ACCOUNT_MARKED,
        entityType: REVIEW_ACCOUNT_ENTITY,
        entityId: userId,
      },
      manager,
    );
    this.cache = null;
  }

  /**
   * Whether a parent and a tutor are on the same side of the wall: both demo
   * accounts, or both real ones.
   */
  async sameSide(a: string, b: string): Promise<boolean> {
    const ids = await this.ids();
    return ids.has(a) === ids.has(b);
  }
}
