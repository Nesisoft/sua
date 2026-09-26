import { IsInt, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

export class GoodwillRefundDto {
  @IsUUID()
  sessionId!: string;

  /**
   * Pesewas. Bounded server-side by what the lesson actually took from the
   * family — `netToTeacherMinor + commissionMinor`, which for a wasted trip is
   * only the compensation share.
   */
  @IsInt()
  @Min(1)
  amountMinor!: number;

  /**
   * Why. Mandatory: this pays a family out of Sua's own revenue with no
   * counter-party approval and no automatic trigger, so the operator's
   * reasoning IS the control. It lands in the audit row.
   */
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}
