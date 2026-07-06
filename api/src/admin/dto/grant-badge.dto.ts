import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { BADGE_TYPES, type BadgeType } from '@sua/shared';

export class GrantBadgeDto {
  @IsIn(BADGE_TYPES, { message: 'badge is not a recognised badge type' })
  badge!: BadgeType;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  detail?: string;
}
