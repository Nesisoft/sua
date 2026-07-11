import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DELIVERY_MODES, type AmendmentType, type DeliveryMode } from '@sua/shared';

/**
 * Amendment types the API supports (ward_add is deferred — money-heavy).
 * `contract_cancellation` ends the whole contract (Phase D) — no contract_subject.
 */
export const SUPPORTED_AMENDMENT_TYPES = [
  'mode_change',
  'schedule_change',
  'rate_change',
  'contract_cancellation',
] as const;

class AmendmentScheduleSlotDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be HH:MM (24h)' })
  startTime!: string;

  @IsInt()
  @Min(15)
  @Max(480)
  durationMinutes!: number;
}

/**
 * All proposed-value fields; which are required is validated per type in the
 * service (mode_change → mode; schedule_change → schedules; rate_change →
 * hourlyRateMinor). `contractSubjectId` is required for every supported type.
 */
class ChangePayloadDto {
  // Required for mode/schedule/rate changes; omitted for contract_cancellation
  // (validated per type in the service).
  @IsOptional()
  @IsUUID()
  contractSubjectId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsIn(DELIVERY_MODES, { message: 'mode must be in_person or virtual' })
  mode?: DeliveryMode;

  @IsOptional()
  @IsInt()
  @Min(0)
  hourlyRateMinor?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AmendmentScheduleSlotDto)
  schedules?: AmendmentScheduleSlotDto[];
}

export class ProposeAmendmentDto {
  @IsIn(SUPPORTED_AMENDMENT_TYPES, {
    message: 'amendmentType must be mode_change, schedule_change, or rate_change',
  })
  amendmentType!: AmendmentType;

  @ValidateNested()
  @Type(() => ChangePayloadDto)
  changePayload!: ChangePayloadDto;
}
