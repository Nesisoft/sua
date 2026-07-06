import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ProgressSummaryService } from './progress-summary.service';

/** Monthly progress summaries for parents (and the contract's teacher/admins). */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProgressController {
  constructor(private readonly progress: ProgressSummaryService) {}

  @Get('me/progress-summaries')
  @Roles('parent')
  mine(@CurrentUser() user: AuthUser) {
    return this.progress.listForParent(user.userId);
  }

  @Get('contracts/:contractId/progress-summaries')
  @Roles('parent', 'teacher', 'admin', 'super_admin')
  forContract(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.progress.listForContract(user.userId, user.role, contractId);
  }
}
