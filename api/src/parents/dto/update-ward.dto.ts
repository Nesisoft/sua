import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpdateWardDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  age?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  levelId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  classLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  schoolName?: string;
}
