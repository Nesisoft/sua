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
    this.logger.log('repeatable session jobs registered (generate/reminders/timeouts)');
  }
}
