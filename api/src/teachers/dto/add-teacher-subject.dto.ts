import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Min } from 'class-validator';
import { TEACHING_CAPABILITIES, type TeachingCapability } from '@sua/shared';

/**
 * Add (or update) a subject the teacher lists as a *strength* (per-session
 * model). Pricing now lives on the level, so the per-subject rate is optional.
 */
export class AddTeacherSubjectDto {
  @IsUUID()
  subjectId!: string;

  @IsIn(TEACHING_CAPABILITIES, { message: 'mode must be in_person, virtual or both' })
  mode!: TeachingCapability;

  // Optional integer minor units (pesewas). Ignored for pricing under the
  // per-session model; kept for back-compat.
  @IsOptional()
  @IsInt()
  @Min(0)
  hourlyRateMinor?: number;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
