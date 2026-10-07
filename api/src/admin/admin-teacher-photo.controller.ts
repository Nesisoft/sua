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
import { RejectTeacherPhotoDto } from '../teachers/dto/set-teacher-photo.dto';
import { TeacherPhotoService } from '../teachers/teacher-photo.service';

/**
 * Profile photos waiting on a human before any family sees them.
 *
 * Its own queue rather than a tab inside the verification console, because a
 * photo arrives at two quite different moments: during onboarding, when the
 * verification detail is where a reviewer is already looking, and months later
 * when a long-approved tutor simply changes their picture. The second has no
 * verification row to hang off, and it is the one that would otherwise go
 * unreviewed.
 */
@Controller('admin/teacher-photos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminTeacherPhotoController {
  constructor(private readonly photos: TeacherPhotoService) {}

  @Get()
  list() {
    return this.photos.queue();
  }

  /** The photo goes live to families. Any photo it replaces is deleted. */
  @Post(':teacherId/approve')
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: AuthUser, @Param('teacherId', ParseUUIDPipe) teacherId: string) {
    return this.photos.approve(user.userId, teacherId);
  }

  /** Decline it. The tutor's already-approved photo, if any, is left exactly as it was. */
  @Post(':teacherId/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('teacherId', ParseUUIDPipe) teacherId: string,
    @Body() dto: RejectTeacherPhotoDto,
  ) {
    return this.photos.reject(user.userId, teacherId, dto.note);
  }
}
