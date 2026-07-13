import { AppConfigService } from '../../config/app-config.service';
import { RedisService } from '../../redis/redis.service';
import { OtpService } from './otp.service';
import type { OtpSender } from './otp-sender';

class FakeRedis {
  private store = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  async set(key: string, value: string | number): Promise<'OK'> {
    this.store.set(key, String(value));
    return 'OK';
  }
  async incr(key: string): Promise<number> {
    const next = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(next));
    return next;
  }
  async expire(): Promise<number> {
    return 1;
  }
  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      if (this.store.delete(key)) count++;
    }
    return count;
  }
}

class CapturingSender implements OtpSender {
  lastCode?: string;
  async send(_phone: string, code: string): Promise<void> {
    this.lastCode = code;
  }
}

function makeService(overrides: Partial<Record<string, number | string>> = {}) {
  const redis = { client: new FakeRedis() } as unknown as RedisService;
  const config = {
    env: {
      OTP_LENGTH: 6,
      OTP_TTL_SECONDS: 300,
      OTP_MAX_ATTEMPTS: 3,
      OTP_REQUEST_COOLDOWN_SECONDS: 0,
      OTP_MAX_REQUESTS_PER_DAY: 5,
      ...overrides,
    },
  } as unknown as AppConfigService;
  const sender = new CapturingSender();
  return { service: new OtpService(redis, config, sender), sender };
}

const PHONE = '+233241234567';

describe('OtpService', () => {
  it('issues a code and verifies it once (single-use)', async () => {
    const { service, sender } = makeService();
    await service.requestOtp(PHONE);
    expect(sender.lastCode).toMatch(/^\d{6}$/);

    await expect(service.verifyOtp(PHONE, sender.lastCode as string)).resolves.toBeUndefined();
    // consumed — cannot be reused
    await expect(service.verifyOtp(PHONE, sender.lastCode as string)).rejects.toThrow();
  });

  it('can verify without consuming, then reuse the code until explicitly consumed', async () => {
    const { service, sender } = makeService();
    await service.requestOtp(PHONE);
    const code = sender.lastCode as string;

    // verify without consuming (the login → registration bounce): still valid after
    await expect(service.verifyOtp(PHONE, code, { consume: false })).resolves.toBeUndefined();
    await expect(service.verifyOtp(PHONE, code, { consume: false })).resolves.toBeUndefined();

    // an INVALID code still fails even in non-consuming mode (anti-enumeration holds)
    const wrong = code === '000000' ? '111111' : '000000';
    await expect(service.verifyOtp(PHONE, wrong, { consume: false })).rejects.toThrow();

    // explicit consume makes it single-use again
    await service.consume(PHONE);
    await expect(service.verifyOtp(PHONE, code)).rejects.toThrow();
  });

  it('rejects an incorrect code', async () => {
    const { service, sender } = makeService();
    await service.requestOtp(PHONE);
    const wrong = sender.lastCode === '000000' ? '111111' : '000000';
    await expect(service.verifyOtp(PHONE, wrong)).rejects.toThrow();
  });

  it('locks out after the maximum number of attempts', async () => {
    const { service, sender } = makeService({ OTP_MAX_ATTEMPTS: 3 });
    await service.requestOtp(PHONE);
    const correct = sender.lastCode as string;

    for (let i = 0; i < 3; i++) {
      await expect(service.verifyOtp(PHONE, '999999')).rejects.toThrow();
    }
    // exceeded -> challenge cleared, even the correct code fails now
    await expect(service.verifyOtp(PHONE, correct)).rejects.toThrow();
  });

  it('enforces the daily request cap', async () => {
    const { service } = makeService({ OTP_MAX_REQUESTS_PER_DAY: 2 });
    await service.requestOtp(PHONE);
    await service.requestOtp(PHONE);
    await expect(service.requestOtp(PHONE)).rejects.toThrow();
  });
});
