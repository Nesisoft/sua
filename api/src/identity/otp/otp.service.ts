import {
  Inject,
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'crypto';
import { AppConfigService } from '../../config/app-config.service';
import { maskPhone } from '../../common/mask-phone';
import { RedisService } from '../../redis/redis.service';
import { ReviewAccountsService } from '../review/review-accounts.service';
import { OTP_SENDER, type OtpSender } from './otp-sender';

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
    @Inject(OTP_SENDER) private readonly sender: OtpSender,
    private readonly review: ReviewAccountsService,
  ) {}

  private challengeKey(phone: string): string {
    return `otp:challenge:${phone}`;
  }
  private attemptsKey(phone: string): string {
    return `otp:attempts:${phone}`;
  }
  private cooldownKey(phone: string): string {
    return `otp:cooldown:${phone}`;
  }
  private dailyCountKey(phone: string): string {
    return `otp:count:${phone}`;
  }

  private hashCode(phone: string, code: string): string {
    return createHash('sha256').update(`${phone}:${code}`).digest('hex');
  }

  private generateCode(): string {
    const length = this.config.env.OTP_LENGTH;
    const code = randomInt(0, 10 ** length);
    return code.toString().padStart(length, '0');
  }

  /** Issue a fresh OTP, enforcing per-phone cooldown and daily caps. */
  async requestOtp(phone: string): Promise<void> {
    const { OTP_REQUEST_COOLDOWN_SECONDS, OTP_MAX_REQUESTS_PER_DAY, OTP_TTL_SECONDS } =
      this.config.env;

    if (OTP_REQUEST_COOLDOWN_SECONDS > 0) {
      const onCooldown = await this.redis.client.get(this.cooldownKey(phone));
      if (onCooldown) {
        throw new HttpException(
          'Please wait before requesting another code',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const count = await this.redis.client.incr(this.dailyCountKey(phone));
    if (count === 1) {
      await this.redis.client.expire(this.dailyCountKey(phone), 86400);
    }
    if (count > OTP_MAX_REQUESTS_PER_DAY) {
      throw new HttpException(
        'Daily OTP request limit reached',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // A store-review demo account gets the fixed code instead of an SMS: Apple
    // and Google test from abroad and cannot receive one. Everything else below
    // (the challenge, its expiry, the attempt cap, single use) is the same as for
    // anyone, so the fixed code cannot be guessed any faster than a real one.
    const reviewCode = await this.review.signInCodeFor(phone);
    const code = reviewCode ?? this.generateCode();
    await this.redis.client.set(
      this.challengeKey(phone),
      this.hashCode(phone, code),
      'EX',
      OTP_TTL_SECONDS,
    );
    await this.redis.client.set(this.attemptsKey(phone), '0', 'EX', OTP_TTL_SECONDS);

    if (OTP_REQUEST_COOLDOWN_SECONDS > 0) {
      await this.redis.client.set(
        this.cooldownKey(phone),
        '1',
        'EX',
        OTP_REQUEST_COOLDOWN_SECONDS,
      );
    }

    if (reviewCode) {
      this.logger.log(`Store-review sign-in code issued for ${maskPhone(phone)} (no SMS sent)`);
      return;
    }

    try {
      await this.sender.send(phone, code);
    } catch (err) {
      // Nothing was delivered, so don't let the failure eat the caller's daily
      // allowance: an outage would otherwise burn all OTP_MAX_REQUESTS_PER_DAY
      // attempts and lock the number out for 24h even after the gateway is fixed.
      await this.redis.client.decr(this.dailyCountKey(phone));
      // The short cooldown is deliberately KEPT, and the challenge is left in
      // place: a delivery failure can be ambiguous (a timeout may still have sent
      // the SMS), so we neither re-fire immediately nor invalidate a code that
      // might have arrived.
      this.logger.error(
        `OTP delivery failed for ${maskPhone(phone)} via ${this.sender.constructor.name}`,
        err instanceof Error ? err.stack : String(err),
      );
      // An upstream gateway rejection is not our bug — say so honestly, without
      // leaking the provider's response to the client.
      throw new HttpException(
        'Could not send the verification code right now. Please try again shortly.',
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * Verify a submitted code. Single-use; bounded attempts; constant-time compare.
   *
   * Pass `{ consume: false }` to verify WITHOUT consuming the challenge — used
   * when a new user must be bounced to registration and reuse the same code
   * there. Verification still happens before any caller-side user lookup, so an
   * invalid code fails identically for known and unknown numbers (no account
   * enumeration); the caller consumes the code with `consume()` once it commits
   * to logging in / registering.
   */
  async verifyOtp(phone: string, code: string, opts: { consume?: boolean } = {}): Promise<void> {
    const stored = await this.redis.client.get(this.challengeKey(phone));
    if (!stored) {
      throw new UnauthorizedException('Code expired or not requested');
    }

    // The attempts counter keeps the TTL set in requestOtp (incr does not reset it).
    const attempts = await this.redis.client.incr(this.attemptsKey(phone));
    if (attempts > this.config.env.OTP_MAX_ATTEMPTS) {
      await this.clear(phone);
      throw new UnauthorizedException('Too many incorrect attempts');
    }

    const candidate = Buffer.from(this.hashCode(phone, code));
    const expected = Buffer.from(stored);
    const matches =
      candidate.length === expected.length && timingSafeEqual(candidate, expected);
    if (!matches) {
      throw new UnauthorizedException('Invalid code');
    }

    // Single-use: consume the challenge on success, unless the caller defers it.
    if (opts.consume !== false) {
      await this.clear(phone);
    }
  }

  /** Consume a challenge that was verified with `{ consume: false }`. */
  async consume(phone: string): Promise<void> {
    await this.clear(phone);
  }

  private async clear(phone: string): Promise<void> {
    await this.redis.client.del(this.challengeKey(phone), this.attemptsKey(phone));
  }
}
