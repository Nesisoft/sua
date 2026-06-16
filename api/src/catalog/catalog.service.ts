import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  CalendarException,
  Currency,
  CurriculumLevel,
  FeeRule,
  PricingBand,
  Subject,
} from '../database/entities';

/** Read-only access to the seeded reference / config data. */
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
}
