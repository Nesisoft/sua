import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TEACHING_CAPABILITIES, type TeachingCapability } from '@sua/shared';
import { IsGeohashCell } from '../../common/decorators/is-geohash.decorator';

/** Gate 1 — teacher self-registration profile. All fields optional (partial update). */
export class UpdateTeacherProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;

  @IsOptional()
  @IsIn(TEACHING_CAPABILITIES, { message: 'capability must be in_person, virtual or both' })
  capability?: TeachingCapability;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  languages?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  bio?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(80)
  yearsExperience?: number;

  // Coarse ~5km geohash only — never precise home coordinates (privacy, §2.4).
  @IsOptional()
  @IsString()
  @MaxLength(12)
  @IsGeohashCell()
  serviceGeohash5?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  serviceRadiusKm?: number;

  // photoUrl deliberately REMOVED (migration 0018). It accepted any string,
  // was written straight through, and was emitted raw on the unauthenticated
  // GET /teachers — so a tutor could have pointed every searching parent's
  // browser at a host of their choosing. A photo is now submitted as an object
  // key via PUT /teachers/me/photo and is not shown to anyone until an admin
  // approves it.
}
