import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  addMinor,
  applyBps,
  clampMinor,
  estimateLineMinor,
  wardDiscountBps,
  weeksForMonths,
  type BookingDetailDto,
  type BookingDto,
  type BookingLineDto,
  type BookingStatus,
  type CancelBookingResponse,
  type PayBookingResponse,
  type WardDiscountPreview,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractWard,
  FeeRule,
  Subject,
  TeacherProfile,
  TeacherSubject,
  User,
  Ward,
} from '../database/entities';
import { PaymentsService } from '../payments/payments.service';
import { CreateBookingDto } from './dto/create-booking.dto';

@Injectable()
export class BookingService {
  constructor(
    @InjectRepository(Booking) private readonly bookings: Repository<Booking>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(ContractWard) private readonly contractWards: Repository<ContractWard>,
    @InjectRepository(ContractSubject)
    private readonly contractSubjects: Repository<ContractSubject>,
    @InjectRepository(ContractSchedule)
    private readonly contractSchedules: Repository<ContractSchedule>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(TeacherProfile) private readonly teachers: Repository<TeacherProfile>,
    @InjectRepository(TeacherSubject) private readonly teacherSubjects: Repository<TeacherSubject>,
    @InjectRepository(Subject) private readonly subjects: Repository<Subject>,
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
  ) {}

  async createBooking(parentId: string, dto: CreateBookingDto): Promise<BookingDetailDto> {
    const teacher = await this.teachers.findOne({ where: { userId: dto.teacherId } });
    if (!teacher || teacher.verificationStatus !== 'approved' || !teacher.acceptingBookings) {
      throw new BadRequestException('Teacher is not available for booking');
    }
    // A suspended teacher (safeguarding pause) cannot be freshly booked.
    const teacherUser = await this.users.findOne({ where: { id: dto.teacherId } });
    if (!teacherUser || teacherUser.status !== 'active') {
      throw new BadRequestException('Teacher is not available for booking');
    }
    const currency = (dto.currency ?? 'GHS').toUpperCase();
    const feeRule = await this.currentFeeRule(currency);
    if (dto.durationMonths < feeRule.minContractMonths) {
      throw new BadRequestException(
        `Minimum contract length is ${feeRule.minContractMonths} months`,
      );
    }

    // No duplicate (ward, subject) lines (contract_subjects is unique on them).
    const lineKeys = new Set<string>();
    for (const l of dto.lines) {
      const k = `${l.wardId}:${l.subjectId}`;
      if (lineKeys.has(k)) {
        throw new BadRequestException('Duplicate ward+subject line in booking');
      }
      lineKeys.add(k);
    }

    // Wards must belong to the parent.
    const wardIds = [...new Set(dto.lines.map((l) => l.wardId))];
    const wards = await this.wards.find({ where: { id: In(wardIds), parentId } });
    if (wards.length !== wardIds.length) {
      throw new BadRequestException('One or more wards do not belong to you');
    }

    // Snapshot the teacher's current per-subject rates; validate mode + offering.
    const offered = new Map(
      (await this.teacherSubjects.find({ where: { teacherId: dto.teacherId } })).map((ts) => [
        ts.subjectId,
        ts,
      ]),
    );
    const weeks = weeksForMonths(dto.durationMonths);
    const resolved = dto.lines.map((line) => {
      const ts = offered.get(line.subjectId);
      if (!ts) {
        throw new BadRequestException(`Teacher does not offer subject ${line.subjectId}`);
      }
      if (ts.mode !== 'both' && ts.mode !== line.mode) {
        throw new BadRequestException(`Subject ${line.subjectId} is not offered ${line.mode}`);
      }
      return { line, rateMinor: ts.hourlyRateMinor };
    });

    const estimatedTotal = resolved.reduce(
      (sum, r) =>
        addMinor(
          sum,
          estimateLineMinor(r.rateMinor, r.line.hoursPerSession, r.line.sessionsPerWeek, weeks),
        ),
      0,
    );
    const bookingFee = clampMinor(
      applyBps(estimatedTotal, feeRule.bookingFeePctBps),
      feeRule.bookingFeeMinMinor,
      feeRule.bookingFeeMaxMinor,
    );

    const booking = await this.bookings.save(
      this.bookings.create({
        parentId,
        teacherId: dto.teacherId,
        status: 'draft',
        currency,
        durationMonths: dto.durationMonths,
        estimatedTotalMinor: estimatedTotal,
        bookingFeeMinor: bookingFee,
      }),
    );

    // Scaffold the pending contract that persists the parent's selections.
    const contract = await this.contracts.save(
      this.contracts.create({
        bookingId: booking.id,
        parentId,
        teacherId: dto.teacherId,
        status: 'pending',
        currency,
        commissionBps: feeRule.commissionBps,
      }),
    );

    const orderedWards = [...new Set(dto.lines.map((l) => l.wardId))];
    const wardIndex = new Map(orderedWards.map((id, i) => [id, i + 1]));
    for (const wardId of orderedWards) {
      const idx = wardIndex.get(wardId) as number;
      await this.contractWards.save(
        this.contractWards.create({
          contractId: contract.id,
          wardId,
          wardIndex: idx,
          discountBps: wardDiscountBps(idx, feeRule.ward2DiscountBps, feeRule.ward3plusDiscountBps),
        }),
      );
    }

    for (const { line, rateMinor } of resolved) {
      const cs = await this.contractSubjects.save(
        this.contractSubjects.create({
          contractId: contract.id,
          wardId: line.wardId,
          subjectId: line.subjectId,
          mode: line.mode,
          hourlyRateMinor: rateMinor,
          hoursPerSession: line.hoursPerSession,
          sessionsPerWeek: line.sessionsPerWeek,
        }),
      );
      for (const slot of line.schedule ?? []) {
        await this.contractSchedules.save(
          this.contractSchedules.create({
            contractSubjectId: cs.id,
            weekday: slot.weekday,
            startTime: slot.startTime,
            durationMinutes: slot.durationMinutes,
          }),
        );
      }
    }

    await this.audit.record({
      actorId: parentId,
      action: 'booking.created',
      entityType: 'bookings',
      entityId: booking.id,
      changes: { teacherId: dto.teacherId, bookingFeeMinor: bookingFee },
    });

    return this.getBookingDetail(parentId, booking.id);
  }

  async listBookings(parentId: string): Promise<BookingDto[]> {
    const bookings = await this.bookings.find({
      where: { parentId },
      order: { createdAt: 'DESC' },
    });
    if (bookings.length === 0) {
      return [];
    }
    const contracts = await this.contracts.find({
      where: { bookingId: In(bookings.map((b) => b.id)) },
    });
    const byBooking = new Map(contracts.map((c) => [c.bookingId, c]));
    return bookings.map((b) => this.toBookingDto(b, byBooking.get(b.id) ?? null));
  }

  async getBookingDetail(parentId: string, bookingId: string): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId, parentId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return this.buildDetail(booking);
  }

  /** Admin (unscoped) booking detail — used by the match-confirmation flow. */
  async getDetailForAdmin(bookingId: string): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return this.buildDetail(booking);
  }

  private async buildDetail(booking: Booking): Promise<BookingDetailDto> {
    const contract = await this.contracts.findOne({ where: { bookingId: booking.id } });

    let lines: BookingLineDto[] = [];
    let wardDiscounts: WardDiscountPreview[] = [];
    let projectedDiscountMinor = 0;

    if (contract) {
      const [csRows, cwRows] = await Promise.all([
        this.contractSubjects.find({ where: { contractId: contract.id } }),
        this.contractWards.find({ where: { contractId: contract.id } }),
      ]);
      const subjectNames = await this.subjectNameMap(csRows.map((c) => c.subjectId));
      lines = csRows.map((cs) => ({
        wardId: cs.wardId,
        subjectId: cs.subjectId,
        subjectName: subjectNames.get(cs.subjectId) ?? 'Unknown',
        mode: cs.mode,
        hourlyRateMinor: cs.hourlyRateMinor,
        hoursPerSession: cs.hoursPerSession,
        sessionsPerWeek: cs.sessionsPerWeek,
      }));
      wardDiscounts = cwRows.map((cw) => ({
        wardId: cw.wardId,
        wardIndex: cw.wardIndex,
        discountBps: cw.discountBps,
      }));

      // Indicative discount over the contract (money actually applied at settlement, Phase 4).
      const weeks = weeksForMonths(booking.durationMonths);
      const grossByWard = new Map<string, number>();
      for (const cs of csRows) {
        const lineMinor = estimateLineMinor(
          cs.hourlyRateMinor,
          cs.hoursPerSession,
          cs.sessionsPerWeek,
          weeks,
        );
        grossByWard.set(cs.wardId, (grossByWard.get(cs.wardId) ?? 0) + lineMinor);
      }
      for (const cw of cwRows) {
        projectedDiscountMinor += applyBps(grossByWard.get(cw.wardId) ?? 0, cw.discountBps);
      }
    }

    return {
      ...this.toBookingDto(booking, contract),
      lines,
      wardDiscounts,
      projectedDiscountMinor,
    };
  }

  async pay(parentId: string, bookingId: string): Promise<PayBookingResponse> {
    const booking = await this.bookings.findOne({ where: { id: bookingId, parentId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (!['draft', 'payment_pending'].includes(booking.status)) {
      throw new BadRequestException(`Booking is not payable from status '${booking.status}'`);
    }
    if (booking.bookingFeeMinor <= 0) {
      throw new BadRequestException('Booking has no fee to pay');
    }
    const parent = await this.users.findOneOrFail({ where: { id: parentId } });
    return this.payments.initializeBookingFee(booking, parent);
  }

  /**
   * Cancel a booking before it becomes a contract. Allowed up to (but not
   * including) admin match confirmation. The booking fee is NOT refunded to cash
   * — if it was already paid, it is credited to the parent's next booking
   * (§ 0007). The scaffolded pending contract is cancelled alongside.
   */
  async cancel(parentId: string, bookingId: string, reason?: string): Promise<CancelBookingResponse> {
    const booking = await this.bookings.findOne({ where: { id: bookingId, parentId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    const cancellable: BookingStatus[] = ['draft', 'payment_pending', 'paid', 'matching'];
    if (!cancellable.includes(booking.status)) {
      throw new BadRequestException(
        `A booking can't be cancelled once it is '${booking.status}'`,
      );
    }

    // Any fee already paid becomes non-refundable credit toward the next booking.
    const creditedMinor = await this.payments.creditSucceededBookingFee(booking.id);

    booking.status = 'cancelled';
    await this.bookings.save(booking);

    const contract = await this.contracts.findOne({ where: { bookingId: booking.id } });
    if (contract && contract.status === 'pending') {
      contract.status = 'cancelled';
      contract.cancelledBy = 'parent';
      contract.cancelledAt = new Date();
      contract.cancelReason = reason ?? 'Cancelled by parent before match';
      await this.contracts.save(contract);
    }

    await this.audit.record({
      actorId: parentId,
      action: 'booking.cancelled_by_parent',
      entityType: 'bookings',
      entityId: booking.id,
      changes: { creditedMinor, reason: reason ?? null },
    });

    return { booking: await this.buildDetail(booking), creditedMinor };
  }

  // --- internals ---

  private toBookingDto(booking: Booking, contract: Contract | null): BookingDto {
    return {
      id: booking.id,
      parentId: booking.parentId,
      teacherId: booking.teacherId,
      status: booking.status,
      currency: booking.currency,
      durationMonths: booking.durationMonths,
      estimatedTotalMinor: booking.estimatedTotalMinor,
      bookingFeeMinor: booking.bookingFeeMinor,
      contractId: contract?.id ?? null,
      contractStatus: contract?.status ?? null,
      createdAt: booking.createdAt.toISOString(),
    };
  }

  private async currentFeeRule(currency: string): Promise<FeeRule> {
    const today = new Date().toISOString().slice(0, 10);
    const rules = await this.feeRules.find({ where: { currency } });
    const active = rules
      .filter((r) => !r.effectiveTo || r.effectiveTo >= today)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    if (!active) {
      throw new BadRequestException(`No fee rules configured for ${currency}`);
    }
    return active;
  }

  private async subjectNameMap(subjectIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(subjectIds)];
    if (ids.length === 0) {
      return new Map();
    }
    const subjects = await this.subjects.find({ where: { id: In(ids) } });
    return new Map(subjects.map((s) => [s.id, s.name]));
  }
}
