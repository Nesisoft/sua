import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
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
import { renderJoinPage, renderJoinScript } from './join-page';
import { SessionLifecycleService } from './session-lifecycle.service';

@Controller('sessions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SessionsController {
  constructor(private readonly lifecycle: SessionLifecycleService) {}

  @Get('me')
  @Roles('teacher', 'parent')
  mine(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.lifecycle.getMine(user.userId, user.role, requestOrigin(req));
  }

  @Get(':id')
  @Roles('teacher', 'parent', 'admin', 'super_admin')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.lifecycle.getById(user.userId, user.role, id, requestOrigin(req));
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
    @Req() req: Request,
  ) {
    return this.lifecycle.scanClose(user.userId, id, dto, requestOrigin(req));
  }

  @Post(':id/virtual-close')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  virtualClose(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.lifecycle.virtualClose(user.userId, id, requestOrigin(req));
  }

  @Post(':id/no-access')
  @HttpCode(HttpStatus.OK)
  @Roles('teacher')
  noAccess(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoAccessDto,
    @Req() req: Request,
  ) {
    return this.lifecycle.noAccess(user.userId, id, dto, requestOrigin(req));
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
    @Req() req: Request,
  ) {
    return this.lifecycle.scanOpenByParent(user.userId, id, dto, requestOrigin(req));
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
  studentJoinCode(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.lifecycle.issueStudentJoinCode(user.userId, id, requestOrigin(req));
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
  wardScanOpen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WardScanDto,
    @Req() req: Request,
  ) {
    return this.lifecycle.scanOpenByWardDevice(id, dto, requestOrigin(req));
  }

  /** Public: an account-free student redeems a one-time code to join a virtual session. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('student-join')
  @HttpCode(HttpStatus.OK)
  studentJoin(@Body() dto: RedeemStudentJoinDto) {
    return this.lifecycle.redeemStudentJoin(dto.code);
  }
}

/**
 * The public origin this request arrived on, so a join link points back at this
 * very deployment with nothing to configure.
 *
 * Reads `x-forwarded-proto` explicitly rather than `req.protocol`: behind
 * Render's proxy the socket is plain HTTP, and without `trust proxy` Express
 * would report `http` — producing links a browser refuses to treat as secure.
 */
export function requestOrigin(req: Request): string | undefined {
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (!host) return undefined;
  const forwarded = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return `${proto || req.protocol || 'https'}://${Array.isArray(host) ? host[0] : host}`;
}

/**
 * The page a child lands on from the one-time link their parent shared.
 *
 * Unauthenticated by design — the whole point is that no account is needed — and
 * served here because there is no separate web front end. Rendering the page does
 * NOT redeem the code; the page posts to `/sessions/student-join` on a tap, so a
 * link preview or prefetch cannot spend a single-use code.
 */
@Controller('join')
export class StudentJoinPageController {
  /**
   * Declared BEFORE `:code` — Nest matches in order, so the param route would
   * otherwise swallow this and serve HTML as JavaScript.
   */
  @Get('app.js')
  @Header('content-type', 'application/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=300')
  script(): string {
    return renderJoinScript();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':code')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  page(@Param('code') code: string): string {
    return renderJoinPage(code);
  }
}
