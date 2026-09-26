import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequestPayoutDto } from './dto/request-payout.dto';
import { UpdatePayoutPreferenceDto } from './dto/update-payout-preference.dto';
import { EarningsService } from './earnings.service';
import { EscrowLifecycleService } from './escrow-lifecycle.service';
import { EscrowService } from './escrow.service';
import { LedgerService } from './ledger.service';
import { PayoutService } from './payout.service';
import { ReconciliationService } from './reconciliation.service';
import { TreasuryService } from './treasury.service';

/** Teacher wallet: balance/statement, payout preferences, withdrawals. */
@Controller('wallet/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('teacher')
export class WalletController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly payouts: PayoutService,
    private readonly earnings: EarningsService,
  ) {}

  /**
   * The wallet view, with in-flight withdrawals subtracted.
   *
   * Composed here rather than inside `getWalletView` because the ledger knows
   * nothing about payouts and shouldn't: the balance is one fact, what is
   * already spoken for is another.
   */
  @Get()
  async wallet(@CurrentUser() user: AuthUser) {
    const [view, pendingPayoutMinor] = await Promise.all([
      this.ledger.getWalletView(user.userId),
      this.payouts.inFlightMinor(user.userId),
    ]);
    return {
      ...view,
      pendingPayoutMinor,
      availableMinor: Math.max(0, view.balanceMinor - pendingPayoutMinor),
    };
  }

  @Get('earnings')
  getEarnings(@CurrentUser() user: AuthUser) {
    return this.earnings.getEarnings(user.userId);
  }

  @Get('payout-preferences')
  getPreferences(@CurrentUser() user: AuthUser) {
    return this.payouts.getPreference(user.userId);
  }

  @Put('payout-preferences')
  updatePreferences(@CurrentUser() user: AuthUser, @Body() dto: UpdatePayoutPreferenceDto) {
    return this.payouts.updatePreference(user.userId, dto);
  }

  @Get('payouts')
  listPayouts(@CurrentUser() user: AuthUser) {
    return this.payouts.listForTeacher(user.userId);
  }

  @Post('payouts')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentUser() user: AuthUser, @Body() dto: RequestPayoutDto) {
    return this.payouts.request(user.userId, dto);
  }
}

/** Admin money ops: reconciliation + payout fallback queue. */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminMoneyController {
  constructor(
    private readonly reconciliation: ReconciliationService,
    private readonly payouts: PayoutService,
    private readonly escrow: EscrowService,
    private readonly escrowLifecycle: EscrowLifecycleService,
    private readonly treasury: TreasuryService,
  ) {}

  /** Live contracts whose current month has not been paid for — the chase list. */
  @Get('escrow/unfunded')
  unfunded() {
    return this.escrowLifecycle.listUnfunded();
  }

  @Get('reconciliation')
  reconcile() {
    return this.reconciliation.check();
  }

  /**
   * Sua's cash position at the payment gateway.
   *
   * Reconciliation only ever compared the books to themselves, so it read `ok`
   * whether or not the money existed. This is the other half: what the gateway
   * actually holds, what the books say should be there, and what tutors could
   * withdraw today.
   */
  @Get('treasury')
  treasuryPosition() {
    return this.treasury.position();
  }

  /** Withdrawals parked because the gateway balance was short — nothing was sent. */
  @Get('payouts/held')
  heldPayouts() {
    return this.payouts.listHeldForFunding().then((rows) => rows.map((p) => this.payouts.toPublicDto(p)));
  }

  @Get('payouts/failed')
  failedPayouts() {
    return this.payouts.listFailed();
  }

  @Post('payouts/:id/retry')
  @HttpCode(HttpStatus.OK)
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.adminRetry(id);
  }

  @Post('contracts/:id/escrow-refund')
  @HttpCode(HttpStatus.OK)
  async escrowRefund(@Param('id', ParseUUIDPipe) id: string) {
    return { refundedMinor: await this.escrow.refundRemaining(id) };
  }
}
