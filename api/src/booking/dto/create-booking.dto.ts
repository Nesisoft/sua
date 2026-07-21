import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { DELIVERY_MODES, MAX_SESSION_SUBJECTS, type DeliveryMode } from '@sua/shared';

class ScheduleSlotDto {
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

class BookingLineDto {
  @IsUUID()
  wardId!: string;

  // Per-session model: 1–3 subjects the session covers. `subjectId` (singular)
  // is accepted for back-compat and treated as a one-subject session.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SESSION_SUBJECTS)
  @IsUUID('all', { each: true })
  subjectIds?: string[];

  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @IsIn(DELIVERY_MODES, { message: 'mode must be in_person or virtual' })
  mode!: DeliveryMode;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.25)
  @Max(8)
  hoursPerSession!: number;

  @IsInt()
  @Min(1)
  @Max(14)
  sessionsPerWeek!: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleSlotDto)
  schedule?: ScheduleSlotDto[];
}

export class CreateBookingDto {
  @IsUUID()
  teacherId!: string;

  // Lower bound is enforced against fee_rules.min_contract_months in the service.
  @IsInt()
  @Min(1)
  @Max(36)
  durationMonths!: number;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BookingLineDto)
  lines!: BookingLineDto[];
}
