import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SetLessonLocationDto } from './dto/set-lesson-location.dto';
import { MeetingPointService } from './meeting-point.service';

/**
 * Where to go, and who to call.
 *
 * Both routes are party-scoped by the service, not by the guard — a role alone
 * proves nothing here, since every parent has the `parent` role but only one is
 * a party to any given contract.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class MeetingPointController {
  constructor(private readonly meetingPoint: MeetingPointService) {}

  /** Either party: the pin plus the counterpart's number, once confirmed. */
  @Get('contracts/:contractId/meeting-point')
  get(@CurrentUser() user: AuthUser, @Param('contractId', ParseUUIDPipe) contractId: string) {
    return this.meetingPoint.get(user.userId, contractId);
  }

  /**
   * Parent only — enforced in the service so the failure is a 404 (a non-party
   * must not learn the contract exists) rather than a role-shaped 403.
   */
  @Put('contracts/:contractId/location')
  setLocation(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: SetLessonLocationDto,
  ) {
    return this.meetingPoint.setLocation(user.userId, contractId, dto);
  }
}
