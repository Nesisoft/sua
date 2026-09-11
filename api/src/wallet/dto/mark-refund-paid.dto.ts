import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PAYMENT_CHANNELS, type PaymentChannel } from '@sua/shared';

export class MarkRefundPaidDto {
  /**
   * The MoMo/bank reference for the transfer that was actually sent. Required:
   * without it there is no way to prove afterwards that a family was paid, and
   * this is the only record — the transfer happens outside Sua.
   */
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  providerRef!: string;

  @IsOptional()
  @IsIn(PAYMENT_CHANNELS as unknown as string[])
  channel?: PaymentChannel;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  provider?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class MarkRefundFailedDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
