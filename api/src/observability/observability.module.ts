import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommsModule } from '../comms/comms.module';
import { Payout, SafeguardingCase, Session, User, WelfareReport } from '../database/entities';
import { WalletModule } from '../wallet/wallet.module';
import { MonitoringService } from './monitoring.service';

/**
 * Observability & alerting (Phase 8): the MonitoringService that detects stuck
 * sessions, failed payouts, abandoned settlements, an unattended refund queue
 * and safeguarding work past its internal SLA.
 *
 * The safeguarding entities are registered READ-ONLY here: the monitor only
 * ever observes. Anything that changes a case belongs in TrustModule, which
 * owns the transitions and the audit rows.
 *
 * Consumed by the scheduler's `monitor` job and the admin trigger; RedisService
 * is global.
 *
 * WalletModule is imported for `RefundsService` (the refund backlog is its
 * summary, so re-deriving it here would let the alarm and the console drift
 * apart). Cycle-free: Wallet → Sessions → Comms/Parents, and nothing on that
 * path reaches back to Observability — only Admin and Scheduler import it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Session, Payout, User, SafeguardingCase, WelfareReport]),
    CommsModule,
    WalletModule,
  ],
  providers: [MonitoringService],
  exports: [MonitoringService],
})
export class ObservabilityModule {}
