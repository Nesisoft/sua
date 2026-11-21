import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { requestOrigin } from '../common/request-origin';
import { FundEscrowDto } from './dto/fund-escrow.dto';
import { PaymentsService } from './payments.service';
import { EscrowLifecycleService } from '../wallet/escrow-lifecycle.service';
import { EscrowService } from '../wallet/escrow.service';

/**
 * A contract's monthly escrow: what is owed, what is funded, and paying it.
 *
 * The read is open to BOTH parties — a tutor needs to know whether the month
 * behind their upcoming lessons is actually funded, not just the parent.
 */
@Controller('contracts/:id/escrow')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class EscrowController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly lifecycle: EscrowLifecycleService,
    private readonly escrow: EscrowService,
  ) {}

  @Get()
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lifecycle.statusForParty(id, user.userId);
  }

  /**
   * Ask for carried-forward credit back instead of it covering next month.
   * Parent-only: it is their money, and it can never exceed what is held.
   */
  @Post('refund-credit')
  @HttpCode(HttpStatus.OK)
  @Roles('parent')
  async refundCredit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.lifecycle.statusForParty(id, user.userId); // ownership check
    const refundedMinor = await this.escrow.refundSurplus(id);
    return { refundedMinor };
  }

  @Post('fund')
  @HttpCode(HttpStatus.OK)
  @Roles('parent')
  fund(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FundEscrowDto,
    @Req() req: Request,
  ) {
    return this.payments.initializeEscrowFunding(id, user.userId, dto.period, requestOrigin(req), dto.part);
  }
}

/**
 * "What do I owe, and by when?" across every live arrangement.
 *
 * Separate controller because it hangs off /me, not /contracts/:id. Reminders
 * existed already but a notification is easy to miss and nothing on any screen
 * carried the answer — a parent had to open each booking to find out.
 */
@Controller('me/escrow')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class MyEscrowController {
  constructor(private readonly lifecycle: EscrowLifecycleService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.lifecycle.listForParty(user.userId);
  }
}
