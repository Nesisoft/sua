import { Controller, Get, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminKpiService } from './admin-kpi.service';

/** Live-ops dashboard + operational KPI views (architecture §9). */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminDashboardsController {
  constructor(private readonly kpi: AdminKpiService) {}

  @Get('dashboards/live-ops')
  liveOps() {
    return this.kpi.liveOps();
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
