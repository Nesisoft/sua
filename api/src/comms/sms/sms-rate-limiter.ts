import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { RedisService } from '../../redis/redis.service';

/** What the SMS budget is being spent on. OTP outranks notifications. */
export type SmsPurpose = 'otp' | 'notification';

/**
 * Fixed-window rate limiter for outbound SMS, shared by every sender.
 *
 * SMS gateways cap throughput (Hubtel's retail docs state ~5 requests/minute; the
 * SMS-for-Business docs state no explicit limit, so the default is deliberately
 * conservative and should be raised to the account's real ceiling), while the
 * notification sweep drains a batch of up to `NOTIFICATION_DISPATCH_BATCH_SIZE`
 * every 60s. Without a budget, one burst of critical notifications would blow the
 * gateway limit — and, worse, starve interactive **OTP logins**, which share the
 * same account quota. So notifications may only spend down to a reserve that is
 * kept for OTP.
 *
 * Redis-backed (not in-process) so the budget stays correct across restarts and if
 * the API is ever scaled beyond one instance.
 */
@Injectable()
export class SmsRateLimiter {
  private readonly logger = new Logger('SmsRateLimiter');

  constructor(
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  private get limit(): number {
    return this.config.env.SMS_RATE_LIMIT_PER_MINUTE;
  }

  /** Sends a notification may NOT consume — headroom kept for interactive logins. */
  private get otpReserve(): number {
    return Math.min(this.config.env.SMS_OTP_RESERVE_PER_MINUTE, this.limit);
  }

  private key(): string {
    // Fixed one-minute window; the key expires on its own so there's nothing to sweep.
    return `sms:rate:${Math.floor(Date.now() / 60_000)}`;
  }

  /**
   * Try to spend one unit of this minute's budget.
   *
   * Returns false when the caller should back off — for notifications that means
   * "leave it queued and retry next tick", never "mark it failed".
   */
  async tryConsume(purpose: SmsPurpose): Promise<boolean> {
    const ceiling = purpose === 'otp' ? this.limit : this.limit - this.otpReserve;
    if (ceiling <= 0) return false;

    const key = this.key();
    const used = await this.redis.client.incr(key);
    if (used === 1) {
      // First send in this window — expire slightly past the window to be safe.
      await this.redis.client.expire(key, 120);
    }
    if (used > ceiling) {
      // Give the unit back so a blocked notification doesn't consume OTP headroom.
      await this.redis.client.decr(key);
      this.logger.warn(
        `SMS budget reached for this minute (${purpose}; limit ${this.limit}, reserve ${this.otpReserve}) — deferring`,
      );
      return false;
    }
    return true;
  }
}
