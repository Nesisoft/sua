import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, Repository } from 'typeorm';
import type {
  EscrowPaymentPart,
  FundEscrowResponse,
  PayBookingResponse,
  PaymentDto,
  PaymentStatus,
  ReconcilePaymentResponse,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { AppConfigService } from '../config/app-config.service';
import { Booking, Contract, ParentProfile, Payment, User } from '../database/entities';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { EscrowLifecycleService } from '../wallet/escrow-lifecycle.service';
import { EscrowService } from '../wallet/escrow.service';
import { PayoutService } from '../wallet/payout.service';
import { NotificationsService } from '../comms/notifications.service';
import { LedgerService } from '../wallet/ledger.service';
import { RedisService } from '../redis/redis.service';
import { paymentEmail } from './payment-email';
import { paymentReturnUrl } from './pay-return-page';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider';
import { mapPaystackChannel, verifyPaystackSignature } from './paystack-signature';
import { chargeFeeReference } from '../wallet/gateway-fees';

/**
 * Every charge Sua starts carries this prefix. It is how the webhook tells a
 * charge Sua lost track of (alarming: money arrived and nobody was credited)
 * from one that belongs to another integration on the same gateway account.
 */
export const SUA_REFERENCE_PREFIX = 'sua_';

/** Once per reference: a gateway can deliver the same event more than once. */
const UNMATCHED_ALERT_TTL_SECONDS = 30 * 24 * 60 * 60;

interface UnmatchedCharge {
  reason: 'unknown_reference' | 'amount_mismatch';
  reference: string;
  amountMinor: number | null;
  expectedMinor?: number;
  currency: string | null;
  paymentId?: string;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ParentProfile) private readonly parentProfiles: Repository<ParentProfile>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly escrow: EscrowService,
    private readonly escrowLifecycle: EscrowLifecycleService,
    private readonly ledger: LedgerService,
    private readonly scheduling: SessionSchedulingService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly payouts: PayoutService,
    private readonly notifications: NotificationsService,
    private readonly redis: RedisService,
  ) {}

  /** A Paystack-valid customer email (phone-first users get a placeholder). See paymentEmail. */
  private emailFor(parent: User): string {
    return paymentEmail(parent.email, parent.phoneE164, parent.id);
  }

  /**
   * Where the gateway returns the parent's browser after hosted checkout.
   *
   * Without this the browser stops on the gateway's own "payment complete" page
   * and the parent has to find the app again and tap "I've paid — re-check".
   * With it, the return is the normal path and that button is the fallback for
   * when the hand-off doesn't land (no redirect, connection dropped, app not
   * installed). The URL itself is built by a pure helper — see paymentReturnUrl.
   */
  private returnUrl(paymentId: string, origin?: string): string | undefined {
    return paymentReturnUrl(paymentId, {
      configured: this.config.env.PAYMENT_RETURN_BASE,
      origin,
    });
  }

  /** Initialize the monthly escrow prepayment for a contract (parent-initiated). */
  async initializeEscrowFunding(
    contractId: string,
    parentId: string,
    period?: string,
    /** Public origin of the request, so the gateway can send the browser back. */
    origin?: string,
    /** `half` pays half of what is owed, as the month's first payment (decision 2026-11). */
    part: EscrowPaymentPart = 'full',
  ): Promise<FundEscrowResponse> {
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) throw new NotFoundException('Contract not found');
    if (contract.parentId !== parentId) throw new ForbiddenException('Not your contract');
    const parent = await this.users.findOneOrFail({ where: { id: parentId } });

    const p = period ?? new Date().toISOString().slice(0, 7); // YYYY-MM
    const bounds = this.escrow.monthBounds(p);
    // Materialise this month's sessions on demand (idempotent) so a freshly
    // admin-matched contract can be funded immediately — the rolling `generate`
    // scheduler sweep may not have run yet. No-ops for an unconfirmed contract.
    //
    // From NOW, never from the start of a month already under way or over: paying
    // off an earlier month's balance must not conjure lessons on days that have
    // passed. They would sit as `scheduled` in the past, be swept to a tutor
    // no-show that never happened, and be billed for besides.
    const now = new Date();
    if (bounds.end > now) {
      await this.scheduling.generate(contractId, bounds.start > now ? bounds.start : now, bounds.end);
    }
    const amountMinor = await this.escrow.computeMonthAmount(contractId, bounds);
    if (amountMinor <= 0) {
      throw new BadRequestException(
        'No sessions scheduled for that month to fund. Confirm the contract has a weekly schedule.',
      );
    }
    // What this month STILL needs, counting every way money reaches it: paid for
    // it, carried forward as credit, or freed by a lesson that is no longer
    // happening (`EscrowService.monthsOwed`, the same figure the app shows).
    //
    // It used to compare the month's lessons with the hold for this exact month,
    // which missed credit: a month paid partly with credit read as unpaid, and a
    // second tap charged the WHOLE month again. The same calculation also serves
    // an earlier month funded short or never funded (decision 2026-11, 1C) — it
    // charges only what that month's lessons still need, and the top-up lands in
    // that month's hold (`recordFunded`).
    const [owed, looseCredit] = await Promise.all([
      this.escrow.monthsOwed(contractId, p),
      this.escrow.creditMinor(contractId),
    ]);
    const month = owed.months.find((m) => m.period === p);
    const dueMinor = month?.outstandingMinor ?? 0;
    // Credit put towards what is owed: what was loose before this month's
    // lessons were counted, less what is still loose after. Covers a lesson
    // backed whole by carried-forward money as well as a part-payment.
    const credit = Math.max(0, looseCredit - owed.creditLeftMinor);

    if (dueMinor === 0) {
      // Nothing left to pay. If that relies on money from a finished month, move
      // that hold's period over this one now: until it moves, settlement cannot
      // reach the money and the month's lessons cannot be paid out.
      if (owed.needsCarryForward) await this.escrow.carryForward(contractId, bounds.endStr);
      if (credit > 0) {
        this.logger.log(`contract ${contractId} period ${p} covered by ${credit} of carried-forward credit`);
        return {
          paymentId: null,
          reference: null,
          authorizationUrl: null,
          amountMinor: 0,
          creditAppliedMinor: credit,
          settled: true,
          periodStart: bounds.startStr,
          periodEnd: bounds.endStr,
        };
      }
      // A parent unsure whether their MoMo prompt landed taps again, and a second
      // month is roughly GHS 1,500-2,000 that only an admin refund plus a manual
      // MoMo reversal can undo.
      throw new ConflictException(
        p < now.toISOString().slice(0, 7) ? 'Nothing is owed for that month.' : 'This month is already paid for.',
      );
    }

    // Half of what is owed, as the month's first payment only, and only when it
    // pays for at least the next unpaid lesson (`EscrowLifecycleService.payOptions`).
    // After any payment the choice is the rest, which is everything still owed.
    let chargeMinor = dueMinor;
    if (part === 'half') {
      const options = await this.escrowLifecycle.payOptions(contractId, p, dueMinor, now);
      if (options.halfMinor === null) {
        throw new ConflictException(options.halfRefusal ?? 'This month cannot be paid in halves.');
      }
      chargeMinor = options.halfMinor;
    }

    // A charge for this month AND this amount is already in flight: hand back the
    // SAME checkout rather than opening a second one — the parent resumes where
    // they left off, and if that charge already succeeded,
    // `POST /me/payments/:id/reconcile` settles it without any new money moving.
    // The amount matters since a month can be paid in halves: tapping "Pay half"
    // with a full checkout pending must not hand back the full charge. A
    // different amount opens a new checkout; if both later succeed, the extra
    // lands in the month's hold and comes back as credit.
    const pendings = await this.payments.find({
      where: {
        contractId,
        paymentType: 'escrow_funding',
        status: In(['initiated', 'pending'] as PaymentStatus[]),
      },
      order: { createdAt: 'DESC' },
    });
    const pending = pendings.find(
      (row) =>
        (row.rawResponse?.escrow as { periodStart?: string } | undefined)?.periodStart === bounds.startStr &&
        row.amountMinor === chargeMinor &&
        !!(row.rawResponse as { authorizationUrl?: string } | null)?.authorizationUrl,
    );
    if (pending) {
      return {
        paymentId: pending.id,
        reference: pending.providerRef as string,
        authorizationUrl: (pending.rawResponse as { authorizationUrl: string }).authorizationUrl,
        amountMinor: pending.amountMinor,
        part,
        periodStart: bounds.startStr,
        periodEnd: bounds.endStr,
      };
    }

    const reference = `${SUA_REFERENCE_PREFIX}${randomUUID()}`;
    const payment = await this.payments.save(
      this.payments.create({
        parentId: parent.id,
        contractId,
        paymentType: 'escrow_funding',
        channel: 'card',
        amountMinor: chargeMinor,
        currency: contract.currency,
        status: 'initiated',
        provider: this.provider.name,
        providerRef: reference,
        rawResponse: { escrow: { periodStart: bounds.startStr, periodEnd: bounds.endStr, part } },
      }),
    );
    const init = await this.provider.initialize({
      reference,
      amountMinor: chargeMinor,
      currency: contract.currency,
      email: this.emailFor(parent),
      metadata: { contractId, paymentId: payment.id, kind: 'escrow_funding' },
      callbackUrl: this.returnUrl(payment.id, origin),
    });
    payment.status = 'pending';
    // Kept so a repeat tap can resume THIS checkout instead of opening a second
    // charge for the same month.
    payment.rawResponse = { ...(payment.rawResponse ?? {}), authorizationUrl: init.authorizationUrl };
    await this.payments.save(payment);
    // Carry the surplus onto this period now, so the sessions it is meant to
    // back are covered the moment the (reduced) charge settles.
    if (owed.needsCarryForward) await this.escrow.carryForward(contractId, bounds.endStr);
    return {
      paymentId: payment.id,
      reference: init.reference,
      authorizationUrl: init.authorizationUrl,
      amountMinor: chargeMinor,
      creditAppliedMinor: credit,
      part,
      periodStart: bounds.startStr,
      periodEnd: bounds.endStr,
    };
  }

  /**
   * Initialize a booking-fee charge. If the parent's accrued credit fully covers
   * the fee, settle it internally (no gateway, no new ledger post — the revenue
   * was booked when the credit's source booking was paid). Otherwise create the
   * payment row + a gateway transaction as usual.
   */
  async initializeBookingFee(
    booking: Booking,
    parent: User,
    /** Public origin of the request, so the gateway can send the browser back. */
    origin?: string,
  ): Promise<PayBookingResponse> {
    const settledFromCredit = await this.trySettleFromCredit(booking, parent.id);
    if (settledFromCredit) {
      return settledFromCredit;
    }

    const reference = `${SUA_REFERENCE_PREFIX}${randomUUID()}`;
    const email = this.emailFor(parent);

    const payment = await this.payments.save(
      this.payments.create({
        parentId: parent.id,
        bookingId: booking.id,
        paymentType: 'booking_fee',
        channel: 'card', // refined from the webhook's actual channel
        amountMinor: booking.bookingFeeMinor,
        currency: booking.currency,
        status: 'initiated',
        provider: this.provider.name,
        providerRef: reference,
      }),
    );

    const init = await this.provider.initialize({
      reference,
      amountMinor: booking.bookingFeeMinor,
      currency: booking.currency,
      email,
      metadata: { bookingId: booking.id, paymentId: payment.id },
      callbackUrl: this.returnUrl(payment.id, origin),
    });

    payment.status = 'pending';
    await this.payments.save(payment);
    booking.status = 'payment_pending';
    await this.bookings.save(booking);

    return {
      paymentId: payment.id,
      reference: init.reference,
      authorizationUrl: init.authorizationUrl,
      settled: false,
      creditAppliedMinor: 0,
    };
  }

  /**
   * If the parent's booking-fee credit fully covers the fee, atomically consume
   * it and settle the booking without a gateway charge. Returns the settled
   * response, or null when there isn't enough credit (charge normally instead).
   * Credit is applied whole-fee only (flat-fee model) — a partial balance is
   * kept for a later booking it can fully cover.
   */
  private async trySettleFromCredit(
    booking: Booking,
    parentId: string,
  ): Promise<PayBookingResponse | null> {
    const fee = booking.bookingFeeMinor;
    if (fee <= 0) return null;

    return this.payments.manager.transaction(async (mgr) => {
      const profile = await mgr.findOne(ParentProfile, {
        where: { userId: parentId },
        lock: { mode: 'pessimistic_write' },
      });
      const credit = profile?.bookingFeeCreditMinor ?? 0;
      if (credit < fee) return null;

      await mgr.decrement(ParentProfile, { userId: parentId }, 'bookingFeeCreditMinor', fee);
      const payment = await mgr.save(
        mgr.create(Payment, {
          parentId,
          bookingId: booking.id,
          paymentType: 'booking_fee',
          channel: 'wallet',
          amountMinor: fee,
          currency: booking.currency,
          status: 'success',
          provider: null,
          providerRef: `credit_${randomUUID()}`,
          rawResponse: { creditCovered: true },
        }),
      );
      // Fee paid → booking enters matching (awaiting admin match confirmation).
      await mgr.update(Booking, { id: booking.id }, { status: 'matching' });
      booking.status = 'matching';

      await this.audit.record({
        actorId: parentId,
        action: 'payment.succeeded',
        entityType: 'payments',
        entityId: payment.id,
        changes: { type: 'booking_fee', creditCovered: true, amountMinor: fee },
      });
      return {
        paymentId: payment.id,
        reference: payment.providerRef as string,
        authorizationUrl: '',
        settled: true,
        creditAppliedMinor: fee,
      };
    });
  }

  /** Handle a Paystack webhook. Verifies the signature; settles on charge.success. */
  async handleWebhook(rawBody: Buffer, signature: string | undefined): Promise<void> {
    if (!verifyPaystackSignature(rawBody, signature, this.config.env.PAYSTACK_SECRET_KEY)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    const event = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      data?: {
        reference?: string;
        amount?: number;
        currency?: string;
        channel?: string;
        transfer_code?: string;
      };
    };
    // Outbound transfers (teacher payouts) report on their own events. Without
    // these a pending MoMo payout is only ever resolved by the hourly verify
    // sweep, and a gateway reversal is never noticed at all.
    if (event.event?.startsWith('transfer.') && event.data?.reference) {
      await this.payouts.applyTransferWebhook(
        event.event,
        event.data.reference,
        event.data.transfer_code,
        // The whole transfer object: it carries the gateway's fee on a success.
        event.data as Record<string, unknown>,
      );
      return;
    }
    if (event.event !== 'charge.success' || !event.data?.reference) {
      return; // not a success event we act on — acknowledge
    }

    const payment = await this.payments.findOne({
      where: { provider: this.provider.name, providerRef: event.data.reference },
    });
    if (!payment) {
      this.logger.warn(`webhook for unknown reference ${event.data.reference}`);
      // Only a reference Sua minted is Sua's problem. Another integration on the
      // same gateway account gets the same webhook, and paging ops for its
      // charges would bury the one alert that matters.
      if (event.data.reference.startsWith(SUA_REFERENCE_PREFIX)) {
        await this.flagUnmatchedCharge({
          reason: 'unknown_reference',
          reference: event.data.reference,
          amountMinor: event.data.amount ?? null,
          currency: event.data.currency ?? null,
        });
      }
      return;
    }
    if (payment.status === 'success') {
      return; // idempotent — already settled
    }
    if (typeof event.data.amount === 'number' && event.data.amount !== payment.amountMinor) {
      this.logger.warn(
        `amount mismatch for ${payment.id}: webhook ${event.data.amount} vs ${payment.amountMinor}`,
      );
      await this.flagUnmatchedCharge({
        reason: 'amount_mismatch',
        reference: event.data.reference,
        amountMinor: event.data.amount,
        expectedMinor: payment.amountMinor,
        currency: payment.currency,
        paymentId: payment.id,
      });
      return; // do not settle a mismatched amount
    }

    await this.settleSucceeded(payment, { channel: event.data.channel, charge: event.data });
  }

  /**
   * Money the gateway says it took that Sua could not apply.
   *
   * Both cases leave real money in the gateway balance with no ledger row and no
   * credit to anyone: an unknown reference (the payment row is missing) and an
   * amount that does not match what Sua asked for (applying it would book the
   * wrong figure). Neither is settled automatically — guessing who paid, or
   * which amount is right, is a human's call. What changed is that a human now
   * hears about it: this used to be a log line, and reconciliation cannot see it
   * because there is nothing in the books to reconcile.
   *
   * The audit row is the durable record (an alert can be missed; the row can be
   * found later). Once per reference and reason, because the gateway retries.
   * If the alert cannot be written, the dedupe key is released and the error
   * rethrown, so the webhook fails and the gateway's retry gets another chance.
   */
  private async flagUnmatchedCharge(c: UnmatchedCharge): Promise<void> {
    const key = `alert:payment-unmatched:${c.reason}:${c.reference}`;
    const fresh = await this.redis.client.set(key, '1', 'EX', UNMATCHED_ALERT_TTL_SECONDS, 'NX');
    if (fresh === null) return;
    try {
      const payload = {
        reason: c.reason,
        reference: c.reference,
        amountMinor: c.amountMinor,
        currency: c.currency ?? 'GHS',
        ...(c.expectedMinor !== undefined ? { expectedMinor: c.expectedMinor } : {}),
        ...(c.paymentId ? { paymentId: c.paymentId } : {}),
      };
      await this.audit.record({
        actorId: null,
        action: 'payment.unmatched',
        entityType: 'payments',
        entityId: c.paymentId ?? null,
        changes: payload,
      });
      const admins = await this.users.find({ where: [{ role: 'admin' }, { role: 'super_admin' }] });
      await this.notifications.recordMany(
        admins.map((a) => ({ userId: a.id, template: 'ops_payment_unmatched' as const, payload })),
      );
    } catch (err) {
      await this.redis.client.del(key);
      throw err;
    }
  }

  /**
   * Book the gateway's own cut as a real expense.
   *
   * WHY. Paystack deducts its fee from the balance transfers are paid out of,
   * and the ledger posted the GROSS charge, so the books permanently overstated
   * the cash on hand by every fee ever charged — a gap that grows with volume and
   * would have made any comparison against the real balance meaningless. (The
   * refunds queue hit exactly this: a permanently non-zero drift destroys the
   * signal it exists to give.) Decision 2026-09: record it.
   *
   * `platform_revenue −fee / momo_clearing +fee` — the cost lands on Sua's own
   * earnings, and no new ledger account type is needed (the enum is fixed in
   * migration 0001).
   *
   * ⚠️ THE FIELD NAME IS NOT VERIFIED FROM THIS ENVIRONMENT — api.paystack.co and
   * its docs are both refused by the egress proxy. So this REFUSES rather than
   * guesses: the value must be a finite non-negative integer strictly smaller
   * than the charge, and anything else posts nothing and logs once. A fee read
   * from the wrong field would silently move real money on every single charge,
   * so "record nothing" is the only safe failure. The admin treasury card names
   * the total booked so far (`chargeFeesBookedMinor`), which is how the first live
   * charge confirms it.
   */
  private async postGatewayFee(payment: Payment): Promise<void> {
    const fee = gatewayFeeMinor(payment.rawResponse, payment.amountMinor);
    if (fee === null) {
      this.logger.warn(
        `no usable gateway fee on payment ${payment.id} — the balance will read high by the real fee`,
      );
      return;
    }
    if (fee === 0) return;
    await this.ledger.post(
      chargeFeeReference(payment.id),
      [
        { account: { type: 'platform_revenue' }, amountMinor: -fee },
        { account: { type: 'momo_clearing' }, amountMinor: fee },
      ],
      { description: `${this.provider.name} fee`, currency: payment.currency },
    );
  }

  /**
   * Apply a confirmed-success charge to the ledger + booking/escrow. Shared by the
   * webhook and the manual reconcile path. Idempotent via the ledger reference and
   * the caller's `status === 'success'` guard.
   */
  private async settleSucceeded(
    payment: Payment,
    opts: { channel?: string; charge?: Record<string, unknown> },
  ): Promise<void> {
    payment.status = 'success';
    if (opts.channel) {
      payment.channel = (mapPaystackChannel(opts.channel) as Payment['channel']) ?? payment.channel;
    }
    // Merge so the escrow period captured at init survives.
    payment.rawResponse = { ...(payment.rawResponse ?? {}), charge: opts.charge ?? {} };
    await this.payments.save(payment);

    // Confirm the money landed. A family sending GHS 400 by mobile money and
    // hearing nothing back is the fastest way to lose their trust in escrow.
    await this.notifications.record({
      userId: payment.parentId,
      template: 'payment_received',
      payload: {
        paymentId: payment.id,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        paymentType: payment.paymentType,
      },
    });

    // The gateway keeps a cut of every charge, and until now the ledger never
    // knew. Booked here so the books can be compared to the real balance at all
    // — see TreasuryService. Posted AFTER the payment row is saved so the fee is
    // read from what we actually stored.
    await this.postGatewayFee(payment);

    if (payment.paymentType === 'booking_fee' && payment.bookingId) {
      // Booking fee is platform revenue (refunded into refund_clearing on a no-match).
      await this.ledger.post(
        `booking:fee:${payment.id}`,
        [
          { account: { type: 'momo_clearing' }, amountMinor: -payment.amountMinor },
          { account: { type: 'platform_revenue' }, amountMinor: payment.amountMinor },
        ],
        { description: 'Booking fee', currency: payment.currency },
      );
      const booking = await this.bookings.findOne({ where: { id: payment.bookingId } });
      // booking fee paid → enters matching (awaiting admin match confirmation)
      if (booking && ['draft', 'payment_pending', 'paid'].includes(booking.status)) {
        booking.status = 'matching';
        await this.bookings.save(booking);
      } else if (booking && booking.status === 'cancelled') {
        // Charge landed after the parent cancelled — non-refundable, so carry the
        // fee to their next booking as credit (never strand a real payment).
        await this.accrueBookingCredit(booking.parentId, payment.amountMinor);
      }
    } else if (payment.paymentType === 'escrow_funding') {
      await this.escrow.recordFunded(payment); // posts momo → escrow + creates the hold
      await this.tellTutorLessonsAreBack(payment.contractId);
    }
    await this.audit.record({
      actorId: payment.parentId,
      action: 'payment.succeeded',
      entityType: 'payments',
      entityId: payment.id,
      changes: { type: payment.paymentType },
    });
  }

  /**
   * A family paying after lessons were called off for not being paid for: the
   * tutor was told not to travel, so they need telling the next lesson is on.
   * Only while that run is still going — an ordinary payment needs no message.
   */
  private async tellTutorLessonsAreBack(contractId: string | null): Promise<void> {
    if (!contractId) return;
    try {
      if (!(await this.escrowLifecycle.unpaidRun(contractId))) return;
      const contract = await this.contracts.findOne({ where: { id: contractId } });
      if (!contract) return;
      await this.notifications.record({
        userId: contract.teacherId,
        template: 'sessions_resumed',
        payload: { contractId },
      });
    } catch (err) {
      // Never let a courtesy message undo a payment that has been recorded.
      this.logger.warn(`could not tell the tutor lessons are back on ${contractId}: ${String(err)}`);
    }
  }

  /**
   * Re-verify a payment against the gateway and settle it if it actually
   * succeeded — the fix for a missed/late webhook leaving a charge stuck
   * `pending` while the money was really taken. Idempotent: a settled payment is
   * returned unchanged. `requesterParentId` restricts a payer to their own.
   */
  async reconcile(paymentId: string, requesterParentId?: string): Promise<ReconcilePaymentResponse> {
    const payment = await this.payments.findOne({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (requesterParentId && payment.parentId !== requesterParentId) {
      throw new ForbiddenException('Not your payment');
    }
    if (payment.status === 'success') return { ...this.toDto(payment), settled: false };
    if (!payment.provider || !payment.providerRef) return { ...this.toDto(payment), settled: false };

    const result = await this.provider.verify(payment.providerRef);
    if (result.status === 'success') {
      if (result.amountMinor > 0 && result.amountMinor !== payment.amountMinor) {
        this.logger.warn(
          `reconcile amount mismatch for ${payment.id}: gateway ${result.amountMinor} vs ${payment.amountMinor}`,
        );
        await this.flagUnmatchedCharge({
          reason: 'amount_mismatch',
          reference: payment.providerRef,
          amountMinor: result.amountMinor,
          expectedMinor: payment.amountMinor,
          currency: payment.currency,
          paymentId: payment.id,
        });
        return { ...this.toDto(payment), settled: false };
      }
      await this.settleSucceeded(payment, { channel: result.channel, charge: result.raw });
      await this.audit.record({
        actorId: requesterParentId ?? payment.parentId,
        action: 'payment.reconciled',
        entityType: 'payments',
        entityId: payment.id,
      });
      return { ...this.toDto(payment), settled: true };
    }
    if (result.status === 'failed' && payment.status !== 'failed') {
      payment.status = 'failed';
      await this.payments.save(payment);
    }
    return { ...this.toDto(payment), settled: false };
  }

  /** A payer's own payments, newest first. */
  async listForParent(parentId: string): Promise<PaymentDto[]> {
    const rows = await this.payments.find({
      where: { parentId },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return rows.map((p) => this.toDto(p));
  }

  /** All payments (admin), optionally filtered by status. */
  async listAll(status?: PaymentStatus): Promise<PaymentDto[]> {
    const rows = await this.payments.find({
      where: status ? { status } : {},
      order: { createdAt: 'DESC' },
      take: 200,
    });
    return rows.map((p) => this.toDto(p));
  }

  /**
   * Accrue any already-successful booking-fee payments for a cancelled booking to
   * the parent's credit (the fee is non-refundable but carries over). Returns the
   * total credited (0 if the fee was never paid). Called by the cancel flow.
   */
  async creditSucceededBookingFee(bookingId: string): Promise<number> {
    const paid = await this.payments.find({
      where: { bookingId, paymentType: 'booking_fee', status: 'success' },
    });
    const total = paid.reduce((sum, p) => sum + p.amountMinor, 0);
    if (total > 0) {
      await this.accrueBookingCredit(paid[0].parentId, total);
    }
    return total;
  }

  /** Add booking-fee credit to a parent (creating the profile row if absent). */
  private async accrueBookingCredit(parentId: string, minor: number): Promise<void> {
    if (minor <= 0) return;
    await this.parentProfiles
      .createQueryBuilder()
      .insert()
      .into(ParentProfile)
      .values({ userId: parentId })
      .orIgnore()
      .execute();
    await this.parentProfiles.increment({ userId: parentId }, 'bookingFeeCreditMinor', minor);
    await this.audit.record({
      actorId: parentId,
      action: 'parent.booking_credit_accrued',
      entityType: 'parent_profiles',
      entityId: parentId,
      changes: { minor },
    });
  }

  private toDto(p: Payment): PaymentDto {
    return {
      id: p.id,
      bookingId: p.bookingId,
      contractId: p.contractId,
      paymentType: p.paymentType,
      channel: p.channel,
      amountMinor: p.amountMinor,
      currency: p.currency,
      status: p.status,
      provider: p.provider,
      providerRef: p.providerRef,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }
}


/**
 * The gateway fee on a settled charge, in minor units — or `null` when none can
 * be trusted.
 *
 * Pure and exported so every shape a live gateway might return can be pinned by
 * a unit test, including the ones this environment cannot reach to confirm.
 * `fees` is the documented Paystack field; the guards are what make reading it
 * safe without being able to verify it.
 */
export function gatewayFeeMinor(raw: unknown, chargeMinor: number): number | null {
  const charge = (raw as { charge?: unknown } | null)?.charge;
  if (!charge || typeof charge !== 'object') return null;
  const fee = (charge as { fees?: unknown }).fees;
  if (fee === null || fee === undefined) return null;
  if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0) return null;
  // A fee at or above the charge is not a fee — it is a different field, or a
  // major/minor unit mix-up. Posting it would take real money off Sua's revenue
  // on every charge.
  if (fee >= chargeMinor) return null;
  return fee;
}
