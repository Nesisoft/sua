import { IsOptional, Matches } from 'class-validator';

export class FundEscrowDto {
  /** Calendar month to fund, 'YYYY-MM'. Defaults to the current month. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'period must be YYYY-MM' })
  period?: string;
}
