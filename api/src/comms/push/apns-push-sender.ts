import { createPrivateKey, randomUUID, sign, type KeyObject } from 'node:crypto';
import { connect, constants, type ClientHttp2Session, type IncomingHttpHeaders } from 'node:http2';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { APP_STORE_IDENTITY } from '@sua/shared';
import { AppConfigService } from '../../config/app-config.service';
import type { Env } from '../../config/env.schema';
import { PushTokenRevoked, type PushMessage, type PushResult, type PushSender, type PushTarget } from './push-types';

/**
 * Apple Push Notification service, sent to directly (decision 2026-11). Android
 * stays on FCM; iPhones come here, because the app registers with
 * `getDevicePushTokenAsync()`, which on iOS returns an APNs token FCM cannot use.
 *
 * No dependency: HTTP/2 and ES256 are both in Node.
 *
 * Three details are load-bearing and each has a test:
 *  - **The data goes under a top-level `body` key.** expo-notifications reads a
 *    remote push's data on iOS from `userInfo["body"]`
 *    (`NotificationRecords.swift` → `serializedNotificationData`). Anywhere else
 *    and a tapped notification opens nothing.
 *  - **The topic is the app's bundle id**, taken from the shared app identity,
 *    which `store-config.test.mjs` checks against each app.json. A wrong topic is
 *    `DeviceTokenNotForTopic` for every iPhone, and is deliberately NOT treated
 *    as a dead token — that would delete every iOS registration over a typo.
 *  - **The provider token is reused for 50 minutes.** Apple rejects one older
 *    than an hour and throttles one refreshed more often than every 20 minutes
 *    (`TooManyProviderTokenUpdates`). Held in memory, not Redis, so it costs no
 *    Redis commands.
 */

/** Apple's hosts. Development-client builds hold sandbox tokens. */
const PRODUCTION = 'https://api.push.apple.com';
const SANDBOX = 'https://api.sandbox.push.apple.com';

/** Reuse a provider token for this long: under Apple's 60-minute limit, over its 20-minute floor. */
const TOKEN_REUSE_MS = 50 * 60 * 1000;
/** Never mint a replacement sooner than this, even after a rejection (Apple throttles faster refreshes). */
const TOKEN_MIN_AGE_MS = 20 * 60 * 1000;
/** Apple's limit for an alert payload. */
const MAX_PAYLOAD_BYTES = 4096;
/** Remember which tokens turned out to be sandbox ones, so each push to them is one request, not two. */
const SANDBOX_MEMORY = 1000;

/**
 * The reasons that mean THIS token is finished. Anything else — a bad topic, a
 * bad provider token, Apple being down — is our problem or Apple's, and deleting
 * the user's registration over it would lose a working phone.
 */
const DEAD_TOKEN_REASONS = new Set(['Unregistered', 'ExpiredToken']);

export const isApnsConfigured = (env: Pick<Env, 'APNS_KEY_P8' | 'APNS_KEY_ID' | 'APNS_TEAM_ID'>): boolean =>
  Boolean(env.APNS_KEY_P8?.trim() && env.APNS_KEY_ID?.trim() && env.APNS_TEAM_ID?.trim());

interface ApnsResponse {
  status: number;
  headers: IncomingHttpHeaders;
  reason: string | null;
}

@Injectable()
export class ApnsPushSender implements PushSender, OnModuleDestroy {
  readonly name = 'apns';
  readonly platforms = ['ios'] as const;
  private readonly logger = new Logger('ApnsPushSender');
  private readonly sessions = new Map<string, ClientHttp2Session>();
  private readonly sandboxTokens = new Set<string>();
  private providerToken: { jwt: string; issuedAt: number } | null = null;
  private key: KeyObject | null = null;
  /** How long to wait for Apple's answer. A field so a test can shorten it. */
  requestDeadlineMs = 15_000;

  constructor(private readonly config: AppConfigService) {}

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    const topic = APP_STORE_IDENTITY[target.app]?.iosBundleId;
    if (!topic) throw new Error(`No iOS bundle id for the ${target.app} app.`);
    const payload = JSON.stringify({
      aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
      // Where expo-notifications looks on iOS. See the class comment.
      body: message.data ?? {},
    });
    if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
      throw new Error(`APNs payload is ${Buffer.byteLength(payload)} bytes; the limit is ${MAX_PAYLOAD_BYTES}.`);
    }
    const id = isUuid(message.data?.notificationId) ? message.data!.notificationId : randomUUID();

    const first = this.sandboxTokens.has(target.token) ? this.sandboxUrl : this.productionUrl;
    let res = await this.post(first, target.token, topic, id, payload);
    // A development-client build registers against Apple's sandbox, and the
    // production host calls its token bad. Try once more where it came from.
    if (res.status === 400 && res.reason === 'BadDeviceToken' && first === this.productionUrl) {
      res = await this.post(this.sandboxUrl, target.token, topic, id, payload);
      if (res.status === 200) this.rememberSandbox(target.token);
    }

    if (res.status === 200) return { providerRef: firstHeader(res.headers['apns-id']) ?? id };

    if (res.status === 410 || (res.reason !== null && DEAD_TOKEN_REASONS.has(res.reason)) || res.reason === 'BadDeviceToken') {
      this.sandboxTokens.delete(target.token);
      throw new PushTokenRevoked(`APNs: ${res.reason ?? res.status}`);
    }
    if (res.reason === 'ExpiredProviderToken' || res.reason === 'InvalidProviderToken') {
      // Mint a fresh one next time, but never inside Apple's 20-minute floor.
      if (this.providerToken && Date.now() - this.providerToken.issuedAt >= TOKEN_MIN_AGE_MS) {
        this.providerToken = null;
      }
    }
    throw new Error(`APNs send failed (${res.status}): ${res.reason ?? 'no reason given'}`);
  }

  onModuleDestroy(): void {
    for (const s of this.sessions.values()) s.close();
    this.sessions.clear();
  }

  private get productionUrl(): string {
    return this.config.env.APNS_BASE_URL || PRODUCTION;
  }

  private get sandboxUrl(): string {
    return this.config.env.APNS_SANDBOX_URL || SANDBOX;
  }

  private rememberSandbox(token: string): void {
    if (this.sandboxTokens.size >= SANDBOX_MEMORY) {
      const oldest = this.sandboxTokens.values().next().value;
      if (oldest !== undefined) this.sandboxTokens.delete(oldest);
    }
    this.sandboxTokens.add(token);
  }

  /** The ES256 provider token, reused for up to 50 minutes. */
  providerJwt(now: number = Date.now()): string {
    if (this.providerToken && now - this.providerToken.issuedAt < TOKEN_REUSE_MS) {
      return this.providerToken.jwt;
    }
    const { APNS_KEY_ID, APNS_TEAM_ID } = this.config.env;
    const header = b64url(JSON.stringify({ alg: 'ES256', kid: APNS_KEY_ID.trim() }));
    const claims = b64url(JSON.stringify({ iss: APNS_TEAM_ID.trim(), iat: Math.floor(now / 1000) }));
    const input = `${header}.${claims}`;
    // JOSE wants the raw r||s signature, not DER — hence ieee-p1363.
    const signature = sign('sha256', Buffer.from(input), { key: this.signingKey(), dsaEncoding: 'ieee-p1363' });
    this.providerToken = { jwt: `${input}.${signature.toString('base64url')}`, issuedAt: now };
    return this.providerToken.jwt;
  }

  private signingKey(): KeyObject {
    if (this.key) return this.key;
    const raw = this.config.env.APNS_KEY_P8;
    if (!raw.trim()) throw new Error('APNS_KEY_P8 is not configured.');
    // A key pasted into a dashboard often arrives with escaped newlines.
    this.key = createPrivateKey(raw.replace(/\\n/g, '\n').trim());
    return this.key;
  }

  private session(origin: string): ClientHttp2Session {
    const existing = this.sessions.get(origin);
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const s = connect(origin);
    const forget = () => {
      if (this.sessions.get(origin) === s) this.sessions.delete(origin);
    };
    s.on('error', (err) => {
      this.logger.warn(`APNs connection error: ${err.message}`);
      forget();
    });
    s.on('goaway', forget);
    s.on('close', forget);
    // An idle connection must not keep the process alive.
    s.unref();
    this.sessions.set(origin, s);
    return s;
  }

  private post(origin: string, token: string, topic: string, id: string, payload: string): Promise<ApnsResponse> {
    return new Promise<ApnsResponse>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      let req: ReturnType<ClientHttp2Session['request']>;
      try {
        req = this.session(origin).request({
          ':method': 'POST',
          ':path': `/3/device/${encodeURIComponent(token)}`,
          authorization: `bearer ${this.providerJwt()}`,
          'apns-topic': topic,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-id': id,
          'content-type': 'application/json',
        });
      } catch (err) {
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        req.close(constants.NGHTTP2_CANCEL);
        done(() => reject(new Error(`APNs did not answer within ${this.requestDeadlineMs / 1000}s`)));
      }, this.requestDeadlineMs);
      let headers: IncomingHttpHeaders = {};
      const chunks: Buffer[] = [];
      req.on('response', (h) => {
        headers = h;
      });
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () =>
        done(() => {
          const status = Number(headers[':status'] ?? 0);
          const text = Buffer.concat(chunks).toString('utf8');
          let reason: string | null = null;
          if (text) {
            try {
              reason = (JSON.parse(text) as { reason?: string }).reason ?? null;
            } catch {
              reason = null;
            }
          }
          resolve({ status, headers, reason });
        }),
      );
      req.on('error', (err) => done(() => reject(err)));
      req.end(payload);
    });
  }
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');

const firstHeader = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
