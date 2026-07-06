import { IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ScanDto {
  @IsString()
  @MaxLength(64)
  nonce!: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  deviceId?: string;
}
