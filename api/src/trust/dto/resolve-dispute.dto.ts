import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import {
  DISPUTE_RESOLUTIONS,
  type DisputeResolution,
  type ResolveDisputeRequest,
} from '@sua/shared';

export class ResolveDisputeDto implements ResolveDisputeRequest {
  @IsIn(DISPUTE_RESOLUTIONS)
  resolution!: DisputeResolution;

  /** Required (0 < R < gross) when resolution is partial_refund. */
  @IsOptional()
  @IsInt()
  @Min(1)
  refundMinor?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rulingNote?: string;
}
