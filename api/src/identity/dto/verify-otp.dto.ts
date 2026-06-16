import { Type } from 'class-transformer';
import {
  Equals,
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

  @IsIn(PUBLIC_REGISTRATION_ROLES, { message: 'role must be parent or teacher' })
  role!: PublicRegistrationRole;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  fullName?: string;

  // Act 843: explicit, affirmative consent is required to register.
  @Equals(true, { message: 'You must accept the Terms of Service' })
  acceptTerms!: boolean;

  @Equals(true, { message: 'You must accept the Privacy Policy' })
  acceptPrivacy!: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceDto)
  device?: DeviceDto;
}
