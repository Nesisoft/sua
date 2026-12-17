import type { RoomSweepReport } from '../contracts/meeting-rooms/meeting-room.service';
import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import type { DispatchReport } from '../comms/notifications.service';
import type { RetentionReport } from '../compliance/retention.service';
import { MonitoringService } from '../observability/monitoring.service';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SchedulerJobsService } from './scheduler-jobs.service';

/**
 * Manual scheduler triggers for ops and tests.
 *
 * Every route is a thin shell over `SchedulerJobsService`, which is also what
 * the timer calls — so triggering a job by hand during an incident runs exactly
 * the code the schedule runs, rather than a second copy that can drift.
 *
 * `admin-scheduler.routes.spec` pins these paths to `SCHEDULER_JOBS`, the list
 * the admin console renders its cards from.
 */
@Controller('admin/scheduler')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminSchedulerController {
  constructor(private readonly jobs: SchedulerJobsService) {}

  @Post('generate')
  @HttpCode(HttpStatus.OK)
  generate(): Promise<{ generated: number }> {
    return this.jobs.generate();
  }

  @Post('reminders')
  @HttpCode(HttpStatus.OK)
  reminders(): Promise<{ reminded: number }> {
    return this.jobs.reminders();
  }

  @Post('timeouts')
  @HttpCode(HttpStatus.OK)
  timeouts() {
    return this.jobs.timeouts();
  }

  @Post('settle')
  @HttpCode(HttpStatus.OK)
  settle(): Promise<{ verified: number; settled: number }> {
    return this.jobs.settle();
  }

  @Post('auto-payouts')
  @HttpCode(HttpStatus.OK)
  autoPayouts(): Promise<{ auto: number; retried: number }> {
    return this.jobs.autoPayouts();
  }

  @Post('dispatch-notifications')
  @HttpCode(HttpStatus.OK)
  dispatchNotifications(): Promise<DispatchReport> {
    return this.jobs.dispatchNotifications();
  }

  @Post('progress')
  @HttpCode(HttpStatus.OK)
  progressSummaries(): Promise<{ generated: number }> {
    return this.jobs.progressSummaries();
  }

  /**
   * Return type is `runAll`'s own, not a hand-written subset — the previous
   * literal here still named only the first two counters, so every monitor added
   * since was invisible to any typed caller even though it was on the wire.
   */
  @Post('monitor')
  @HttpCode(HttpStatus.OK)
  monitor(): ReturnType<MonitoringService['runAll']> {
    return this.jobs.monitor();
  }

  @Post('retention')
  @HttpCode(HttpStatus.OK)
  retentionPurge(): Promise<RetentionReport> {
    return this.jobs.retentionPurge();
  }

  @Post('escrow-billing')
  @HttpCode(HttpStatus.OK)
  escrowBilling() {
    return this.jobs.escrowBilling();
  }

  @Post('call-off-unpaid')
  @HttpCode(HttpStatus.OK)
  callOffUnpaid(): Promise<{ calledOff: number; arrangements: number }> {
    return this.jobs.callOffUnpaid();
  }

  @Post('advance-contracts')
  @HttpCode(HttpStatus.OK)
  advanceContracts(): Promise<{ toTrial: number; toActive: number; toCompleted: number }> {
    return this.jobs.advanceContracts();
  }

  @Post('child-safety-renewal')
  @HttpCode(HttpStatus.OK)
  childSafetyRenewal(): Promise<{ unsigned: number; notified: number; hidden: number }> {
    return this.jobs.childSafetyRenewal();
  }

  @Post('meeting-rooms')
  @HttpCode(HttpStatus.OK)
  meetingRooms(): Promise<RoomSweepReport> {
    return this.jobs.meetingRooms();
  }
}
