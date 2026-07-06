import { IsIn, IsOptional } from 'class-validator';
import { BOOKING_STATUSES, type BookingStatus } from '@sua/shared';

export class BookingQueueQueryDto {
  @IsOptional()
  @IsIn(BOOKING_STATUSES)
  status?: BookingStatus;
}
