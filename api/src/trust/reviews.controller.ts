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
import { SubmitReviewDto } from './dto/submit-review.dto';
import { ReviewsService } from './reviews.service';

/** Parent-facing reviews on their own contracts. */
@Controller('contracts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post(':contractId/review')
  @HttpCode(HttpStatus.CREATED)
  submit(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: SubmitReviewDto,
  ) {
    return this.reviews.submit(user.userId, contractId, dto);
  }

  @Get(':contractId/review')
  mine(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.reviews.getForContract(user.userId, contractId);
  }
}

/** Public: a teacher's published reviews (shown on their profile in discovery). */
@Controller('teachers')
export class PublicReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get(':teacherId/reviews')
  forTeacher(@Param('teacherId', ParseUUIDPipe) teacherId: string) {
    return this.reviews.listPublicForTeacher(teacherId);
  }
}
