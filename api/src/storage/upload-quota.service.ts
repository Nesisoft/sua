import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

/**
 * How many upload links one account may mint in a UTC day.
 *
 * Tutor onboarding needs about five (Ghana Card front and back, a certificate,
 * perhaps a GES licence, a photo), plus retakes. Thirty leaves room for a bad
 * afternoon with the camera while bounding what one account can put in storage
 * at Sua's expense: thirty links at the signed 10 MB ceiling is 300 MB a day,
 * and opening an account at all costs a phone number that can receive an OTP.
 */
export const UPLOAD_LINKS_PER_DAY = 30;

@Injectable()
export class UploadQuotaService {
  private readonly logger = new Logger('UploadQuota');

  constructor(private readonly redis: RedisService) {}

  /**
   * Count one link against today's allowance, refusing with a 429 once it is
   * spent.
   *
   * FAILS OPEN on a Redis error, deliberately, the same call the HTTP rate
   * limiter makes: this guards a storage bill, not money or safety, and blocking
   * every tutor's verification uploads during a Redis blip would be the worse
   * failure. The size limit still holds in that case — it is signed into the
   * link and does not depend on Redis at all.
   */
  async consume(userId: string, now: Date = new Date()): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    const key = `upload:links:${userId}:${day}`;
    let count: number;
    try {
      count = await this.redis.client.incr(key);
      // Long enough to outlive the day it counts, short enough to clean itself up.
      if (count === 1) await this.redis.client.expire(key, 26 * 3600);
    } catch (err) {
      this.logger.warn(
        `upload quota unavailable, allowing the link: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    if (count > UPLOAD_LINKS_PER_DAY) {
      throw new HttpException(
        "You've uploaded a lot of files today. Please try again tomorrow, or contact Sua if you're stuck.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
