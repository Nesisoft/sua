import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { PAYMENT_STATUSES, type PaymentStatus } from '@sua/shared';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { PaymentsService } from './payments.service';

/** Ops view of inbound payments — list (filter by status) + re-verify a stuck charge. */
@Controller('admin/payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  list(@Query('status') status?: string) {
    const valid = status && (PAYMENT_STATUSES as readonly string[]).includes(status);
    return this.payments.listAll(valid ? (status as PaymentStatus) : undefined);
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  reconcile(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.reconcile(id);
  }
}
