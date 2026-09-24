import { IsDefined, IsUrl, MaxLength, ValidateIf } from 'class-validator';

export class SetMeetingLinkDto {
  /**
   * Where this contract's virtual lessons happen (Zoom / Meet / Teams).
   * `null` clears it.
   *
   * REQUIRED, not optional, and that is load-bearing. With `@IsOptional()` an
   * EMPTY BODY passed validation and then `dto.externalLink ?? null` cleared the
   * family's room — a request that looks like a no-op silently destroying the
   * one thing they need in order to attend. Clearing must be said out loud.
   *
   * Validated as a real http(s) URL with an explicit protocol, the same rule as
   * `VirtualOpenDto`. That is not cosmetic: the link is assigned to an anchor's
   * `href` on the PUBLIC student-join page, so the protocol allow-list is what
   * stops a `javascript:` URL becoming stored XSS.
   */
  @IsDefined({ message: 'externalLink is required — send null to clear the meeting link.' })
  @ValidateIf((_o, value) => value !== null)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(512)
  externalLink!: string | null;
}
