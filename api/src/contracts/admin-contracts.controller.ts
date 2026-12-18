import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AmendmentsService } from './amendments.service';
import { AdminCancelContractDto } from './dto/admin-cancel-contract.dto';
import { ResetMeetingRoomDto } from './dto/reset-meeting-room.dto';
import { MeetingRoomService } from './meeting-rooms/meeting-room.service';

/** Admin-only contract operations: force-cancel a contract (Phase D) and manage its lesson room (0020). */
@Controller('admin/contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminContractsController {
  constructor(
    private readonly amendments: AmendmentsService,
    private readonly rooms: MeetingRoomService,
  ) {}

  /**
   * The arrangement's lesson room as ops need to see it: who provides it and
   * whether it works. Never the link — that is a key to a child's lesson.
   */
  @Get(':id/meeting-room')
  meetingRoom(@Param('id', ParseUUIDPipe) id: string) {
    return this.rooms.status(id);
  }

  /** Give a live arrangement a new room (Google setting) or clear the tutor's link. */
  @Post(':id/meeting-room/reset')
  @HttpCode(HttpStatus.OK)
  resetMeetingRoom(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetMeetingRoomDto,
  ) {
    return this.rooms.reset(user.userId, id, dto.reason.trim());
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminCancelContractDto,
  ) {
    return this.amendments.adminCancel(user.userId, id, dto);
  }
}
