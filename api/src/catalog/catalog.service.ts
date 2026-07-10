import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type {
  CreateCurrencyRequest,
  CreateFeeRuleRequest,
  CreateLevelRequest,
  CreatePricingBandRequest,
  CreateSubjectRequest,
  UpdateCurrencyRequest,
  UpdateFeeRuleRequest,
  UpdateLevelRequest,
  UpdatePricingBandRequest,
  UpdateSubjectRequest,
} from '@sua/shared';
import {
  CalendarException,
  Currency,
  CurriculumLevel,
  FeeRule,
  PricingBand,
  Subject,
} from '../database/entities';

const today = () => new Date().toISOString().slice(0, 10);

/** Read + admin-managed reference / config data. */
@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(Currency) private readonly currencies: Repository<Currency>,
    @InjectRepository(CurriculumLevel) private readonly levels: Repository<CurriculumLevel>,
    @InjectRepository(Subject) private readonly subjects: Repository<Subject>,
    @InjectRepository(PricingBand) private readonly pricingBands: Repository<PricingBand>,
    @InjectRepository(FeeRule) private readonly feeRules: Repository<FeeRule>,
    @InjectRepository(CalendarException)
    private readonly calendarExceptions: Repository<CalendarException>,
  ) {}

  listCurrencies(): Promise<Currency[]> {
    return this.currencies.find();
  }

  listLevels(): Promise<CurriculumLevel[]> {
    return this.levels.find({ order: { sortOrder: 'ASC' } });
  }

  listSubjects(): Promise<Subject[]> {
    return this.subjects.find();
  }

  listPricingBands(): Promise<PricingBand[]> {
    return this.pricingBands.find();
  }

  listFeeRules(): Promise<FeeRule[]> {
    return this.feeRules.find();
  }

  listCalendarExceptions(): Promise<CalendarException[]> {
    return this.calendarExceptions.find();
  }

  // --- admin mutations (soft-delete: never hard-delete a referenced row) -----

  private async assertLevel(levelId: number): Promise<void> {
    if (!(await this.levels.findOne({ where: { id: levelId } }))) {
      throw new BadRequestException(`Unknown level ${levelId}`);
    }
  }

  private async assertCurrency(code: string): Promise<string> {
    const c = code.toUpperCase();
    if (!(await this.currencies.findOne({ where: { code: c } }))) {
      throw new BadRequestException(`Unknown currency ${c}`);
    }
    return c;
  }

  async createSubject(dto: CreateSubjectRequest): Promise<Subject> {
    await this.assertLevel(dto.levelId);
    return this.subjects.save(this.subjects.create({ name: dto.name.trim(), levelId: dto.levelId, isActive: true }));
  }

  async updateSubject(id: string, dto: UpdateSubjectRequest): Promise<Subject> {
    const s = await this.subjects.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Subject not found');
    if (dto.levelId !== undefined) await this.assertLevel(dto.levelId);
    if (dto.name !== undefined) s.name = dto.name.trim();
    if (dto.levelId !== undefined) s.levelId = dto.levelId;
    if (dto.isActive !== undefined) s.isActive = dto.isActive;
    return this.subjects.save(s);
  }

  async createLevel(dto: CreateLevelRequest): Promise<CurriculumLevel> {
    const existingCode = await this.levels.findOne({ where: { code: dto.code.trim() } });
    if (existingCode) throw new ConflictException(`Level code ${dto.code} already exists`);
    const all = await this.levels.find();
    const id = dto.id ?? (all.reduce((m, l) => Math.max(m, l.id), 0) + 1);
    if (dto.id !== undefined && all.some((l) => l.id === dto.id)) {
      throw new ConflictException(`Level id ${dto.id} already exists`);
    }
    const sortOrder = dto.sortOrder ?? (all.reduce((m, l) => Math.max(m, l.sortOrder), 0) + 1);
    return this.levels.save(
      this.levels.create({
        id,
        code: dto.code.trim(),
        name: dto.name.trim(),
        examContext: dto.examContext ?? null,
        sortOrder,
        isActive: true,
      }),
    );
  }

  async updateLevel(id: number, dto: UpdateLevelRequest): Promise<CurriculumLevel> {
    const l = await this.levels.findOne({ where: { id } });
    if (!l) throw new NotFoundException('Level not found');
    if (dto.code !== undefined) l.code = dto.code.trim();
    if (dto.name !== undefined) l.name = dto.name.trim();
    if (dto.examContext !== undefined) l.examContext = dto.examContext;
    if (dto.sortOrder !== undefined) l.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) l.isActive = dto.isActive;
    return this.levels.save(l);
  }

  async createPricingBand(dto: CreatePricingBandRequest): Promise<PricingBand> {
    await this.assertLevel(dto.levelId);
    const currency = await this.assertCurrency(dto.currency ?? 'GHS');
    if (dto.minRateMinor < 0 || dto.maxRateMinor < dto.minRateMinor) {
      throw new BadRequestException('Require 0 <= minRateMinor <= maxRateMinor');
    }
    return this.pricingBands.save(
      this.pricingBands.create({
        levelId: dto.levelId,
        currency,
        minRateMinor: dto.minRateMinor,
        maxRateMinor: dto.maxRateMinor,
        effectiveFrom: dto.effectiveFrom ?? today(),
        effectiveTo: null,
      }),
    );
  }

  async updatePricingBand(id: string, dto: UpdatePricingBandRequest): Promise<PricingBand> {
    const b = await this.pricingBands.findOne({ where: { id } });
    if (!b) throw new NotFoundException('Pricing band not found');
    const min = dto.minRateMinor ?? b.minRateMinor;
    const max = dto.maxRateMinor ?? b.maxRateMinor;
    if (min < 0 || max < min) throw new BadRequestException('Require 0 <= minRateMinor <= maxRateMinor');
    b.minRateMinor = min;
    b.maxRateMinor = max;
    if (dto.effectiveFrom !== undefined) b.effectiveFrom = dto.effectiveFrom;
    if (dto.effectiveTo !== undefined) b.effectiveTo = dto.effectiveTo;
    return this.pricingBands.save(b);
  }

  async createFeeRule(dto: CreateFeeRuleRequest): Promise<FeeRule> {
    const currency = await this.assertCurrency(dto.currency ?? 'GHS');
    if (dto.bookingFeeMinMinor < 0 || dto.bookingFeeMaxMinor < dto.bookingFeeMinMinor) {
      throw new BadRequestException('Require 0 <= bookingFeeMinMinor <= bookingFeeMaxMinor');
    }
    return this.feeRules.save(
      this.feeRules.create({
        currency,
        bookingFeeMinMinor: dto.bookingFeeMinMinor,
        bookingFeeMaxMinor: dto.bookingFeeMaxMinor,
        bookingFeePctBps: dto.bookingFeePctBps ?? 0,
        commissionBps: dto.commissionBps ?? 1500,
        ward2DiscountBps: dto.ward2DiscountBps ?? 1000,
        ward3plusDiscountBps: dto.ward3plusDiscountBps ?? 1500,
        noAccessFeeBps: dto.noAccessFeeBps ?? 4000,
        trialDays: dto.trialDays ?? 14,
        minContractMonths: dto.minContractMonths ?? 3,
        escrowAutoreleaseHours: dto.escrowAutoreleaseHours ?? 72,
        disputeWindowHours: dto.disputeWindowHours ?? 48,
        effectiveFrom: dto.effectiveFrom ?? today(),
        effectiveTo: null,
      }),
    );
  }

  async updateFeeRule(id: string, dto: UpdateFeeRuleRequest): Promise<FeeRule> {
    const f = await this.feeRules.findOne({ where: { id } });
    if (!f) throw new NotFoundException('Fee rule not found');
    const min = dto.bookingFeeMinMinor ?? f.bookingFeeMinMinor;
    const max = dto.bookingFeeMaxMinor ?? f.bookingFeeMaxMinor;
    if (min < 0 || max < min) throw new BadRequestException('Require 0 <= bookingFeeMinMinor <= bookingFeeMaxMinor');
    f.bookingFeeMinMinor = min;
    f.bookingFeeMaxMinor = max;
    if (dto.bookingFeePctBps !== undefined) f.bookingFeePctBps = dto.bookingFeePctBps;
    if (dto.commissionBps !== undefined) f.commissionBps = dto.commissionBps;
    if (dto.ward2DiscountBps !== undefined) f.ward2DiscountBps = dto.ward2DiscountBps;
    if (dto.ward3plusDiscountBps !== undefined) f.ward3plusDiscountBps = dto.ward3plusDiscountBps;
    if (dto.noAccessFeeBps !== undefined) f.noAccessFeeBps = dto.noAccessFeeBps;
    if (dto.trialDays !== undefined) f.trialDays = dto.trialDays;
    if (dto.minContractMonths !== undefined) f.minContractMonths = dto.minContractMonths;
    if (dto.escrowAutoreleaseHours !== undefined) f.escrowAutoreleaseHours = dto.escrowAutoreleaseHours;
    if (dto.disputeWindowHours !== undefined) f.disputeWindowHours = dto.disputeWindowHours;
    if (dto.effectiveFrom !== undefined) f.effectiveFrom = dto.effectiveFrom;
    if (dto.effectiveTo !== undefined) f.effectiveTo = dto.effectiveTo;
    return this.feeRules.save(f);
  }

  async createCurrency(dto: CreateCurrencyRequest): Promise<Currency> {
    const code = dto.code.trim().toUpperCase();
    if (code.length !== 3) throw new BadRequestException('Currency code must be 3 letters');
    if (await this.currencies.findOne({ where: { code } })) {
      throw new ConflictException(`Currency ${code} already exists`);
    }
    return this.currencies.save(
      this.currencies.create({ code, name: dto.name.trim(), symbol: dto.symbol.trim(), minorUnit: dto.minorUnit ?? 2, isActive: true }),
    );
  }

  async updateCurrency(code: string, dto: UpdateCurrencyRequest): Promise<Currency> {
    const c = await this.currencies.findOne({ where: { code: code.toUpperCase() } });
    if (!c) throw new NotFoundException('Currency not found');
    if (dto.name !== undefined) c.name = dto.name.trim();
    if (dto.symbol !== undefined) c.symbol = dto.symbol.trim();
    if (dto.minorUnit !== undefined) c.minorUnit = dto.minorUnit;
    if (dto.isActive !== undefined) c.isActive = dto.isActive;
    return this.currencies.save(c);
  }
}
