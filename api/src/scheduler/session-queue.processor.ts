import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SessionSchedulingService } from '../sessions/session-scheduling.service';

const GENERATION_HORIZON_DAYS = 28;

/** BullMQ worker — delegates each repeatable job to the (directly-tested) services. */
@Processor('sessions')
export class SessionQueueProcessor extends WorkerHost {
  private readonly logger = new Logger('SessionQueue');

  constructor(private readonly scheduling: SessionSchedulingService) {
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
      default:
        this.logger.warn(`unknown job ${job.name}`);
    }
  }
}
