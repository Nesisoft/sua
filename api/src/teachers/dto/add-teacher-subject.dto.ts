import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Min } from 'class-validator';
import { TEACHING_CAPABILITIES, type TeachingCapability } from '@sua/shared';

/** Add (or update) a subject the teacher offers, with a per-subject hourly rate. */
export class AddTeacherSubjectDto {
  @IsUUID()
  subjectId!: string;

  @IsIn(TEACHING_CAPABILITIES, { message: 'mode must be in_person, virtual or both' })
  mode!: TeachingCapability;

  // Integer minor units (pesewas). Validated against the level's pricing band.
  @IsInt()
  @Min(0)
  hourlyRateMinor!: number;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
