import { BullModule } from '@nestjs/bullmq';
import { DynamicModule, Module } from '@nestjs/common';
import { CommsModule } from '../comms/comms.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { AppConfigService } from '../config/app-config.service';
import { ContractsModule } from '../contracts/contracts.module';
import { ObservabilityModule } from '../observability/observability.module';
import { SessionsModule } from '../sessions/sessions.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminSchedulerController } from './admin-scheduler.controller';
import { schedulerRedisConnection } from './redis-connection';
import { SchedulerBootstrap } from './scheduler.bootstrap';
import { SessionQueueProcessor } from './session-queue.processor';

/**
 * Real BullMQ scheduler. The repeatable jobs (generate/reminders/timeouts) and
 * the worker are only registered when SCHEDULER_ENABLED !== 'false' — disabled in
 * tests so e2e is deterministic. The admin trigger endpoints (which call the
 * services directly) are always available for ops + tests.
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
        ...(enabled
          ? [
              BullModule.forRootAsync({
                inject: [AppConfigService],
                useFactory: (config: AppConfigService) => ({
                  connection: schedulerRedisConnection(config.env.REDIS_URL),
                }),
              }),
              BullModule.registerQueue({ name: 'sessions' }),
            ]
          : []),
      ],
      controllers: [AdminSchedulerController],
      providers: enabled ? [SessionQueueProcessor, SchedulerBootstrap] : [],
    };
  }
}
