import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { isCriticalTemplate, type NotificationChannel, type NotificationDto } from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';
import { Notification, User, UserDevice } from '../database/entities';
import { toNotificationDto } from './comms-view';
import { renderNotification } from './notification-content';
import { PUSH_SENDER, PushTokenRevoked, type PushApp, type PushSender } from './push/push-sender';
import { SMS_SENDER, type SmsSender } from './sms/sms-sender';
import { SmsRateLimiter } from './sms/sms-rate-limiter';

export interface RecordNotificationInput {
  userId: string;
  template: string;
  payload?: Record<string, unknown>;
  channel?: NotificationChannel;
}

export interface DispatchReport {
  processed: number;
  pushed: number;
  smsFallback: number;
  delivered: number;
  failed: number;
  /** Left queued because the SMS budget for this minute was spent. Retried next tick. */
  deferred: number;
}

/**
 * Records notification intents (`notifications` rows, status 'queued') and, in
 * Phase 6, dispatches them: FCM push primary, Hubtel SMS fallback for critical
 * templates. In-app-only notifications are delivered by simply being readable in
 * the user's inbox. The `record`/`recordMany` surface is unchanged so Phase 3–5
 * callers are untouched.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    @InjectRepository(Notification) private readonly repo: Repository<Notification>,
    @InjectRepository(UserDevice) private readonly devices: Repository<UserDevice>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    private readonly smsRate: SmsRateLimiter,
    private readonly config: AppConfigService,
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

  // --- reads ---

  async listForUser(userId: string): Promise<NotificationDto[]> {
    const rows = await this.repo.find({ where: { userId }, order: { createdAt: 'DESC' } });
    // One `now` for the whole page, and passed explicitly: a bare
    // `.map(toNotificationDto)` hands the ARRAY INDEX to the second parameter,
    // which would date every row from 1970.
    const now = new Date();
    return rows.map((r) => toNotificationDto(r, now));
  }

  async markRead(userId: string, id: string): Promise<void> {
    await this.repo.update({ id, userId }, { status: 'read' });
  }

  // --- fan-out ---

  /**
   * Dispatch a batch of queued notifications. Each row: attempt push if the
   * recipient has a device token; on no-token/failure fall back to SMS for
   * critical templates; non-critical rows are marked delivered (available
   * in-app). One bad row never fails the batch.
   */
  async dispatchQueued(limit = this.config.env.NOTIFICATION_DISPATCH_BATCH_SIZE): Promise<DispatchReport> {
    const queued = await this.repo.find({
      where: { status: 'queued' },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    const report: DispatchReport = {
      processed: 0,
      pushed: 0,
      smsFallback: 0,
      delivered: 0,
      failed: 0,
      deferred: 0,
    };
    for (const n of queued) {
      report.processed += 1;
      try {
        const outcome = await this.dispatchOne(n);
        report[outcome] += 1;
      } catch (err) {
        this.logger.error(`notification ${n.id} dispatch error: ${(err as Error).message}`);
        await this.mark(n, n.channel, 'failed', null);
        report.failed += 1;
      }
    }
    return report;
  }

  private async dispatchOne(n: Notification): Promise<keyof Omit<DispatchReport, 'processed'>> {
    const content = renderNotification(n.template, n.payload);

    // 1. Try push if the recipient has a registered device token THIS GATEWAY CAN
    //    REACH. Filtering by platform is the whole point: only one device is
    //    picked, so an unreachable newer row (an iPhone, whose token is APNs
    //    while FCM v1 needs an FCM registration token) would otherwise shadow the
    //    Android phone the user actually carries — every push silently failing.
    //
    //    Ordered by last seen, not by creation: `upsertDevice` refreshes
    //    `lastSeenAt` on every launch but never `createdAt`, so creation order
    //    keeps pointing at a handset someone registered once and abandoned.
    //
    // The log sender ALWAYS resolves, so treating it as delivery would mark a row
    // 'sent' and return before the SMS fallback below — silently dropping every
    // critical alert (including ops_welfare_report) the moment a real build
    // registers a device token while PUSH_SENDER is still 'log'. A dev sender
    // must never be able to satisfy a critical notification.
    const pushIsReal = this.push.name !== 'log';
    let user: User | null | undefined;
    if (pushIsReal || !isCriticalTemplate(n.template)) {
      // A token the gateway calls dead is forgotten and the next phone tried.
      // Bounded, so a run of dead tokens can't hold up the sweep.
      for (let attempt = 0; attempt < MAX_PUSH_ATTEMPTS; attempt++) {
        const device = await this.devices.findOne({
          where: {
            userId: n.userId,
            pushToken: Not(IsNull()),
            platform: In([...this.push.platforms]),
          },
          order: { lastSeenAt: { direction: 'DESC', nulls: 'LAST' }, createdAt: 'DESC' },
        });
        if (!device?.pushToken) break;
        // Which app the phone runs decides the APNs topic. Staff have no mobile
        // app, so they are never pushed to (and should never have a device row).
        user ??= await this.users.findOne({ where: { id: n.userId } });
        const app = pushAppFor(user?.role);
        if (!app) break;
        try {
          const { providerRef } = await this.push.send(
            { token: device.pushToken, platform: device.platform, app },
            { title: content.title, body: content.body, data: pushData(n) },
          );
          await this.mark(n, 'push', 'sent', providerRef ?? null);
          return 'pushed';
        } catch (err) {
          if (err instanceof PushTokenRevoked) {
            this.logger.log(`forgetting a dead ${device.platform} push token for ${n.userId}: ${err.message}`);
            await this.devices.delete({ id: device.id });
            continue;
          }
          this.logger.warn(`push failed for ${n.id}: ${(err as Error).message}`);
          break;
        }
      }
    }

    // 2. Fall back to SMS for critical templates.
    if (isCriticalTemplate(n.template)) {
      user ??= await this.users.findOne({ where: { id: n.userId } });
      if (user?.phoneE164) {
        // Gateways cap throughput and OTP logins share the quota. Out of budget =>
        // leave the row QUEUED (never 'failed') so the next sweep retries it.
        if (!(await this.smsRate.tryConsume('notification'))) {
          return 'deferred';
        }
        // `content.sms` is written FOR sms — one sentence. It used to be the push
        // title and body glued with a colon, which is a banner read aloud as a
        // text message.
        const { providerRef } = await this.sms.send(user.phoneE164, content.sms);
        await this.mark(n, 'sms', 'sent', providerRef ?? null);
        return 'smsFallback';
      }
      await this.mark(n, n.channel, 'failed', null);
      return 'failed';
    }

    // 3. Non-critical: delivered in-app (readable in the inbox).
    await this.mark(n, 'in_app', 'delivered', null);
    return 'delivered';
  }

  private async mark(
    n: Notification,
    channel: NotificationChannel,
    status: Notification['status'],
    providerRef: string | null,
  ): Promise<void> {
    n.channel = channel;
    n.status = status;
    n.providerRef = providerRef;
    n.sentAt = status === 'sent' || status === 'delivered' ? new Date() : null;
    await this.repo.save(n);
  }
}

/** How many of a user's phones to try when a token turns out to be dead. */
const MAX_PUSH_ATTEMPTS = 3;

/** The app a user's phone runs, from their role; null for staff, who have none. */
export function pushAppFor(role: string | undefined): PushApp | null {
  return role === 'parent' ? 'parent' : role === 'teacher' ? 'teacher' : null;
}

/**
 * The FCM `data` block for a notification.
 *
 * The payload used to be dropped here — push carried only `{ template }` — so a
 * push tap could not deep-link. The in-app inbox routes by reading `sessionId` /
 * `contractId` off the STORED row, and a tapped push should be able to do
 * exactly the same without a round trip.
 *
 * FCM data values must be strings, so everything is stringified; each value is
 * capped because the whole message must stay under FCM's 4KB limit and one
 * field here is a free-text error (`ops_settlement_stuck.reason`).
 */
const PUSH_DATA_VALUE_LIMIT = 256;

export function pushData(n: Notification): Record<string, string> {
  const out: Record<string, string> = {};
  const payload = (n.payload ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(payload)) {
    if (value === null || value === undefined) continue;
    // `from` and anything google/gcm-prefixed are reserved by FCM and would be
    // rejected for the whole message, not just dropped.
    if (key === 'from' || /^(google|gcm)/i.test(key)) continue;
    const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
    out[key] = str.length > PUSH_DATA_VALUE_LIMIT ? str.slice(0, PUSH_DATA_VALUE_LIMIT) : str;
  }
  // Written LAST, so no payload key can overwrite what the app routes a tap by.
  // `recipientId` lets the app ignore a tap meant for someone else: a phone stays
  // registered for an account's pushes after that account signs out.
  out.template = n.template;
  out.notificationId = n.id;
  out.recipientId = n.userId;
  return out;
}
