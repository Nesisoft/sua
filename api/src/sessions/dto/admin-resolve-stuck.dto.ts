import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { STUCK_SESSION_OUTCOMES, type StuckSessionOutcome } from '@sua/shared';

export class AdminResolveStuckSessionDto {
  @IsIn(STUCK_SESSION_OUTCOMES as unknown as string[])
  outcome!: StuckSessionOutcome;

  /**
   * Mandatory, and not a formality: this moves a family's money either to the
   * tutor or back to the family on a lesson with no write-up, and the note is
   * the only record of why. An unexplained override is as hard to audit
   * afterwards as the frozen session it resolves.
   */
  @IsString()
  @MinLength(10, { message: 'Say what you checked and why — at least 10 characters.' })
  @MaxLength(1000)
  note!: string;
}
