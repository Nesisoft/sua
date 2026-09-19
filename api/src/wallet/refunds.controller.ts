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
import { MarkRefundFailedDto, MarkRefundPaidDto } from './dto/mark-refund-paid.dto';
import { RefundsService } from './refunds.service';

/**
 * The ops worklist for money Sua owes back to parents.
 *
 * Paying it is still a manual MoMo transfer, so this queue IS the mechanism:
 * without it a refund is a balanced ledger entry nobody can act on.
 */
@Controller('admin/refunds')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  /** Still owed, oldest first — the family that has waited longest is at the top. */
  @Get()
  list() {
    return this.refunds.listOwed();
  }

  /** Recently settled, for audit. `success` only — a failed send was not paid. */
  @Get('paid')
  listPaid() {
    return this.refunds.listPaid();
  }

  /**
   * Refunds ops could not send. Still owed, still backed by cash in
   * `refund_clearing`, and previously visible nowhere in the console at all.
   */
  @Get('stuck')
  listStuck() {
    return this.refunds.listStuck();
  }

  /** Totals, plus whether the queue agrees with the `refund_clearing` balance. */
  @Get('summary')
  summary() {
    return this.refunds.summary();
  }

  /** Record the manual transfer: discharges the debt in the ledger. */
  @Post(':id/mark-paid')
  @HttpCode(HttpStatus.OK)
  markPaid(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkRefundPaidDto,
  ) {
    return this.refunds.markPaid(user.userId, id, dto);
  }

  /** Could not send it (dead number, rejected transfer). Moves no money. */
  @Post(':id/mark-failed')
  @HttpCode(HttpStatus.OK)
  markFailed(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkRefundFailedDto,
  ) {
    return this.refunds.markFailed(user.userId, id, dto.reason);
  }
}

/** A family's own refunds, so they can see money owed without having to ask. */
@Controller('me/refunds')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class MyRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.refunds.listForParent(user.userId);
  }
}
