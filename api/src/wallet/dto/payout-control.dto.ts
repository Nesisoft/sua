import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type {
  CancelPayoutRequest,
  MarkPayoutPaidRequest,
  PausePayoutsRequest,
  ResumePayoutsRequest,
} from '@sua/shared';

/**
 * Switching automatic payouts off stops every tutor's pay, so the reason is the
 * record of that judgement — the rest of the team is paged with it.
 */
export class PausePayoutsDto implements PausePayoutsRequest {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

export class ResumePayoutsDto implements ResumePayoutsRequest {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class MarkPayoutPaidDto implements MarkPayoutPaidRequest {
  /** The MoMo transaction id. An untraceable "paid" is worse than none. */
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  providerRef!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelPayoutDto implements CancelPayoutRequest {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
