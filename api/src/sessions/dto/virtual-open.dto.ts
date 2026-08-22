import { IsOptional, IsUrl, MaxLength } from 'class-validator';

export class VirtualOpenDto {
  /**
   * Where the lesson happens (Zoom / Meet / Teams). Optional: when omitted the
   * session inherits the most recent link used on the same contract.
   *
   * Validated as a real http(s) URL — an unopenable string is worse than none,
   * because the family taps it, nothing happens, and the lesson is missed.
   */
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(512)
  externalLink?: string;
}
