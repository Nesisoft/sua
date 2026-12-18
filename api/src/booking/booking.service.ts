import { ReviewAccountsService } from '../identity/review/review-accounts.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { teacherPhotoUrl } from '../teachers/teacher-photo-url';
import { In, Repository } from 'typeorm';
import {
  activeFeeRule,
  addMinor,
  applyBps,
  clampMinor,
  estimateLineMinor,
  MAX_SESSION_SUBJECTS,
  slotsOverlap,
  slotWithinWindows,
  wardDiscountBps,
  weeksForMonths,
  ROLLING_BOOKING_MONTHS,
  type BookingDetailDto,
  type BookingDto,
  type BookingLineDto,
  type BookingStatus,
  type CancelBookingResponse,
  type PayBookingResponse,
  type TeacherAvailabilityWindow,
  type WardDiscountPreview,
} from '@sua/shared';
import { AuditService } from '../common/audit.service';
import {
  Booking,
  Contract,
  ContractSchedule,
  ContractSubject,
  ContractSubjectTopic,
  ContractWard,
  CurriculumLevel,
  FeeRule,
  Subject,
  TeacherAvailability,
  TeacherLevel,
  TeacherProfile,
  User,
  Ward,
} from '../database/entities';
import { ChildSafetyRenewalService } from '../teachers/child-safety-renewal.service';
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
    @InjectRepository(ContractSubjectTopic)
    private readonly contractSubjectTopics: Repository<ContractSubjectTopic>,
    @InjectRepository(ContractSchedule)
    private readonly contractSchedules: Repository<ContractSchedule>,
    @InjectRepository(Ward) private readonly wards: Repository<Ward>,
    @InjectRepository(TeacherProfile) private readonly teachers: Repository<TeacherProfile>,
    @InjectRepository(TeacherAvailability)
    private readonly availability: Repository<TeacherAvailability>,
    @InjectRepository(TeacherLevel) private readonly teacherLevels: Repository<TeacherLevel>,
    @InjectRepository(Subject) private readonly subjects: Repository<Subject>,
    @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly childSafety: ChildSafetyRenewalService,
    private readonly reviewAccounts: ReviewAccountsService,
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
    // Past the grace for a revised Child Safety policy they have not signed, a
    // tutor takes no new families (decision 6B). Same check as search.
    if (await this.childSafety.isHidden(dto.teacherId)) {
      throw new BadRequestException('Teacher is not available for booking');
    }
    // Store-review demo accounts book only each other (decision 2026-12): a
    // reviewer can never book a real tutor, and a real family never a demo one.
    // Same answer as any other tutor who is not in search.
    if (!(await this.reviewAccounts.sameSide(parentId, dto.teacherId))) {
      throw new BadRequestException('Teacher is not available for booking');
    }
    const currency = (dto.currency ?? 'GHS').toUpperCase();
    const feeRule = await this.currentFeeRule(currency);
    // Arrangements roll month to month (decision 2026-11): no minimum term, so
    // `fee_rules.min_contract_months` is no longer enforced and whatever an older
    // build sends for `durationMonths` is ignored.

    // Per-session model: each line is ONE session (per ward, per level) covering
    // 1–3 subjects. Accept subjectIds[] (preferred) or a legacy single subjectId.
    const normalized = dto.lines.map((line) => {
      const subjectIds = line.subjectIds?.length
        ? [...new Set(line.subjectIds)]
        : line.subjectId
          ? [line.subjectId]
          : [];
      if (subjectIds.length === 0) {
        throw new BadRequestException('Pick at least one subject for the session');
      }
      if (subjectIds.length > MAX_SESSION_SUBJECTS) {
        throw new BadRequestException(`A session covers at most ${MAX_SESSION_SUBJECTS} subjects`);
      }
      return { line, subjectIds };
    });

    // One session line per ward (a session is per-level, not per-subject).
    const wardSeen = new Set<string>();
    for (const n of normalized) {
      if (wardSeen.has(n.line.wardId)) {
        throw new BadRequestException('Only one session per child per booking');
      }
      wardSeen.add(n.line.wardId);
    }

    // Wards must belong to the parent.
    const wardIds = [...wardSeen];
    const wards = await this.wards.find({ where: { id: In(wardIds), parentId } });
    if (wards.length !== wardIds.length) {
      throw new BadRequestException('One or more wards do not belong to you');
    }
    const wardById = new Map(wards.map((w) => [w.id, w]));

    // The tutor's per-level session rates (per-session model).
    const rateByLevel = new Map(
      (await this.teacherLevels.find({ where: { teacherId: dto.teacherId } })).map((tl) => [
        tl.levelId,
        tl.hourlyRateMinor,
      ]),
    );

    // Load every chosen subject once — for level validation + name lookups.
    const allSubjectIds = [...new Set(normalized.flatMap((n) => n.subjectIds))];
    const subjectById = new Map(
      (await this.subjects.find({ where: { id: In(allSubjectIds) } })).map((s) => [s.id, s]),
    );
    if (subjectById.size !== allSubjectIds.length) {
      throw new BadRequestException('Unknown subject in booking');
    }

    const weeks = weeksForMonths(ROLLING_BOOKING_MONTHS);
    const resolved = normalized.map(({ line, subjectIds }) => {
      const ward = wardById.get(line.wardId)!;
      if (ward.levelId == null) {
        throw new BadRequestException("This child has no class set — add their class first");
      }
      const levelId = ward.levelId;
      // Every chosen subject must belong to the child's level.
      for (const sid of subjectIds) {
        if (subjectById.get(sid)!.levelId !== levelId) {
          throw new BadRequestException("A chosen subject is not for this child's level");
        }
      }
      // The tutor must teach (have a priced row for) that level.
      const rateMinor = rateByLevel.get(levelId);
      if (rateMinor == null) {
        throw new BadRequestException("This tutor does not teach your child's level");
      }
      return { line, subjectIds, levelId, rateMinor };
    });

    // Each session slot must fit the teacher's availability + not double-book them.
    await this.assertSchedulable(dto.teacherId, dto.lines);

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
        durationMonths: ROLLING_BOOKING_MONTHS,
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

    for (const { line, subjectIds, levelId, rateMinor } of resolved) {
      const cs = await this.contractSubjects.save(
        this.contractSubjects.create({
          contractId: contract.id,
          wardId: line.wardId,
          levelId,
          // Legacy anchor = first covered subject (subjects live in topics below).
          subjectId: subjectIds[0],
          mode: line.mode,
          hourlyRateMinor: rateMinor,
          hoursPerSession: line.hoursPerSession,
          sessionsPerWeek: line.sessionsPerWeek,
        }),
      );
      for (const sid of subjectIds) {
        await this.contractSubjectTopics.save(
          this.contractSubjectTopics.create({ contractSubjectId: cs.id, subjectId: sid }),
        );
      }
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

  async listBookings(parentId: string, origin?: string): Promise<BookingDto[]> {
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
    const enrich = await this.enrichBookings(bookings, byBooking);
    return bookings.map((b) =>
      this.toBookingDto(b, byBooking.get(b.id) ?? null, enrich.get(b.id), origin),
    );
  }

  /**
   * Batched display enrichment for booking list cards (no N+1): resolves the
   * tutor's name, each booking's child(ren) (ward FIRST names — privacy-minimal),
   * and the subjects its session covers.
   */
  private async enrichBookings(
    bookings: Booking[],
    contractByBooking: Map<string, Contract>,
  ): Promise<Map<string, BookingEnrichment>> {
    const out = new Map<string, BookingEnrichment>();
    if (bookings.length === 0) return out;

    // Both parties come out of the SAME batched lookup — adding the payer costs
    // nothing, and the admin match console otherwise shows the family as a UUID.
    const userIds = [
      ...new Set([...bookings.map((b) => b.teacherId), ...bookings.map((b) => b.parentId)]),
    ];
    const people = await this.users.find({ where: { id: In(userIds) } });
    const nameById = new Map(people.map((u) => [u.id, u.fullName ?? null]));
    // One batched read beside the names — the APPROVED key only, so a photo
    // still awaiting review can never reach a booking card.
    const teacherIds = [...new Set(bookings.map((b) => b.teacherId))];
    const photos = await this.teachers.find({ where: { userId: In(teacherIds) } });
    const photoKeyById = new Map(photos.map((t) => [t.userId, t.photoKey]));

    const contracts = [...contractByBooking.values()];
    const contractIds = contracts.map((c) => c.id);
    const [cws, css] = await Promise.all([
      contractIds.length ? this.contractWards.find({ where: { contractId: In(contractIds) } }) : Promise.resolve([]),
      contractIds.length ? this.contractSubjects.find({ where: { contractId: In(contractIds) } }) : Promise.resolve([]),
    ]);

    const wardIds = [...new Set(cws.map((w) => w.wardId))];
    const wards = wardIds.length ? await this.wards.find({ where: { id: In(wardIds) } }) : [];
    const wardFirst = new Map(wards.map((w) => [w.id, firstName(w.fullName)]));

    const csIds = css.map((c) => c.id);
    const topics = csIds.length
      ? await this.contractSubjectTopics.find({ where: { contractSubjectId: In(csIds) } })
      : [];
    const anchorIds = css.map((c) => c.subjectId).filter((v): v is string => v != null);
    const subjectName = await this.subjectNameMap([...topics.map((t) => t.subjectId), ...anchorIds]);

    const wardsByContract = new Map<string, string[]>();
    for (const w of cws) {
      const nm = wardFirst.get(w.wardId);
      if (nm) wardsByContract.set(w.contractId, [...(wardsByContract.get(w.contractId) ?? []), nm]);
    }
    const topicsByCs = new Map<string, string[]>();
    for (const t of topics) {
      topicsByCs.set(t.contractSubjectId, [...(topicsByCs.get(t.contractSubjectId) ?? []), t.subjectId]);
    }
    const subjectsByContract = new Map<string, Set<string>>();
    for (const cs of css) {
      const ids = topicsByCs.get(cs.id) ?? (cs.subjectId ? [cs.subjectId] : []);
      const set = subjectsByContract.get(cs.contractId) ?? new Set<string>();
      for (const id of ids) {
        const nm = subjectName.get(id);
        if (nm) set.add(nm);
      }
      subjectsByContract.set(cs.contractId, set);
    }

    for (const b of bookings) {
      const c = contractByBooking.get(b.id);
      out.set(b.id, {
        teacherName: nameById.get(b.teacherId) ?? null,
        teacherPhotoKey: photoKeyById.get(b.teacherId) ?? null,
        parentName: nameById.get(b.parentId) ?? null,
        wardNames: c ? [...new Set(wardsByContract.get(c.id) ?? [])] : [],
        subjectNames: c ? [...(subjectsByContract.get(c.id) ?? [])] : [],
      });
    }
    return out;
  }

  async getBookingDetail(
    parentId: string,
    bookingId: string,
    origin?: string,
  ): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId, parentId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return this.buildDetail(booking, origin);
  }

  /** Admin (unscoped) booking detail — used by the match-confirmation flow. */
  async getDetailForAdmin(bookingId: string, origin?: string): Promise<BookingDetailDto> {
    const booking = await this.bookings.findOne({ where: { id: bookingId } });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return this.buildDetail(booking, origin);
  }

  private async buildDetail(booking: Booking, origin?: string): Promise<BookingDetailDto> {
    const contract = await this.contracts.findOne({ where: { bookingId: booking.id } });

    let lines: BookingLineDto[] = [];
    let wardDiscounts: WardDiscountPreview[] = [];
    let projectedDiscountMinor = 0;

    if (contract) {
      const [csRows, cwRows] = await Promise.all([
        this.contractSubjects.find({ where: { contractId: contract.id } }),
        this.contractWards.find({ where: { contractId: contract.id } }),
      ]);
      const csIds = csRows.map((c) => c.id);
      const topics = csIds.length
        ? await this.contractSubjectTopics.find({ where: { contractSubjectId: In(csIds) } })
        : [];
      const topicsByCs = new Map<string, string[]>();
      for (const t of topics) {
        topicsByCs.set(t.contractSubjectId, [...(topicsByCs.get(t.contractSubjectId) ?? []), t.subjectId]);
      }
      const anchorIds = csRows.map((c) => c.subjectId).filter((v): v is string => v != null);
      const subjectNames = await this.subjectNameMap([...topics.map((t) => t.subjectId), ...anchorIds]);
      const levelIds = [...new Set(csRows.map((c) => c.levelId).filter((v): v is number => v != null))];
      const levelRows = levelIds.length ? await this.levels.find({ where: { id: In(levelIds) } }) : [];
      const levelCodeById = new Map(levelRows.map((l) => [l.id, l.code]));
      lines = csRows.map((cs) => {
        const ids = topicsByCs.get(cs.id) ?? (cs.subjectId ? [cs.subjectId] : []);
        return {
          wardId: cs.wardId,
          levelId: cs.levelId ?? null,
          levelCode: cs.levelId != null ? (levelCodeById.get(cs.levelId) ?? null) : null,
          subjectIds: ids,
          subjectNames: ids.map((id) => subjectNames.get(id) ?? 'Unknown'),
          subjectId: ids[0] ?? '',
          subjectName: ids.length ? (subjectNames.get(ids[0]) ?? 'Unknown') : 'Unknown',
          mode: cs.mode,
          hourlyRateMinor: cs.hourlyRateMinor,
          hoursPerSession: cs.hoursPerSession,
          sessionsPerWeek: cs.sessionsPerWeek,
        };
      });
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

    const enrich = await this.enrichBookings(
      [booking],
      contract ? new Map([[booking.id, contract]]) : new Map(),
    );
    return {
      ...this.toBookingDto(booking, contract, enrich.get(booking.id), origin),
      lines,
      wardDiscounts,
      projectedDiscountMinor,
    };
  }

  async pay(
    parentId: string,
    bookingId: string,
    /** Public origin of the request, so the gateway can send the browser back. */
    origin?: string,
  ): Promise<PayBookingResponse> {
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
    return this.payments.initializeBookingFee(booking, parent, origin);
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

  /**
   * Validate every requested session slot against the teacher's availability and
   * existing bookings: the teacher must have set availability; each slot must fit
   * inside a window; and no slot may overlap another booked slot for that teacher
   * (double-booking) or another slot within the same booking.
   */
  private async assertSchedulable(teacherId: string, lines: CreateBookingDto['lines']): Promise<void> {
    const windows: TeacherAvailabilityWindow[] = (
      await this.availability.find({ where: { teacherId } })
    ).map((w) => ({ weekday: w.weekday, startTime: w.startTime, endTime: w.endTime }));
    if (windows.length === 0) {
      throw new BadRequestException('This teacher has not set their availability yet');
    }
    const existing = await this.existingTeacherSlots(teacherId);
    const requested: { weekday: number; startTime: string; durationMinutes: number }[] = [];

    for (const line of lines) {
      const slots = line.schedule ?? [];
      if (slots.length === 0) {
        throw new BadRequestException('Pick at least one weekly session time for each subject');
      }
      for (const slot of slots) {
        if (!slotWithinWindows(slot.weekday, slot.startTime, slot.durationMinutes, windows)) {
          throw new BadRequestException("A chosen time is outside the teacher's availability");
        }
        for (const ex of existing) {
          if (slotsOverlap(slot.weekday, slot.startTime, slot.durationMinutes, ex.weekday, ex.startTime, ex.durationMinutes)) {
            throw new BadRequestException('That time is already booked with this teacher — pick another');
          }
        }
        for (const r of requested) {
          if (slotsOverlap(slot.weekday, slot.startTime, slot.durationMinutes, r.weekday, r.startTime, r.durationMinutes)) {
            throw new BadRequestException("Two sessions can't be scheduled at the same time");
          }
        }
        requested.push({ weekday: slot.weekday, startTime: slot.startTime, durationMinutes: slot.durationMinutes });
      }
    }
  }

  /** Weekly slots already booked with a teacher across their live contracts. */
  private async existingTeacherSlots(
    teacherId: string,
  ): Promise<{ weekday: number; startTime: string; durationMinutes: number }[]> {
    const contracts = await this.contracts.find({
      where: { teacherId, status: In(['pending', 'trial', 'active']) },
    });
    if (contracts.length === 0) return [];
    const subjects = await this.contractSubjects.find({
      where: { contractId: In(contracts.map((c) => c.id)) },
    });
    if (subjects.length === 0) return [];
    const scheds = await this.contractSchedules.find({
      where: { contractSubjectId: In(subjects.map((s) => s.id)) },
    });
    return scheds.map((s) => ({ weekday: s.weekday, startTime: s.startTime, durationMinutes: s.durationMinutes }));
  }

  private toBookingDto(
    booking: Booking,
    contract: Contract | null,
    enrich?: BookingEnrichment,
    origin?: string,
  ): BookingDto {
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
      teacherName: enrich?.teacherName ?? null,
      teacherPhotoUrl:
        teacherPhotoUrl(booking.teacherId, enrich?.teacherPhotoKey ?? null, origin) ?? null,
      parentName: enrich?.parentName ?? null,
      wardNames: enrich?.wardNames ?? [],
      subjectNames: enrich?.subjectNames ?? [],
    };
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

  private async subjectNameMap(subjectIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(subjectIds)];
    if (ids.length === 0) {
      return new Map();
    }
    const subjects = await this.subjects.find({ where: { id: In(ids) } });
    return new Map(subjects.map((s) => [s.id, s.name]));
  }
}

interface BookingEnrichment {
  teacherName: string | null;
  /** Object key of the tutor's APPROVED photo; turned into a URL by toBookingDto. */
  teacherPhotoKey: string | null;
  parentName: string | null;
  wardNames: string[];
  subjectNames: string[];
}

/** First whitespace-delimited token of a name (privacy-minimal), or undefined. */
function firstName(full: string | null | undefined): string | undefined {
  const t = full?.trim().split(/\s+/)[0];
  return t || undefined;
}
