import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  SYSTEM_SENTINEL_USER_ID,
  type ChildSafetyRenewalDto,
  type ChildSafetyRenewalReportDto,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { AuditLog, SafetyDeclaration, TeacherProfile, User } from '../database/entities';
import { RedisService } from '../redis/redis.service';

/** The audit trail records when each version was first published. */
export const POLICY_PUBLICATION_ENTITY = 'policy_publication';
export const CHILD_SAFETY_PUBLISHED = 'policy.child_safety_published';

const DAY_MS = 86_400_000;
/** Long enough to outlive any grace period, so a reminder never repeats. */
const NOTICE_TTL_SECONDS = 120 * 86_400;

export interface ChildSafetyPublication {
  version: string;
  publishedAt: Date;
  deadline: Date;
}

/** Which reminder a tutor is due, by how close the deadline is. */
export type RenewalStage = 'notice' | 'week' | 'final' | 'overdue';

export function renewalStage(deadline: Date, now: Date): RenewalStage {
  if (now.getTime() >= deadline.getTime()) return 'overdue';
  const daysLeft = (deadline.getTime() - now.getTime()) / DAY_MS;
  if (daysLeft <= 2) return 'final';
  if (daysLeft <= 7) return 'week';
  return 'notice';
}

/**
 * Re-signing a revised Child Safety policy (decision 6B).
 *
 * Tutors sign the policy once per version (`safety_declarations`). When a new
 * version is published, approved tutors used to carry on as if nothing changed:
 * no prompt, and their record still showing the old version — indefensible after
 * an incident. Now:
 *
 *  - every approved tutor who has not signed the new version is told, and
 *    reminded a week and two days before the deadline;
 *  - they keep appearing in search for `CHILD_SAFETY_RESIGN_GRACE_DAYS` (14)
 *    after the version is first published, then drop out of search and new
 *    bookings until they sign;
 *  - lessons already booked carry on either way — cancelling a family's lessons
 *    over a wording update would punish the family, not the tutor.
 *
 * WHEN A VERSION WAS PUBLISHED is the first time this server saw it as the
 * version in force, recorded in `audit_log` (the payout switch's pattern: no
 * settings table, and the trail is the record). It is recorded at boot and on
 * any read, so the clock starts with the deploy that changes the env var.
 */
@Injectable()
export class ChildSafetyRenewalService implements OnModuleInit {
  private readonly logger = new Logger('ChildSafetyRenewal');

  constructor(
    @InjectRepository(AuditLog) private readonly auditRows: Repository<AuditLog>,
    @InjectRepository(SafetyDeclaration)
    private readonly declarations: Repository<SafetyDeclaration>,
    @InjectRepository(TeacherProfile) private readonly profiles: Repository<TeacherProfile>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  /** Start the clock as soon as a new version is deployed, not on the first search. */
  async onModuleInit(): Promise<void> {
    try {
      await this.publication();
    } catch (err) {
      // Never block boot on this: the next read records it instead.
      this.logger.warn(`could not record the child-safety publication date: ${(err as Error).message}`);
    }
  }

  /**
   * The version in force, when it was first published, and when the grace ends.
   * Concurrent first reads can each record a row; the earliest one wins.
   */
  async publication(): Promise<ChildSafetyPublication> {
    const version = this.config.env.POLICY_VERSION_CHILD_SAFETY;
    const rows = await this.auditRows.find({
      where: {
        entityType: POLICY_PUBLICATION_ENTITY,
        entityId: SYSTEM_SENTINEL_USER_ID,
        action: CHILD_SAFETY_PUBLISHED,
      },
      order: { createdAt: 'ASC' },
    });
    let row = rows.find((r) => (r.changes as { version?: unknown } | null)?.version === version);
    if (!row) {
      row = await this.audit.record({
        actorId: SYSTEM_SENTINEL_USER_ID,
        action: CHILD_SAFETY_PUBLISHED,
        entityType: POLICY_PUBLICATION_ENTITY,
        entityId: SYSTEM_SENTINEL_USER_ID,
        changes: { version },
      });
    }
    const publishedAt = row.createdAt;
    const grace = this.config.env.CHILD_SAFETY_RESIGN_GRACE_DAYS;
    return { version, publishedAt, deadline: new Date(publishedAt.getTime() + grace * DAY_MS) };
  }

  /** Of these tutors, the ones who have NOT signed the version in force. */
  private async unsignedAmong(ids: string[], version: string): Promise<string[]> {
    if (ids.length === 0) return [];
    const signed = await this.declarations.find({
      where: { teacherId: In(ids), policyVersion: version },
      select: { teacherId: true },
    });
    const done = new Set(signed.map((d) => d.teacherId));
    return ids.filter((id) => !done.has(id));
  }

  /**
   * Of these approved tutors, the ones hidden from search and new bookings: the
   * grace has run out and they still have not signed. Empty during the grace,
   * whatever anyone has signed. One query for the whole list, never per tutor.
   */
  async hiddenAmong(ids: string[], now = new Date()): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const pub = await this.publication();
    if (now.getTime() < pub.deadline.getTime()) return new Set();
    return new Set(await this.unsignedAmong(ids, pub.version));
  }

  async isHidden(teacherId: string, now = new Date()): Promise<boolean> {
    return (await this.hiddenAmong([teacherId], now)).has(teacherId);
  }

  /** The newest version each tutor signed, for the "you agreed to X" line. */
  private async latestSigned(ids: string[]): Promise<Map<string, string>> {
    const rows = ids.length
      ? await this.declarations.find({ where: { teacherId: In(ids) }, select: { teacherId: true, policyVersion: true } })
      : [];
    const latest = new Map<string, string>();
    for (const r of rows) {
      const seen = latest.get(r.teacherId);
      if (!seen || r.policyVersion > seen) latest.set(r.teacherId, r.policyVersion);
    }
    return latest;
  }

  /**
   * What an approved tutor who has not signed the version in force needs to be
   * told. Null for anyone who has, and before approval — onboarding already
   * requires the current version then.
   */
  async renewalFor(
    teacherId: string,
    verificationStatus: string,
    signedCurrent: boolean,
    now = new Date(),
  ): Promise<ChildSafetyRenewalDto | null> {
    if (verificationStatus !== 'approved' || signedCurrent) return null;
    const pub = await this.publication();
    return {
      currentVersion: pub.version,
      signedVersion: (await this.latestSigned([teacherId])).get(teacherId) ?? null,
      publishedAt: pub.publishedAt.toISOString(),
      deadline: pub.deadline.toISOString(),
      hidden: now.getTime() >= pub.deadline.getTime(),
    };
  }

  /** Approved, active tutors who have not signed the version in force. */
  private async unsignedTutors(version: string): Promise<User[]> {
    const approved = await this.profiles.find({
      where: { verificationStatus: 'approved' },
      select: { userId: true },
    });
    const unsigned = await this.unsignedAmong(
      approved.map((p) => p.userId),
      version,
    );
    if (unsigned.length === 0) return [];
    return this.users.find({ where: { id: In(unsigned), status: 'active' }, order: { createdAt: 'ASC' } });
  }

  /**
   * The daily nudge. Each tutor hears at most once per stage per version — the
   * first notice, a week out, two days out, and when they drop out of search —
   * so a daily sweep never nags.
   */
  async sweep(now = new Date()): Promise<{ unsigned: number; notified: number; hidden: number }> {
    const pub = await this.publication();
    const tutors = await this.unsignedTutors(pub.version);
    const stage = renewalStage(pub.deadline, now);
    const daysLeft = Math.max(0, Math.ceil((pub.deadline.getTime() - now.getTime()) / DAY_MS));
    let notified = 0;
    for (const tutor of tutors) {
      const key = `childsafety:notify:${pub.version}:${tutor.id}:${stage}`;
      const fresh = await this.redis.client.set(key, '1', 'EX', NOTICE_TTL_SECONDS, 'NX');
      if (fresh !== 'OK') continue;
      await this.notifications.record({
        userId: tutor.id,
        template: stage === 'overdue' ? 'child_safety_resign_overdue' : 'child_safety_resign_needed',
        payload: {
          version: pub.version,
          deadline: pub.deadline.toISOString(),
          ...(stage === 'overdue' ? {} : { daysLeft }),
        },
      });
      notified += 1;
    }
    return { unsigned: tutors.length, notified, hidden: stage === 'overdue' ? tutors.length : 0 };
  }

  /** The ops list: who has not signed, and whether they are already out of search. */
  async report(now = new Date()): Promise<ChildSafetyRenewalReportDto> {
    const pub = await this.publication();
    const tutors = await this.unsignedTutors(pub.version);
    const latest = await this.latestSigned(tutors.map((t) => t.id));
    const hidden = now.getTime() >= pub.deadline.getTime();
    return {
      currentVersion: pub.version,
      publishedAt: pub.publishedAt.toISOString(),
      deadline: pub.deadline.toISOString(),
      graceDays: this.config.env.CHILD_SAFETY_RESIGN_GRACE_DAYS,
      unsigned: tutors.map((t) => ({
        teacherId: t.id,
        fullName: t.fullName,
        phoneE164: t.phoneE164,
        signedVersion: latest.get(t.id) ?? null,
        hidden,
      })),
    };
  }
}
