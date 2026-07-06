import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { DELIVERY_MODES, type AmendmentType, type DeliveryMode } from '@sua/shared';

/** Amendment types Phase 7 supports (ward_add is deferred — money-heavy). */
export const SUPPORTED_AMENDMENT_TYPES = ['mode_change', 'schedule_change', 'rate_change'] as const;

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
  @IsUUID()
  contractSubjectId!: string;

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
