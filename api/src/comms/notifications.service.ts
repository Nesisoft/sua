import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { NotificationChannel } from '@sua/shared';
import { Notification } from '../database/entities';

export interface RecordNotificationInput {
  userId: string;
  template: string;
  payload?: Record<string, unknown>;
  channel?: NotificationChannel;
}

/**
 * Records notification intents as `notifications` rows (status 'queued'). Phase 6
 * adds the FCM/SMS/USSD fan-out behind this same surface.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification) private readonly repo: Repository<Notification>,
  ) {}

  record(input: RecordNotificationInput): Promise<Notification> {
    return this.repo.save(
      this.repo.create({
        userId: input.userId,
        template: input.template,
        payload: input.payload ?? {},
        channel: input.channel ?? 'in_app',
        status: 'queued',
      }),
    );
  }

  async recordMany(inputs: RecordNotificationInput[]): Promise<void> {
    for (const input of inputs) {
      await this.record(input);
    }
  }
}
