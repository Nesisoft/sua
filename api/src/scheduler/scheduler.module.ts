import { DynamicModule, Module } from '@nestjs/common';
import { CommsModule } from '../comms/comms.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { ContractsModule } from '../contracts/contracts.module';
import { ObservabilityModule } from '../observability/observability.module';
import { TeachersModule } from '../teachers/teachers.module';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminSchedulerController } from './admin-scheduler.controller';
import { SchedulerJobsService } from './scheduler-jobs.service';
import { SchedulerLock } from './scheduler-lock';
import { SchedulerRunner } from './scheduler.runner';

/**
 * In-process scheduler (BullMQ was removed — see `scheduler.runner.ts`).
 *
 * The timers only start when `SCHEDULER_ENABLED !== 'false'`, which keeps e2e
 * deterministic. `SchedulerJobsService` is registered either way, because the
 * admin trigger endpoints must stay available to ops and to tests whether or
 * not this instance is the one running the schedule.
 */
@Module({})
export class SchedulerModule {
  static register(): DynamicModule {
    const enabled = process.env.SCHEDULER_ENABLED !== 'false';
    return {
      module: SchedulerModule,
      imports: [
        SessionsModule,
        WalletModule,
        CommsModule,
        ComplianceModule,
        ContractsModule,
        ObservabilityModule,
        TeachersModule,
      ],
      controllers: [AdminSchedulerController],
      providers: [SchedulerJobsService, ...(enabled ? [SchedulerLock, SchedulerRunner] : [])],
    };
  }
}
