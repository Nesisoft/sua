import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SESSION_STATUSES, type SessionStatus } from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminCancelSessionDto } from './dto/admin-cancel-session.dto';
import { AdminResolveStuckSessionDto } from './dto/admin-resolve-stuck.dto';
import { SessionLifecycleService } from './session-lifecycle.service';

/** Admin-only session operations (Phase D): list + cancel a single scheduled session. */
@Controller('admin/sessions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminSessionsController {
  constructor(private readonly lifecycle: SessionLifecycleService) {}

  @Get()
  list(@Query('status') status?: string, @Query('contractId') contractId?: string) {
    const validStatus = status && (SESSION_STATUSES as readonly string[]).includes(status)
      ? (status as SessionStatus)
      : undefined;
    return this.lifecycle.listForAdmin({ status: validStatus, contractId: contractId || undefined });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminCancelSessionDto,
  ) {
    return this.lifecycle.adminCancel(user.userId, id, dto.reason);
  }

  /**
   * Unfreeze a lesson that was delivered but never written up — the only way out
   * of `closed`, whose single state-machine exit needs a tutor who may have been
   * removed. `settle` supplies the missing write-up (the ordinary sweep then
   * pays it, leaving the family their window to dispute); `refund` cancels it
   * and frees the escrow.
   */
  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminResolveStuckSessionDto,
  ) {
    return this.lifecycle.adminResolveStuck(user.userId, id, dto.outcome, dto.note);
  }
}
