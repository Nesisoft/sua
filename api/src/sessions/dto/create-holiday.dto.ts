import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { CreateHolidayRequest } from '@sua/shared';

export class CreateHolidayDto implements CreateHolidayRequest {
  /** A calendar day, YYYY-MM-DD. Whether it is a real, non-past day is checked in the service. */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be a calendar day, YYYY-MM-DD' })
  date!: string;

  /** What families and tutors are told the day is, e.g. "Christmas Day". */
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  label!: string;
}
