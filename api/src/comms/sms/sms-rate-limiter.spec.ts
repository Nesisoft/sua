import { AppConfigService } from '../../config/app-config.service';
import { RedisService } from '../../redis/redis.service';
import { SmsRateLimiter } from './sms-rate-limiter';

/**
 * The budget itself. The important property is the OTP reserve: a burst of
 * notifications must never consume the headroom that interactive logins need.
 */
describe('SmsRateLimiter', () => {
  let counts: Map<string, number>;

  const build = (limit = 5, reserve = 2) => {
    counts = new Map();
    const client = {
      incr: jest.fn(async (k: string) => {
        const next = (counts.get(k) ?? 0) + 1;
        counts.set(k, next);
        return next;
      }),
      decr: jest.fn(async (k: string) => {
        const next = (counts.get(k) ?? 0) - 1;
        counts.set(k, next);
        return next;
      }),
      expire: jest.fn(async () => 1),
    };
    const redis = { client } as unknown as RedisService;
    const config = {
      env: { SMS_RATE_LIMIT_PER_MINUTE: limit, SMS_OTP_RESERVE_PER_MINUTE: reserve },
    } as AppConfigService;
    return new SmsRateLimiter(redis, config);
  };

  const consume = async (limiter: SmsRateLimiter, purpose: 'otp' | 'notification', times: number) => {
    const results: boolean[] = [];
    for (let i = 0; i < times; i += 1) results.push(await limiter.tryConsume(purpose));
    return results;
  };

  it('caps notifications at limit minus the OTP reserve', async () => {
    const limiter = build(5, 2); // notifications may use 3
    const results = await consume(limiter, 'notification', 5);
    expect(results).toEqual([true, true, true, false, false]);
  });

  it('still lets OTP through after notifications exhaust their share', async () => {
    const limiter = build(5, 2);
    await consume(limiter, 'notification', 5); // burns 3, blocked twice
    // The reserved headroom is intact for logins.
    expect(await consume(limiter, 'otp', 2)).toEqual([true, true]);
    // ...and the overall ceiling still applies.
    expect(await limiter.tryConsume('otp')).toBe(false);
  });

  it('does not leak budget when a send is refused', async () => {
    const limiter = build(5, 2);
    await consume(limiter, 'notification', 4); // 3 allowed, 1 refused
    // The refused attempt was given back, so OTP still has its full reserve.
    expect(await consume(limiter, 'otp', 2)).toEqual([true, true]);
  });

  it('refuses notifications entirely when the reserve equals the limit', async () => {
    const limiter = build(2, 2);
    expect(await limiter.tryConsume('notification')).toBe(false);
    expect(await limiter.tryConsume('otp')).toBe(true);
  });
});
