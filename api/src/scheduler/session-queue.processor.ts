import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { NotificationsService } from '../comms/notifications.service';
import { ProgressSummaryService } from '../comms/progress-summary.service';
import { RetentionService } from '../compliance/retention.service';
import { ContractLifecycleService } from '../contracts/contract-lifecycle.service';
import { EscrowLifecycleService } from '../wallet/escrow-lifecycle.service';
import { MonitoringService } from '../observability/monitoring.service';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';
import { PayoutService } from '../wallet/payout.service';
import { ReconciliationService } from '../wallet/reconciliation.service';
import { SettlementService } from '../wallet/settlement.service';

const GENERATION_HORIZON_DAYS = 28;

/** BullMQ worker — delegates each repeatable job to the (directly-tested) services. */
@Processor('sessions')
export class SessionQueueProcessor extends WorkerHost {
  private readonly logger = new Logger('SessionQueue');

  constructor(
    private readonly scheduling: SessionSchedulingService,
    private readonly settlement: SettlementService,
    private readonly payouts: PayoutService,
    private readonly reconciliation: ReconciliationService,
    private readonly notifications: NotificationsService,
    private readonly progress: ProgressSummaryService,
    private readonly monitoring: MonitoringService,
    private readonly retention: RetentionService,
    private readonly contractLifecycle: ContractLifecycleService,
    private readonly escrowLifecycle: EscrowLifecycleService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    const now = new Date();
    switch (job.name) {
      case 'generate':
        await this.scheduling.generateForActiveContracts(
          now,
          new Date(now.getTime() + GENERATION_HORIZON_DAYS * 86_400_000),
        );
        break;
      case 'reminders':
        await this.scheduling.runDueReminders(now);
        break;
      case 'timeouts':
        await this.scheduling.sweepTimeouts(now);
        break;
      case 'settle':
        await this.settlement.verifyDueSessions(now);
        await this.settlement.settleDueSessions(now);
        break;
      case 'autopayouts':
        await this.payouts.autoWithdrawDue();
        await this.payouts.retryDue();
        break;
      case 'reconcile': {
        const report = await this.reconciliation.check();
        if (!report.ok) this.logger.error('ledger reconciliation drift detected');
        break;
      }
      case 'notifications':
        await this.notifications.dispatchQueued();
        break;
      case 'progress':
        await this.progress.generateDue(now);
        break;
      case 'monitor':
        await this.monitoring.runAll(now);
        break;
      case 'retention':
        await this.retention.purgeDue(now);
        break;
      case 'advance-contracts':
        await this.contractLifecycle.advanceDue(now);
        break;
      case 'escrow-billing':
        await this.escrowLifecycle.sweep(now);
        break;
      default:
        this.logger.warn(`unknown job ${job.name}`);
    }
  }
}
