import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Optional reason an admin gives when cancelling a scheduled session. */
export class AdminCancelSessionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
