import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Taking a trust signal back is as consequential as awarding one — a parent may
 * have chosen this tutor because of it — so the reason is mandatory and lands in
 * the audit row.
 */
export class RevokeBadgeDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
