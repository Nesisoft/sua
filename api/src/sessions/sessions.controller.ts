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
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { NoAccessDto } from './dto/no-access.dto';
import { RedeemStudentJoinDto } from './dto/redeem-student-join.dto';
import { ScanDto } from './dto/scan.dto';
import { SubmitSessionLogDto } from './dto/submit-session-log.dto';
import { VirtualOpenDto } from './dto/virtual-open.dto';
import { WardScanDto } from './dto/ward-scan.dto';
import { SessionLifecycleService } from './session-lifecycle.service';

@Controller('sessions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SessionsController {
  constructor(private readonly lifecycle: SessionLifecycleService) {}

  @Get('me')
  @Roles('teacher', 'parent')
  mine(@CurrentUser() user: AuthUser) {
    return this.lifecycle.getMine(user.userId, user.role);
  }

  @Get(':id')
  @Roles('teacher', 'parent', 'admin', 'super_admin')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.getById(user.userId, user.role, id);
  }

  // --- teacher actions ---
  @Post(':id/arrive')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  arrive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.arrive(user.userId, id);
  }

  @Post(':id/scan-close')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  scanClose(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScanDto,
  ) {
    return this.lifecycle.scanClose(user.userId, id, dto);
  }

  @Post(':id/virtual-close')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  virtualClose(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.virtualClose(user.userId, id);
  }

  @Post(':id/no-access')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  noAccess(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoAccessDto,
  ) {
    return this.lifecycle.noAccess(user.userId, id, dto);
  }

  @Post(':id/log')
  @HttpCode(HttpStatus.CREATED)
  @Roles('teacher')
  log(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitSessionLogDto,
  ) {
    return this.lifecycle.submitLog(user.userId, id, dto);
  }

  // --- parent actions ---
  @Post(':id/scan-open')
  @HttpCode(HttpStatus.OK)
  @Roles('parent')
  scanOpen(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScanDto,
  ) {
    return this.lifecycle.scanOpenByParent(user.userId, id, dto);
  }

  @Post(':id/close-code')
  @HttpCode(HttpStatus.OK)
  @Roles('parent')
  closeCode(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.closeCode(user.userId, id);
  }

  /** Parent issues a one-time code so an account-free student can join a virtual session. */
  @Post(':id/student-join-code')
  @HttpCode(HttpStatus.CREATED)
  @Roles('parent')
  studentJoinCode(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.issueStudentJoinCode(user.userId, id);
  }

  // --- virtual dual-tap (either party) ---
  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher', 'parent')
  join(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VirtualOpenDto,
  ) {
    const role = user.role === 'teacher' ? 'teacher' : 'parent';
    return this.lifecycle.virtualJoin(user.userId, role, id, dto);
  }
}

/** Ward-device check-in (authenticated by the device secret, not JWT). */
@Controller('sessions')
export class WardSessionController {
  constructor(private readonly lifecycle: SessionLifecycleService) {}

  @Post(':id/ward-scan-open')
  @HttpCode(HttpStatus.OK)
  wardScanOpen(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WardScanDto) {
    return this.lifecycle.scanOpenByWardDevice(id, dto);
  }

  /** Public: an account-free student redeems a one-time code to join a virtual session. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('student-join')
  @HttpCode(HttpStatus.OK)
  studentJoin(@Body() dto: RedeemStudentJoinDto) {
    return this.lifecycle.redeemStudentJoin(dto.code);
  }
}
