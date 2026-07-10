import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import { bigintTransformer } from './transformers';

@Entity({ name: 'currencies' })
export class Currency {
  @PrimaryColumn({ type: 'char', length: 3 })
  code!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text' })
  symbol!: string;

  @Column({ name: 'minor_unit', type: 'smallint', default: 2 })
  minorUnit!: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;
}

@Entity({ name: 'curriculum_levels' })
export class CurriculumLevel {
  @PrimaryColumn({ type: 'smallint' })
  id!: number;

  @Column({ type: 'text' })
  code!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ name: 'exam_context', type: 'text', nullable: true })
  examContext!: string | null;

  @Column({ name: 'sort_order', type: 'smallint' })
  sortOrder!: number;

  /** Soft-deactivation for admin catalog management (migration 0006). */
  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;
}

@Entity({ name: 'subjects' })
export class Subject {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ name: 'level_id', type: 'smallint' })
  levelId!: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;
}

@Entity({ name: 'pricing_bands' })
export class PricingBand {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'level_id', type: 'smallint' })
  levelId!: number;

  @Column({ type: 'char', length: 3 })
  currency!: string;

  @Column({ name: 'min_rate_minor', type: 'bigint', transformer: bigintTransformer })
  minRateMinor!: number;

  @Column({ name: 'max_rate_minor', type: 'bigint', transformer: bigintTransformer })
  maxRateMinor!: number;

  @Column({ name: 'effective_from', type: 'date' })
  effectiveFrom!: string;

  @Column({ name: 'effective_to', type: 'date', nullable: true })
  effectiveTo!: string | null;
}

@Entity({ name: 'fee_rules' })
export class FeeRule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'char', length: 3 })
  currency!: string;

  @Column({ name: 'booking_fee_min_minor', type: 'bigint', transformer: bigintTransformer })
  bookingFeeMinMinor!: number;

  @Column({ name: 'booking_fee_max_minor', type: 'bigint', transformer: bigintTransformer })
  bookingFeeMaxMinor!: number;

  @Column({ name: 'booking_fee_pct_bps', type: 'int', default: 0 })
  bookingFeePctBps!: number;

  @Column({ name: 'commission_bps', type: 'int', default: 1500 })
  commissionBps!: number;

  @Column({ name: 'ward2_discount_bps', type: 'int', default: 1000 })
  ward2DiscountBps!: number;

  @Column({ name: 'ward3plus_discount_bps', type: 'int', default: 1500 })
  ward3plusDiscountBps!: number;

  @Column({ name: 'no_access_fee_bps', type: 'int', default: 4000 })
  noAccessFeeBps!: number;

  @Column({ name: 'trial_days', type: 'int', default: 14 })
  trialDays!: number;

  @Column({ name: 'min_contract_months', type: 'int', default: 3 })
  minContractMonths!: number;

  @Column({ name: 'escrow_autorelease_hours', type: 'int', default: 72 })
  escrowAutoreleaseHours!: number;

  @Column({ name: 'dispute_window_hours', type: 'int', default: 48 })
  disputeWindowHours!: number;

  @Column({ name: 'effective_from', type: 'date' })
  effectiveFrom!: string;

  @Column({ name: 'effective_to', type: 'date', nullable: true })
  effectiveTo!: string | null;
}

@Entity({ name: 'calendar_exceptions' })
export class CalendarException {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'exception_date', type: 'date' })
  exceptionDate!: string;

  @Column({ type: 'text' })
  label!: string;

  @Column({ name: 'country_code', type: 'char', length: 2, default: 'GH' })
  countryCode!: string;
}
