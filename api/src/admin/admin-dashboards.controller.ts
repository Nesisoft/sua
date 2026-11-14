import { Controller, Get, UseGuards } from '@nestjs/common';
import type { OpsMetricsDto } from '@sua/shared';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { MonitoringService } from '../observability/monitoring.service';
import { TreasuryService } from '../wallet/treasury.service';
import { PayoutControlService } from '../wallet/payout-control.service';
import { PayoutService } from '../wallet/payout.service';
import { RefundsService } from '../wallet/refunds.service';
import { AdminKpiService } from './admin-kpi.service';

/** Live-ops dashboard + operational KPI views (architecture §9). */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminDashboardsController {
  constructor(
    private readonly kpi: AdminKpiService,
    private readonly monitoring: MonitoringService,
    private readonly refunds: RefundsService,
    private readonly treasury: TreasuryService,
    private readonly payouts: PayoutService,
    private readonly payoutControl: PayoutControlService,
  ) {}

  @Get('dashboards/live-ops')
  liveOps() {
    return this.kpi.liveOps();
  }

  /** Single observability snapshot: KPIs + live-ops + alert counters (Phase 8). */
  @Get('metrics')
  async metrics(): Promise<OpsMetricsDto> {
    const [
      completion,
      dispute,
      payout,
      retention,
      liveOps,
      stuckSessions,
      quarantinedSettlements,
      refunds,
      safeguardingOverdue,
      treasury,
      held,
      automatic,
      awaiting,
    ] = await Promise.all([
      this.kpi.completionRate(),
      this.kpi.disputeResolutionTime(),
      this.kpi.payoutSuccessRate(),
      this.kpi.teacherRetention(),
      this.kpi.liveOps(),
      this.monitoring.countStuck(),
      this.monitoring.countQuarantined(),
      this.refunds.summary(),
      this.monitoring.countSafeguardingOverdue(),
      this.treasury.position(),
      this.payouts.listHeldForFunding(),
      this.payoutControl.isAutomatic(),
      this.payouts.countAwaitingReview(),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      completionRate: completion.value,
      disputeResolutionHours: dispute.averageHours,
      payoutSuccessRate: payout.value,
      teacherRetention: retention.value,
      failedPayouts: payout.failed,
      stuckSessions,
      quarantinedSettlements,
      refundsOwed: refunds.owedCount,
      refundsOwedMinor: refunds.owedMinor,
      refundsStuck: refunds.stuckCount,
      refundsStale: refunds.staleCount,
      refundDriftMinor: refunds.driftMinor,
      safeguardingOverdue,
      treasuryBalanceMinor: treasury.balanceMinor,
      treasuryWithdrawableMinor: treasury.withdrawableNowMinor,
      payoutsHeldForFunding: held.length,
      payoutsPaused: !automatic,
      payoutsAwaitingReview: awaiting,
      liveOps,
    };
  }

  @Get('kpi/completion-rate')
  completionRate() {
    return this.kpi.completionRate();
  }

  @Get('kpi/dispute-resolution-time')
  disputeResolutionTime() {
    return this.kpi.disputeResolutionTime();
  }

  @Get('kpi/payout-success-rate')
  payoutSuccessRate() {
    return this.kpi.payoutSuccessRate();
  }

  @Get('kpi/teacher-retention')
  teacherRetention() {
    return this.kpi.teacherRetention();
  }
}
