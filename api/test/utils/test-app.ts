import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { AppConfigService } from '../../src/config/app-config.service';
import { applyProxyTrust } from '../../src/common/trust-proxy';
import { RedisService } from '../../src/redis/redis.service';
import { OTP_SENDER, type OtpSender } from '../../src/identity/otp/otp-sender';

/** Captures OTP codes in-memory so tests can complete the verify step. */
export class RecordingOtpSender implements OtpSender {
  private readonly codes = new Map<string, string>();

  async send(phoneE164: string, code: string): Promise<void> {
    this.codes.set(phoneE164, code);
  }

  lastCodeFor(phoneE164: string): string | undefined {
    return this.codes.get(phoneE164);
  }
}

export interface TestContext {
  app: INestApplication;
  otpSender: RecordingOtpSender;
}

export interface ProviderOverride {
  provide: unknown;
  useValue: unknown;
}

export async function createTestApp(overrides: ProviderOverride[] = []): Promise<TestContext> {
  const otpSender = new RecordingOtpSender();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OTP_SENDER)
    .useValue(otpSender);
  for (const o of overrides) {
    builder = builder.overrideProvider(o.provide).useValue(o.useValue);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication({ rawBody: true });
  // Same call `bootstrap()` makes, so the e2e exercises the real resolution of
  // `req.ip` rather than a test-only default.
  applyProxyTrust(app, app.get(AppConfigService).env.TRUST_PROXY_HOPS);
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();

  // Isolate the test Redis logical DB.
  await app.get(RedisService).client.flushdb();

  return { app, otpSender };
}
