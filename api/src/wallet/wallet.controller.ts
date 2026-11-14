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
import { CancelPayoutDto, MarkPayoutPaidDto, PausePayoutsDto, ResumePayoutsDto } from './dto/payout-control.dto';
import { RequestPayoutDto } from './dto/request-payout.dto';
import { RecordTreasuryMovementDto } from './dto/treasury-movement.dto';
import { UpdatePayoutPreferenceDto } from './dto/update-payout-preference.dto';
import { EarningsService } from './earnings.service';
import { EscrowLifecycleService } from './escrow-lifecycle.service';
import { EscrowService } from './escrow.service';
import { LedgerService } from './ledger.service';
import { PayoutControlService } from './payout-control.service';
import { PayoutService } from './payout.service';
import { ReconciliationService } from './reconciliation.service';
import { TreasuryMovementsService } from './treasury-movements.service';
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
    private readonly control: PayoutControlService,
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
    const [view, pendingPayoutMinor, automatic] = await Promise.all([
      this.ledger.getWalletView(user.userId),
      this.payouts.inFlightMinor(user.userId),
      this.control.isAutomatic(),
    ]);
    return {
      ...view,
      pendingPayoutMinor,
      availableMinor: Math.max(0, view.balanceMinor - pendingPayoutMinor),
      // Whether a withdrawal waits for Sua to check it. Never the reason why.
      withdrawalsUnderReview: !automatic,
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
    private readonly control: PayoutControlService,
    private readonly movements: TreasuryMovementsService,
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

  /**
   * Record money Sua itself moved in or out of the gateway balance — its own
   * earnings taken out, or a top-up put in — so the treasury's unexplained figure
   * keeps meaning something. Taking out is capped at Sua's own share.
   */
  @Post('treasury/movements')
  @HttpCode(HttpStatus.OK)
  recordTreasuryMovement(@CurrentUser() user: AuthUser, @Body() dto: RecordTreasuryMovementDto) {
    return this.movements.record(user.userId, dto);
  }

  /** The most recent money moves, newest first, with who recorded each and why. */
  @Get('treasury/movements')
  treasuryMovements() {
    return this.movements.list();
  }

  /** Withdrawals parked because the gateway balance was short — nothing was sent. */
  @Get('payouts/held')
  heldPayouts() {
    return this.payouts.listHeldForFunding().then((rows) => this.payouts.toAdminDtos(rows));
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

  // --- automatic payouts on/off, and paying by hand ---

  /** Whether withdrawals are sent automatically, and who last changed that and why. */
  @Get('payouts/control')
  payoutControl() {
    return this.control.state();
  }

  /**
   * Stop sending withdrawals automatically. Requests are still accepted and wait
   * for an operator; money already moving is still recorded. Pages every admin.
   */
  @Post('payouts/pause')
  @HttpCode(HttpStatus.OK)
  pausePayouts(@CurrentUser() user: AuthUser, @Body() dto: PausePayoutsDto) {
    return this.control.pause(user.userId, dto.reason);
  }

  /** Send withdrawals automatically again; queued ones go out on the next hourly sweep. */
  @Post('payouts/resume')
  @HttpCode(HttpStatus.OK)
  resumePayouts(@CurrentUser() user: AuthUser, @Body() dto: ResumePayoutsDto) {
    return this.control.resume(user.userId, dto.note);
  }

  /** Withdrawals waiting for a person: queued while off, or claimed to pay by hand. */
  @Get('payouts/awaiting')
  awaitingPayouts() {
    return this.payouts.listAwaitingReview();
  }

  /**
   * Step 1 of a hand payment: take the payout out of automatic sending. Checks
   * the gateway first, so nothing it is already sending can also be paid by hand.
   */
  @Post('payouts/:id/claim-manual')
  @HttpCode(HttpStatus.OK)
  claimManual(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.claimForHandPayment(id, user.userId);
  }

  /** Step 3: record the money sent from Sua's own mobile money number. */
  @Post('payouts/:id/mark-paid')
  @HttpCode(HttpStatus.OK)
  markPaid(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MarkPayoutPaidDto) {
    return this.payouts.markPaidByHand(id, user.userId, dto.providerRef, dto.note);
  }

  /** Undo a claim nobody acted on: hand the payout back to automatic sending. */
  @Post('payouts/:id/release-manual')
  @HttpCode(HttpStatus.OK)
  releaseManual(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.releaseHandPayment(id, user.userId);
  }

  /** Don't pay: the money goes back to the tutor's available balance. The reason stays internal. */
  @Post('payouts/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelPayout(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelPayoutDto) {
    return this.payouts.cancel(id, user.userId, dto.reason);
  }

  @Post('contracts/:id/escrow-refund')
  @HttpCode(HttpStatus.OK)
  async escrowRefund(@Param('id', ParseUUIDPipe) id: string) {
    return { refundedMinor: await this.escrow.refundRemaining(id) };
  }
}
