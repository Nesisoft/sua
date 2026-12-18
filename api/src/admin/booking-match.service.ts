import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  activeFeeRule,
  type AdminBookingQueueItemDto,
  type BookingDetailDto,
  type BookingStatus,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import { BookingService } from '../booking/booking.service';
import { Booking, Contract, FeeRule, Payment, User } from '../database/entities';
import { LedgerService } from '../wallet/ledger.service';
import { RefundsService } from '../wallet/refunds.service';
import { ConfirmMatchDto } from './dto/confirm-match.dto';
import { MeetingRoomService } from '../contracts/meeting-rooms/meeting-room.service';

const MATCH_QUEUE_STATUSES: BookingStatus[] = ['matching', 'matched'];

@Injectable()
export class BookingMatchService {
  constructor(
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly bookingService: BookingService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly rooms: MeetingRoomService,
  ) {}

  async listQueue(status?: BookingStatus): Promise<AdminBookingQueueItemDto[]> {
    const statuses = status ? [status] : MATCH_QUEUE_STATUSES;
    const bookings = await this.bookings.find({
      where: { status: In(statuses) },
      order: { createdAt: 'ASC' },
    });
    if (bookings.length === 0) {
      return [];
    }
    const userIds = [...new Set(bookings.flatMap((b) => [b.parentId, b.teacherId]))];
    const users = new Map(
      (await this.users.find({ where: { id: In(userIds) } })).map((u) => [u.id, u]),
    );
    return bookings.map((b) => ({
      bookingId: b.id,
      parentName: users.get(b.parentId)?.fullName ?? null,
      teacherName: users.get(b.teacherId)?.fullName ?? null,
      status: b.status,
      estimatedTotalMinor: b.estimatedTotalMinor,
      bookingFeeMinor: b.bookingFeeMinor,
      currency: b.currency,
      createdAt: b.createdAt.toISOString(),
    }));
  }

  getDetail(bookingId: string): Promise<BookingDetailDto> {
    return this.bookingService.getDetailForAdmin(bookingId);
  }

  /** Confirm the match: set commission + dates on the scaffolded contract; booking → contract_created. */
  async confirm(adminId: string, bookingId: string, dto: ConfirmMatchDto): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.status !== 'matching' && booking.status !== 'matched') {
      throw new BadRequestException(`Booking is not awaiting a match (status '${booking.status}')`);
    }
    const contract = await this.contracts.findOne({ where: { bookingId } });
    if (!contract) {
      throw new NotFoundException('Contract scaffold not found for booking');
    }
    const feeRule = await this.currentFeeRule(booking.currency);

    const startDate = dto.startDate ?? today();
    contract.commissionBps = dto.commissionBps ?? feeRule.commissionBps;
    // Snapshot the settlement terms for the same reason commission is
    // snapshotted: a later `fee_rules` edit must not retroactively shorten the
    // window this family was told they had to contest a lesson, nor pull
    // forward the day this tutor gets paid. See migration 0014.
    contract.disputeWindowHours = feeRule.disputeWindowHours;
    contract.escrowAutoreleaseHours = feeRule.escrowAutoreleaseHours;
    // And the no-access rate (0017) — a money rate, so an edit to it would
    // otherwise re-price a wasted trip this tutor has already made.
    contract.noAccessFeeBps = feeRule.noAccessFeeBps;
    contract.confirmedBy = adminId;
    contract.startDate = startDate;
    // Rolling monthly (decision 2026-11): no trial and no term. The arrangement
    // carries on month to month — every lesson paid for before it happens — until
    // someone stops it, which is when `end_date` is set
    // (ContractStopService / ContractLifecycleService). A NULL end is open-ended
    // to the session generator and is never "completed" by the lifecycle sweep.
    contract.trialEndsOn = null;
    contract.endDate = null;
    contract.status = 'active';
    await this.contracts.save(contract);

    booking.status = 'contract_created';
    await this.bookings.save(booking);

    // Both sides need telling. A tutor's first signal of a new family used to be
    // a session reminder 24h before they were due at a stranger's house.
    await this.notifications.recordMany([
      { userId: booking.parentId, template: 'booking_matched', payload: { bookingId, contractId: contract.id, audience: 'parent' } },
      { userId: booking.teacherId, template: 'booking_matched', payload: { bookingId, contractId: contract.id, audience: 'teacher' } },
      // Confirmation is the exact moment the two parties' phone numbers — and,
      // for in-person, the family's location — become visible to each other.
      // The parent agreed to that when they booked, but it is never done
      // silently: this is the transparency half of the disclosure rule in
      // MeetingPointService.
      { userId: booking.parentId, template: 'contact_shared', payload: { contractId: contract.id } },
    ]);
    await this.audit.record({
      actorId: adminId,
      action: 'admin.match_confirmed',
      entityType: 'contracts',
      entityId: contract.id,
      changes: { bookingId, commissionBps: contract.commissionBps },
    });
    // An online arrangement gets its lesson room now (Google setting). After
    // the save, never inside it: the call to Google must not hold the contract
    // row, and a failure must not undo the match — the 15-minute sweep retries.
    await this.rooms.reconcile(contract.id);
    return this.bookingService.getDetailForAdmin(bookingId);
  }

  /** No suitable match — refund the booking fee (status only; money reversal is Phase 4). */
  async reject(adminId: string, bookingId: string, reason?: string): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.status !== 'matching' && booking.status !== 'matched') {
      throw new BadRequestException(`Booking cannot be rejected from status '${booking.status}'`);
    }
    booking.status = 'refunded';
    await this.bookings.save(booking);

    const contract = await this.contracts.findOne({ where: { bookingId } });
    if (contract) {
      contract.status = 'cancelled';
      contract.cancelledAt = new Date();
      contract.cancelledBy = 'admin';
      contract.cancelReason = reason ?? 'No suitable teacher match';
      await this.contracts.save(contract);
    }
    const payment = await this.payments.findOne({
      where: { bookingId, paymentType: 'booking_fee', status: 'success' },
    });
    if (payment) {
      // Reverse the booking-fee revenue into refund_clearing (MoMo reversal is an ops step).
      await this.ledger.post(
        `booking:refund:${payment.id}`,
        [
          { account: { type: 'platform_revenue' }, amountMinor: -payment.amountMinor },
          { account: { type: 'refund_clearing' }, amountMinor: payment.amountMinor },
        ],
        { description: 'Booking fee refund (no match)', currency: payment.currency },
      );
      payment.status = 'reversed';
      await this.payments.save(payment);
      // The fee is now owed back to the family. Naming the obligation is what puts
      // it on the ops worklist — the ledger alone only knows the platform owes
      // someone, not whom.
      const owed = await this.refunds.recordOwed({
        parentId: booking.parentId,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        reason: 'booking_no_match',
        sourceRef: `booking:refund:${payment.id}`,
        bookingId: booking.id,
      });
      await this.refunds.notifyOwed(owed);
    }
    await this.notifications.record({
      userId: booking.parentId,
      template: 'booking_rejected',
      payload: { bookingId, reason: reason ?? null },
    });
    await this.audit.record({
      actorId: adminId,
      action: 'admin.match_rejected',
      entityType: 'bookings',
      entityId: bookingId,
    });
    return this.bookingService.getDetailForAdmin(bookingId);
  }

  private async currentFeeRule(currency: string): Promise<FeeRule> {
    const active = activeFeeRule(await this.feeRules.find({ where: { currency } }), currency);
    if (!active) {
      throw new BadRequestException(
        `No fee rules in force today for ${currency} — check effective_from/effective_to`,
      );
    }
    return active;
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
