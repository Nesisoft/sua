import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Parent profile (Phase 2). Coarse geohash only — no precise home coordinates. */
export class UpdateParentProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  region?: string;

  @IsOptional()
  @IsString()
  @MaxLength(12)
  addressGeohash5?: string;
}
