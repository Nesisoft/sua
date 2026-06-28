import { IsString, IsUUID, MaxLength } from 'class-validator';
import { ScanDto } from './scan.dto';

/** A paired ward device opening a session on the parent's behalf. */
export class WardScanDto extends ScanDto {
  @IsUUID()
  wardDeviceId!: string;

  @IsString()
  @MaxLength(128)
  deviceSecret!: string;
}
