import { HttpException, HttpStatus } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { RedisService } from '../../redis/redis.service';
import type { ReviewAccountsService } from '../review/review-accounts.service';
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
  async decr(key: string): Promise<number> {
    const next = Number(this.store.get(key) ?? '0') - 1;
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

/** Stands in for a gateway outage / rejected credentials. */
class FailingSender implements OtpSender {
  calls = 0;
  async send(): Promise<void> {
    this.calls++;
    throw new Error('Hubtel SMS failed (400): invalid api key credentials');
  }
}

type Overrides = Partial<Record<string, number | string>>;

function buildService(
  sender: OtpSender,
  overrides: Overrides = {},
  // Share a store across services to simulate the same phone hitting a recovered
  // gateway (the state that matters is the daily counter, which lives in Redis).
  store: FakeRedis = new FakeRedis(),
  // Phones that get a fixed store-review code instead of an SMS.
  reviewCodes: Record<string, string> = {},
): OtpService {
  const redis = { client: store } as unknown as RedisService;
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
  const review = {
    signInCodeFor: async (phone: string) => reviewCodes[phone] ?? null,
  } as unknown as ReviewAccountsService;
  return new OtpService(redis, config, sender, review);
}

function makeService(overrides: Overrides = {}) {
  const sender = new CapturingSender();
  return { service: buildService(sender, overrides), sender };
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

  describe('when SMS delivery fails', () => {
    /** Asserts a 502 and hands back the error for further inspection. */
    async function expectBadGateway(promise: Promise<unknown>): Promise<HttpException> {
      const err: unknown = await promise.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.BAD_GATEWAY);
      return err as HttpException;
    }

    it('reports 502 rather than surfacing the gateway error as a 500', async () => {
      const err = await expectBadGateway(buildService(new FailingSender()).requestOtp(PHONE));
      // The provider's response must not reach the client.
      expect(err.message).not.toMatch(/Hubtel|api key/i);
      expect(err.message).toMatch(/verification code/i);
    });

    it('does not spend the daily allowance on an undelivered code', async () => {
      // The real-world failure this guards: a misconfigured gateway would burn all
      // OTP_MAX_REQUESTS_PER_DAY attempts, locking the number out for 24h even
      // after the credentials were fixed.
      const store = new FakeRedis();
      const failing = new FailingSender();
      const service = buildService(failing, { OTP_MAX_REQUESTS_PER_DAY: 2 }, store);

      for (let i = 0; i < 5; i++) {
        await expectBadGateway(service.requestOtp(PHONE));
      }
      expect(failing.calls).toBe(5);

      // Gateway recovers: the full daily allowance is still intact.
      const recovered = buildService(new CapturingSender(), { OTP_MAX_REQUESTS_PER_DAY: 2 }, store);
      await expect(recovered.requestOtp(PHONE)).resolves.toBeUndefined();
      await expect(recovered.requestOtp(PHONE)).resolves.toBeUndefined();
      await expect(recovered.requestOtp(PHONE)).rejects.toThrow(/Daily OTP request limit/);
    });

    it('keeps the short cooldown, since a failed send may still have delivered', async () => {
      const service = buildService(new FailingSender(), { OTP_REQUEST_COOLDOWN_SECONDS: 60 });
      await expectBadGateway(service.requestOtp(PHONE));
      await expect(service.requestOtp(PHONE)).rejects.toThrow(/wait before requesting/);
    });
  });

  describe('store-review demo accounts', () => {
    const REVIEW_PHONE = '+233200000001';

    it('issues the fixed code without sending an SMS, and the code then signs in', async () => {
      const sender = new CapturingSender();
      const service = buildService(sender, {}, new FakeRedis(), { [REVIEW_PHONE]: '482915' });
      await service.requestOtp(REVIEW_PHONE);
      expect(sender.lastCode).toBeUndefined();
      await expect(service.verifyOtp(REVIEW_PHONE, '482915')).resolves.toBeUndefined();
      // Single use, like any other code.
      await expect(service.verifyOtp(REVIEW_PHONE, '482915')).rejects.toThrow(/expired or not requested/);
    });

    it('keeps the attempt cap on the fixed code', async () => {
      const service = buildService(new CapturingSender(), {}, new FakeRedis(), { [REVIEW_PHONE]: '482915' });
      await service.requestOtp(REVIEW_PHONE);
      for (let i = 0; i < 3; i++) {
        await expect(service.verifyOtp(REVIEW_PHONE, '000001')).rejects.toThrow(/Invalid code/);
      }
      await expect(service.verifyOtp(REVIEW_PHONE, '482915')).rejects.toThrow(/Too many incorrect attempts/);
    });

    it('still sends a real SMS to every other number', async () => {
      const sender = new CapturingSender();
      const service = buildService(sender, {}, new FakeRedis(), { [REVIEW_PHONE]: '482915' });
      await service.requestOtp(PHONE);
      expect(sender.lastCode).toMatch(/^\d{6}$/);
      await expect(service.verifyOtp(PHONE, '482915')).rejects.toThrow(/Invalid code/);
    });
  });
});
