import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Optional reason a parent gives when cancelling a booking before match. */
export class CancelBookingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
