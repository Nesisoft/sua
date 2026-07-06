import { IsString, MaxLength, MinLength } from 'class-validator';
import type { OpenDisputeRequest } from '@sua/shared';

export class OpenDisputeDto implements OpenDisputeRequest {
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;
}
