import { IsBoolean } from 'class-validator';
import type { SetAvailabilityRequest } from '@sua/shared';

/** Teacher pauses/resumes new bookings. */
export class SetAvailabilityDto implements SetAvailabilityRequest {
  @IsBoolean()
  acceptingBookings!: boolean;
}
