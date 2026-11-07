import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { LogoutRequest } from '@sua/shared';
import { RefreshDto } from './refresh.dto';

export class LogoutDto extends RefreshDto implements LogoutRequest {
  /**
   * This phone's push token. Same bound as `RegisterDeviceDto.pushToken`, since
   * it names a row that DTO wrote. Not `@IsNotEmpty`: a validation failure here
   * would 400 the whole request and leave the refresh token unrevoked, so an
   * empty value is simply treated as absent.
   */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  pushToken?: string;
}
