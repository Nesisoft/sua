import {
  Body,
  Controller,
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
import { AdminCancelSessionDto } from './dto/admin-cancel-session.dto';
import { SessionLifecycleService } from './session-lifecycle.service';

/** Admin-only session operations (Phase D): cancel a single scheduled session. */
@Controller('admin/sessions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminSessionsController {
  constructor(private readonly lifecycle: SessionLifecycleService) {}

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminCancelSessionDto,
  ) {
    return this.lifecycle.adminCancel(user.userId, id, dto.reason);
  }
}
