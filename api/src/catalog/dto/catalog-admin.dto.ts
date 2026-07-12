import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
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

const Bps = () => Min(0);
const BpsMax = () => Max(10_000);

export class CreateSubjectDto implements CreateSubjectRequest {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsInt() levelId!: number;
}
export class UpdateSubjectDto implements UpdateSubjectRequest {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsInt() levelId?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateLevelDto implements CreateLevelRequest {
  @IsOptional() @IsInt() @Min(1) id?: number;
  @IsString() @MinLength(1) @MaxLength(40) code!: string;
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsString() examContext?: string | null;
  @IsOptional() @IsInt() sortOrder?: number;
}
export class UpdateLevelDto implements UpdateLevelRequest {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) code?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() examContext?: string | null;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreatePricingBandDto implements CreatePricingBandRequest {
  @IsInt() levelId!: number;
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
  @IsInt() @Min(0) minRateMinor!: number;
  @IsInt() @Min(0) maxRateMinor!: number;
  @IsOptional() @IsDateString() effectiveFrom?: string;
}
export class UpdatePricingBandDto implements UpdatePricingBandRequest {
  @IsOptional() @IsInt() @Min(0) minRateMinor?: number;
  @IsOptional() @IsInt() @Min(0) maxRateMinor?: number;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string | null;
}

export class CreateFeeRuleDto implements CreateFeeRuleRequest {
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
  @IsInt() @Min(0) bookingFeeMinMinor!: number;
  @IsInt() @Min(0) bookingFeeMaxMinor!: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() bookingFeePctBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() commissionBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() ward2DiscountBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() ward3plusDiscountBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() noAccessFeeBps?: number;
  @IsOptional() @IsInt() @Min(0) trialDays?: number;
  @IsOptional() @IsInt() @Min(1) minContractMonths?: number;
  @IsOptional() @IsInt() @Min(0) escrowAutoreleaseHours?: number;
  @IsOptional() @IsInt() @Min(0) disputeWindowHours?: number;
  @IsOptional() @IsDateString() effectiveFrom?: string;
}
export class UpdateFeeRuleDto implements UpdateFeeRuleRequest {
  @IsOptional() @IsString() @Length(3, 3) currency?: string;
  @IsOptional() @IsInt() @Min(0) bookingFeeMinMinor?: number;
  @IsOptional() @IsInt() @Min(0) bookingFeeMaxMinor?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() bookingFeePctBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() commissionBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() ward2DiscountBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() ward3plusDiscountBps?: number;
  @IsOptional() @IsInt() @Bps() @BpsMax() noAccessFeeBps?: number;
  @IsOptional() @IsInt() @Min(0) trialDays?: number;
  @IsOptional() @IsInt() @Min(1) minContractMonths?: number;
  @IsOptional() @IsInt() @Min(0) escrowAutoreleaseHours?: number;
  @IsOptional() @IsInt() @Min(0) disputeWindowHours?: number;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string | null;
}

export class CreateCurrencyDto implements CreateCurrencyRequest {
  @IsString() @Length(3, 3) code!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsString() @MinLength(1) @MaxLength(8) symbol!: string;
  @IsOptional() @IsInt() @Min(0) @Max(4) minorUnit?: number;
}
export class UpdateCurrencyDto implements UpdateCurrencyRequest {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(8) symbol?: string;
  @IsOptional() @IsInt() @Min(0) @Max(4) minorUnit?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
