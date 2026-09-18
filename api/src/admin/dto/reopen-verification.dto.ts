import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Reopening a rejection reverses a decision that cost a tutor a month of
 * earning, so the reason is mandatory — an unexplained reversal is as hard to
 * audit after the fact as the mistake it corrects.
 */
export class ReopenVerificationDto {
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  note!: string;
}
