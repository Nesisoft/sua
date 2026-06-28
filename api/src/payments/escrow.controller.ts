import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { FundEscrowDto } from './dto/fund-escrow.dto';
import { PaymentsService } from './payments.service';

/** Parent funds a contract's monthly escrow (Paystack hosted checkout). */
@Controller('contracts/:id/escrow')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent')
export class EscrowController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('fund')
  @HttpCode(HttpStatus.OK)
  fund(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FundEscrowDto,
  ) {
    return this.payments.initializeEscrowFunding(id, user.userId, dto.period);
  }
}
