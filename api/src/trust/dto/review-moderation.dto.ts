import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  ADMIN_REVIEW_FILTERS,
  REVIEW_REPORT_REASONS,
  type AdminReviewFilter,
  type ModerateReviewRequest,
  type ReportReviewRequest,
  type ReviewReportReason,
} from '@sua/shared';

export class ReportReviewDto implements ReportReviewRequest {
  @IsIn(REVIEW_REPORT_REASONS)
  reason!: ReviewReportReason;
}

export class ModerateReviewDto implements ModerateReviewRequest {
  // Taking a review down, or putting one back, is the record of a judgement
  // about what a parent was allowed to say. An unexplained one cannot be
  // checked afterwards.
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}

export class AdminReviewsQueryDto {
  @IsOptional()
  @IsIn(ADMIN_REVIEW_FILTERS)
  filter?: AdminReviewFilter;
}
