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
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminReviewsQueryDto, ModerateReviewDto, ReportReviewDto } from './dto/review-moderation.dto';
import { ReviewModerationService } from './review-moderation.service';

/** Report a review showing on a tutor's profile (Apple guideline 1.2). */
@Controller('reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class ReviewReportsController {
  constructor(private readonly moderation: ReviewModerationService) {}

  @Post(':id/report')
  @HttpCode(HttpStatus.OK)
  report(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportReviewDto,
  ) {
    return this.moderation.report(user, id, dto.reason);
  }
}

/** The console's review queue: keep a reported review, take one down, or put one back. */
@Controller('admin/reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminReviewsController {
  constructor(private readonly moderation: ReviewModerationService) {}

  @Get()
  list(@Query() query: AdminReviewsQueryDto) {
    return this.moderation.list(query.filter ?? 'reported');
  }

  @Post(':id/keep')
  @HttpCode(HttpStatus.OK)
  keep(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateReviewDto) {
    return this.moderation.moderate(user.userId, id, 'keep', dto.reason);
  }

  @Post(':id/hide')
  @HttpCode(HttpStatus.OK)
  hide(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateReviewDto) {
    return this.moderation.moderate(user.userId, id, 'hide', dto.reason);
  }

  @Post(':id/unhide')
  @HttpCode(HttpStatus.OK)
  unhide(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateReviewDto) {
    return this.moderation.moderate(user.userId, id, 'unhide', dto.reason);
  }
}
