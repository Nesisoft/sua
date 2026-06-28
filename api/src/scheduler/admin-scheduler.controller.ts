import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { PayoutService } from '../wallet/payout.service';
import { SettlementService } from '../wallet/settlement.service';

const GENERATION_HORIZON_DAYS = 28;

/** Manual scheduler triggers for ops + tests (the same logic the BullMQ jobs run). */
@Controller('admin/scheduler')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminSchedulerController {
  constructor(
    private readonly scheduling: SessionSchedulingService,
    private readonly settlement: SettlementService,
    private readonly payouts: PayoutService,
  ) {}

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  async generate(): Promise<{ generated: number }> {
    const now = new Date();
    const to = new Date(now.getTime() + GENERATION_HORIZON_DAYS * 86_400_000);
    return { generated: await this.scheduling.generateForActiveContracts(now, to) };
  }

  @Post('reminders')
  @HttpCode(HttpStatus.OK)
  async reminders(): Promise<{ reminded: number }> {
    return { reminded: await this.scheduling.runDueReminders(new Date()) };
  }

  @Post('timeouts')
  @HttpCode(HttpStatus.OK)
  timeouts() {
    return this.scheduling.sweepTimeouts(new Date());
  }

  @Post('settle')
  @HttpCode(HttpStatus.OK)
  async settle(): Promise<{ verified: number; settled: number }> {
    const now = new Date();
    const verified = await this.settlement.verifyDueSessions(now);
    const settled = await this.settlement.settleDueSessions(now);
    return { verified, settled };
  }

  @Post('auto-payouts')
  @HttpCode(HttpStatus.OK)
  async autoPayouts(): Promise<{ auto: number; retried: number }> {
    const auto = await this.payouts.autoWithdrawDue();
    const retried = await this.payouts.retryDue();
    return { auto, retried };
  }
}
