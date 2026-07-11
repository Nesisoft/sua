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
import { SchedulerBootstrap } from './scheduler.bootstrap';
import { SessionQueueProcessor } from './session-queue.processor';

function redisConnection(url: string): Record<string, unknown> {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    db: u.pathname ? Number(u.pathname.slice(1)) || 0 : 0,
    password: u.password || undefined,
    maxRetriesPerRequest: null, // required by BullMQ workers
  };
}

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
                  connection: redisConnection(config.env.REDIS_URL),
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
