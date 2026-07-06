import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import { Payout, Session, User } from '../database/entities';
import { MonitoringService } from './monitoring.service';

/**
 * Observability & alerting (Phase 8): the MonitoringService that detects stuck
 * sessions + failed payouts. Consumed by the scheduler's `monitor` job and the
 * admin trigger; RedisService is global.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Session, Payout, User]), CommsModule],
  providers: [MonitoringService],
  exports: [MonitoringService],
})
export class ObservabilityModule {}
