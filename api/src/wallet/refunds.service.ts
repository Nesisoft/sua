import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import {
  REFUND_SENT_FROM,
  type MarkRefundPaidRequest,
  type RefundDto,
  type RefundReason,
  type RefundSentFrom,
  type RefundsSummaryDto,
} from '@sua/shared';
import { NotificationsService } from '../comms/notifications.service';
import { AppConfigService } from '../config/app-config.service';
import { Payment, User } from '../database/entities';
import { LedgerService } from './ledger.service';

/**
 * Money Sua owes back to parents.
 *
 * Five paths credit the `refund_clearing` ledger account — a no-match booking
 * reject, an admin escrow refund, a parent's escrow-credit refund, a dispute
 * resolved for the parent, and a contract cancellation. Every one of them was
 * balanced and correct, and every one of them was also invisible: `refund_clearing`
 * is a platform singleton with `owner_id NULL`, so the ledger recorded THAT money
 * was owed but never TO WHOM. There was no queue, no name, no phone number, and
 * nothing told the family. A refund could sit there forever and reconciliation
 * would still read green, because the books balance whether or not anyone is paid.
 *
 * This service gives each obligation a row. It uses `payments` with
 * `payment_type='refund'` — which the schema has carried since 0001, precisely for
 * this — so it needs no migration: `parent_id` is the missing "who", `booking_id`/
 * `contract_id` the source, and `status` the pending → success lifecycle.
 *
 * Sending the money is still a manual MoMo transfer (Paystack Transfers pay
 * teachers from their wallet; there is no parent-wallet account to pay from). What
 * changed is that the obligation is now named, queued, visible to the parent, and
 * discharged with a ledger posting when ops records it.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger('Refunds');

  constructor(
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Record that a refund is owed. Call this from the SAME transaction that credits
   * `refund_clearing`, passing its manager — the obligation and the money that
   * backs it must land together or not at all.
   *
   * Idempotent on `sourceRef`, which is the credit's own ledger reference. The
   * settlement paths are themselves retried and idempotent, so without this a
   * replayed sweep would owe the same family twice.
   */
  async recordOwed(
    input: {
      parentId: string;
      amountMinor: number;
      currency: string;
      reason: RefundReason;
      sourceRef: string;
      bookingId?: string | null;
      contractId?: string | null;
    },
    manager?: EntityManager,
  ): Promise<Payment | null> {
    if (input.amountMinor <= 0) return null;
    const repo = manager ? manager.getRepository(Payment) : this.payments;

    const existing = await repo.findOne({ where: { providerRef: input.sourceRef, paymentType: 'refund' } });
    if (existing) return existing;

    const row = repo.create({
      parentId: input.parentId,
      bookingId: input.bookingId ?? null,
      contractId: input.contractId ?? null,
      paymentType: 'refund',
      // The real channel is chosen by whoever sends the money; MoMo is the only
      // way a Ghanaian parent is refunded today, so it is the honest placeholder.
      channel: 'mtn_momo',
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: 'pending',
      provider: null,
      providerRef: input.sourceRef,
      rawResponse: { reason: input.reason },
    });
    const saved = await repo.save(row);
    this.logger.log(`refund owed: ${input.amountMinor} ${input.currency} to ${input.parentId} (${input.reason})`);
    return saved;
  }

  /**
   * The obligation already recorded against this ledger reference, if any.
   *
   * `recordOwed` is idempotent, so a caller that wants to REFUSE a second
   * attempt rather than silently return the first has to ask before posting —
   * otherwise an operator correcting a typo'd amount is told it worked and
   * nothing changes.
   */
  findBySourceRef(sourceRef: string): Promise<Payment | null> {
    return this.payments.findOne({ where: { providerRef: sourceRef, paymentType: 'refund' } });
  }

  /** One refund row as the ops queue renders it (name + phone resolved). */
  async asDto(payment: Payment): Promise<RefundDto> {
    return (await this.enrich([payment]))[0];
  }

  /**
   * Tell the parent a refund is on its way. Deliberately NOT called inside the
   * settlement transaction — a notification write must never be able to roll back
   * money that has already moved (the same rule `settleSession` follows).
   */
  async notifyOwed(payment: Payment | null): Promise<void> {
    if (!payment) return;
    await this.notifications.record({
      userId: payment.parentId,
      template: 'refund_owed',
      payload: { paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency },
    });
  }

  /** The ops worklist: refunds still owed, oldest first (longest-waiting family first). */
  async listOwed(): Promise<RefundDto[]> {
    const rows = await this.payments.find({
      where: { paymentType: 'refund', status: In(['pending', 'initiated']) },
      order: { createdAt: 'ASC' },
      take: 200,
    });
    return this.enrich(rows);
  }

  /**
   * Recently settled refunds, newest first — the audit trail of what was paid.
   *
   * `success` ONLY. A failed send was not paid: the money never left, so listing
   * it here read as "done" for an obligation that is still outstanding.
   */
  async listPaid(): Promise<RefundDto[]> {
    const rows = await this.payments.find({
      where: { paymentType: 'refund', status: 'success' },
      order: { updatedAt: 'DESC' },
      take: 100,
    });
    return this.enrich(rows);
  }

  /**
   * Refunds ops could not send, oldest first.
   *
   * These used to disappear: `listOwed` filters them out, nothing rendered
   * `listPaid`, and `markPaid` refused them outright — so a single failed send
   * parked a family's money in `refund_clearing` with no route back to it
   * anywhere in the product. They need chasing, not sending, so they get their
   * own list rather than being folded back into the active queue.
   */
  async listStuck(): Promise<RefundDto[]> {
    const rows = await this.payments.find({
      where: { paymentType: 'refund', status: 'failed' },
      order: { createdAt: 'ASC' },
      take: 200,
    });
    return this.enrich(rows);
  }

  /**
   * What is owed, and whether it agrees with the ledger.
   *
   * `refund_clearing` holds every refund ever credited and not yet paid out, so
   * its balance MUST equal the sum of everything this queue still owes — the
   * active rows AND the stuck ones. A drift means either a credit happened
   * without an obligation row (a path that predates this service, or a new one
   * that forgot to call it) or money left without being recorded. Surfacing it
   * is the point: this is the one number that proves the worklist is complete
   * rather than merely plausible, which is why a failed send must not be allowed
   * to hold it permanently non-zero.
   */
  async summary(currency = 'GHS', now: Date = new Date()): Promise<RefundsSummaryDto> {
    const [owed, stuck] = await Promise.all([this.listOwed(), this.listStuck()]);
    const sum = (rows: RefundDto[]): number => rows.reduce((t, r) => t + r.amountMinor, 0);
    const owedMinor = sum(owed);
    const stuckMinor = sum(stuck);
    const ledgerMinor = await this.ledger.balanceOf('refund_clearing', null, currency);
    const staleBefore = now.getTime() - this.config.env.REFUND_ALERT_AFTER_HOURS * 3_600_000;
    return {
      currency,
      owedCount: owed.length,
      owedMinor,
      stuckCount: stuck.length,
      stuckMinor,
      staleCount: owed.filter((r) => new Date(r.createdAt).getTime() < staleBefore).length,
      ledgerBalanceMinor: ledgerMinor,
      // Stuck refunds are subtracted: the money backing them IS accounted for, so
      // leaving them out pinned the drift permanently non-zero after the first
      // failed send and destroyed the completeness signal entirely.
      driftMinor: ledgerMinor - owedMinor - stuckMinor,
      oldestOwedAt: owed[0]?.createdAt ?? null,
    };
  }

  /**
   * Record that ops actually sent the money. This is what discharges the debt,
   * and the credit leg follows where the money came from (`dto.sentFrom`):
   *
   *  - `paystack` — `refund_clearing −X / momo_clearing +X`: it left the gateway
   *    balance (money leaving makes `momo_clearing` positive, the convention
   *    `PayoutService` uses);
   *  - `company_momo` — `refund_clearing −X / platform_revenue +X`: it left Sua's
   *    own number, so the family's money still at the gateway is now Sua's. Booking
   *    it as leaving the gateway — the only option until 2026-11-14 — left the
   *    gateway holding more than the books expected, buried in the drift.
   *
   * Idempotent on the ledger reference, so a double-click cannot post twice.
   */
  async markPaid(adminId: string, paymentId: string, dto: MarkRefundPaidRequest): Promise<RefundDto> {
    const payment = await this.payments.findOne({ where: { id: paymentId, paymentType: 'refund' } });
    if (!payment) throw new NotFoundException('Refund not found');
    if (payment.status === 'success') {
      // Already discharged — return it rather than posting a second time.
      return (await this.enrich([payment]))[0];
    }
    // A `failed` row is deliberately still payable. `markFailed` moves no money,
    // and nothing in the product can raise a replacement (`recordOwed` is
    // idempotent on `sourceRef` and only the settlement paths call it), so
    // refusing here stranded the family's money in `refund_clearing` forever.
    // Once ops has a working number they send it and record it here; the ledger
    // reference keeps that single-posting either way.

    const fromGateway = dto.sentFrom === 'paystack';
    await this.ledger.post(
      `refund:paid:${payment.id}`,
      [
        { account: { type: 'refund_clearing' }, amountMinor: -payment.amountMinor },
        { account: { type: fromGateway ? 'momo_clearing' : 'platform_revenue' }, amountMinor: payment.amountMinor },
      ],
      {
        description: `Refund paid to parent ${fromGateway ? 'through the gateway' : 'from Sua’s own number'} (${dto.providerRef})`,
        currency: payment.currency,
      },
    );

    payment.status = 'success';
    payment.channel = dto.channel ?? payment.channel;
    payment.provider = dto.provider ?? (fromGateway ? 'paystack' : 'manual');
    payment.rawResponse = {
      ...(payment.rawResponse ?? {}),
      paidBy: adminId,
      paidRef: dto.providerRef,
      sentFrom: dto.sentFrom,
      note: dto.note ?? null,
    };
    await this.payments.save(payment);

    await this.notifications.record({
      userId: payment.parentId,
      template: 'refund_paid',
      payload: { paymentId: payment.id, amountMinor: payment.amountMinor, currency: payment.currency },
    });
    this.logger.log(`refund ${payment.id} paid by ${adminId} (${dto.providerRef})`);
    return (await this.enrich([payment]))[0];
  }

  /**
   * Mark a refund as failed to send (a dead MoMo number, a rejected transfer).
   * Deliberately does NOT move money: the obligation still stands and the cash is
   * still sitting in `refund_clearing`. It exists so a stuck one stops crowding the
   * worklist while ops chase the family for a working number.
   */
  async markFailed(adminId: string, paymentId: string, reason: string): Promise<RefundDto> {
    const payment = await this.payments.findOne({ where: { id: paymentId, paymentType: 'refund' } });
    if (!payment) throw new NotFoundException('Refund not found');
    if (payment.status === 'success') {
      throw new BadRequestException('This refund was already paid.');
    }
    payment.status = 'failed';
    payment.rawResponse = { ...(payment.rawResponse ?? {}), failedBy: adminId, failReason: reason };
    await this.payments.save(payment);
    this.logger.warn(`refund ${payment.id} marked failed by ${adminId}: ${reason}`);
    return (await this.enrich([payment]))[0];
  }

  /** A parent's own refunds — so a family can see money owed without asking. */
  async listForParent(parentId: string): Promise<RefundDto[]> {
    const rows = await this.payments.find({
      where: { parentId, paymentType: 'refund' },
      order: { createdAt: 'DESC' },
      take: 50,
    });
    return this.enrich(rows);
  }

  /**
   * Attach the parent's name and NUMBER. The number is the whole point for ops:
   * a refund is a manual MoMo send, so a worklist without it is unworkable.
   * Batched — never one query per row.
   */
  private async enrich(rows: Payment[]): Promise<RefundDto[]> {
    if (rows.length === 0) return [];
    const ids = [...new Set(rows.map((r) => r.parentId))];
    const users = new Map(
      (await this.users.find({ where: { id: In(ids) } })).map((u) => [u.id, u]),
    );
    return rows.map((r) => {
      const raw = (r.rawResponse ?? {}) as Record<string, unknown>;
      const u = users.get(r.parentId);
      return {
        id: r.id,
        parentId: r.parentId,
        parentName: u?.fullName ?? null,
        parentPhoneE164: u?.phoneE164 ?? null,
        bookingId: r.bookingId,
        contractId: r.contractId,
        amountMinor: r.amountMinor,
        currency: r.currency,
        status: r.status,
        reason: (raw.reason as RefundReason) ?? 'other',
        sourceRef: r.providerRef,
        paidRef: (raw.paidRef as string) ?? null,
        note: (raw.note as string) ?? null,
        failReason: (raw.failReason as string) ?? null,
        sentFrom: (REFUND_SENT_FROM as readonly string[]).includes(raw.sentFrom as string)
          ? (raw.sentFrom as RefundSentFrom)
          : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }
}
