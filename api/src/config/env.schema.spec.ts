import { parseEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgresql://postgres@localhost:5432/sua',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(16),
  JWT_REFRESH_SECRET: 'b'.repeat(16),
  FIELD_ENCRYPTION_KEY: 'c'.repeat(16),
  BLIND_INDEX_KEY: 'd'.repeat(16),
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_BUCKET: 'sua',
  STORAGE_ACCESS_KEY: 'key',
  STORAGE_SECRET_KEY: 'secret',
  POLICY_VERSION_TERMS: '2026-01-01',
  POLICY_VERSION_PRIVACY: '2026-01-01',
  CHECKIN_TOKEN_SECRET: 'e'.repeat(16),
};

describe('env validation', () => {
  it('parses a valid env and applies defaults', () => {
    const env = parseEnv({ ...base } as NodeJS.ProcessEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.OTP_LENGTH).toBe(6);
    expect(env.OTP_SENDER).toBe('log');
    expect(env.STORAGE_FORCE_PATH_STYLE).toBe(false);
  });

  it('coerces booleans and numbers from strings', () => {
    const env = parseEnv({
      ...base,
      STORAGE_FORCE_PATH_STYLE: 'true',
      PORT: '8080',
      OTP_LENGTH: '4',
    } as NodeJS.ProcessEnv);
    expect(env.STORAGE_FORCE_PATH_STYLE).toBe(true);
    expect(env.PORT).toBe(8080);
    expect(env.OTP_LENGTH).toBe(4);
  });

  it('throws when a required variable is missing', () => {
    const { DATABASE_URL, ...withoutDb } = base;
    void DATABASE_URL;
    expect(() => parseEnv(withoutDb as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
  });

  it('throws on an invalid enum value', () => {
    expect(() => parseEnv({ ...base, OTP_SENDER: 'twilio' } as NodeJS.ProcessEnv)).toThrow();
  });
});
