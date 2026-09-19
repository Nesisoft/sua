import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import type { DispatchReport } from '../comms/notifications.service';
import { NotificationsService } from '../comms/notifications.service';
import { ProgressSummaryService } from '../comms/progress-summary.service';
import { RetentionService, type RetentionReport } from '../compliance/retention.service';
import { ContractLifecycleService } from '../contracts/contract-lifecycle.service';
import { EscrowLifecycleService } from '../wallet/escrow-lifecycle.service';
import { MonitoringService } from '../observability/monitoring.service';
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
    private readonly notifications: NotificationsService,
    private readonly progress: ProgressSummaryService,
    private readonly monitoring: MonitoringService,
    private readonly retention: RetentionService,
    private readonly contractLifecycle: ContractLifecycleService,
    private readonly escrowLifecycle: EscrowLifecycleService,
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

  @Post('dispatch-notifications')
  @HttpCode(HttpStatus.OK)
  dispatchNotifications(): Promise<DispatchReport> {
    return this.notifications.dispatchQueued();
  }

  @Post('progress')
  @HttpCode(HttpStatus.OK)
  async progressSummaries(): Promise<{ generated: number }> {
    return { generated: await this.progress.generateDue(new Date()) };
  }

  /**
   * Return type is `runAll`'s own, not a hand-written subset — the previous
   * literal here still named only the first two counters, so every monitor added
   * since was invisible to any typed caller even though it was on the wire.
   */
  @Post('monitor')
  @HttpCode(HttpStatus.OK)
  monitor(): ReturnType<MonitoringService['runAll']> {
    return this.monitoring.runAll(new Date());
  }

  @Post('retention')
  @HttpCode(HttpStatus.OK)
  retentionPurge(): Promise<RetentionReport> {
    return this.retention.purgeDue(new Date());
  }

  @Post('escrow-billing')
  @HttpCode(HttpStatus.OK)
  escrowBilling() {
    return this.escrowLifecycle.sweep(new Date());
  }

  @Post('advance-contracts')
  @HttpCode(HttpStatus.OK)
  advanceContracts(): Promise<{ toTrial: number; toActive: number; toCompleted: number }> {
    return this.contractLifecycle.advanceDue(new Date());
  }
}
