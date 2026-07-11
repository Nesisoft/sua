import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CANCELLATION_INITIATORS, type CancellationInitiator } from '@sua/shared';

/** Admin-forced contract cancellation (bypasses counter-party approval). */
export class AdminCancelContractDto {
  @IsIn(CANCELLATION_INITIATORS, { message: 'initiatedBy must be parent or teacher' })
  initiatedBy!: CancellationInitiator;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
