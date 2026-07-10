import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { PaymentsService } from './payments.service';

/** A payer's own payments — see status + re-verify a stuck (webhook-missed) charge. */
@Controller('me/payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.payments.listForParent(user.userId);
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  reconcile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.reconcile(id, user.userId);
  }
}
