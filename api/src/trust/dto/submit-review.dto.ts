import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { SubmitReviewRequest } from '@sua/shared';

export class SubmitReviewDto implements SubmitReviewRequest {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
