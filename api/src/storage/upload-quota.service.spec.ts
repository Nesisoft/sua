import { HttpException } from '@nestjs/common';
import type { RedisService } from '../redis/redis.service';
import { UPLOAD_LINKS_PER_DAY, UploadQuotaService } from './upload-quota.service';

/** A Redis double with just INCR/EXPIRE, counting per key. */
function fakeRedis() {
  const counts = new Map<string, number>();
  const ttl = new Map<string, number>();
  return {
    counts,
    ttl,
    service: {
      client: {
        incr: async (k: string) => {
          const n = (counts.get(k) ?? 0) + 1;
          counts.set(k, n);
          return n;
        },
        expire: async (k: string, s: number) => {
          ttl.set(k, s);
          return 1;
        },
      },
    } as unknown as RedisService,
  };
}

describe('UploadQuotaService', () => {
  const now = new Date('2026-11-19T10:00:00Z');

  it(`allows ${UPLOAD_LINKS_PER_DAY} links a day and refuses the next with a 429`, async () => {
    const redis = fakeRedis();
    const quota = new UploadQuotaService(redis.service);
    for (let i = 0; i < UPLOAD_LINKS_PER_DAY; i++) await quota.consume('u1', now);
    const refused = await quota.consume('u1', now).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
  });

  it('counts each account and each UTC day separately', async () => {
    const redis = fakeRedis();
    const quota = new UploadQuotaService(redis.service);
    for (let i = 0; i < UPLOAD_LINKS_PER_DAY; i++) await quota.consume('u1', now);
    await expect(quota.consume('u2', now)).resolves.toBeUndefined();
    await expect(quota.consume('u1', new Date('2026-11-20T00:00:01Z'))).resolves.toBeUndefined();
  });

  it('sets an expiry on the first link of the day, so the counter cleans itself up', async () => {
    const redis = fakeRedis();
    await new UploadQuotaService(redis.service).consume('u1', now);
    expect(redis.ttl.get('upload:links:u1:2026-11-19')).toBeGreaterThan(24 * 3600);
  });

  it('fails OPEN when Redis is unreachable — a storage bill is not worth blocking verification', async () => {
    const broken = {
      client: {
        incr: async () => {
          throw new Error('ECONNREFUSED');
        },
      },
    } as unknown as RedisService;
    await expect(new UploadQuotaService(broken).consume('u1', now)).resolves.toBeUndefined();
  });
});
