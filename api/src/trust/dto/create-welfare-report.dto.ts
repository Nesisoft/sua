import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import {
  WELFARE_REPORT_CATEGORIES,
  type CreateWelfareReportRequest,
  type WelfareReportCategory,
} from '@sua/shared';

export class CreateWelfareReportDto implements CreateWelfareReportRequest {
  @IsIn(WELFARE_REPORT_CATEGORIES)
  category!: WelfareReportCategory;

  // Required, and long enough to be actionable: an empty "concern" wastes a
  // same-day escalation and tells the reviewer nothing.
  @IsString()
  @MinLength(10)
  @MaxLength(4000)
  detail!: string;

  @IsOptional()
  @IsUUID()
  contractId?: string;

  @IsOptional()
  @IsUUID()
  wardId?: string;
}
