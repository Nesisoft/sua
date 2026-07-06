import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TEACHING_CAPABILITIES, type TeacherSort, type TeachingCapability } from '@sua/shared';

const SORTS: TeacherSort[] = ['rating', 'distance', 'rate_asc', 'rate_desc'];

/** Public discovery filters (Phase 2). Query strings are coerced via @Type. */
export class ListTeachersQueryDto {
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  levelId?: number;

  @IsOptional()
  @IsIn(TEACHING_CAPABILITIES)
  capability?: TeachingCapability;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minRateMinor?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxRateMinor?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  minRating?: number;

  @IsOptional()
  @IsString()
  @MaxLength(12)
  near?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  radiusKm?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsIn(SORTS)
  sort?: TeacherSort;
}
