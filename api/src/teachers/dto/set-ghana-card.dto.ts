import { Matches } from 'class-validator';

/** Ghana Card PIN: 'GHA-' + 9 digits + '-' + 1 check digit, e.g. GHA-123456789-0. */
export const GHANA_CARD_PIN = /^GHA-\d{9}-\d$/i;

export class SetGhanaCardDto {
  @Matches(GHANA_CARD_PIN, {
    message: 'number must be a valid Ghana Card PIN, e.g. GHA-123456789-0',
  })
  number!: string;
}
