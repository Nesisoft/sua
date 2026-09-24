import { Body, Controller, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SetMeetingLinkDto } from './dto/set-meeting-link.dto';
import { MeetingLinkService } from './meeting-link.service';

/** The standing video room for a contract's virtual lessons. */
@Controller('contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MeetingLinkController {
  constructor(private readonly links: MeetingLinkService) {}

  // Deliberately write-only. Both parties already read the room through
  // `SessionDto.externalLink`, which is where they actually need it; a
  // contract-level GET with no caller is the shape this repo has been bitten by
  // before (a `removeWard` that 500'd for years because nothing called it).

  /**
   * Tutor-only. Settable OUTSIDE a join, which is the whole point: the 24h-ahead
   * reminder asks the tutor to add a link, and until now there was nowhere to
   * put one.
   */
  @Put(':id/meeting-link')
  @Roles('teacher')
  set(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetMeetingLinkDto,
  ) {
    return this.links.set(user.userId, id, dto.externalLink ?? null);
  }
}
