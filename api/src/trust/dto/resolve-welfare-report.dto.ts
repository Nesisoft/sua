import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  WELFARE_REPORT_OUTCOMES,
  type ResolveWelfareReportRequest,
  type WelfareReportOutcome,
} from '@sua/shared';

export class ResolveWelfareReportDto implements ResolveWelfareReportRequest {
  @IsIn(WELFARE_REPORT_OUTCOMES)
  outcome!: WelfareReportOutcome;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;
}
