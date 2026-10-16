import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { BookingModule } from './booking/booking.module';
import { CommsModule } from './comms/comms.module';
import { AuditModule } from './common/audit.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfigService } from './config/app-config.service';
import { ConfigModule } from './config/config.module';
import { CatalogModule } from './catalog/catalog.module';
import { ComplianceModule } from './compliance/compliance.module';
import { PoliciesModule } from './policies/policies.module';
import { SupportModule } from './support/support.module';
import { ContractsModule } from './contracts/contracts.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { IdentityModule } from './identity/identity.module';
import { LoggingModule } from './logging/logging.module';
import { ParentsModule } from './parents/parents.module';
import { PaymentsModule } from './payments/payments.module';
import { RedisModule } from './redis/redis.module';
import { RedisService } from './redis/redis.service';
import { RedisThrottlerStorage } from './common/redis-throttler.storage';
import { SchedulerModule } from './scheduler/scheduler.module';
import { SessionsModule } from './sessions/sessions.module';
import { StorageModule } from './storage/storage.module';
import { TeachersModule } from './teachers/teachers.module';
import { TrustModule } from './trust/trust.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot(),
    LoggingModule,
    DatabaseModule,
    RedisModule,
    AuditModule,
    ThrottlerModule.forRootAsync({
      // `storage` is load-bearing, not tuning: without it the throttler keeps its
      // counters in this process's memory, so every limit is per-instance and a
      // second API instance silently doubles the configured rate. RedisModule is
      // @Global, so RedisService injects here directly.
      inject: [AppConfigService, RedisService],
      useFactory: (config: AppConfigService, redis: RedisService) => ({
        throttlers: [{ ttl: 60_000, limit: config.isTest ? 100_000 : 60 }],
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
    ComplianceModule,
    PoliciesModule,
    SupportModule,
    IdentityModule,
    StorageModule,
    CatalogModule,
    TeachersModule,
    ParentsModule,
    BookingModule,
    PaymentsModule,
    CommsModule,
    SessionsModule,
    WalletModule,
    TrustModule,
    ContractsModule,
    SchedulerModule.register(),
    AdminModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
