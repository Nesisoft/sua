import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
  ValidateNested,
} from 'class-validator';

/** One per-level session rate (validated against the level's band in the service). */
class TeacherLevelRateDto {
  @IsInt()
  @Min(1)
  levelId!: number;

  // Integer minor units (pesewas) — the per-session hourly rate for this level.
  @IsInt()
  @Min(0)
  hourlyRateMinor!: number;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}

/** Replace-all of the tutor's per-level session rates (PUT /teachers/me/levels). */
export class SetTeacherLevelsDto {
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => TeacherLevelRateDto)
  levels!: TeacherLevelRateDto[];
}
