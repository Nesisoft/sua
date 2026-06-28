import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateWardDeviceDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;
}
