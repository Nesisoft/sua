import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { PAYMENT_CHANNELS, type PaymentChannel } from '@sua/shared';

export class UpdatePayoutPreferenceDto {
  @IsOptional()
  @IsBoolean()
  autoWithdraw?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  thresholdMinor?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  momoNumber?: string;

  @IsOptional()
  @IsIn(PAYMENT_CHANNELS)
  momoChannel?: PaymentChannel;
}
