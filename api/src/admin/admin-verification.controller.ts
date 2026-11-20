import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { requestOrigin } from '../common/request-origin';
import { BADGE_TYPES, type BadgeType } from '@sua/shared';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminVerificationService } from './admin-verification.service';
import { GrantBadgeDto } from './dto/grant-badge.dto';
import { LogReferenceContactDto } from './dto/log-reference-contact.dto';
import { ReviewDocumentDto } from './dto/review-document.dto';
import { ReopenVerificationDto } from './dto/reopen-verification.dto';
import { RevokeBadgeDto } from './dto/revoke-badge.dto';
import { VerificationDecisionDto } from './dto/verification-decision.dto';
import { VerificationQueueQueryDto } from './dto/verification-queue.query.dto';

/** Gate 3 — admin teacher-verification console. Admin / super_admin only. */
@Controller('admin/verifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminVerificationController {
  constructor(private readonly verification: AdminVerificationService) {}

  @Get()
  list(@Query() query: VerificationQueueQueryDto) {
    return this.verification.listQueue(query.status);
  }

  // Declared before ':teacherId' so the KPI path is never shadowed.
  @Get('kpi/approval-time')
  approvalTimeKpi() {
    return this.verification.getApprovalTimeKpi();
  }

  @Get(':teacherId')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Req() req: Request,
  ) {
    // The admin is named on each document link, so opening one records who looked.
    return this.verification.getDetail(teacherId, requestOrigin(req), user.userId);
  }

  @Post(':teacherId/claim')
  @HttpCode(HttpStatus.OK)
  claim(@CurrentUser() user: AuthUser, @Param('teacherId', ParseUUIDPipe) teacherId: string) {
    return this.verification.claim(user.userId, teacherId);
  }

  /** Undo a rejection: back to `under_review` so the normal decision flow applies. */
  @Post(':teacherId/reopen')
  @HttpCode(HttpStatus.OK)
  reopen(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() dto: ReopenVerificationDto,
  ) {
    return this.verification.reopen(user.userId, teacherId, dto.note);
  }

  @Post(':teacherId/documents/:documentId/review')
  @HttpCode(HttpStatus.OK)
  reviewDocument(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: ReviewDocumentDto,
  ) {
    return this.verification.reviewDocument(user.userId, teacherId, documentId, dto);
  }

  @Post(':teacherId/references/:referenceId/contact')
  @HttpCode(HttpStatus.OK)
  logReferenceContact(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Param('referenceId', ParseUUIDPipe) referenceId: string,
    @Body() dto: LogReferenceContactDto,
  ) {
    return this.verification.logReferenceContact(user.userId, teacherId, referenceId, dto);
  }

  @Post(':teacherId/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() dto: VerificationDecisionDto,
  ) {
    return this.verification.decide(user.userId, teacherId, dto);
  }

  @Post(':teacherId/badges')
  @HttpCode(HttpStatus.OK)
  grantBadge(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() dto: GrantBadgeDto,
  ) {
    return this.verification.grantBadge(user.userId, teacherId, dto);
  }

  /**
   * `revoked_at` was in the schema and honoured by every reader, but nothing
   * could set it — a badge, once granted, was permanent.
   */
  @Post(':teacherId/badges/:badge/revoke')
  @HttpCode(HttpStatus.OK)
  revokeBadge(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Param('badge') badge: string,
    @Body() dto: RevokeBadgeDto,
  ) {
    if (!(BADGE_TYPES as readonly string[]).includes(badge)) {
      throw new BadRequestException('badge is not a recognised badge type');
    }
    return this.verification.revokeBadge(user.userId, teacherId, badge as BadgeType, dto.reason);
  }
}
