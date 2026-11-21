import { IsIn, IsOptional, Matches } from 'class-validator';
import { ESCROW_PAYMENT_PARTS, type EscrowPaymentPart } from '@sua/shared';

export class FundEscrowDto {
  /** Calendar month to fund, 'YYYY-MM'. Defaults to the current month. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'period must be YYYY-MM' })
  period?: string;

  /** `full` (the default) pays everything still owed; `half` pays half of it. */
  @IsOptional()
  @IsIn(ESCROW_PAYMENT_PARTS)
  part?: EscrowPaymentPart;
}
