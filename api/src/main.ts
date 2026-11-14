import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { applyProxyTrust, logProxyTrust } from './common/trust-proxy';
import { logDatabaseUrlWarnings } from './database/database-url-warnings';
import { initSentry } from './observability/sentry';

async function bootstrap(): Promise<void> {
  // rawBody:true exposes req.rawBody for HMAC verification of payment webhooks.
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });

  app.useLogger(app.get(Logger));

  const config = app.get(AppConfigService);
  initSentry(config.env);

  // Before anything reads `req.ip` — the rate limiter and every consent record do.
  applyProxyTrust(app, config.env.TRUST_PROXY_HOPS);
  logProxyTrust(config.env.TRUST_PROXY_HOPS, config.env.NODE_ENV === 'production');
  // An unencrypted connection to a hosted database, or Supabase's transaction
  // pooler, both connect fine and fail silently — say so where someone will see it.
  logDatabaseUrlWarnings(config.env.DATABASE_URL, config.env.SCHEDULER_ENABLED);

  app.use(helmet());
  // Restrict CORS to configured origins in production; permissive (all) when unset
  // (dev). Auth is Bearer-token, not cookies, so no credentials are exposed.
  const origins = config.env.CORS_ORIGINS
    ? config.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
  app.enableCors(origins.length ? { origin: origins } : {});
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.enableShutdownHooks();

  await app.listen(config.env.PORT, '0.0.0.0');
}

void bootstrap();
