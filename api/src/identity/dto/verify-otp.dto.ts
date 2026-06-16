import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PUBLIC_REGISTRATION_ROLES, type PublicRegistrationRole } from '@sua/shared';
import { GHANA_E164 } from './request-otp.dto';

class DeviceDto {
  @IsIn(['ios', 'android', 'web'])
  platform!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  pushToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}

export class VerifyOtpDto {
  @Matches(GHANA_E164, { message: 'phoneE164 must be a Ghana number in E.164 format' })
  phoneE164!: string;

  @IsString()
  @Matches(/^\d{4,8}$/, { message: 'code must be 4-8 digits' })
  code!: string;

  // Required only when REGISTERING a new account; existing users (any role,
  // including out-of-band admins) log in via OTP without re-declaring a role.
  @IsOptional()
  @IsIn(PUBLIC_REGISTRATION_ROLES, { message: 'role must be parent or teacher' })
  role?: PublicRegistrationRole;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;

  // Act 843: explicit, affirmative consent is required to register. Enforced for
  // new accounts in the auth service (an existing user logging in need not resend).
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;

  @IsOptional()
  @IsBoolean()
  acceptPrivacy?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceDto)
  device?: DeviceDto;
}
