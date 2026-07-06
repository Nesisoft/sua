import { IsOptional, IsString, MaxLength } from 'class-validator';

export class PairWardDeviceDto {
  @IsString()
  @MaxLength(64)
  pairingCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  pushToken?: string;
}
