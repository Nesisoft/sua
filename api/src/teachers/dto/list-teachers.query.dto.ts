import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { TEACHING_CAPABILITIES, type TeachingCapability } from '@sua/shared';

/** Public discovery filters (Phase 1 minimal — full search arrives in Phase 2). */
export class ListTeachersQueryDto {
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @IsOptional()
  @IsIn(TEACHING_CAPABILITIES)
  capability?: TeachingCapability;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}
