import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { RegisterDeviceRequest } from '@sua/shared';

export class RegisterDeviceDto implements RegisterDeviceRequest {
  @IsIn(['ios', 'android', 'web'])
  platform!: 'ios' | 'android' | 'web';

  @IsOptional()
  @IsString()
  @MaxLength(512)
  pushToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}
