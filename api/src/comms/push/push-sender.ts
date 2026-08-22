import { createSign } from 'node:crypto';
import { Injectable, Logger, Provider } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { RedisService } from '../../redis/redis.service';
import { fetchWithTimeout } from '../../common/fetch-with-timeout';

/**
 * Outbound push gateway abstraction (Phase 6). Real impl = Firebase Cloud
 * Messaging (HTTP v1); the dev/test default logs only. Mirrors the SmsSender /
 * PayoutProvider patterns.
 */
export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  providerRef?: string;
}

export interface PushSender {
  readonly name: string;
  /** Send a push to a device token. Throws on a hard failure. */
  send(pushToken: string, message: PushMessage): Promise<PushResult>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');

/** Development / test sender. Logs the push and never contacts FCM. */
@Injectable()
export class LogPushSender implements PushSender {
  readonly name = 'log';
  private readonly logger = new Logger('PushSender');

  async send(pushToken: string, message: PushMessage): Promise<PushResult> {
    this.logger.log(
      `PUSH to ${pushToken.slice(0, 8)}…: ${message.title} — ${message.body} (log sender)`,
    );
    return { providerRef: `log_${Date.now()}` };
  }
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_CACHE_KEY = 'fcm:access_token';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

/**
 * FCM HTTP v1. Obtains an OAuth2 access token by signing a service-account JWT
 * with node `crypto` (no google-auth dependency), caches it in Redis, then POSTs
 * the message. All HTTP via global fetch.
 */
@Injectable()
export class FcmPushSender implements PushSender {
  readonly name = 'fcm';

  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
  ) {}

  async send(pushToken: string, message: PushMessage): Promise<PushResult> {
    const { FCM_PROJECT_ID, FCM_BASE_URL } = this.config.env;
    if (!FCM_PROJECT_ID) {
      throw new Error('FCM_PROJECT_ID is not configured.');
    }
    const accessToken = await this.accessToken();
    const url = `${FCM_BASE_URL}/v1/projects/${FCM_PROJECT_ID}/messages:send`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        message: {
          token: pushToken,
          notification: { title: message.title, body: message.body },
          data: message.data ?? {},
        },
      }),
    }, undefined, 'FCM');
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`FCM send failed (${res.status}): ${text}`);
    }
    const json = (await res.json().catch(() => ({}))) as { name?: string };
    return { providerRef: json.name };
  }

  /** Cached OAuth2 access token (service-account JWT bearer grant). */
  private async accessToken(): Promise<string> {
    const cached = await this.redis.client.get(TOKEN_CACHE_KEY);
    if (cached) {
      return cached;
    }
    const sa = this.serviceAccount();
    const tokenUri = sa.token_uri ?? DEFAULT_TOKEN_URI;
    const assertion = this.signJwt(sa, tokenUri);
    const res = await fetchWithTimeout(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    }, undefined, 'FCM');
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`FCM token exchange failed (${res.status}): ${text}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    // Cache slightly short of the real expiry to avoid using a token mid-rotation.
    const ttl = Math.max(60, (json.expires_in ?? 3600) - 60);
    await this.redis.client.set(TOKEN_CACHE_KEY, json.access_token, 'EX', ttl);
    return json.access_token;
  }

  private serviceAccount(): ServiceAccount {
    const raw = this.config.env.FCM_SERVICE_ACCOUNT_JSON;
    if (!raw) {
      throw new Error('FCM_SERVICE_ACCOUNT_JSON is not configured.');
    }
    const sa = JSON.parse(raw) as ServiceAccount;
    // Private keys stored in env commonly carry escaped newlines.
    sa.private_key = sa.private_key.replace(/\\n/g, '\n');
    return sa;
  }

  private signJwt(sa: ServiceAccount, tokenUri: string): string {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: sa.client_email,
      scope: FCM_SCOPE,
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    };
    const encode = (o: unknown): string =>
      Buffer.from(JSON.stringify(o)).toString('base64url');
    const signingInput = `${encode(header)}.${encode(claim)}`;
    const signature = createSign('RSA-SHA256')
      .update(signingInput)
      .sign(sa.private_key, 'base64url');
    return `${signingInput}.${signature}`;
  }
}

export const pushSenderProvider: Provider = {
  provide: PUSH_SENDER,
  inject: [AppConfigService, LogPushSender, FcmPushSender],
  useFactory: (
    config: AppConfigService,
    logSender: LogPushSender,
    fcmSender: FcmPushSender,
  ): PushSender => (config.env.PUSH_SENDER === 'fcm' ? fcmSender : logSender),
};
