import { IsIn, IsInt, IsOptional, IsString, Min, MaxLength } from 'class-validator';
import { PAYMENT_CHANNELS, type PaymentChannel } from '@sua/shared';

export class RequestPayoutDto {
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  momoNumber?: string;

  @IsOptional()
  @IsIn(PAYMENT_CHANNELS)
  channel?: PaymentChannel;
}
