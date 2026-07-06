import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  SAFEGUARDING_OUTCOMES,
  type ResolveSafeguardingRequest,
  type SafeguardingOutcome,
} from '@sua/shared';

export class ResolveSafeguardingDto implements ResolveSafeguardingRequest {
  @IsIn(SAFEGUARDING_OUTCOMES)
  outcome!: SafeguardingOutcome;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
