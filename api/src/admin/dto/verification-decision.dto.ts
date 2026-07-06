import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { VerificationDecision } from '@sua/shared';

export class VerificationDecisionDto {
  @IsIn(['approved', 'more_info_required', 'rejected'], {
    message: 'decision must be approved, more_info_required or rejected',
  })
  decision!: VerificationDecision;

  // Required (enforced in the service) for more_info_required / rejected.
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
