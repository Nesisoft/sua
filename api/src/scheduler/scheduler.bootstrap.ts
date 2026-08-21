import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';

/** Registers the repeatable session jobs once the queue is up. */
@Injectable()
export class SchedulerBootstrap implements OnModuleInit {
  private readonly logger = new Logger('Scheduler');

  constructor(@InjectQueue('sessions') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const opts = { removeOnComplete: true, removeOnFail: 100 } as const;
    await this.queue.add('generate', {}, { repeat: { every: 3_600_000 }, jobId: 'generate', ...opts });
    await this.queue.add('reminders', {}, { repeat: { every: 600_000 }, jobId: 'reminders', ...opts });
    await this.queue.add('timeouts', {}, { repeat: { every: 300_000 }, jobId: 'timeouts', ...opts });
    await this.queue.add('settle', {}, { repeat: { every: 3_600_000 }, jobId: 'settle', ...opts });
    await this.queue.add('autopayouts', {}, { repeat: { every: 3_600_000 }, jobId: 'autopayouts', ...opts });
    await this.queue.add('reconcile', {}, { repeat: { every: 21_600_000 }, jobId: 'reconcile', ...opts });
    await this.queue.add('notifications', {}, { repeat: { every: 60_000 }, jobId: 'notifications', ...opts });
    await this.queue.add('progress', {}, { repeat: { every: 86_400_000 }, jobId: 'progress', ...opts });
    await this.queue.add('monitor', {}, { repeat: { every: 3_600_000 }, jobId: 'monitor', ...opts });
    await this.queue.add('retention', {}, { repeat: { every: 86_400_000 }, jobId: 'retention', ...opts });
    await this.queue.add('advance-contracts', {}, { repeat: { every: 86_400_000 }, jobId: 'advance-contracts', ...opts });
    // Monthly billing: remind, chase, and pause/resume against the exposure cap.
    await this.queue.add('escrow-billing', {}, { repeat: { every: 86_400_000 }, jobId: 'escrow-billing', ...opts });
    this.logger.log('repeatable money + session + comms + ops jobs registered');
  }
}
