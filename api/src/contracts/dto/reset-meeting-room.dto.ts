import { IsString, MaxLength, MinLength } from 'class-validator';

export class ResetMeetingRoomDto {
  /**
   * Why the room is being replaced. Required: replacing a room sends both
   * parties to a new link, and an unexplained change is hard to answer for when
   * a family asks why.
   */
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
