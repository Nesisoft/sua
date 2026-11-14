import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { SYSTEM_SENTINEL_USER_ID, type PayoutControlDto } from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AuditLog, User } from '../database/entities';
import { NotificationsService } from '../comms/notifications.service';

/** The audit trail IS the switch: the newest of these rows decides it. */
export const PAYOUT_CONTROL_ENTITY = 'payout_control';
export const PAYOUTS_PAUSED = 'payouts.paused';
export const PAYOUTS_RESUMED = 'payouts.resumed';

/**
 * Whether Sua sends tutor withdrawals automatically.
 *
 * WHY THE STATE LIVES IN audit_log. The schema has no settings table and the
 * project rule is not to invent one, but the real reason is better than "no
 * migration": every switch has to be audited anyway — who, when, why — and
 * deriving the setting from that trail means the two can never disagree. It is
 * durable (no Redis to lose), lives in the same database every payout write
 * already depends on (so it adds no failure mode of its own), and the existing
 * `idx_audit_entity (entity_type, entity_id)` index finds it among a handful of
 * rows. The same "derive it, never store a flag" choice the escrow pause made.
 *
 * Off stops automatic SENDING only. `PayoutService` still records money that
 * already moved, and still accepts requests (they wait for an operator).
 */
@Injectable()
export class PayoutControlService {
  constructor(
    @InjectRepository(AuditLog) private readonly audit: Repository<AuditLog>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly auditService: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The latest switch, or null when automatic payouts have never been turned off. */
  private latest(manager?: EntityManager): Promise<AuditLog | null> {
    const repo = manager ? manager.getRepository(AuditLog) : this.audit;
    return repo.findOne({
      where: {
        entityType: PAYOUT_CONTROL_ENTITY,
        entityId: SYSTEM_SENTINEL_USER_ID,
        action: In([PAYOUTS_PAUSED, PAYOUTS_RESUMED]),
      },
      order: { createdAt: 'DESC' },
    });
  }

  /** True unless an operator has switched automatic payouts off. */
  async isAutomatic(manager?: EntityManager): Promise<boolean> {
    return (await this.latest(manager))?.action !== PAYOUTS_PAUSED;
  }

  async state(): Promise<PayoutControlDto> {
    const row = await this.latest();
    if (!row) return { automatic: true, since: null, byUserId: null, byName: null, reason: null };
    const by = row.actorId ? await this.users.findOne({ where: { id: row.actorId } }) : null;
    const changes = (row.changes ?? {}) as { reason?: unknown; note?: unknown };
    const words = row.action === PAYOUTS_PAUSED ? changes.reason : changes.note;
    return {
      automatic: row.action !== PAYOUTS_PAUSED,
      since: row.createdAt.toISOString(),
      byUserId: row.actorId,
      byName: by?.fullName ?? null,
      reason: typeof words === 'string' && words.trim() ? words.trim() : null,
    };
  }

  /**
   * Switch automatic payouts off. Repeating it while already off adds nothing,
   * so a double-click cannot bury the original reason under a second row.
   */
  async pause(actorId: string, reason: string): Promise<PayoutControlDto> {
    if (!(await this.isAutomatic())) return this.state();
    await this.auditService.record({
      actorId,
      action: PAYOUTS_PAUSED,
      entityType: PAYOUT_CONTROL_ENTITY,
      entityId: SYSTEM_SENTINEL_USER_ID,
      changes: { reason: reason.trim() },
    });
    const state = await this.state();
    // One operator's pause stops every tutor's pay: the rest of the team hears
    // about it now, not when a tutor complains.
    await this.pageAdmins('ops_payouts_paused', { byName: state.byName, reason: state.reason });
    return state;
  }

  async resume(actorId: string, note?: string): Promise<PayoutControlDto> {
    if (await this.isAutomatic()) return this.state();
    await this.auditService.record({
      actorId,
      action: PAYOUTS_RESUMED,
      entityType: PAYOUT_CONTROL_ENTITY,
      entityId: SYSTEM_SENTINEL_USER_ID,
      changes: note?.trim() ? { note: note.trim() } : null,
    });
    const state = await this.state();
    await this.pageAdmins('ops_payouts_resumed', { byName: state.byName });
    return state;
  }

  private async pageAdmins(
    template: 'ops_payouts_paused' | 'ops_payouts_resumed',
    payload: Record<string, unknown>,
  ): Promise<void> {
    const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
    await this.notifications.recordMany(admins.map((a) => ({ userId: a.id, template, payload })));
  }
}
